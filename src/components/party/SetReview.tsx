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
        className="shrink-0 whitespace-nowrap rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] px-4 py-2 text-xs font-medium text-[#ede9fe] transition hover:border-[#c4b5fd]/55 hover:bg-[#c4b5fd]/12"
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
    <main className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pb-28 pt-5 sm:px-6 lg:px-8">
      {/* Studio Top Bar */}
      <header className="studio-nav mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 rounded-full px-4">
        <button
          onClick={onHome}
          aria-label="VYBE home"
          className="flex items-center gap-2.5"
        >
          <BrandMark className="h-7 w-7 rounded-full" />
          <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
            VYBE
          </span>
        </button>

        <div className="flex items-center gap-2">
          <button
            onClick={onBack}
            className="rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] px-3.5 py-1.5 font-mono text-xs text-[#d6d0c7] transition hover:border-white/35 hover:text-white"
          >
            ← <span className="hidden sm:inline">EDIT VIBE</span>
            <span className="sm:hidden">BACK</span>
          </button>
          <ExitButton onExit={onHome} />
        </div>
      </header>

      {/* Cue Sheet Header & Stats */}
      <section className="mt-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="inline-block rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/[0.08] px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[#ddd6fe]">
            Audio-Only Queue
          </span>
          <h1 className="mercury-title mt-3 font-display text-3xl font-bold leading-tight sm:text-5xl">
            Tonight&apos;s set
          </h1>
          <p className="mt-2 text-sm text-[#a19e99]">
            {result.more
              ? `First ${cues.length} tracks staged · auto-extends seamlessly`
              : `${cues.length} tracks curated`}
            {ios ? " · iOS single-deck cut mode" : " · drag ⋮⋮ to reorder"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="chrome-panel flex items-center gap-4 rounded-full px-5 py-2.5 font-mono text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[#7c7873]">Runtime </span>
              <span className="font-semibold text-[#f5f0e8]">~{Math.max(1, Math.round(totalSec / 60))}m</span>
            </div>
            <div className="h-4 w-px bg-white/10" />
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[#7c7873]">Energy </span>
              <span className="font-semibold text-[#c4b5fd]">{avgEnergy}/10</span>
            </div>
          </div>
          <RequestInlineButton />
        </div>
      </section>

      {result.arc_summary && (
        <div className="chrome-panel mt-5 rounded-3xl border border-[#c4b5fd]/25 px-5 py-3.5 text-sm text-[#e8e3dc]">
          <span className="mr-2 rounded-full bg-[#c4b5fd]/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
            AI Arc
          </span>
          {result.arc_summary}
        </div>
      )}

      {result.note && (
        <p className="mt-3 font-mono text-xs text-[#c4b5fd]">{result.note}</p>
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
                <div className="truncate font-display text-base font-semibold text-[#f5f0e8]">
                  {cue.title}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 truncate text-xs text-[#a19e99]">
                  <span>{cue.artist}</span>
                  {cue.tags?.includes("new") && (
                    <span className="new-sticker !px-2 !py-0.5 !text-[9px] uppercase">
                      NEW
                    </span>
                  )}
                  {result.fillersSet.has(cue.song_id) && (
                    <span className="rounded-full bg-[#c4b5fd]/15 px-2 py-0.5 font-mono text-[9px] text-[#ede9fe]">
                      close match
                    </span>
                  )}
                  {cue.dj_note && (
                    <span className="rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-2 py-0.5 font-mono text-[9px] text-[#ddd6fe]">
                      ✦ {cue.dj_note}
                    </span>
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

      {/* Floating Capsule Launch Dock */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
        <div className="studio-nav pointer-events-auto flex w-full max-w-2xl items-center justify-between gap-4 rounded-full p-2 pl-5">
          <div className="hidden min-w-0 sm:block">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
              Audio-Only Decks Ready
            </div>
            <div className="text-xs font-medium text-[#f5f0e8]">
              {cues.length} official single tracks · Zero overlap
            </div>
          </div>

          <button
            onClick={() => onApprove(cues)}
            disabled={!ready || cues.length === 0}
            className="chrome-cta-primary h-11 w-full rounded-full px-7 font-display text-xs font-bold uppercase tracking-[0.06em] active:scale-[0.985] sm:w-auto sm:min-w-[210px]"
          >
            {ready ? "APPROVE & PLAY" : "LOADING DECKS…"}
          </button>
        </div>
      </div>
    </main>
  );
}
