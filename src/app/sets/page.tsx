"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { renameSet, REPLAY_STORAGE_KEY, signIn, signOut, useMe } from "@/lib/client/api";
import { LANGUAGES } from "@/lib/domain/catalog-meta";
import type { SavedSet } from "@/lib/domain/types";

const TIME_LABELS: Record<string, string> = {
  warmup: "Warming up",
  peak: "Peak",
  winddown: "Winding down",
  bangers: "Only bangers",
};
const CROWD_LABELS: Record<string, string> = {
  small: "4–6 people",
  medium: "10–20 people",
  large: "20+ people",
};

function SetNameEditor({
  value,
  onChange,
  onCommit,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => Promise<boolean>;
}) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [committed, setCommitted] = useState(value);

  const commit = async () => {
    if (value.trim() === committed.trim()) return;
    setStatus("saving");
    const ok = await onCommit();
    setStatus(ok ? "saved" : "failed");
    if (ok) setCommitted(value);
  };

  return (
    <div>
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value.slice(0, 60));
          setStatus("idle");
        }}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        maxLength={60}
        placeholder="Name this set, e.g. Friday Chrome Night"
        aria-label="Set name"
        className="w-full rounded-2xl border-2 border-white/20 bg-black/40 px-5 py-4 font-display text-2xl uppercase tracking-wide text-white placeholder:font-sans placeholder:text-lg placeholder:normal-case placeholder:tracking-normal placeholder:text-white/35 focus:border-[var(--color-lime)] focus:outline-none md:text-3xl"
      />
      <p className="mt-2 h-5 text-sm text-white/50">
        {status === "saving"
          ? "Saving…"
          : status === "saved"
            ? "✓ Name saved"
            : status === "failed"
              ? "Couldn't save the name."
              : ""}
      </p>
    </div>
  );
}

export default function SetsPage() {
  const me = useMe();
  const [sets, setSets] = useState<SavedSet[] | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (!me.user) return;
    fetch("/api/sets", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { sets?: SavedSet[] }) => setSets(d.sets ?? []))
      .catch(() => setSets([]));
  }, [me.user]);

  const deleteSet = async (id: string) => {
    await fetch(`/api/sets?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    setSets((prev) => prev?.filter((s) => s.id !== id) ?? null);
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={5} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col px-6 py-10 md:px-10">
        <div className="flex items-center justify-between font-display text-3xl tracking-wide">
          <Link href="/" className="mercury-title">
            VYBE
          </Link>
          <Link href="/" className="text-2xl text-slate-300 hover:text-white md:text-3xl">
            ← PLAY
          </Link>
        </div>

        <h1 className="mercury-title mt-[4vh] font-display text-[44px] uppercase leading-[0.9] md:mt-[5vh] md:text-[clamp(48px,5.5vw,84px)]">
          My sets
        </h1>

        {me.loaded ? (
          me.user ? (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-4">
                <p className="text-xl text-slate-300">{me.user.name ?? me.user.email}</p>
              </div>

              {sets === null ? null : sets.length === 0 ? (
                <p className="mt-10 text-xl text-white/55 md:text-2xl">
                  No saved sets yet. Play a set and save it when the party ends.
                </p>
              ) : (
                <ol className="mt-8 flex flex-col">
                  {[...sets]
                    .sort((a, b) => {
                      const aLiked = a.answers?.ai_prompt === "VYBE_LIKED_SONGS" || (a.name ?? "").toLowerCase() === "liked songs";
                      const bLiked = b.answers?.ai_prompt === "VYBE_LIKED_SONGS" || (b.name ?? "").toLowerCase() === "liked songs";
                      return Number(bLiked) - Number(aLiked);
                    })
                    .map((s) => {
                    const isLikedSet = s.answers?.ai_prompt === "VYBE_LIKED_SONGS" || (s.name ?? "").toLowerCase() === "liked songs";
                    const dt = new Date(s.created_at);
                    const dateStr = dt.toLocaleDateString("en-IN", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    });
                    const timeStr = dt.toLocaleTimeString("en-IN", {
                      hour: "numeric",
                      minute: "2-digit",
                    });
                    const langs = (s.answers?.languages ?? [])
                      .map((id) => LANGUAGES.find((l) => l.id === id)?.label ?? id)
                      .join(" + ");
                    const open = expandedId === s.id;
                    const meta = [
                      s.answers?.time && TIME_LABELS[s.answers.time],
                      s.answers?.crowd && CROWD_LABELS[s.answers.crowd],
                    ]
                      .filter(Boolean)
                      .join(" · ");

                    return (
                      <li key={s.id} className="border-b border-white/15 py-4">
                        <button
                          onClick={() => setExpandedId(open ? null : s.id)}
                          aria-expanded={open}
                          className="flex w-full items-center gap-4 text-left"
                        >
                          <div className="min-w-0 flex-1">
                            {s.name ? (
                              <div className="flex flex-wrap items-center gap-2 font-display text-2xl uppercase leading-tight md:text-3xl">
                                {isLikedSet && (
                                  <span className="rounded-full border border-rose-400/50 bg-rose-500/20 px-2.5 py-0.5 font-mono text-[10px] text-rose-200">
                                    ♥ LIKED
                                  </span>
                                )}
                                <span className="truncate">{s.name}</span>
                              </div>
                            ) : (
                              <div className="font-display text-2xl uppercase leading-tight md:text-3xl">
                                {dateStr}{" "}
                                <span className="text-white/45">· {timeStr}</span>
                              </div>
                            )}
                            <div className="truncate text-base text-white/60 md:text-lg">
                              {[s.name && `${dateStr}, ${timeStr}`, `${s.songs.length} songs`, langs, s.city]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-white/25 font-display text-3xl text-white/75">
                            {open ? "−" : "+"}
                          </span>
                        </button>

                        {open && (
                          <div className="mt-5">
                            {meta && <p className="text-lg text-cyan-200/80">{meta}</p>}
                            <div className="mt-4 max-w-2xl">
                              <SetNameEditor
                                value={s.name ?? ""}
                                onChange={(val) =>
                                  setSets(
                                    (prev) =>
                                      prev?.map((x) => (x.id === s.id ? { ...x, name: val } : x)) ??
                                      null,
                                  )
                                }
                                onCommit={() => renameSet(s.id, s.name ?? "")}
                              />
                            </div>
                            <ol className="mt-3 flex flex-col gap-1">
                              {s.songs.map((song, idx) => (
                                <li
                                  key={`${song.song_id}-${idx}`}
                                  className={`flex gap-3 text-lg ${
                                    song.skipped ? "text-white/35" : "text-white/85"
                                  }`}
                                >
                                  <span className="w-7 shrink-0 tabular-nums text-white/40">
                                    {idx + 1}
                                  </span>
                                  <span className="min-w-0 truncate">
                                    {song.title}{" "}
                                    <span className="text-white/45">· {song.artist}</span>
                                    {song.skipped ? " · skipped" : ""}
                                  </span>
                                </li>
                              ))}
                            </ol>
                            <div className="mt-5 flex gap-3">
                              <button
                                onClick={() => {
                                  localStorage.setItem(
                                    REPLAY_STORAGE_KEY,
                                    JSON.stringify({
                                      songs: s.songs.filter((x) => !x.skipped).map((x) => x.song_id),
                                      answers: s.answers,
                                    }),
                                  );
                                  window.location.href = "/";
                                }}
                                className="chrome-cta-primary h-14 flex-1 rounded-[20px] font-display text-2xl tracking-wide md:flex-none md:px-10"
                              >
                                PLAY AGAIN
                              </button>
                              <button
                                onClick={() => void deleteSet(s.id)}
                                className="h-14 rounded-[20px] border-2 border-white/25 px-6 font-display text-2xl text-white/65 hover:border-white hover:text-white"
                              >
                                DELETE
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}

              <button
                onClick={() => void signOut()}
                className="mt-12 self-start font-display text-2xl tracking-wide text-white/45 hover:text-white"
              >
                SIGN OUT
              </button>
            </>
          ) : (
            <div className="mt-8">
              <p className="text-xl text-slate-300/80 md:text-2xl">
                Sign in to save every set you play and launch it again anytime.
              </p>
              <button
                onClick={() => signIn(undefined, "/sets")}
                className="chrome-cta-primary mt-8 flex h-14 items-center gap-3 rounded-full px-8 font-display text-sm font-bold uppercase tracking-wider"
              >
                SIGN IN WITH EMAIL →
              </button>
            </div>
          )
        ) : null}
      </main>
    </div>
  );
}
