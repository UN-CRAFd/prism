"use client";

import { createContext, useContext, type ReactNode } from "react";
import { AlertTriangle, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ReadOnlyProvider } from "@/components/ui/read-only-context";
import { useSettingsLock } from "@/components/admin/use-settings-lock";
import { cn } from "@/lib/utils";
import labels from "@/lib/labels";

// Edit lock for the admin Settings pages (one scope per page), wired like the report editor's lock:
// same phases, same notices. While this tab does not hold the lock the page is read-only (view,
// search, filters, variant switching and expanding groups keep working).
//
//   <SettingsLockProvider scope="…">   once per page: acquires the lock, shares its state
//   <SettingsLockNotice />             the notice at the top
//   <LockedRegion>…</LockedRegion>     the part that changes data: disabled fieldset + ReadOnlyProvider
//   useSettingsLocked()                true while read-only (for explicit `disabled` on a control)

interface LockState {
  locked: boolean;
  phase: ReturnType<typeof useSettingsLock>["phase"];
  startEditing: () => void;
  noteEdit: () => void;
}

const SettingsLockContext = createContext<LockState>({ locked: false, phase: "held", startEditing: () => {}, noteEdit: () => {} });

export function SettingsLockProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const { phase, noteEdit, startEditing } = useSettingsLock({ scope, enabled: true });
  // Anything but a held lock is read-only (so also the instant before the lock is first requested).
  const locked = phase !== "held" && phase !== "warning";
  return (
    <SettingsLockContext.Provider value={{ locked, phase, startEditing, noteEdit }}>
      {children}
    </SettingsLockContext.Provider>
  );
}

export function useSettingsLocked(): boolean {
  return useContext(SettingsLockContext).locked;
}

export function SettingsLockNotice({ className }: { className?: string }) {
  const { phase, startEditing, noteEdit } = useContext(SettingsLockContext);
  const t = labels.adminUiSettings;
  const r = labels.reportUi;
  const startBtn = <Button size="sm" variant="outline" onClick={startEditing}>{r.startEditing}</Button>;

  if (phase === "acquiring") {
    return <Notice variant="neutral" icon={<Loader2 className="animate-spin" />} className={className}>{r.checkingLock}</Notice>;
  }
  if (phase === "timed-out") {
    return <Notice variant="status" icon={<Lock />} className={className} action={startBtn}>{r.sessionEnded}</Notice>;
  }
  if (phase === "blocked") {
    return <Notice variant="status" icon={<Lock />} className={className}>{t.lockedByOther}</Notice>;
  }
  if (phase === "available") {
    return <Notice variant="success" className={className} action={startBtn}>{t.lockAvailable}</Notice>;
  }
  if (phase === "lock-error") {
    return <Notice variant="status" icon={<Lock />} className={className}>{r.lockCheckFailed}</Notice>;
  }
  if (phase === "warning") {
    return (
      <Notice
        variant="status"
        icon={<AlertTriangle />}
        className={className}
        action={<Button size="sm" variant="outline" onClick={noteEdit}>{r.keepEditing}</Button>}
      >
        {r.sessionWarning}
      </Notice>
    );
  }
  return null;
}

/** The part of a page that changes data. While the page is read-only every native control inside is
 *  disabled by the <fieldset>, and every Radix select / dropdown by the ReadOnlyProvider. Keep
 *  navigation, search, filters and expand/collapse buttons OUTSIDE it. */
export function LockedRegion({ className, children }: { className?: string; children: ReactNode }) {
  const locked = useSettingsLocked();
  return (
    <ReadOnlyProvider readOnly={locked}>
      <fieldset disabled={locked} className={cn("min-w-0 border-0 p-0 m-0", className)}>
        {children}
      </fieldset>
    </ReadOnlyProvider>
  );
}
