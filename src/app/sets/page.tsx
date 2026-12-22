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

interface HistoryItem {
  id: string;
  song_id: string;
  title: string;
  artist: string;
  action: string;
  source: string;
  played_at: string;
}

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
  const [profileTab, setProfileTab] = useState<"sets" | "history">("sets");
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<"playback" | "song_mismatch" | "login" | "ui_bug" | "other">("playback");
  const [reportMessage, setReportMessage] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [reportErr, setReportErr] = useState<string | null>(null);

  const submitBugReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reportBusy || reportMessage.trim().length < 5) return;
    setReportBusy(true);
    setReportErr(null);
    setReportNotice(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          category: reportCategory,
          message: reportMessage.trim(),
          page_url: typeof window !== "undefined" ? window.location.href : null,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error || "Could not send report");
      setReportNotice("Thanks! Your report was sent to the developer.");
      setReportMessage("");
      setTimeout(() => {
        setReportOpen(false);
        setReportNotice(null);
      }, 1600);
    } catch (err) {
      setReportErr(err instanceof Error ? err.message : "Failed to submit report");
    } finally {
      setReportBusy(false);
    }
  };
  const [historyData, setHistoryData] = useState<{
    subscription: "pro" | "free";
    requiresSubscription: boolean;
    totalCount: number;
    history: HistoryItem[];
  } | null>(null);

  useEffect(() => {
    if (!me.user) return;
    fetch("/api/sets", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { sets?: SavedSet[] }) => setSets(d.sets ?? []))
      .catch(() => setSets([]));

    fetch("/api/history", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { subscription?: "pro" | "free"; requiresSubscription?: boolean; totalCount?: number; history?: HistoryItem[] }) => {
        if (d.subscription) {
          setHistoryData({
            subscription: d.subscription,
            requiresSubscription: Boolean(d.requiresSubscription),
            totalCount: d.totalCount ?? 0,
            history: d.history ?? [],
          });
        }
      })
      .catch(() => {});
  }, [me.user]);

  const deleteSet = async (id: string) => {
    await fetch(`/api/sets?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    setSets((prev) => prev?.filter((s) => s.id !== id) ?? null);
  };

  const likedSet = sets?.find(
    (s) => s.answers?.ai_prompt === "VYBE_LIKED_SONGS" || (s.name ?? "").toLowerCase() === "liked songs",
  );
  const isPro = historyData?.subscription === "pro" || me.user?.role === "admin";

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
          Profile &amp; Sets
        </h1>

        {me.loaded ? (
          me.user ? (
            <>
              {/* Profile Overview Card */}
              <div className="chrome-panel mt-6 flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 font-display text-xl font-bold text-[#ede9fe]">
                    {(me.user.name ?? me.user.email).slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-lg font-bold text-[#f5f0e8]">
                        {me.user.name ?? me.user.email}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${
                          isPro
                            ? "border border-[#c4b5fd]/55 bg-[#c4b5fd]/20 text-[#ede9fe]"
                            : "border border-white/20 bg-white/10 text-[#a19e99]"
                        }`}
                      >
                        {isPro ? "✦ PRO PLAN" : "FREE PLAN"}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-[#a19e99]">
                      {me.user.email} · {likedSet?.songs.length ?? 0} liked · {sets?.length ?? 0} saved sets
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReportErr(null);
                      setReportNotice(null);
                      setReportOpen(true);
                    }}
                    className="rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 font-mono text-xs font-medium text-amber-200 transition hover:border-amber-300 hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    ⚠ Report Error
                  </button>
                  <button
                    onClick={() => void signOut()}
                    className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-xs uppercase text-[#a19e99] transition hover:border-white/50 hover:text-white"
                  >
                    Sign Out
                  </button>
                </div>
              </div>

              {/* Tabs */}
              <div className="mt-6 inline-flex w-fit gap-1 rounded-full border border-[#f5f0e8]/12 bg-[#121116]/80 p-1.5 backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => setProfileTab("sets")}
                  className={`rounded-full px-5 py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
                    profileTab === "sets" ? "chrome-cta-primary" : "text-[#a19e99] hover:text-white"
                  }`}
                >
                  My Sets &amp; Liked
                </button>
                <button
                  type="button"
                  onClick={() => setProfileTab("history")}
                  className={`rounded-full px-5 py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
                    profileTab === "history" ? "chrome-cta-primary" : "text-[#a19e99] hover:text-white"
                  }`}
                >
                  Music History {!isPro ? "🔒 PRO" : ""}
                </button>
              </div>

              {/* TAB 1: My Sets & Liked Songs */}
              {profileTab === "sets" && (
                sets === null ? null : sets.length === 0 ? (
                  <p className="mt-10 text-xl text-white/55 md:text-2xl">
                    No saved sets or liked songs yet. Tap ♡ on any playing track or save a set when the party ends.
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
                                {!isLikedSet && (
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
                                )}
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
                )
              )}

              {/* TAB 2: Music History (Subscription Required) */}
              {profileTab === "history" && (
                <section className="mt-8">
                  {!historyData ? (
                    <p className="text-sm text-[#a19e99]">Loading listening history…</p>
                  ) : historyData.requiresSubscription ? (
                    <div className="chrome-panel mx-auto max-w-xl rounded-3xl border border-[#c4b5fd]/35 p-8 text-center">
                      <span className="inline-block rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-[#ede9fe]">
                        ✦ VYBE Pro Feature
                      </span>
                      <h2 className="mercury-title mt-4 font-display text-3xl font-bold">
                        Unlock Full Music History
                      </h2>
                      <p className="mt-2.5 text-sm text-[#a19e99]">
                        Viewing your complete chronological listening history, skipped vs. full plays,
                        and 1-click track replay requires an active <strong className="text-[#f5f0e8]">VYBE Pro</strong> subscription.
                      </p>
                      {historyData.totalCount > 0 && (
                        <p className="mt-3 font-mono text-xs text-[#c4b5fd]">
                          {historyData.totalCount} tracks recorded and waiting in your history
                        </p>
                      )}
                      <div className="mt-6 flex flex-wrap justify-center gap-3">
                        <Link
                          href="/contact"
                          className="chrome-cta-primary rounded-full px-7 py-3 font-display text-xs font-bold uppercase tracking-wider"
                        >
                          Request Pro Access →
                        </Link>
                        <button
                          type="button"
                          onClick={() => setProfileTab("sets")}
                          className="rounded-full border border-white/20 px-6 py-3 font-mono text-xs text-[#d6d0c7] hover:text-white"
                        >
                          Back to Liked Songs
                        </button>
                      </div>
                    </div>
                  ) : historyData.history.length === 0 ? (
                    <p className="text-lg text-[#a19e99]">
                      No music history recorded yet. Play a set or Discover radio to start logging tracks.
                    </p>
                  ) : (
                    <div className="chrome-panel overflow-hidden rounded-3xl">
                      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3 font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                        <span>Recent Listening History ({historyData.history.length})</span>
                        <span className="text-[#c4b5fd]">Pro Unlocked</span>
                      </div>
                      <ol className="divide-y divide-white/[0.06]">
                        {historyData.history.map((item) => (
                          <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-white/[0.03]">
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                                {item.title}
                              </div>
                              <div className="truncate text-xs text-[#a19e99]">
                                {item.artist} · {item.source}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5">
                              <span
                                className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                                  item.action === "skip"
                                    ? "bg-white/10 text-[#a19e99]"
                                    : item.action === "playfull"
                                      ? "bg-[#c4b5fd]/20 text-[#ede9fe]"
                                      : "bg-emerald-400/15 text-emerald-300"
                                }`}
                              >
                                {item.action}
                              </span>
                              <span className="hidden font-mono text-[10px] text-[#7c7873] sm:inline">
                                {new Date(item.played_at).toLocaleDateString()}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  localStorage.setItem(
                                    REPLAY_STORAGE_KEY,
                                    JSON.stringify({ songs: [item.song_id] }),
                                  );
                                  window.location.href = "/";
                                }}
                                className="rounded-full border border-[#c4b5fd]/40 px-3 py-1 font-mono text-[10px] text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                              >
                                ▶ Play
                              </button>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </section>
              )}
            </>
          ) : (
            <div className="mt-8">
              <p className="text-xl text-slate-300/80 md:text-2xl">
                Sign in to save liked songs, replay sets, and view your profile.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  onClick={() => signIn(undefined, "/sets")}
                  className="chrome-cta-primary flex h-14 items-center gap-3 rounded-full px-8 font-display text-sm font-bold uppercase tracking-wider"
                >
                  SIGN IN →
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportErr(null);
                    setReportNotice(null);
                    setReportOpen(true);
                  }}
                  className="flex h-14 items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-6 font-mono text-xs font-medium text-amber-200 transition hover:bg-amber-400/20"
                >
                  ⚠ Report Error to Dev
                </button>
              </div>
            </div>
          )
        ) : null}
      </main>

      {reportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-dev-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
          onClick={() => setReportOpen(false)}
        >
          <div
            className="chrome-panel relative w-full max-w-md rounded-3xl border border-amber-400/35 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setReportOpen(false)}
              aria-label="Close report dialog"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/5 text-sm text-[#a19e99] hover:text-white"
            >
              ✕
            </button>
            <span className="inline-block rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-200">
              Developer Support
            </span>
            <h2 id="report-dev-title" className="mt-2 font-display text-2xl font-bold text-[#f5f0e8]">
              Report an Error or Bug
            </h2>
            <p className="mt-1 text-xs text-[#a19e99]">
              Spot a malfunction, wrong song mood, or playback issue? Send it straight to the dev console.
            </p>

            <form onSubmit={submitBugReport} className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "playback", label: "Playback" },
                    { id: "song_mismatch", label: "Wrong Song/Mood" },
                    { id: "login", label: "Login" },
                    { id: "ui_bug", label: "UI Glitch" },
                    { id: "other", label: "Other" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={reportCategory === c.id}
                    onClick={() => setReportCategory(c.id)}
                    className={`rounded-full border px-3 py-1 font-mono text-[10px] transition ${
                      reportCategory === c.id
                        ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                        : "border-white/15 text-[#a19e99] hover:text-white"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <textarea
                required
                minLength={5}
                maxLength={1200}
                rows={4}
                value={reportMessage}
                onChange={(e) => setReportMessage(e.target.value)}
                placeholder="Describe what happened (e.g., song stopped playing, wrong BPM song showed up, button didn't respond)…"
                className="w-full rounded-2xl border border-white/15 bg-black/50 p-3.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
              />

              {reportErr && <p className="text-xs text-rose-400">{reportErr}</p>}
              {reportNotice && <p className="text-xs text-emerald-300">{reportNotice}</p>}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="rounded-full border border-white/15 px-4 py-2 font-mono text-xs text-[#a19e99] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reportBusy || reportMessage.trim().length < 5}
                  className="chrome-cta-primary rounded-full px-6 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-40"
                >
                  {reportBusy ? "Sending…" : "Send Report"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
