"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SongCue } from "@/lib/domain/types";
import { Waveform } from "./Waveform";

interface DeckProps {
  id: "A" | "B";
  slot: "live" | "cue" | "out" | "enter";
  cue: SongCue | null;
  position: number | null;
  duration: number | null;
  cutAt: number | null;
  playFull: boolean;
  isPaused?: boolean;
  isLiked?: boolean;
  likePop?: boolean;
  finished: boolean;
  status: "empty" | "loading" | "ready" | "live";
  onSeek: (sec: number) => void;
  onTogglePause?: () => void;
  onToggleLike?: () => void;
  hint?: boolean | "full";
}

export function Deck({
  id,
  slot: targetSlot,
  cue,
  position,
  duration,
  cutAt,
  playFull,
  isPaused = false,
  isLiked = false,
  likePop = false,
  finished,
  status,
  onSeek,
  onTogglePause,
  onToggleLike,
  hint = false,
}: DeckProps) {
  const [slot, setSlot] = useState(targetSlot);
  const prevSlot = useRef(targetSlot);

  useEffect(() => {
    if (prevSlot.current === "out" && targetSlot === "cue") {
      setSlot("enter");
      prevSlot.current = targetSlot;
      const timer = setTimeout(() => setSlot("cue"), 50);
      return () => clearTimeout(timer);
    }
    prevSlot.current = targetSlot;
    setSlot(targetSlot);
  }, [targetSlot]);

  const isLive = slot === "live";
  const displayTitle = cue?.title ?? (finished ? "End of set" : "");
  const isLong = displayTitle.length > 22;

  const sectionRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  const fitTitle = useCallback(() => {
    const titleEl = titleRef.current;
    const secEl = sectionRef.current;
    const parent = secEl?.parentElement;
    if (!titleEl || !secEl || !parent) return;
    titleEl.style.fontSize = "";
    if (!window.matchMedia("(min-width: 768px)").matches) return;
    let size = parseFloat(getComputedStyle(titleEl).fontSize);
    const floor = Math.min(size, 26);
    for (let i = 0; i < 30 && secEl.offsetHeight > parent.clientHeight && size > floor; i++) {
      size = Math.max(floor, size * 0.93);
      titleEl.style.fontSize = `${size}px`;
    }
  }, []);

  useLayoutEffect(() => {
    fitTitle();
  }, [fitTitle, displayTitle, cue?.artist, slot]);

  useEffect(() => {
    const parent = sectionRef.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => fitTitle());
    ro.observe(parent);
    document.fonts?.ready.then(fitTitle).catch(() => {});
    return () => ro.disconnect();
  }, [fitTitle]);

  return (
    <section
      ref={sectionRef}
      data-slot={slot}
      className={`deck chrome-panel absolute left-0 top-0 flex w-full flex-col gap-3 overflow-hidden rounded-3xl p-4 sm:gap-4 sm:p-5 md:w-[59%] md:p-7 ${
        slot === "cue" ? "max-md:hidden md:max-w-[59%]" : ""
      }`}
      aria-hidden={!isLive}
    >
      <header className="flex items-center justify-between gap-4 border-b border-[#f5f0e8]/[0.08] pb-3 font-mono text-xs tracking-wider">
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.05] px-2.5 py-0.5 font-semibold text-[#f5f0e8]">
            DECK {id}
          </span>
          {isLive && status === "live" ? (
            <span className="flex items-center gap-2 text-[#c4b5fd]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#c4b5fd] shadow-[0_0_12px_#c4b5fd]" />
              AUDIO LIVE{playFull ? " · FULL" : ""}
            </span>
          ) : (
            <span className="text-[#a19e99]">
              ○ {slot === "out" ? "OUT" : isLive ? (cue ? "BUFFERING" : "STANDBY") : cue ? "CUEING" : "STANDBY"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {cue && (
            <div className="hidden items-center gap-2 text-[11px] text-[#a19e99] sm:flex">
              <span className="rounded-full border border-white/10 px-2 py-0.5 uppercase">{cue.language}</span>
              <span>E{cue.energy}/10</span>
            </div>
          )}
          {isLive && cue && (
            <div className="flex items-center gap-1.5">
              {onTogglePause && (
                <button
                  type="button"
                  onClick={onTogglePause}
                  aria-label={isPaused ? "Resume song" : "Pause song"}
                  title={isPaused ? "Resume" : "Pause"}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border text-sm transition active:scale-95 ${
                    isPaused
                      ? "border-[#c4b5fd]/70 bg-[#c4b5fd]/20 text-[#ede9fe]"
                      : "border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.06] text-[#f5f0e8] hover:border-[#c4b5fd]/60"
                  }`}
                >
                  {isPaused ? "▶" : "⏸"}
                </button>
              )}
              {onToggleLike && (
                <button
                  type="button"
                  onClick={onToggleLike}
                  aria-label={isLiked ? "Unlike song" : "Like song"}
                  title={isLiked ? "Saved to Liked Songs" : "Like song"}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border text-base transition active:scale-95 ${
                    isLiked
                      ? "border-rose-400/75 bg-rose-500/20 text-rose-300 shadow-[0_0_16px_rgba(244,63,94,0.3)]"
                      : "border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.06] text-[#d6d0c7] hover:border-rose-400/60 hover:text-rose-200"
                  }`}
                >
                  <span className={likePop ? "heart-pop inline-block" : "inline-block"}>
                    {isLiked ? "♥" : "♡"}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="flex items-center gap-4 sm:gap-5">
        <div className="min-w-0 flex-1">
          <h2
            ref={titleRef}
            onClick={isLive && onTogglePause ? onTogglePause : undefined}
            title={isLive ? "Tap to pause / resume" : undefined}
            className={`font-display font-bold leading-[1.04] tracking-[-0.03em] text-[#f5f0e8] [overflow-wrap:anywhere] ${
              isLive ? "title-land cursor-pointer" : ""
            } ${
              isLong
                ? "text-[clamp(26px,min(3.8vw,6.8vh),56px)]"
                : "text-[clamp(32px,min(4.8vw,8.4vh),72px)]"
            }`}
            style={{
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {displayTitle}
          </h2>
          {cue && (
            <p className="mt-2 flex flex-col items-start gap-1.5 text-sm font-medium text-[#a19e99] sm:mt-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:text-lg">
              <span className="max-w-full truncate">{cue.artist}</span>
              {cue.dj_note && isLive && (
                <span className="max-w-full shrink-0 truncate rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] tracking-normal text-[#ddd6fe]">
                  ✦ {cue.dj_note}
                </span>
              )}
            </p>
          )}
        </div>

        {/* Audio-Only Chrome Disc (Tap to Pause/Resume on Mobile & Desktop) */}
        {cue && slot !== "cue" && (
          <div className="flex shrink-0 flex-col items-center gap-2">
            <button
              type="button"
              onClick={isLive && onTogglePause ? onTogglePause : undefined}
              aria-label={isPaused ? "Tap to resume" : "Tap to pause"}
              title={isPaused ? "Tap to resume" : "Tap to pause"}
              className={`relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-[#f5f0e8]/20 bg-[#121116] shadow-[0_12px_32px_rgba(0,0,0,0.55)] transition active:scale-95 sm:h-24 sm:w-24 sm:rounded-full sm:shadow-[0_12px_36px_rgba(0,0,0,0.6),0_0_28px_rgba(196,181,253,0.18)] lg:h-28 lg:w-28 ${
                isLive && status === "live" ? "sm:lc-disc-spin" : ""
              }`}
            >
              {cue.artwork_url ? (
                <img
                  src={cue.artwork_url}
                  alt=""
                  decoding="async"
                  className="h-full w-full rounded-2xl object-cover opacity-95 sm:rounded-full sm:opacity-85"
                />
              ) : (
                <div className="h-full w-full rounded-2xl bg-[conic-gradient(from_0deg,#1a1824,#3a324d,#1a1824,#c4b5fd55,#1a1824)] sm:rounded-full" />
              )}
              <div className="hidden sm:block absolute inset-0 rounded-full bg-[radial-gradient(circle,transparent_28%,rgba(10,10,12,0.4)_100%)]" />
              <div className="hidden sm:flex absolute h-6 w-6 items-center justify-center rounded-full border border-[#f5f0e8]/45 bg-[#0a0a0c]/85 text-[9px] text-[#f5f0e8]">
                {isLive && isPaused ? "▶" : ""}
              </div>
              {isLive && isPaused && (
                <div className="flex sm:hidden absolute inset-0 items-center justify-center bg-black/45 text-lg text-[#f5f0e8]">
                  ▶
                </div>
              )}
            </button>

            <div className="hidden h-5 items-end gap-1 sm:flex" aria-hidden="true">
              {[0.65, 1.0, 0.8, 0.9, 0.55].map((h, i) => (
                <span
                  key={i}
                  className={`w-1 rounded-full bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8] ${
                    isLive && status === "live" ? "lc-eq-bar" : "opacity-30"
                  }`}
                  style={
                    {
                      height: `${h * 18}px`,
                      "--eq-dur": `${0.68 + i * 0.13}s`,
                      "--eq-delay": `${i * 0.08}s`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {cue && slot !== "cue" && (
        <div className="pt-1">
          <Waveform
            cue={cue}
            position={position}
            duration={duration}
            cutAt={cutAt}
            playFull={playFull}
            onSeek={isLive ? onSeek : undefined}
            hint={isLive && hint}
          />
        </div>
      )}
    </section>
  );
}
