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

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={5} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12">
        <Link href="/" className="mercury-title font-display text-2xl font-bold tracking-wide">
          LIQUID CHROME
        </Link>
        <h1 className="mt-6 font-display text-4xl font-bold leading-tight text-[#f5f0e8]">
          Sign in to the decks
        </h1>
        <p className="mt-2.5 text-sm text-[#a19e99]">
          Save custom party sets, replay favorites, and build intelligent playlists across sessions.
        </p>

        <button
          onClick={() => void handleOneTapGuest()}
          disabled={busy}
          className="chrome-cta-primary mt-7 flex h-12 w-full items-center justify-center gap-3 rounded-full font-display text-xs font-bold uppercase tracking-wider"
        >
          <GoogleG className="h-5 w-5" />
          Continue with Google
        </button>

        <div className="my-6 flex items-center gap-4 font-mono text-[10px] uppercase tracking-widest text-[#7c7873]">
          <div className="h-px flex-1 bg-white/12" />
          <span>or continue with email</span>
          <div className="h-px flex-1 bg-white/12" />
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
            className="h-12 w-full rounded-full border border-[#c4b5fd]/55 bg-[#c4b5fd]/15 font-display text-xs font-bold uppercase tracking-wider text-[#ede9fe] transition hover:bg-[#c4b5fd]/25"
          >
            {busy ? "Authenticating…" : mode === "register" ? "Create Account →" : "Sign In →"}
          </button>
        </form>
      </main>
    </div>
  );
}
