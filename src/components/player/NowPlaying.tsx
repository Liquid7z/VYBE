"use client";

import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import type { EngineEvent, EngineState, PlayerEngine } from "@/lib/client/player-engine";
import { describeAnswers, fmtTime, INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import type { PartyAnswers, SongCue } from "@/lib/domain/types";
import { ChangeVibeModal } from "./ChangeVibeModal";
import { CutEditorModal } from "./CutEditorModal";
import { Deck } from "./Deck";
import { PlayNextModal } from "./PlayNextModal";

interface NowPlayingProps {
  engine: PlayerEngine;
  state: EngineState;
  events: (EngineEvent & { n: number })[];
  onNewSet: () => void;
  onExit: () => void;
  answers: PartyAnswers | null;
  counts: Record<string, number>;
  onRetune: (next: PartyAnswers) => Promise<string | null>;
  playedIds: () => string[];
  canEditCuts?: boolean;
}

function BigActionButton({
  children,
  onClick,
  primary,
  active,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`h-14 flex-1 rounded-xl font-display text-sm font-semibold uppercase tracking-[0.08em] transition active:scale-[0.985] sm:h-16 sm:text-base ${
        primary
          ? "chrome-cta-primary"
          : active
            ? "border border-sky-400/70 bg-sky-400/15 text-sky-200 shadow-[0_0_24px_rgba(56,189,248,0.2)]"
            : "border border-white/15 bg-white/[0.04] text-slate-200 hover:border-white/35 hover:bg-white/[0.08] disabled:border-white/8 disabled:text-white/25"
      }`}
    >
      {children}
    </button>
  );
}

function TickerLine({ text }: { text: string }) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [loopWidth, setLoopWidth] = useState(0);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () =>
      setLoopWidth(inner.offsetWidth > outer.clientWidth + 1 ? inner.offsetWidth + 96 : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    return () => ro.disconnect();
  }, [text]);

  return (
    <div
      ref={outerRef}
      className="min-w-0 flex-1 overflow-hidden text-sm font-medium text-slate-200 sm:text-[15px]"
    >
      <div className="ticker-in" key={text}>
        <div
          className={`flex w-max ${loopWidth ? "ticker-scroll" : ""}`}
          style={
            loopWidth
              ? ({
                  gap: 96,
                  "--loop": `${loopWidth}px`,
                  "--dur": `${loopWidth / 70}s`,
                } as React.CSSProperties)
              : undefined
          }
        >
          <span ref={innerRef} className="whitespace-nowrap">
            {text}
          </span>
          {loopWidth > 0 && (
            <span aria-hidden="true" className="whitespace-nowrap">
              {text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function NowPlaying({
  engine,
  state,
  events,
  onNewSet,
  onExit,
  answers,
  counts,
  onRetune,
  playedIds,
  canEditCuts = true,
}: NowPlayingProps) {
  const [vibeOpen, setVibeOpen] = useState(false);
  const [playNextOpen, setPlayNextOpen] = useState(false);
  const [editingCue, setEditingCue] = useState<SongCue | null>(null);

  const [pos, setPos] = useState<{ seconds: number; duration: number } | null>(null);
  const [cutAt, setCutAt] = useState<number | null>(null);
  const [transient, setTransient] = useState<{ text: string; until: number } | null>(null);
  const [sweepKey, setSweepKey] = useState(0);
  const [, setTick] = useState(0);

  const liveDeck = state.live ? state.decks[state.live] : null;
  const idleDeck = state.live ? state.decks[state.live === "A" ? "B" : "A"] : null;
  const liveCue = liveDeck?.status === "live" ? liveDeck.cue : null;
  const activeCue = liveDeck?.cue ?? null;
  const nextCue = idleDeck?.cue ?? null;

  // Align floating video tile over the active deck's [data-player-slot]
  const crossRef = useRef(state.crossfading);
  crossRef.current = state.crossfading;

  useEffect(() => {
    const syncTile = () => {
      const host = document.querySelector<HTMLElement>(".lc-players");
      const slot = document.querySelector<HTMLElement>('.deck[data-slot="live"] [data-player-slot]');
      if (!host) return;
      if (!slot || crossRef.current) {
        host.style.setProperty("--tile-opacity", "0");
        return;
      }
      const rect = slot.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        host.style.setProperty("--tile-opacity", "0");
        return;
      }
      host.style.setProperty("--tile-x", `${Math.round(rect.left)}px`);
      host.style.setProperty("--tile-y", `${Math.round(rect.top)}px`);
      host.style.setProperty("--tile-w", `${Math.round(rect.width)}px`);
      host.style.setProperty("--tile-h", `${Math.round(rect.height)}px`);
      host.style.setProperty("--tile-opacity", "1");
    };
    syncTile();
    const t = setInterval(syncTile, 150);
    window.addEventListener("resize", syncTile);
    return () => {
      clearInterval(t);
      window.removeEventListener("resize", syncTile);
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      setPos(engine.getPosition());
      setCutAt(engine.getCutAt());
      setTick((x) => x + 1);
    }, 150);
    return () => clearInterval(t);
  }, [engine]);

  // Sweep visual beam on every crossfade
  const prevFade = useRef(false);
  useEffect(() => {
    if (state.crossfading && !prevFade.current) setSweepKey((k) => k + 1);
    prevFade.current = state.crossfading;
  }, [state.crossfading]);

  // Hint bubbles & live AI agent narration
  const trackNumRef = useRef(0);
  const skipSuppressUntil = useRef(0);
  const nextHintAt = useRef(1);
  const [showDragHint, setShowDragHint] = useState(false);
  const [showFullHint, setShowFullHint] = useState(false);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!liveCue) return;
    trackNumRef.current += 1;
    setShowFullHint(false);

    if (liveCue.unsure || trackNumRef.current >= nextHintAt.current) {
      if (trackNumRef.current >= nextHintAt.current) nextHintAt.current = trackNumRef.current + 3;
      setShowDragHint(true);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      hintTimerRef.current = setTimeout(() => setShowDragHint(false), 8000);
    } else {
      setShowDragHint(false);
    }

    if (Date.now() >= skipSuppressUntil.current && liveCue.unsure) {
      setTransient({
        text: `Not sure I nailed the drop on ${liveCue.title}. Drag the waveform to teach me`,
        until: Date.now() + 11000,
      });
    }
  }, [liveCue?.song_id, liveCue]);

  const seenEventN = useRef(0);
  useEffect(() => {
    const fresh = events.filter((e) => e.n > seenEventN.current);
    if (!fresh.length) return;
    seenEventN.current = fresh[fresh.length - 1].n;

    const msgs = fresh
      .map((e) => {
        switch (e.type) {
          case "skip":
            if (!e.cue.play_full && e.at - e.cue.entry_sec < 15) {
              skipSuppressUntil.current = Date.now() + 9000;
              return "Skipped fast? Drag to the best part next time — that teaches the engine";
            }
            return `Skipped ${e.cue.title}${nextCue ? `, crossfading into ${nextCue.title}` : ""}`;
          case "holding":
            return "Next deck buffering; riding this groove a bit longer";
          case "unavailable":
            return `Source unavailable for ${e.cue.title}, switching decks`;
          case "seek":
            setShowDragHint(false);
            setShowFullHint(false);
            if (
              INSTANT_LEARN_LANGUAGES.has(e.cue.language) &&
              Math.abs(e.to - e.from) >= 3 &&
              e.to < e.cue.duration_sec - 20
            ) {
              return `Learned! ${e.cue.title} now drops at ${fmtTime(e.to)} globally`;
            }
            return e.playFull
              ? `Jumped to ${fmtTime(e.to)} · playing full track`
              : `Noted ${fmtTime(e.to)} · telemetry logged for ${e.cue.title}`;
          default:
            return null;
        }
      })
      .filter((x): x is string => x !== null);

    if (msgs.length) {
      setTransient({ text: msgs[msgs.length - 1], until: Date.now() + 7000 });
    }
  }, [events, nextCue]);

  const triggerPlayFull = () => {
    if (!activeCue || liveDeck?.playFull) return;
    engine.playFullCurrent();
    setShowDragHint(false);
    setShowFullHint(true);
    setTimeout(() => setShowFullHint(false), 7000);
  };

  // Keyboard shortcuts
  const playFullRef = useRef(triggerPlayFull);
  playFullRef.current = triggerPlayFull;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space" || e.key === "k" || e.key === "K" || e.key === "MediaPlayPause") {
        e.preventDefault();
        if (!e.repeat) engine.togglePause();
        return;
      }
      if (e.key === "s" || e.key === "S") engine.skip();
      if (e.key === "f" || e.key === "F") playFullRef.current();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [engine]);

  const isPaused = state.paused && !state.finished;
  const playFull = liveDeck?.playFull ?? false;

  const agentNarration = (() => {
    if (isPaused) {
      return transient && transient.until > Date.now()
        ? transient.text
        : `Paused at ${fmtTime(pos?.seconds ?? 0)} · Space or tap to resume`;
    }
    if (state.finished) return "That's the set. Spin up another liquid chrome session anytime.";
    if (transient && transient.until > Date.now()) return transient.text;
    if (!liveCue) {
      const loadingCue = liveDeck?.cue;
      return loadingCue ? `Lining up ${loadingCue.title}` : "Syncing decks…";
    }
    if (cutAt !== null && pos) {
      const left = cutAt - pos.seconds;
      if (left <= 10 && left > 0) {
        return nextCue
          ? `Crossfading into ${nextCue.title} in ${Math.ceil(left)}s`
          : `Fading out set in ${Math.ceil(left)}s`;
      }
    }
    if (playFull || liveCue.play_full) return "Playing full track through the outro";
    if (!nextCue) return "Final track of the queue";
    const delta =
      nextCue.energy > liveCue.energy
        ? "energy rising"
        : nextCue.energy < liveCue.energy
          ? "smoothing down"
          : "holding tempo";
    return cutAt !== null ? `Cutting at ${fmtTime(cutAt)} · ${delta}` : `Riding groove · ${delta}`;
  })();

  const slotFor = (id: "A" | "B") =>
    id === state.live ? "live" : state.crossfading ? "out" : "cue";

  return (
    <main
      data-player="true"
      data-paused={isPaused ? "true" : undefined}
      className="relative flex h-dvh flex-col overflow-clip px-4 pb-5 pt-4 sm:px-6 lg:px-8"
    >
      <div
        className="pulse-glow pointer-events-none absolute -left-[20vw] top-[10vh] h-[90vh] w-[90vw] rounded-full bg-[radial-gradient(closest-side,var(--lc-glow),transparent)]"
        style={
          {
            "--pulse": `${(2.6 - 0.17 * (liveCue?.energy ?? 6)).toFixed(2)}s`,
          } as React.CSSProperties
        }
      />

      {/* Sleek Studio Transport Header */}
      <header className="studio-nav relative z-30 flex h-14 items-center gap-4 rounded-2xl px-4 sm:px-5">
        <div className="flex shrink-0 items-center gap-2.5">
          <BrandMark className="h-6 w-6" />
          <span className="mercury-title font-display text-sm font-bold tracking-[0.07em] sm:text-base">
            LIQUID CHROME
          </span>
        </div>

        {answers && !state.finished && (
          <button
            onClick={() => setVibeOpen(true)}
            className="hidden max-w-[44vw] items-center gap-2.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-slate-300 transition hover:border-sky-400/45 hover:text-white md:flex"
          >
            <span className="min-w-0 truncate">{describeAnswers(answers)}</span>
            <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              CHANGE
            </span>
          </button>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          {pos && liveCue && !state.finished && (
            <button
              onClick={() => engine.togglePause()}
              aria-label={isPaused ? "Resume (space)" : "Pause (space)"}
              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs tabular-nums transition ${
                isPaused
                  ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                  : "border-white/12 bg-white/[0.04] text-slate-200 hover:border-white/30"
              }`}
            >
              <span>{isPaused ? "▶" : "⏸"}</span>
              <span className={isPaused ? "clock-blink" : ""}>
                {fmtTime(pos.seconds)} / {fmtTime(pos.duration)}
              </span>
            </button>
          )}
          <ExitButton onExit={onExit} confirm size="md" />
        </div>
      </header>

      {/* Mobile Vibe Chip */}
      {answers && !state.finished && (
        <button
          onClick={() => setVibeOpen(true)}
          className="relative z-10 mt-2.5 flex max-w-full items-center gap-2 self-start rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-200 md:hidden"
        >
          <span className="min-w-0 truncate">{describeAnswers(answers)}</span>
          <span className="shrink-0 font-mono text-[10px] text-sky-300">CHANGE</span>
        </button>
      )}

      {/* Dual-Deck Stage */}
      <div className="relative z-10 mt-6 min-h-0 flex-1 [container-type:size]">
        <Deck
          id="A"
          slot={slotFor("A")}
          cue={state.decks.A.cue}
          position={state.live === "A" ? pos?.seconds ?? null : null}
          duration={state.live === "A" ? pos?.duration ?? null : null}
          cutAt={state.live === "A" ? cutAt : null}
          playFull={state.decks.A.playFull}
          finished={state.finished}
          status={state.decks.A.status}
          onSeek={(sec) => engine.seek(sec)}
          hint={showFullHint ? "full" : showDragHint}
        />
        <Deck
          id="B"
          slot={slotFor("B")}
          cue={state.decks.B.cue}
          position={state.live === "B" ? pos?.seconds ?? null : null}
          duration={state.live === "B" ? pos?.duration ?? null : null}
          cutAt={state.live === "B" ? cutAt : null}
          playFull={state.decks.B.playFull}
          finished={state.finished}
          status={state.decks.B.status}
          onSeek={(sec) => engine.seek(sec)}
          hint={showFullHint ? "full" : showDragHint}
        />
      </div>

      {isPaused && (
        <button
          onClick={() => engine.resume()}
          aria-label="Resume"
          className="absolute inset-x-0 bottom-[38vh] top-[12vh] z-20 flex flex-col items-center justify-center max-md:bottom-[30vh]"
        >
          <span className="paused-stamp pointer-events-none font-display text-[clamp(84px,16vw,240px)] uppercase leading-none tracking-tight">
            Paused
          </span>
          <span className="mt-3 font-display text-[clamp(20px,2vw,32px)] uppercase tracking-wide text-white/65">
            at {fmtTime(pos?.seconds ?? 0)} · <span className="max-md:hidden">space or </span>tap to resume
          </span>
        </button>
      )}

      {sweepKey > 0 && (
        <div
          key={sweepKey}
          className="sweep pointer-events-none absolute inset-y-0 left-0 z-20 w-[9vw] bg-[var(--color-lime)] mix-blend-difference"
        />
      )}

      {/* Unified Floating Console Dock */}
      <div className="chrome-panel relative z-10 mt-3 rounded-2xl p-3.5 sm:p-4">
        {/* Agent Telemetry Row */}
        <div className="mb-3 flex flex-wrap items-center gap-3 border-b border-white/[0.08] pb-3 [@media(max-height:500px)]:hidden">
          <div className="flex shrink-0 items-center gap-2 rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-sky-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
            AGENT
          </div>
          <TickerLine text={agentNarration} />

          {!state.finished && activeCue && (
            <div className="flex shrink-0 items-center gap-1.5">
              {canEditCuts && (
                <button
                  onClick={() => setEditingCue(activeCue)}
                  title="Adjust hook IN/OUT"
                  className="rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] font-medium text-slate-200 transition hover:border-white/30 hover:bg-white/[0.08]"
                >
                  ✂ EDIT CUT
                </button>
              )}
              <button
                onClick={() => {
                  const dropped = engine.dropNext();
                  if (dropped) {
                    setTransient({
                      text: `Removed ${dropped.title} from next slot`,
                      until: Date.now() + 6000,
                    });
                  }
                }}
                disabled={!nextCue || state.crossfading}
                title="Remove the next song"
                className="rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] font-medium text-slate-300 transition hover:border-white/30 hover:text-white disabled:opacity-30"
              >
                ✕<span className="hidden md:inline"> REMOVE NEXT</span>
              </button>
              <button
                onClick={() => setPlayNextOpen(true)}
                title="Choose the next song"
                className="rounded-lg border border-sky-400/45 bg-sky-400/12 px-3 py-1.5 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-400/20 hover:text-white"
              >
                ＋<span className="hidden md:inline"> PLAY NEXT</span>
              </button>
            </div>
          )}
        </div>

        {/* Sleek Hardware Transport Controls */}
        {state.finished ? (
          <div className="flex gap-3">
            <BigActionButton onClick={onNewSet} primary>
              NEW SET
            </BigActionButton>
          </div>
        ) : isPaused ? (
          <div className="flex gap-3">
            <BigActionButton onClick={() => engine.resume()} primary>
              ▶ RESUME
            </BigActionButton>
          </div>
        ) : (
          <div className="flex gap-3">
            <BigActionButton
              onClick={() => engine.skip()}
              primary
              disabled={!activeCue || state.crossfading || state.waiting !== null}
            >
              {state.waiting ? "LOADING…" : "SKIP"}
            </BigActionButton>
            <BigActionButton onClick={triggerPlayFull} active={playFull} disabled={!activeCue || playFull}>
              {playFull ? "PLAYING FULL" : "PLAY FULL"}
            </BigActionButton>
          </div>
        )}
      </div>

      {editingCue && (
        <CutEditorModal
          engine={engine}
          cue={editingCue}
          onClose={() => setEditingCue(null)}
          onSaved={(msg) => setTransient({ text: msg, until: Date.now() + 8000 })}
        />
      )}

      {playNextOpen && (
        <PlayNextModal
          playedIds={playedIds()}
          liveId={activeCue?.song_id ?? null}
          onClose={() => setPlayNextOpen(false)}
          onPick={(cue) => {
            setPlayNextOpen(false);
            engine.playNext(cue);
            setTransient({
              text: `Your pick: ${cue.title} drops next`,
              until: Date.now() + 7000,
            });
          }}
        />
      )}

      {vibeOpen && answers && (
        <ChangeVibeModal
          answers={answers}
          counts={counts}
          onClose={() => setVibeOpen(false)}
          onApply={(next) => {
            setVibeOpen(false);
            onRetune(next)
              .then((first) => {
                setTransient({
                  text: `Retuned for ${describeAnswers(next)}${first ? ` · Up next: ${first}` : ""}`,
                  until: Date.now() + 8000,
                });
              })
              .catch(() => {
                setTransient({
                  text: "Couldn't retune just now. Set keeps flowing.",
                  until: Date.now() + 7000,
                });
              });
          }}
        />
      )}
    </main>
  );
}
