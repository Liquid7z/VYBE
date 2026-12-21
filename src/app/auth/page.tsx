"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { GoogleG } from "@/components/party/SetSummary";

function errorMessageFromCode(code: string | null): string | null {
  switch (code) {
    case "oauth_failed":
      return "OAuth sign-in could not be completed. Please sign in with email and password.";
    case "suspended":
      return "This account has been suspended. Contact support for assistance.";
    default:
      return null;
  }
}

export default function AuthPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"password" | "register">("password");
  const [nextPath, setNextPath] = useState<string>("/");
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const n = params.get("next");
    if (n && n.startsWith("/") && !n.startsWith("//")) {
      setNextPath(n);
    }
    const errMsg = errorMessageFromCode(params.get("error"));
    if (errMsg) setError(errMsg);

    fetch("/api/auth/providers", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { google?: boolean }) => {
        setGoogleEnabled(Boolean(d.google));
      })
      .catch(() => setGoogleEnabled(false));
  }, []);

  const handleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          email: email.trim(),
          password,
          name: mode === "register" ? name.trim() : undefined,
          next: nextPath !== "/" ? nextPath : undefined,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        redirect?: string;
        error?: string;
        needsEmailConfirm?: boolean;
        message?: string;
      };
      if (!res.ok) throw new Error(json.error || "Invalid email or password");
      if (json.needsEmailConfirm) {
        setNotice(json.message || "Check your email to confirm your account, then sign in.");
        setMode("password");
        setPassword("");
        setBusy(false);
        return;
      }
      router.push(json.redirect || nextPath || "/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
      setBusy(false);
    }
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={5} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12">
        <Link href="/" className="mercury-title font-display text-2xl font-bold tracking-wide">
          VYBE
        </Link>
        <h1 className="mt-6 font-display text-4xl font-bold leading-tight text-[#f5f0e8]">
          {mode === "register" ? "Create your account" : "Sign in to the decks"}
        </h1>
        <p className="mt-2.5 text-sm text-[#a19e99]">
          Save custom party sets, replay favorites, and build intelligent playlists across sessions.
        </p>

        {googleEnabled && (
          <>
            <a
              href={`/api/auth/google?next=${encodeURIComponent(nextPath)}`}
              className="chrome-cta-primary mt-7 flex h-12 w-full items-center justify-center gap-3 rounded-full font-display text-xs font-bold uppercase tracking-wider"
            >
              <GoogleG className="h-5 w-5" />
              Continue with Google
            </a>

            <div className="my-6 flex items-center gap-4 font-mono text-[10px] uppercase tracking-widest text-[#7c7873]">
              <div className="h-px flex-1 bg-white/12" />
              <span>or continue with email</span>
              <div className="h-px flex-1 bg-white/12" />
            </div>
          </>
        )}

        <form
          onSubmit={handleForm}
          className={`chrome-panel space-y-4 rounded-3xl p-6 ${googleEnabled ? "" : "mt-7"}`}
        >
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setMode("password");
                setError(null);
              }}
              className={`flex-1 rounded-full py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
                mode === "password"
                  ? "bg-[#f5f0e8] text-[#0a0a0c]"
                  : "text-[#a19e99] hover:text-white"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
              }}
              className={`flex-1 rounded-full py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
                mode === "register"
                  ? "bg-[#f5f0e8] text-[#0a0a0c]"
                  : "text-[#a19e99] hover:text-white"
              }`}
            >
              Create Account
            </button>
          </div>

          {mode === "register" && (
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
              className="w-full rounded-full border border-white/15 bg-black/50 px-5 py-3 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            autoComplete="email"
            className="w-full rounded-full border border-white/15 bg-black/50 px-5 py-3 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={4}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            className="w-full rounded-full border border-white/15 bg-black/50 px-5 py-3 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
          />

          {notice && <p className="text-xs text-emerald-300">{notice}</p>}
          {error && <p className="text-xs text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="chrome-cta-primary h-12 w-full rounded-full font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
          >
            {busy ? "Authenticating…" : mode === "register" ? "Create Account →" : "Sign In →"}
          </button>
        </form>
      </main>
    </div>
  );
}
