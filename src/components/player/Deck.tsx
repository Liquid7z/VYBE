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
  onCurate?: () => void;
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
  onCurate,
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
      className={`deck chrome-panel flex w-full flex-col gap-2 overflow-hidden rounded-[24px] border border-[#f5f0e8]/14 bg-[#111018]/88 p-3 shadow-[0_18px_46px_rgba(0,0,0,0.48)] sm:gap-4 sm:rounded-[30px] sm:p-6 md:absolute md:left-0 md:top-0 md:w-[59%] md:p-7 ${
        slot === "live"
          ? "max-md:relative"
          : "max-md:pointer-events-none max-md:absolute max-md:left-0 max-md:top-0"
      } ${slot === "cue" ? "md:max-w-[59%]" : ""}`}
      aria-hidden={!isLive}
    >
      <header className="flex items-center justify-between gap-2 border-b border-[#f5f0e8]/[0.08] pb-2 font-mono text-xs tracking-wider sm:gap-4 sm:pb-3">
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
                  className={`flex h-9 items-center justify-center gap-1.5 rounded-full border px-3 font-mono text-[10px] font-semibold uppercase tracking-wider transition active:scale-95 sm:w-9 sm:px-0 ${
                    isPaused
                      ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c] shadow-[0_0_16px_rgba(196,181,253,0.45)]"
                      : "border-[#c4b5fd]/55 bg-[#c4b5fd]/14 text-[#f5f0e8] hover:border-[#c4b5fd] hover:bg-[#c4b5fd]/22"
                  }`}
                >
                  {isPaused ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.68-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
                      <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
                    </svg>
                  )}
                  <span className="sm:hidden">{isPaused ? "Play" : "Pause"}</span>
                </button>
              )}
              {onToggleLike && (
                <button
                  type="button"
                  onClick={onToggleLike}
                  aria-label={isLiked ? "Unlike song" : "Like song"}
                  title={isLiked ? "Saved to Liked Songs" : "Like song"}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border text-sm transition active:scale-95 sm:h-9 sm:w-9 sm:text-base ${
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
              {onCurate && (
                <button
                  type="button"
                  onClick={onCurate}
                  aria-label="Curator tools: tag mood, flag title fix, or reject song"
                  title="Curator tools (Low-Admin)"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-amber-400/50 bg-amber-500/15 text-xs text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/25 active:scale-95 sm:h-9 sm:w-9 sm:text-sm"
                >
                  ⚑
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="flex items-center gap-3 sm:gap-5">
        <div className="min-w-0 flex-1">
          <h2
            ref={titleRef}
            onClick={isLive && onTogglePause ? onTogglePause : undefined}
            title={isLive ? "Tap to pause / resume" : undefined}
            className={`font-display font-bold leading-[1.04] tracking-[-0.03em] text-[#f5f0e8] [overflow-wrap:anywhere] ${
              isLive ? "title-land cursor-pointer" : ""
            } ${
              isLong
                ? "text-[clamp(19px,min(5.2vw,6.2vh),56px)]"
                : "text-[clamp(22px,min(6.4vw,7.8vh),72px)]"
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
            <p className="mt-1 flex flex-col items-start gap-1 text-xs font-medium text-[#a19e99] sm:mt-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:text-lg">
              <span className="max-w-full truncate">{cue.artist}</span>
              {cue.dj_note && isLive && (
                <span className="max-w-full shrink-0 truncate rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5 font-mono text-[9.5px] tracking-normal text-[#ddd6fe] sm:px-2.5 sm:text-[10px]">
                  ✦ {cue.dj_note}
                </span>
              )}
            </p>
          )}
        </div>

        {/* Crisp Upright Rounded-Square Album Artwork (Tap to Pause/Resume on Mobile & Desktop) */}
        {cue && slot !== "cue" && (
          <div className="flex shrink-0 flex-col items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={isLive && onTogglePause ? onTogglePause : undefined}
              aria-label={isPaused ? "Tap to resume" : "Tap to pause"}
              title={isPaused ? "Tap to resume" : "Tap to pause"}
              className={`group relative flex h-[62px] w-[62px] items-center justify-center overflow-hidden rounded-2xl border bg-[#16151f] transition active:scale-95 sm:h-24 sm:w-24 sm:rounded-[20px] lg:h-28 lg:w-28 ${
                isLive && status === "live" && !isPaused
                  ? "border-[#c4b5fd]/40 shadow-[0_14px_34px_rgba(0,0,0,0.55),0_0_26px_rgba(196,181,253,0.22)]"
                  : "border-[#f5f0e8]/18 shadow-[0_10px_28px_rgba(0,0,0,0.5)]"
              }`}
            >
              {cue.artwork_url ? (
                <img
                  src={cue.artwork_url}
                  alt={`${cue.title} artwork`}
                  decoding="async"
                  className={`h-full w-full object-cover object-center transition duration-300 ${
                    isLive && isPaused ? "scale-95 opacity-55" : "scale-100 opacity-100 group-hover:scale-[1.03]"
                  }`}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[linear-gradient(135deg,#1d1a2c,#2e2548,#14131c)] text-xl text-[#c4b5fd]">
                  ♪
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/12 sm:rounded-[20px]" />
              {isLive && isPaused && (
                <span className="pointer-events-none absolute flex h-8 w-8 items-center justify-center rounded-full border border-white/30 bg-[#0a0a0c]/80 pl-0.5 text-xs text-[#f5f0e8] shadow-lg backdrop-blur-sm">
                  ▶
                </span>
              )}
            </button>

            <div className="flex h-3.5 items-end gap-[3px] sm:h-4 sm:gap-1" aria-hidden="true">
              {[0.58, 1.0, 0.72, 0.9, 0.5].map((h, i) => (
                <span
                  key={i}
                  className={`w-[3px] rounded-full bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8] sm:w-1 ${
                    isLive && status === "live" && !isPaused ? "lc-eq-bar" : "opacity-30"
                  }`}
                  style={
                    {
                      height: `${h * 15}px`,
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
        <div className="pb-1 pt-0.5 sm:pb-0 sm:pt-1">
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
