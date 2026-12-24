"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { deterministicHeat, fmtTime, INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import type { SongCue } from "@/lib/domain/types";

interface WaveformProps {
  cue: SongCue;
  position: number | null;
  duration: number | null;
  cutAt: number | null;
  playFull: boolean;
  onSeek?: (seconds: number) => void;
  hint?: boolean | "full";
}

function Marker({
  left,
  label,
  align,
}: {
  left: string;
  label: string | null;
  align: "left" | "right";
}) {
  return (
    <div className="pointer-events-none absolute bottom-0 top-0" style={{ left }}>
      <div className="absolute bottom-0 top-7 w-[1.5px] -translate-x-1/2 bg-[#c4b5fd] shadow-[0_0_10px_var(--lc-glow-strong)]" />
      {label && (
        <div
          className={`absolute top-0 whitespace-nowrap rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5 font-mono text-[10px] font-medium leading-none tracking-wide text-[#ede9fe] ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          {label}
        </div>
      )}
    </div>
  );
}

export function Waveform({
  cue,
  position,
  duration,
  cutAt,
  playFull,
  onSeek,
  hint = false,
}: WaveformProps) {
  const bars = useMemo(() => {
    if (cue.heat?.length) {
      const peak = Math.max(...cue.heat.slice(Math.ceil(cue.heat.length * 0.05)), 0.01);
      return cue.heat.map((v) => Math.max(0.08, Math.min(1, v / peak)));
    }
    return deterministicHeat(`${cue.song_id}:${cue.title}`, cue.energy, 88);
  }, [cue]);

  const totalDur = duration && duration > 0 ? duration : cue.duration_sec;
  const startSec = cue.play_full ? 0 : cue.entry_sec;
  const endSec = playFull || cue.play_full ? totalDur : cutAt ?? cue.exit_sec ?? totalDur;
  const pct = (sec: number) => `${Math.min(100, Math.max(0, (sec / totalDur) * 100))}%`;
  const narrowRange = ((endSec - startSec) / totalDur) * 100 < 30;

  const trackRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasOut = endSec < totalDur - 1;
  const cramped = hasOut && width > 0 && width < 600 && ((endSec - startSec) / totalDur) * width < 170;

  const [dragSec, setDragSec] = useState<number | null>(null);
  const computeSec = (clientX: number) => {
    const rect = trackRef.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * totalDur);
  };

  const seekable = Boolean(onSeek) && position !== null;
  const cursorSec = dragSec ?? position;
  const willPlayFull = dragSec !== null && dragSec >= endSec - 3 && endSec < totalDur - 1;
  const showHint = Boolean(hint) && seekable && dragSec === null && cursorSec !== null;

  return (
    <div className="relative w-full select-none pt-5 sm:pt-8">
      {playFull ? null : cramped ? (
        <>
          <Marker
            left={pct(startSec)}
            label={showHint || startSec / totalDur >= 0.5 ? null : `IN ${fmtTime(startSec)} · OUT ${fmtTime(endSec)}`}
            align="left"
          />
          <Marker
            left={pct(endSec)}
            label={showHint || startSec / totalDur < 0.5 ? null : `IN ${fmtTime(startSec)} · OUT ${fmtTime(endSec)}`}
            align="right"
          />
        </>
      ) : (
        <>
          <Marker
            left={pct(startSec)}
            label={showHint ? null : `IN ${fmtTime(startSec)}`}
            align={narrowRange ? "right" : "left"}
          />
          {hasOut && (
            <Marker
              left={pct(endSec)}
              label={showHint ? null : `OUT ${fmtTime(endSec)}`}
              align={narrowRange ? "left" : "right"}
            />
          )}
        </>
      )}

      <div
        ref={trackRef}
        className={`relative flex h-[clamp(36px,6.4vh,72px)] items-center gap-px md:h-[clamp(56px,9vh,132px)] md:gap-[3px] ${
          seekable ? "cursor-grab touch-none active:cursor-grabbing" : ""
        }`}
        onPointerDown={(e) => {
          if (!seekable) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragSec(computeSec(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragSec !== null) setDragSec(computeSec(e.clientX));
        }}
        onPointerUp={() => {
          if (dragSec !== null) {
            onSeek?.(dragSec);
            setDragSec(null);
          }
        }}
        onPointerCancel={() => setDragSec(null)}
      >
        {bars.map((amp, i) => {
          const barSec = ((i + 0.5) / bars.length) * totalDur;
          const inWindow = playFull || (barSec >= startSec && barSec <= endSec);
          const passed =
            cursorSec !== null && barSec <= cursorSec && (!playFull || cursorSec < startSec || barSec >= startSec);

          return (
            <div
              key={i}
              className={`flex-1 rounded-full transition-colors duration-150 ${
                !inWindow
                  ? "bg-white/12"
                  : passed
                    ? "bg-[var(--color-lime)] shadow-[0_0_8px_var(--lc-glow-soft)]"
                    : "bg-slate-200/75"
              }`}
              style={{ height: `${amp * 100}%` }}
            />
          );
        })}
      </div>

      {cursorSec !== null && (
        <div
          className={`pointer-events-none absolute bottom-0 top-10 -translate-x-1/2 ${
            dragSec !== null
              ? "w-[5px] bg-[var(--color-lime)] shadow-[0_0_24px_var(--lc-glow-strong)]"
              : "w-[3px] bg-white shadow-[0_0_16px_rgba(255,255,255,0.9)]"
          }`}
          style={{ left: pct(cursorSec) }}
        />
      )}

      {showHint && (
        <>
          <div
            className="drag-hint-ring pointer-events-none absolute top-[calc(2.5rem+clamp(44px,8.5vh,132px)/2)] h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--color-lime)]"
            style={{ left: pct(cursorSec!) }}
          />
          {hint === "full" ? (
            <div className="pointer-events-none absolute left-0 top-0 z-10 flex h-9 max-w-full items-center overflow-hidden whitespace-nowrap rounded-full border-2 border-[var(--color-lime)] bg-[var(--color-lime)] px-4 text-[clamp(13px,1.05vw,15px)] font-semibold text-[var(--color-ink)] shadow-[0_0_28px_var(--lc-glow-soft)]">
              <span className="drag-hint-arrows mr-2 font-display">← →</span>
              <span className="truncate">Whole song&apos;s open. Drag anywhere to jump.</span>
            </div>
          ) : (
            <div className="pointer-events-none absolute left-0 top-0 z-10 flex h-9 max-w-full items-center overflow-hidden whitespace-nowrap rounded-full border-2 border-[var(--color-lime)] bg-[#07090e]/95 px-4 text-[clamp(13px,1.05vw,15px)] font-semibold text-white shadow-[0_0_24px_var(--lc-glow-soft)]">
              <span className="drag-hint-arrows mr-2 font-display text-[var(--color-lime)]">← →</span>
              <span className="truncate">
                {INSTANT_LEARN_LANGUAGES.has(cue.language)
                  ? "Wrong drop? Drag to the right moment — updates globally."
                  : "Don't like where it started? Drag to your favourite part. I'll learn."}
              </span>
            </div>
          )}
        </>
      )}

      {dragSec !== null && (
        <div
          className="pointer-events-none absolute -top-[clamp(40px,7vh,68px)] -translate-x-1/2 whitespace-nowrap rounded-xl bg-[var(--color-lime)] px-4 py-1 font-display text-[clamp(26px,2.8vw,44px)] leading-none text-[var(--color-ink)] shadow-lg"
          style={{ left: pct(dragSec) }}
        >
          {fmtTime(dragSec)}
          {willPlayFull ? " · PLAY FULL" : ""}
        </div>
      )}
    </div>
  );
}
