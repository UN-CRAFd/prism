"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import labels from "@/lib/labels";

export default function LoginPage() {
  const L = labels.systemLogin;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // "Forgot password" only shows who to contact — no e-mail is sent.
  const [showReset, setShowReset] = useState(false);
  const { login } = useAuth();
  const router = useRouter();
  // Arrived here because the account's password was changed elsewhere
  // (lib/auth-context redirects with ?signedOut=password).
  const [signedOutNote, setSignedOutNote] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the URL after mount
    setSignedOutNote(new URLSearchParams(window.location.search).get("signedOut") === "password");
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const result = await login(username, password);
    if (result.ok) {
      const stored = localStorage.getItem("crafd-user");
      const user = stored ? JSON.parse(stored) : null;
      if (user?.role === "admin") {
        router.push("/admin");
      } else {
        router.push("/partner");
      }
    } else {
      // The server says how many attempts are left, or that the account is locked.
      setError(result.error ?? L.invalidCredentials);
    }
  }

  return (
    <div className="relative flex min-h-screen overflow-hidden">
      {/* Fullscreen background */}
      <Image
        src="/images/login.webp"
        alt=""
        fill
        priority
        className="object-cover blur-sm scale-105 brightness-[0.35]"
      />

      {/* Left panel — logo + form */}
      <div className="relative z-10 flex w-full max-w-md flex-col px-10 py-12 min-h-screen bg-black/40 backdrop-blur-md border-r border-white/10">
        <Image
          src="/images/crafd-logo-full-white.svg"
          alt="CRAF'd"
          width={72}
          height={48}
          priority
          className="shrink-0"
        />

        <div className="flex flex-1 flex-col justify-center">
          <h1 className="text-2xl text-crafd-yellow mb-0">
            <span className="font-bold">{L.titleBold}</span>{" "}
            <span className="font-normal font-roboto text-xl">{L.titleRest}</span>
          </h1>
          <p className="text-white text-sm mb-0">
            {/* Spells out the acronym: each word's first letter is bold. */}
            {L.acronym.split(" ").map((word: string, i: number) => (
              <span key={i}>
                {i > 0 && " "}
                {/^\p{L}/u.test(word) ? (
                  <>
                    <span className="font-bold">{word.charAt(0)}</span>
                    {word.slice(1)}
                  </>
                ) : (
                  word
                )}
              </span>
            ))}
          </p>

          <p className="text-sm text-neutral-400 mt-16 mb-8">
            <span className="font-semibold text-white">{L.introBold}</span>{" "}
            {L.introRest}
          </p>

          {signedOutNote && (
            <p className="text-sm text-crafd-yellow mb-6" role="status">
              {L.signedOutPassword}
            </p>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="username" className="text-white text-sm">
                {L.username}
              </Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={L.usernamePlaceholder}
                className="border-transparent bg-white text-neutral-900 placeholder:text-neutral-400 focus-visible:ring-crafd-yellow"
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-white text-sm">
                {L.password}
              </Label>
              <PasswordInput
                id="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={L.passwordPlaceholder}
                className="border-transparent bg-white text-neutral-900 placeholder:text-neutral-400 focus-visible:ring-crafd-yellow"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowReset((v) => !v)}
                  aria-expanded={showReset}
                  className="text-xs text-neutral-300 hover:underline"
                >
                  {L.forgotPassword}
                </button>
              </div>
              {showReset && (
                <p className="text-sm text-neutral-200" role="status">
                  {L.resetBefore}{" "}
                  <a href="mailto:crafd@un.org" className="underline hover:text-white">crafd@un.org</a>
                  {L.resetAfter}
                </p>
              )}
            </div>
            {error && (
              <p className="text-sm text-red-400">{error}</p>
            )}
            <Button
              type="submit"
              className="mt-2 bg-crafd-yellow text-black font-semibold hover:bg-crafd-yellow/90"
            >
              {L.signIn}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
