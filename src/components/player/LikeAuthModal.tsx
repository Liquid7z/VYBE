"use client";

import { useEffect, useState } from "react";
import type { SongCue, UserProfile } from "@/lib/domain/types";

interface LikeAuthModalProps {
  song: SongCue | null;
  onClose: () => void;
  onSuccess: (user: UserProfile | null, song: SongCue) => void;
}

export function LikeAuthModal({ song, onClose, onSuccess }: LikeAuthModalProps) {
  const [mode, setMode] = useState<"password" | "register">("password");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!song) return;
    setError(null);
    setNotice(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [song, onClose]);

  if (!song) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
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
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        user?: UserProfile;
        error?: string;
        needsEmailConfirm?: boolean;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || "Invalid email or password");
      }
      if (json.needsEmailConfirm) {
        setNotice(json.message || "Check your email to confirm your account, then sign in.");
        setMode("password");
        setPassword("");
        setBusy(false);
        return;
      }
      const targetSong = song;
      setBusy(false);
      onSuccess(json.user ?? null, targetSong);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="like-auth-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="chrome-panel relative w-full max-w-md rounded-3xl border border-[#c4b5fd]/30 p-5 shadow-[0_28px_90px_rgba(0,0,0,0.8)] sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sign in popup"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] text-sm text-[#a19e99] transition hover:border-white/35 hover:text-white"
        >
          ✕
        </button>

        <div className="pr-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#ddd6fe]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
            Playing in background
          </div>

          <h2
            id="like-auth-title"
            className="mt-3 font-display text-2xl font-bold leading-tight text-[#f5f0e8]"
          >
            Save to Liked Songs
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#a19e99]">
            Sign in without leaving the player — your music keeps playing uninterrupted.
          </p>
        </div>

        {/* Song preview strip */}
        <div className="mt-4 flex items-center gap-3 rounded-2xl border border-[#f5f0e8]/10 bg-black/35 p-2.5">
          {song.artwork_url ? (
            <img
              src={song.artwork_url}
              alt=""
              className="h-10 w-10 shrink-0 rounded-xl object-cover"
            />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#c4b5fd]/20 text-sm text-[#ede9fe]">
              ♥
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
              {song.title}
            </div>
            <div className="truncate text-xs text-[#a19e99]">{song.artist}</div>
          </div>
          <span className="shrink-0 pr-1 text-base text-rose-300" aria-hidden="true">
            ♡
          </span>
        </div>

        {/* Mode toggle */}
        <div className="mt-4 flex gap-1.5 rounded-full border border-[#f5f0e8]/10 bg-black/40 p-1">
          <button
            type="button"
            onClick={() => {
              setMode("password");
              setError(null);
            }}
            className={`flex-1 rounded-full py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
              mode === "password"
                ? "bg-[#c4b5fd] text-[#0a0a0c]"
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
                ? "bg-[#c4b5fd] text-[#0a0a0c]"
                : "text-[#a19e99] hover:text-white"
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "register" && (
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
              className="w-full rounded-full border border-white/15 bg-black/50 px-4 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
            />
          )}
          <input
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            autoComplete="email"
            className="w-full rounded-full border border-white/15 bg-black/50 px-4 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={4}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            className="w-full rounded-full border border-white/15 bg-black/50 px-4 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
          />

          {notice && <p className="text-xs text-emerald-300">{notice}</p>}
          {error && <p className="text-xs text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-full bg-[#c4b5fd] font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] shadow-[0_0_24px_rgba(196,181,253,0.28)] transition hover:bg-[#ddd6fe] active:scale-[0.985] disabled:opacity-50"
          >
            {busy
              ? "Saving…"
              : mode === "register"
                ? "Create Account & Save ♥"
                : "Sign In & Save ♥"}
          </button>
        </form>
      </div>
    </div>
  );
}
