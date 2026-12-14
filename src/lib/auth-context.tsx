"use client";

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialogUI } from "@/components/ui/confirm-dialog";
import labels from "@/lib/labels";

// Session inactivity logout. Deliberately separate from LOCK_TIMEOUT_MS in
// src/app/api/prodoc-lock/route.ts and src/components/admin/prodoc-editor-view.tsx
// (the ProDoc edit lock), which is a different feature with a different duration.
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const INACTIVITY_WARNING_MS = 14 * 60 * 1000; // warn 1 minute before logout

// Last activity time shared by all open tabs (localStorage), so an idle background tab does not
// log the user out while they are active in another tab.
const ACTIVITY_KEY = "crafd-last-activity";
const ACTIVITY_WRITE_THROTTLE_MS = 5_000;

function writeSharedActivity(t: number): void {
  try { localStorage.setItem(ACTIVITY_KEY, String(t)); } catch { /* storage unavailable */ }
}

function readSharedActivity(): number {
  try {
    const n = Number(localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export type UserRole = "admin" | "partner";

export interface User {
  id: string;
  name: string;
  role: UserRole;
  organization?: string;
  /** partners.id — present for partner logins; absent for admin. */
  partner_id?: number | null;
}

interface AuthContextType {
  user: User | null;
  /** `error` carries the server's message, e.g. how many attempts are left. */
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [showWarning, setShowWarning] = useState(false);
  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === "undefined") return null;
    // A corrupted/tampered localStorage value must not throw during render — with
    // no error boundary above this provider that would white-screen the whole app.
    // Fall back to logged-out and clear the bad value.
    try {
      const stored = localStorage.getItem("crafd-user");
      return stored ? (JSON.parse(stored) as User) : null;
    } catch {
      localStorage.removeItem("crafd-user");
      return null;
    }
  });

  const lastActivityRef = useRef<number>(Date.now());
  // Mirrors showWarning state so activity listeners (registered once) can read
  // the live value without a stale closure.
  const showWarningRef = useRef(false);
  // When the shared activity time was last written (mousemove would otherwise write constantly).
  const lastSharedWriteRef = useRef(0);

  const login = useCallback(async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) return { ok: false, error: data?.error };
      if (!data?.user) return { ok: false };
      showWarningRef.current = false;
      setShowWarning(false);
      lastActivityRef.current = Date.now();
      writeSharedActivity(lastActivityRef.current);
      setUser(data.user);
      localStorage.setItem("crafd-user", JSON.stringify(data.user));
      return { ok: true };
    } catch {
      return { ok: false, error: labels.systemAuth.networkError };
    }
  }, []);

  const logout = useCallback(() => {
    showWarningRef.current = false;
    setShowWarning(false);
    lastActivityRef.current = Date.now();
    setUser(null);
    localStorage.removeItem("crafd-user");
    // Clear the server session cookie too; ignore transport errors on logout.
    fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) return;

    lastActivityRef.current = Date.now();
    writeSharedActivity(lastActivityRef.current);
    lastSharedWriteRef.current = lastActivityRef.current;

    const updateActivity = () => {
      // While the warning is showing the user must respond explicitly — ignore
      // all passive activity so the clock keeps running and the modal stays up.
      if (showWarningRef.current) return;
      lastActivityRef.current = Date.now();
      if (lastActivityRef.current - lastSharedWriteRef.current >= ACTIVITY_WRITE_THROTTLE_MS) {
        lastSharedWriteRef.current = lastActivityRef.current;
        writeSharedActivity(lastActivityRef.current);
      }
    };

    const activityEvents = ["mousemove", "mousedown", "keydown", "scroll", "touchstart", "click"] as const;
    const passiveEvents = new Set(["mousemove", "mousedown", "scroll", "touchstart", "click"]);

    for (const event of activityEvents) {
      window.addEventListener(event, updateActivity, passiveEvents.has(event) ? { passive: true } : undefined);
    }

    // Idle time counts from the latest activity in ANY tab. Activity in another tab closes a warning
    // that is showing here.
    const checkIdle = () => {
      const last = Math.max(lastActivityRef.current, readSharedActivity());
      const idle = Date.now() - last;
      if (idle >= INACTIVITY_TIMEOUT_MS) {
        logout();
      } else if (idle >= INACTIVITY_WARNING_MS) {
        showWarningRef.current = true;
        setShowWarning(true);
      } else if (showWarningRef.current) {
        showWarningRef.current = false;
        setShowWarning(false);
      }
    };
    const interval = setInterval(checkIdle, 30_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTIVITY_KEY && showWarningRef.current) checkIdle();
    };
    window.addEventListener("storage", onStorage);

    return () => {
      window.removeEventListener("storage", onStorage);
      for (const event of activityEvents) {
        window.removeEventListener(event, updateActivity);
      }
      clearInterval(interval);
    };
  }, [user, logout]);

  // A login ends on the server when the account's password is changed or reset
  // (on any device). Check every minute and whenever the tab regains focus; if
  // it has ended, clear the local user and return to the login page with a note.
  useEffect(() => {
    if (!user) return;
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (res.status === 401 && !stopped) {
          stopped = true;
          setUser(null);
          localStorage.removeItem("crafd-user");
          window.location.replace("/login?signedOut=password");
        }
      } catch { /* offline: try again later */ }
    };
    const interval = setInterval(check, 60_000);
    const onFocus = () => { void check(); };
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [user]);

  function handleStaySignedIn() {
    lastActivityRef.current = Date.now();
    writeSharedActivity(lastActivityRef.current);
    showWarningRef.current = false;
    setShowWarning(false);
  }

  return (
    <AuthContext.Provider
      value={{ user, login, logout, isAuthenticated: !!user }}
    >
      {children}
      {showWarning && user && typeof window !== "undefined" &&
        createPortal(
          <ConfirmDialogUI
            options={{
              title: labels.systemAuth.sessionExpiringTitle,
              message: labels.systemAuth.sessionExpiringMessage,
              confirmLabel: labels.systemAuth.staySignedIn,
              acknowledgement: true,
              blockDismiss: true,
            }}
            onConfirm={handleStaySignedIn}
            onCancel={handleStaySignedIn}
          />,
          document.body
        )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
