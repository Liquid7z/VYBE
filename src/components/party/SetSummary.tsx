"use client";

import Link from "next/link";
import { useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import type { SavedSongEntry } from "@/lib/domain/types";

interface SetSummaryProps {
  songs: SavedSongEntry[];
  signInEnabled: boolean;
  signedIn: boolean;
  saved: "saving" | "saved" | "failed" | null;
  name: string;
  onName: (v: string) => void;
  onSave: () => void;
  onNewSet: () => void;
  tune?: { waiting: number; dj: boolean };
}

export function GoogleG({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.2 5.5-4.7 7.2l7.6 5.9c4.4-4.1 6.9-10.1 6.9-17.6z"
      />
      <path
        fill="#FBBC05"
        d="M10.5 28.6A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.6l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6.1z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.2 1.5-5 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

export function SetSummary({
  songs,
  signInEnabled,
  signedIn,
  saved,
  name,
  onName,
  onSave,
  onNewSet,
  tune,
}: SetSummaryProps) {
  const [phase, setPhase] = useState<"ask" | "name">("ask");
  const playedCount = songs.filter((s) => !s.skipped).length;
  const skippedCount = songs.length - playedCount;

  const footerActions = !signInEnabled ? (
    <button
      onClick={onNewSet}
      className="chrome-cta-primary h-12 flex-1 rounded-xl font-display text-sm font-semibold uppercase tracking-[0.06em]"
    >
      NEW SET
    </button>
  ) : saved === "saved" ? (
    <div className="flex w-full flex-col gap-3 sm:flex-row">
      <div className="flex h-12 flex-1 items-center justify-center rounded-xl border border-sky-400/40 bg-sky-400/10 font-mono text-xs font-medium uppercase tracking-wider text-sky-200">
        ✓ Saved to My Sets
      </div>
      <button
        onClick={onNewSet}
        className="chrome-cta-primary h-12 flex-1 rounded-xl font-display text-sm font-semibold uppercase tracking-[0.06em]"
      >
        NEW SET
      </button>
    </div>
  ) : phase === "ask" ? (
    <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-display text-base font-semibold text-white">Save this set?</p>
        {!signedIn && (
          <p className="text-xs text-slate-400">
            Sign in to save sets and replay them anytime.
          </p>
        )}
      </div>
      <div className="flex gap-2.5 sm:min-w-[260px]">
        <button
          onClick={() => setPhase("name")}
          className="chrome-cta-primary h-11 flex-1 rounded-xl font-display text-xs font-semibold uppercase tracking-wider"
        >
          YES
        </button>
        <button
          onClick={onNewSet}
          className="h-11 flex-1 rounded-xl border border-white/15 bg-white/[0.04] font-display text-xs font-semibold uppercase tracking-wider text-slate-200 transition hover:border-white/35"
        >
          NO
        </button>
      </div>
    </div>
  ) : (
    <form
      className="flex w-full flex-col gap-2.5 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (saved !== "saving") onSave();
      }}
    >
      <input
        value={name}
        onChange={(e) => onName(e.target.value.slice(0, 60))}
        autoFocus
        maxLength={60}
        placeholder="Name this set (optional), e.g. Friday Chrome Loft"
        aria-label="Set name"
        className="h-11 flex-1 rounded-xl border border-white/15 bg-black/45 px-4 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/70 focus:outline-none"
      />
      <div className="flex gap-2.5">
        <button
          type="submit"
          disabled={saved === "saving"}
          className="chrome-cta-primary flex h-11 items-center justify-center gap-2 rounded-xl px-5 font-display text-xs font-semibold uppercase tracking-wider disabled:opacity-60"
        >
          {!signedIn && <GoogleG className="h-4 w-4" />}
          {saved === "saving"
            ? "SAVING…"
            : saved === "failed"
              ? "TRY AGAIN"
              : signedIn
                ? "SAVE"
                : "SAVE & SIGN IN"}
        </button>
        <button
          type="button"
          onClick={onNewSet}
          className="h-11 rounded-xl border border-white/15 bg-white/[0.04] px-4 font-display text-xs font-semibold uppercase tracking-wider text-slate-300 hover:border-white/35"
        >
          DON&apos;T SAVE
        </button>
      </div>
      {saved === "failed" && (
        <p className="text-xs text-rose-400 sm:self-center">Couldn&apos;t save just now.</p>
      )}
    </form>
  );

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-36 pt-5 sm:px-6 lg:px-8">
      <header className="studio-nav flex h-16 items-center justify-between rounded-2xl px-5">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7" />
          <span className="mercury-title font-display text-base font-bold tracking-[0.06em]">
            LIQUID CHROME
          </span>
        </div>
        <span className="rounded-md bg-white/[0.06] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-300">
          Session Complete
        </span>
      </header>

      <div className="mt-7 grid gap-6 md:grid-cols-[1fr_320px] md:items-end">
        <div>
          <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-sky-300/80">
            Session Recap
          </span>
          <h1 className="mercury-title mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">
            That was the set
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {songs.length} song{songs.length === 1 ? "" : "s"}
            {skippedCount > 0 ? ` · ${skippedCount} skipped` : ""}
          </p>
        </div>

        {tune && tune.waiting > 0 && (
          <Link
            href="/tune"
            className={`chrome-panel group block rounded-2xl border p-4 transition ${
              tune.dj ? "border-sky-400/50" : "border-white/12 hover:border-sky-400/35"
            }`}
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-sky-300">
              {tune.dj ? "FOR DJS · 2 MINUTES" : "GOT 2 MINUTES?"}
            </p>
            <p className="mt-1 font-display text-lg font-semibold text-white">
              {tune.dj ? "Your ear can tune the engine" : "Help pick the best part"}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {tune.waiting} tracks where the agent wants consensus on start/end hooks.
            </p>
            <span className="mt-2.5 inline-block font-mono text-xs text-sky-300 group-hover:underline">
              HELP TUNE SONGS →
            </span>
          </Link>
        )}
      </div>

      <div className="chrome-panel mt-7 overflow-hidden rounded-2xl">
        <ol className="divide-y divide-white/[0.06]">
          {songs.map((s, idx) => (
            <li
              key={`${s.song_id}-${idx}`}
              className={`flex items-center gap-4 px-4 py-3 ${s.skipped ? "opacity-45" : ""}`}
            >
              <span className="w-6 shrink-0 font-mono text-xs text-slate-500 tabular-nums">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-sm font-semibold text-white sm:text-base">
                  {s.title}
                </div>
                <div className="truncate text-xs text-slate-400">
                  {s.artist}
                  {s.skipped ? " · skipped" : ""}
                </div>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] uppercase ${
                  s.skipped
                    ? "bg-white/[0.05] text-slate-400"
                    : "bg-sky-400/12 text-sky-300"
                }`}
              >
                {s.skipped ? "Skipped" : "Played"}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[#06080c] via-[#06080c]/90 to-transparent px-4 pb-5 pt-10 sm:px-6 lg:px-8">
        <div className="chrome-panel pointer-events-auto mx-auto flex max-w-5xl items-center rounded-2xl px-5 py-4">
          {footerActions}
        </div>
      </div>
    </main>
  );
}
