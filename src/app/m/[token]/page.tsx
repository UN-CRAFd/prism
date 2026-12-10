"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Image from "next/image";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { PASSWORD_RULES, passwordPolicyError } from "@/lib/password-policy";
import labels from "@/lib/labels";

// Partner setup link landing. The link lets the partner set their PRISM password
// on first use; every subsequent visit requires re-entry of that password. On
// success we write the session to localStorage and hard-nav so the root
// AuthProvider re-initialises from storage (a soft push would leave the in-memory
// user null and the guard would bounce to /login).

type Phase = "loading" | "setup" | "verify" | "dead";

export default function MagicLinkPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;

  const [phase, setPhase] = useState<Phase>("loading");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) {
      setPhase("dead");
      setError(labels.systemMagicLink.invalidLink);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/auth/magic?token=${encodeURIComponent(token)}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setPhase("dead");
          setError(data?.error || labels.systemMagicLink.invalidOrExpired);
          return;
        }
        setName(data.name || "");
        setPhase(data.needsSetup ? "setup" : "verify");
      } catch {
        if (!cancelled) {
          setPhase("dead");
          setError(labels.systemMagicLink.openFailed);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (phase === "setup") {
      const policyError = passwordPolicyError(password);
      if (policyError) {
        setError(policyError);
        return;
      }
      if (password !== confirm) {
        setError(labels.systemMagicLink.passwordsMismatch);
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/magic", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.user || !data?.redirect) {
        setError(data?.error || labels.systemMagicLink.genericError);
        setSubmitting(false);
        return;
      }
      localStorage.setItem("crafd-user", JSON.stringify(data.user));
      window.location.replace(data.redirect);
    } catch {
      setError(labels.systemMagicLink.genericError);
      setSubmitting(false);
    }
  }

  const M = labels.systemMagicLink;
  const fieldClass =
    "border-white/10 bg-white/10 text-white placeholder:text-neutral-500 focus-visible:ring-crafd-yellow";

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden">
      <Image src="/images/login.webp" alt="" fill priority className="object-cover blur-sm scale-105 brightness-[0.35]" />

      <div className="relative z-10 w-full max-w-sm rounded-xl bg-black/40 px-8 py-10 backdrop-blur-md border border-white/10">
        <Image src="/images/crafd-logo-full-white.svg" alt="CRAF'd" width={150} height={99} priority className="mb-8" />

        {phase === "loading" && (
          <div className="flex items-center gap-2 text-neutral-300 text-sm">
            <Loader2 className="size-4 animate-spin" /> {M.opening}
          </div>
        )}

        {phase === "dead" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-red-400">{error}</p>
            <button
              onClick={() => router.replace("/login")}
              className="text-sm text-crafd-yellow underline underline-offset-4 hover:text-crafd-yellow/80 text-left"
            >
              {M.goToSignIn}
            </button>
          </div>
        )}

        {(phase === "setup" || phase === "verify") && (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <h1 className="text-lg font-semibold text-white">
                {phase === "setup" ? M.setupTitle : M.verifyTitle}
              </h1>
              <p className="text-neutral-400 text-sm mt-1">
                {phase === "setup"
                  ? M.setupIntro.replace("{name}", name || M.yourOrganization)
                  : M.verifyIntro}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-neutral-300 text-sm">{labels.systemLogin.password}</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={phase === "setup" ? M.setupPlaceholder : M.verifyPlaceholder}
                className={fieldClass}
                autoFocus
              />
              {/* Live checklist of the password rules (setup only). */}
              {phase === "setup" && (
                <ul className="mt-1 space-y-0.5 text-xs" aria-label="Password requirements">
                  {PASSWORD_RULES.map((r) => {
                    const met = r.test(password);
                    return (
                      <li key={r.label} className={met ? "text-green-400" : "text-neutral-400"}>
                        {met ? "✓" : "•"} {r.label}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {phase === "setup" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm" className="text-neutral-300 text-sm">{M.confirmPassword}</Label>
                <Input
                  id="confirm"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder={M.confirmPlaceholder}
                  className={fieldClass}
                />
              </div>
            )}

            {error && <p className="text-sm text-red-400">{error}</p>}

            <Button
              type="submit"
              disabled={submitting}
              className="mt-2 bg-crafd-yellow text-black font-semibold hover:bg-crafd-yellow/90"
            >
              {submitting ? <Loader2 className="size-4 animate-spin" /> : phase === "setup" ? M.setupSubmit : M.verifySubmit}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
