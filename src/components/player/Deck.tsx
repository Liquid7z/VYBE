"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SHOW_PLAYER_TILE } from "@/lib/client/telemetry";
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
  finished: boolean;
  status: "empty" | "loading" | "ready" | "live";
  onSeek: (sec: number) => void;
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
  finished,
  status,
  onSeek,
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
      className="deck chrome-panel absolute left-0 top-0 flex w-full flex-col gap-4 rounded-2xl p-5 md:w-[59%] md:p-6"
      aria-hidden={!isLive}
    >
      <header className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-3 font-mono text-xs tracking-wider">
        <div className="flex items-center gap-3">
          <span className="rounded-md border border-white/15 bg-white/[0.04] px-2 py-0.5 font-semibold text-slate-200">
            DECK {id}
          </span>
          {isLive && status === "live" ? (
            <span className="flex items-center gap-2 text-sky-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400 shadow-[0_0_10px_#38bdf8]" />
              LIVE{playFull ? " · FULL" : ""}
            </span>
          ) : (
            <span className="text-slate-400">
              ○ {slot === "out" ? "OUT" : isLive ? (cue ? "STARTING" : "STANDBY") : cue ? "CUEING" : "STANDBY"}
            </span>
          )}
        </div>

        {cue && (
          <div className="hidden items-center gap-2 text-[11px] text-slate-400 sm:flex">
            <span className="uppercase">{cue.language}</span>
            <span className="text-white/15">·</span>
            <span>E{cue.energy}/10</span>
          </div>
        )}
      </header>

      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1">
          <h2
            ref={titleRef}
            className={`font-display font-bold leading-[1.05] tracking-[-0.03em] text-white [overflow-wrap:anywhere] ${
              isLive ? "title-land" : ""
            } ${
              SHOW_PLAYER_TILE
                ? isLong
                  ? "text-[clamp(26px,min(3.4vw,6.2vh),52px)]"
                  : "text-[clamp(32px,min(4.4vw,7.5vh),66px)]"
                : isLong
                  ? "text-[clamp(30px,min(4vw,7vh),58px)]"
                  : "text-[clamp(36px,min(5vw,9vh),76px)]"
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
            <p className="mt-2 truncate text-base font-medium text-slate-400 sm:text-lg">
              {cue.artist}
              {cue.dj_note && isLive && (
                <span className="ml-2.5 rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 align-middle font-mono text-[10px] tracking-normal text-sky-200">
                  {cue.dj_note}
                </span>
              )}
            </p>
          )}
        </div>

        {SHOW_PLAYER_TILE && cue && slot !== "cue" && (
          <div
            data-player-slot="true"
            className="hidden aspect-video w-[max(210px,15.5vw)] shrink-0 rounded-2xl border border-white/12 bg-black/50 lg:block"
          />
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
