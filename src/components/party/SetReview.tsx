"use client";

import { useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import { isIOS, sessionId } from "@/lib/client/telemetry";
import { fmtTime, playedSeconds } from "@/lib/domain/catalog-meta";
import type { SetBuildResponse, SongCue } from "@/lib/domain/types";

interface SetReviewProps {
  result: SetBuildResponse & { fillersSet: Set<string> };
  ready: boolean;
  onApprove: (cues: SongCue[]) => void;
  onBack: () => void;
  onHome: () => void;
}

function EnergyMeter({ value }: { value: number }) {
  return (
    <div
      className="hidden shrink-0 items-end gap-[3px] md:flex"
      aria-label={`Energy ${value} of 10`}
      title={`Energy ${value}/10`}
    >
      {Array.from({ length: 10 }, (_, idx) => (
        <div
          key={idx}
          className={`w-[3px] rounded-full ${
            idx < value ? "bg-[var(--color-lime)]" : "bg-white/12"
          }`}
          style={{ height: 5 + idx * 1.8 }}
        />
      ))}
    </div>
  );
}

function RequestInlineButton() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  const submit = async () => {
    if (text.trim().length < 2) return;
    setStatus("sending");
    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, session: sessionId() }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean };
      if (res.ok && json.ok) {
        setStatus("sent");
        setText("");
      } else {
        setStatus("error");
      }
    } catch {
      setStatus("error");
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="shrink-0 whitespace-nowrap rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-sky-200 transition hover:border-sky-400/50 hover:bg-sky-400/10"
      >
        ＋ Missing a song? Request it
      </button>
    );
  }

  return (
    <div className="chrome-panel mt-4 flex w-full flex-col gap-2.5 rounded-2xl p-4">
      {status === "sent" ? (
        <p className="text-sm text-sky-300">Got it! Added to our live DJ request queue.</p>
      ) : (
        <>
          <label htmlFor="lc-request" className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
            Request a track (title + artist)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="lc-request"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void submit()}
              maxLength={200}
              placeholder="e.g. Tauba Tauba, Karan Aujla"
              className="h-11 flex-1 rounded-xl border border-white/15 bg-black/45 px-4 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/70 focus:outline-none"
            />
            <button
              onClick={() => void submit()}
              disabled={status === "sending" || text.trim().length < 2}
              className="chrome-cta-primary h-11 rounded-xl px-6 font-display text-sm font-semibold tracking-wide disabled:opacity-40"
            >
              {status === "sending" ? "…" : "SEND"}
            </button>
          </div>
          {status === "error" && (
            <p className="text-xs text-rose-400">Couldn&apos;t send that. Try again in a moment.</p>
          )}
        </>
      )}
    </div>
  );
}

export function SetReview({ result, ready, onApprove, onBack, onHome }: SetReviewProps) {
  const [cues, setCues] = useState<SongCue[]>(result.cues);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const totalSec = cues.reduce((sum, c) => sum + playedSeconds(c), 0);
  const avgEnergy = cues.length
    ? (cues.reduce((sum, c) => sum + c.energy, 0) / cues.length).toFixed(1)
    : "0.0";
  const ios = typeof window !== "undefined" && isIOS();

  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-28 pt-5 sm:px-6 lg:px-8">
      {/* Studio Top Bar */}
      <header className="studio-nav flex h-16 items-center justify-between gap-4 rounded-2xl px-4 sm:px-5">
        <button
          onClick={onHome}
          aria-label="LIQUID CHROME home"
          className="flex items-center gap-2.5"
        >
          <BrandMark className="h-7 w-7" />
          <span className="mercury-title font-display text-base font-bold tracking-[0.06em] sm:text-lg">
            LIQUID CHROME
          </span>
        </button>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onBack}
            className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-1.5 font-mono text-xs text-slate-300 transition hover:border-white/30 hover:text-white"
          >
            ← <span className="hidden sm:inline">CHANGE ANSWERS</span>
            <span className="sm:hidden">BACK</span>
          </button>
          <ExitButton onExit={onHome} />
        </div>
      </header>

      {/* Cue Sheet Header & Stats */}
      <section className="mt-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-sky-300/80">
            Pre-Flight Cue Sheet
          </span>
          <h1 className="mercury-title mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">
            Tonight&apos;s set
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {result.more
              ? `First ${cues.length} tracks staged · auto-extends seamlessly`
              : `${cues.length} tracks curated`}
            {ios ? " · iOS single-deck cut mode" : " · drag ⋮⋮ to reorder"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="chrome-panel flex items-center gap-4 rounded-xl px-4 py-2.5 font-mono text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Runtime</div>
              <div className="font-semibold text-white">~{Math.max(1, Math.round(totalSec / 60))}m</div>
            </div>
            <div className="h-6 w-px bg-white/10" />
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Avg Energy</div>
              <div className="font-semibold text-sky-300">{avgEnergy}/10</div>
            </div>
          </div>
          <RequestInlineButton />
        </div>
      </section>

      {result.arc_summary && (
        <div className="chrome-panel mt-5 rounded-2xl border border-sky-400/25 px-4 py-3 text-sm text-slate-200">
          <span className="mr-2 rounded-md bg-sky-400/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-sky-300">
            AI Arc
          </span>
          {result.arc_summary}
        </div>
      )}

      {result.note && (
        <p className="mt-3 font-mono text-xs text-sky-300/90">{result.note}</p>
      )}

      {/* Structured Cue Sheet Table Card */}
      <div className="chrome-panel mt-6 overflow-hidden rounded-2xl">
        <div className="grid grid-cols-[auto_2rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-white/[0.08] bg-white/[0.02] px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500 md:grid-cols-[auto_2.25rem_minmax(0,1fr)_auto_7.5rem_2.5rem] md:gap-4">
          <span className="w-7" />
          <span>#</span>
          <span>Track</span>
          <span className="hidden md:block">Energy</span>
          <span className="hidden text-right md:block">Hook Window</span>
          <span />
        </div>

        <ol className="divide-y divide-white/[0.06]">
          {cues.map((cue, idx) => (
            <li
              key={cue.song_id}
              ref={(el) => {
                if (el) rowRefs.current.set(cue.song_id, el);
                else rowRefs.current.delete(cue.song_id);
              }}
              className={`grid grid-cols-[auto_2rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition-colors md:grid-cols-[auto_2.25rem_minmax(0,1fr)_auto_7.5rem_2.5rem] md:gap-4 ${
                draggingId === cue.song_id
                  ? "bg-sky-400/12 ring-1 ring-inset ring-sky-400/50"
                  : "hover:bg-white/[0.03]"
              }`}
            >
              <button
                type="button"
                aria-label={`Move ${cue.title}`}
                title="Drag to reorder"
                className="flex h-8 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-base text-slate-500 transition hover:bg-white/[0.06] hover:text-white active:cursor-grabbing"
                onPointerDown={(ev) => {
                  ev.preventDefault();
                  const id = cue.song_id;
                  setDraggingId(id);
                  const onMove = (mEv: PointerEvent) => {
                    mEv.preventDefault();
                    const y = mEv.clientY;
                    if (y < 90) window.scrollBy(0, -14);
                    else if (y > window.innerHeight - 170) window.scrollBy(0, 14);
                    setCues((prev) => {
                      const fromIdx = prev.findIndex((x) => x.song_id === id);
                      if (fromIdx < 0) return prev;
                      let toIdx = fromIdx;
                      for (let j = 0; j < prev.length; j++) {
                        if (j === fromIdx) continue;
                        const rect = rowRefs.current.get(prev[j].song_id)?.getBoundingClientRect();
                        if (!rect) continue;
                        const mid = rect.top + rect.height / 2;
                        if (j < fromIdx && y < mid) {
                          toIdx = j;
                          break;
                        }
                        if (j > fromIdx && y > mid) toIdx = j;
                      }
                      if (toIdx === fromIdx) return prev;
                      const copy = [...prev];
                      const [moved] = copy.splice(fromIdx, 1);
                      copy.splice(toIdx, 0, moved);
                      return copy;
                    });
                  };
                  const onUp = (uEv: PointerEvent) => {
                    onMove(uEv);
                    setDraggingId(null);
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                  };
                  window.addEventListener("pointermove", onMove, { passive: false });
                  window.addEventListener("pointerup", onUp);
                  window.addEventListener("pointercancel", onUp);
                }}
              >
                ⋮⋮
              </button>

              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {String(idx + 1).padStart(2, "0")}
              </span>

              <div className="min-w-0">
                <div className="truncate font-display text-base font-semibold text-white">
                  {cue.title}
                </div>
                <div className="truncate text-xs text-slate-400">
                  {cue.artist}
                  {result.fillersSet.has(cue.song_id) && (
                    <span className="ml-2 rounded bg-sky-400/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      close match
                    </span>
                  )}
                  {cue.dj_note && (
                    <span className="ml-2 text-sky-300/80">· {cue.dj_note}</span>
                  )}
                </div>
              </div>

              <EnergyMeter value={cue.energy} />

              <span className="hidden rounded-lg border border-white/[0.08] bg-black/30 px-2.5 py-1 text-right font-mono text-[11px] text-slate-300 tabular-nums md:inline-block">
                {cue.play_full
                  ? "FULL"
                  : `${fmtTime(cue.entry_sec)} – ${cue.exit_sec == null ? "END" : fmtTime(cue.exit_sec)}`}
              </span>

              <button
                onClick={() => setCues(cues.filter((x) => x.song_id !== cue.song_id))}
                aria-label={`Remove ${cue.title}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-xs text-slate-500 transition hover:border-white/15 hover:bg-white/[0.06] hover:text-white"
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      </div>

      {/* Floating Docked Launch Console */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[#06080c] via-[#06080c]/85 to-transparent px-4 pb-5 pt-10 sm:px-6 lg:px-8">
        <div className="chrome-panel pointer-events-auto mx-auto flex max-w-6xl items-center justify-between gap-4 rounded-2xl px-4 py-3 sm:px-5">
          <div className="hidden min-w-0 sm:block">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
              Ready to launch
            </div>
            <div className="text-sm font-medium text-slate-200">
              {cues.length} tracks staged · Dual-deck equal-power crossfade
            </div>
          </div>

          <button
            onClick={() => onApprove(cues)}
            disabled={!ready || cues.length === 0}
            className="chrome-cta-primary h-12 w-full rounded-xl px-7 font-display text-sm font-semibold uppercase tracking-[0.06em] active:scale-[0.985] sm:w-auto sm:min-w-[220px]"
          >
            {ready ? "APPROVE & PLAY" : "GETTING THE DECKS READY"}
          </button>
        </div>
      </div>
    </main>
  );
}
