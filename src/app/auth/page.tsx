"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { GoogleG } from "@/components/party/SetSummary";

export default function AuthPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"password" | "register">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOneTapGuest = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "guest-google", email: "host@liquidchrome.party", name: "Chrome Host" }),
      });
      const json = (await res.json()) as { ok?: boolean; redirect?: string; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to sign in");
      router.push(json.redirect || "/?signedin=1&welcome=1");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setBusy(false);
    }
  };

  const handleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, email, password, name }),
      });
      const json = (await res.json()) as { ok?: boolean; redirect?: string; error?: string };
      if (!res.ok) throw new Error(json.error || "Invalid credentials");
      router.push(json.redirect || "/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
      setBusy(false);
    }
  };

  const fillAdminDemo = () => {
    setMode("password");
    setEmail("admin@liquidchrome.party");
    setPassword("liquid-chrome-admin");
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={5} accentHex="#00f0ff" subtle />
      <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-6 py-12">
        <Link href="/" className="mercury-title font-display text-3xl tracking-wide">
          LIQUID CHROME
        </Link>
        <h1 className="mt-6 font-display text-5xl uppercase leading-[0.9]">
          Sign in to the decks
        </h1>
        <p className="mt-3 text-base text-slate-300/80">
          Save custom party sets, manage smart playlists, or access the Admin Console.
        </p>

        <button
          onClick={() => void handleOneTapGuest()}
          disabled={busy}
          className="chrome-cta-primary mt-7 flex h-16 w-full items-center justify-center gap-3 rounded-2xl font-display text-2xl tracking-wide"
        >
          <GoogleG className="h-7 w-7" />
          CONTINUE WITH GOOGLE / HOST ACCESS
        </button>

        <div className="my-6 flex items-center gap-4 text-xs uppercase tracking-widest text-slate-500">
          <div className="h-px flex-1 bg-white/15" />
          <span>or email &amp; admin access</span>
          <div className="h-px flex-1 bg-white/15" />
        </div>

        <form onSubmit={handleForm} className="chrome-panel space-y-4 rounded-3xl p-6">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("password")}
              className={`flex-1 rounded-xl py-2 font-display text-lg uppercase ${
                mode === "password" ? "bg-white/15 text-white" : "text-slate-400"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode("register")}
              className={`flex-1 rounded-xl py-2 font-display text-lg uppercase ${
                mode === "register" ? "bg-white/15 text-white" : "text-slate-400"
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
              className="w-full rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="w-full rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
          />
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
          />

          {error && <p className="text-sm text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl border-2 border-cyan-400/70 bg-cyan-400/15 py-3 font-display text-2xl tracking-wide text-cyan-100 hover:bg-cyan-400/25"
          >
            {busy ? "AUTHENTICATING…" : mode === "register" ? "REGISTER →" : "SIGN IN →"}
          </button>

          <button
            type="button"
            onClick={fillAdminDemo}
            className="w-full text-center font-mono text-xs text-slate-400 underline hover:text-cyan-300"
          >
            Use Bootstrap Admin Credentials (admin@liquidchrome.party)
          </button>
        </form>
      </main>
    </div>
  );
}
