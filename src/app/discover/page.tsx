"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { REPLAY_STORAGE_KEY } from "@/lib/client/api";
import {
  getLastDiscoverBatchIds,
  getLastPlayedSongId,
  getRecentPlayHistory,
  getRecentlyPlayedIds,
  getRecentlySkippedIds,
  recordLastDiscoverBatch,
  sessionId,
} from "@/lib/client/telemetry";
import { fmtTime } from "@/lib/domain/catalog-meta";
import type { SongCue } from "@/lib/domain/types";
import { MOOD_SELECTOR_OPTIONS, type ListeningContext } from "@/lib/music/audio-profile";

interface DiscoverMeta {
  context?: string;
  context_label?: string;
  hindi_ratio?: number;
  avg_bpm_step?: number;
  avg_energy_step?: number;
}

export default function DiscoverPage() {
  const [context, setContext] = useState<ListeningContext>("auto");
  const [mood, setMood] = useState<string>("all");
  const [cues, setCues] = useState<SongCue[]>([]);
  const [meta, setMeta] = useState<DiscoverMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const loadMix = useCallback(async (nextCtx: ListeningContext, nextMood: string, fresh = true) => {
    setLoading(true);
    setErr(null);
    try {
      const exclude = fresh
        ? [...new Set([...getRecentlyPlayedIds(), ...getLastDiscoverBatchIds()])].slice(0, 140)
        : getRecentlyPlayedIds().slice(0, 120);
      const res = await fetch("/api/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          count: 20,
          fresh,
          context: nextCtx,
          mood: nextMood !== "all" ? nextMood : undefined,
          nonce: Date.now() ^ Math.floor(Math.random() * 0x7fffffff),
          session: sessionId(),
          seedId: getLastPlayedSongId(),
          exclude,
          skipped: getRecentlySkippedIds().slice(0, 100),
          recentPlayed: getRecentPlayHistory(),
        }),
      });
      const data = (await res.json()) as { cues?: SongCue[]; mix_meta?: DiscoverMeta; error?: string };
      if (!res.ok) throw new Error(data.error || "Could not load Discover mix");
      const list = data.cues ?? [];
      setCues(list);
      setMeta(data.mix_meta ?? null);
      if (list.length) recordLastDiscoverBatch(list.map((c) => c.song_id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load Discover mix");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let savedCtx: ListeningContext = "auto";
    try {
      const raw = localStorage.getItem("vybe.context") as ListeningContext | null;
      if (raw === "riders" || raw === "room" || raw === "party" || raw === "auto") savedCtx = raw;
    } catch {
      // ignore
    }
    setContext(savedCtx);
    void loadMix(savedCtx, "all", true);
  }, [loadMix]);

  const toggleContext = (id: Exclude<ListeningContext, "auto">) => {
    const next: ListeningContext = context === id ? "auto" : id;
    setContext(next);
    try {
      localStorage.setItem("vybe.context", next);
    } catch {
      // ignore
    }
    void loadMix(next, mood, true);
  };

  const selectMood = (id: string) => {
    const next = mood === id && id !== "all" ? "all" : id;
    setMood(next);
    void loadMix(context, next, true);
  };

  const playFromList = (startIdx = 0) => {
    if (!cues.length) return;
    const ordered = [...cues.slice(startIdx), ...cues.slice(0, startIdx)];
    const moodLabel = MOOD_SELECTOR_OPTIONS.find((m) => m.id === mood)?.label;
    localStorage.setItem(
      REPLAY_STORAGE_KEY,
      JSON.stringify({
        cues: ordered,
        answers: {
          languages: ["hindi", "punjabi", "english"],
          subtypes: [],
          time: "peak",
          crowd: "medium",
          ai_prompt: mood !== "all" && moodLabel ? `Discover · ${moodLabel}` : `Discover · ${meta?.context_label ?? "Radio"}`,
        },
        note: `∞ Discover · ${ordered.length} verified official tracks`,
      }),
    );
    window.location.href = "/";
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={mood === "party" || mood === "gangsta" ? 8 : 5} accentHex="#c4b5fd" subtle />

      <main className="relative z-10 mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-16 pt-4 sm:px-6">
        {/* Top Floating Capsule Navbar */}
        <header className="studio-nav flex h-13 items-center justify-between gap-2 rounded-full px-3.5 sm:h-14 sm:px-5">
          <Link href="/" className="flex shrink-0 items-center gap-2">
            <BrandMark className="h-7 w-7 rounded-full" />
            <span className="mercury-title font-display text-sm font-bold tracking-[0.05em] sm:text-base">
              VYBE
            </span>
          </Link>

          <nav className="flex items-center gap-1 text-xs">
            <span className="rounded-full bg-[#c4b5fd]/20 px-3 py-1 font-semibold text-[#ede9fe]">
              ∞ Discover
            </span>
            <Link href="/ai" className="rounded-full px-2.5 py-1 text-[#a19e99] hover:text-white">
              AI
            </Link>
            <Link href="/playlists" className="rounded-full px-2.5 py-1 text-[#a19e99] hover:text-white">
              Playlists
            </Link>
          </nav>

          <Link
            href="/"
            className="hidden rounded-full border border-white/15 px-3 py-1 font-mono text-[11px] text-[#d6d0c7] hover:text-white sm:inline-block"
          >
            ← Home
          </Link>
        </header>

        {/* Hero Heading */}
        <section className="mt-7 flex flex-col gap-4 sm:mt-9 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#ddd6fe]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
              Official Hooks · Smart Mix
            </span>
            <h1 className="mercury-title mt-3 font-display text-4xl font-bold leading-none sm:text-5xl">
              Discover Radio
            </h1>
            <p className="mt-2 max-w-xl text-xs text-[#a19e99] sm:text-sm">
              Every song drops straight into its best hook, matched to your exact mode &amp; mood with zero random fillers.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void loadMix(context, mood, true)}
              disabled={loading}
              className="rounded-full border border-white/15 bg-black/40 px-4 py-2.5 font-mono text-xs text-[#f5f0e8] transition hover:border-[#c4b5fd]/60 disabled:opacity-50"
            >
              ↻ Refresh
            </button>
            <button
              type="button"
              onClick={() => playFromList(0)}
              disabled={loading || !cues.length}
              className="chrome-cta-primary rounded-full px-6 py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-40"
            >
              ▶ Play Mix
            </button>
          </div>
        </section>

        {/* Mode Toggle Bar (3 equal columns on mobile) */}
        <section className="mt-6 grid grid-cols-3 gap-2 sm:flex sm:w-fit">
          {(
            [
              { id: "riders", label: "🏍 Riders" },
              { id: "room", label: "🛏 Room" },
              { id: "party", label: "🎉 Party" },
            ] as const
          ).map((item) => {
            const active = context === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => toggleContext(item.id)}
                className={`flex items-center justify-center gap-1.5 rounded-full border px-3 py-2 font-mono text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c4b5fd] active:scale-[0.97] ${
                  active
                    ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c] shadow-[0_0_18px_rgba(196,181,253,0.35)]"
                    : "border-white/12 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/50 hover:text-white"
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </section>

        {/* Mood Selector Pills (horizontal scroll on phones, clean wrap on desktop) */}
        <section className="no-scrollbar mt-4 flex flex-nowrap gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
          {MOOD_SELECTOR_OPTIONS.map((m) => {
            const active = mood === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectMood(m.id)}
                className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 font-mono text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c4b5fd] active:scale-[0.97] ${
                  active
                    ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                    : "border-white/12 bg-black/30 text-[#a19e99] hover:border-[#c4b5fd]/50 hover:text-white"
                }`}
              >
                {m.emoji} {m.label}
              </button>
            );
          })}
        </section>

        {/* Mix Stats Line */}
        {meta && !loading && (
          <div className="mt-5 flex flex-wrap items-center gap-3 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
            <span>{cues.length} Tracks</span>
            {meta.avg_bpm_step !== undefined && <span>· Avg BPM step {meta.avg_bpm_step}</span>}
            {meta.hindi_ratio !== undefined && <span>· {Math.round(meta.hindi_ratio * 100)}% Hindi</span>}
            <span>· Official Only</span>
          </div>
        )}

        {/* Queue Grid */}
        {err ? (
          <div className="chrome-panel mt-6 rounded-3xl p-6 text-center text-sm text-rose-300">
            {err}
          </div>
        ) : loading ? (
          <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-[72px] animate-pulse rounded-2xl border border-white/10 bg-white/[0.04]" />
            ))}
          </div>
        ) : (
          <ol className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {cues.map((cue, idx) => (
              <li key={cue.song_id}>
                <button
                  type="button"
                  onClick={() => playFromList(idx)}
                  className="chrome-panel flex w-full items-center gap-3 rounded-2xl p-3 text-left transition hover:border-[#c4b5fd]/50 active:scale-[0.99]"
                >
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-black/50">
                    {cue.artwork_url ? (
                      <img src={cue.artwork_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-xs text-[#c4b5fd]">
                        ♪
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                      {cue.title}
                    </div>
                    <div className="truncate text-xs text-[#a19e99]">{cue.artist}</div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[9px] text-[#c4b5fd]">
                      <span>HOOK {fmtTime(cue.entry_sec)}–{fmtTime(cue.exit_sec ?? cue.duration_sec)}</span>
                      {cue.dj_note && <span className="truncate text-[#7c7873]">· {cue.dj_note}</span>}
                    </div>
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/10 text-xs text-[#ede9fe]">
                    ▶
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </main>
    </div>
  );
}
