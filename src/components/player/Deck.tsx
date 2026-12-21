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
      className="deck chrome-panel absolute left-0 top-0 flex w-full flex-col gap-4 rounded-3xl p-5 md:w-[59%] md:p-7"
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

        {cue && (
          <div className="hidden items-center gap-2 text-[11px] text-[#a19e99] sm:flex">
            <span className="rounded-full border border-white/10 px-2 py-0.5 uppercase">{cue.language}</span>
            <span>E{cue.energy}/10</span>
          </div>
        )}
      </header>

      <div className="flex items-center gap-5">
        <div className="min-w-0 flex-1">
          <h2
            ref={titleRef}
            className={`font-display font-bold leading-[1.04] tracking-[-0.03em] text-[#f5f0e8] [overflow-wrap:anywhere] ${
              isLive ? "title-land" : ""
            } ${
              isLong
                ? "text-[clamp(28px,min(3.8vw,6.8vh),56px)]"
                : "text-[clamp(34px,min(4.8vw,8.4vh),72px)]"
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
            <p className="mt-2.5 flex flex-wrap items-center gap-2 truncate text-base font-medium text-[#a19e99] sm:text-lg">
              <span className="truncate">{cue.artist}</span>
              {cue.dj_note && isLive && (
                <span className="shrink-0 rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] tracking-normal text-[#ddd6fe]">
                  ✦ {cue.dj_note}
                </span>
              )}
            </p>
          )}
        </div>

        {/* Audio-Only Chrome Disc & Live Equalizer */}
        {cue && slot !== "cue" && (
          <div className="hidden shrink-0 flex-col items-center gap-2.5 sm:flex">
            <div
              className={`relative flex h-24 w-24 items-center justify-center rounded-full border border-[#f5f0e8]/20 bg-[#121116] shadow-[0_12px_36px_rgba(0,0,0,0.6),0_0_28px_rgba(196,181,253,0.18)] lg:h-28 lg:w-28 ${
                isLive && status === "live" ? "lc-disc-spin" : ""
              }`}
            >
              {cue.artwork_url ? (
                <img
                  src={cue.artwork_url}
                  alt=""
                  className="h-full w-full rounded-full object-cover opacity-85"
                />
              ) : (
                <div className="h-full w-full rounded-full bg-[conic-gradient(from_0deg,#1a1824,#3a324d,#1a1824,#c4b5fd55,#1a1824)]" />
              )}
              <div className="absolute inset-0 rounded-full bg-[radial-gradient(circle,transparent_28%,rgba(10,10,12,0.4)_100%)]" />
              <div className="absolute h-6 w-6 rounded-full border border-[#f5f0e8]/45 bg-[#0a0a0c]" />
            </div>

            <div className="flex h-5 items-end gap-1" aria-hidden="true">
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
