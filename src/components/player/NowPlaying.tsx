"use client";

import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import type { EngineEvent, EngineState, PlayerEngine } from "@/lib/client/player-engine";
import { describeAnswers, fmtTime, INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import type { CategoryRecord, PartyAnswers, SongCue } from "@/lib/domain/types";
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
  categories?: CategoryRecord[];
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
  className = "",
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`h-12 flex-1 rounded-full font-display text-xs font-semibold uppercase tracking-[0.08em] transition active:scale-[0.97] sm:h-14 sm:text-sm ${
        primary
          ? "chrome-cta-primary"
          : active
            ? "border border-[#c4b5fd]/70 bg-[#c4b5fd]/15 text-[#ede9fe] shadow-[0_0_24px_rgba(196,181,253,0.22)]"
            : "border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.05] text-[#f5f0e8] hover:border-[#f5f0e8]/35 hover:bg-[#f5f0e8]/[0.09] disabled:border-white/8 disabled:text-white/25"
      } ${className}`}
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
  categories,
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
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [likePop, setLikePop] = useState(false);
  const [likeAuthed, setLikeAuthed] = useState(false);
  const [, setTick] = useState(0);

  const liveDeck = state.live ? state.decks[state.live] : null;
  const idleDeck = state.live ? state.decks[state.live === "A" ? "B" : "A"] : null;
  const liveCue = liveDeck?.status === "live" ? liveDeck.cue : null;
  const activeCue = liveDeck?.cue ?? null;
  const nextCue = idleDeck?.cue ?? null;

  useEffect(() => {
    fetch("/api/likes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { authenticated?: boolean; likedIds?: string[] }) => {
        setLikeAuthed(Boolean(d.authenticated));
        if (d.authenticated && Array.isArray(d.likedIds)) {
          setLikedIds(new Set(d.likedIds));
        }
      })
      .catch(() => {});
  }, []);

  const isCurrentLiked = Boolean(activeCue && likedIds.has(activeCue.song_id));

  const toggleLikeCurrent = async () => {
    if (!activeCue) return;
    if (!likeAuthed) {
      setTransient({
        text: "Sign in required to save songs to your Liked Songs",
        until: Date.now() + 4500,
      });
      setTimeout(() => {
        window.location.href = "/auth?next=/";
      }, 650);
      return;
    }

    const sid = activeCue.song_id;
    const nextLiked = !likedIds.has(sid);

    setLikedIds((prev) => {
      const copy = new Set(prev);
      if (nextLiked) copy.add(sid);
      else copy.delete(sid);
      return copy;
    });
    if (nextLiked) {
      setLikePop(true);
      setTimeout(() => setLikePop(false), 450);
    }

    try {
      const res = await fetch("/api/likes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          song_id: sid,
          title: activeCue.title,
          artist: activeCue.artist,
          action: nextLiked ? "like" : "unlike",
        }),
      });
      if (res.status === 401) {
        setLikeAuthed(false);
        window.location.href = "/auth?next=/";
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { likedIds?: string[] };
        if (data.likedIds) setLikedIds(new Set(data.likedIds));
        setTransient({
          text: nextLiked
            ? `♥ Saved "${activeCue.title}" to your Liked Songs`
            : `Removed "${activeCue.title}" from Liked Songs`,
          until: Date.now() + 4500,
        });
      }
    } catch {
      setTransient({
        text: "Couldn't update Liked Songs right now.",
        until: Date.now() + 4000,
      });
    }
  };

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
    if (!activeCue) return;
    const next = engine.togglePlayFullAll();
    setShowDragHint(false);
    setShowFullHint(next);
    setTransient({
      text: next
        ? "Play Full ON · current & all upcoming songs will play in full"
        : "Play Full OFF · playing main hook parts only",
      until: Date.now() + 6500,
    });
    if (next) setTimeout(() => setShowFullHint(false), 7000);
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
  const playFull = state.playFullAll || (liveDeck?.playFull ?? false);

  const agentNarration = (() => {
    if (isPaused) {
      return transient && transient.until > Date.now()
        ? transient.text
        : `Paused at ${fmtTime(pos?.seconds ?? 0)} · Space or tap to resume`;
    }
    if (state.finished) return "That's the set. Spin up another VYBE session anytime.";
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
      className="relative z-10 flex h-dvh flex-col overflow-clip px-4 pb-5 pt-4 sm:px-6 lg:px-8"
    >
      <div
        className="pulse-glow pointer-events-none absolute -left-[20vw] top-[10vh] h-[90vh] w-[90vw] rounded-full bg-[radial-gradient(closest-side,var(--lc-glow),transparent)]"
        style={
          {
            "--pulse": `${(2.6 - 0.17 * (liveCue?.energy ?? 6)).toFixed(2)}s`,
          } as React.CSSProperties
        }
      />

      {/* Centered Floating Capsule Header */}
      <header className="studio-nav relative z-30 flex h-14 items-center gap-4 rounded-full px-4 sm:px-5">
        <div className="flex shrink-0 items-center gap-2.5">
          <BrandMark className="h-7 w-7 rounded-full" />
          <span className="mercury-title font-display text-sm font-bold tracking-[0.06em] sm:text-base">
            VYBE
          </span>
        </div>

        {answers && !state.finished && (
          <button
            onClick={() => setVibeOpen(true)}
            className="hidden max-w-[44vw] items-center gap-2.5 rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-3.5 py-1.5 text-xs text-[#d6d0c7] transition hover:border-[#c4b5fd]/55 hover:text-white md:flex"
          >
            <span className="min-w-0 truncate">{describeAnswers(answers, categories)}</span>
            <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#c4b5fd]">
              CHANGE
            </span>
          </button>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          {pos && liveCue && !state.finished && (
            <button
              onClick={() => engine.togglePause()}
              aria-label={isPaused ? "Resume (space)" : "Pause (space)"}
              className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-xs tabular-nums transition ${
                isPaused
                  ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/15 text-[#ede9fe]"
                  : "border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.05] text-[#f5f0e8] hover:border-[#f5f0e8]/30"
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
          className="relative z-10 mt-2.5 flex max-w-full items-center gap-2 self-start rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.05] px-3.5 py-1.5 text-xs text-[#f5f0e8] md:hidden"
        >
          <span className="min-w-0 truncate">{describeAnswers(answers, categories)}</span>
          <span className="shrink-0 font-mono text-[10px] text-[#c4b5fd]">CHANGE</span>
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
          isPaused={isPaused}
          isLiked={Boolean(state.decks.A.cue && likedIds.has(state.decks.A.cue.song_id))}
          likePop={likePop && state.live === "A"}
          finished={state.finished}
          status={state.decks.A.status}
          onSeek={(sec) => engine.seek(sec)}
          onTogglePause={() => engine.togglePause()}
          onToggleLike={() => void toggleLikeCurrent()}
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
          isPaused={isPaused}
          isLiked={Boolean(state.decks.B.cue && likedIds.has(state.decks.B.cue.song_id))}
          likePop={likePop && state.live === "B"}
          finished={state.finished}
          status={state.decks.B.status}
          onSeek={(sec) => engine.seek(sec)}
          onTogglePause={() => engine.togglePause()}
          onToggleLike={() => void toggleLikeCurrent()}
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

      {/* Unified Floating Console Dock: Spotify-Style Mini Player on Desktop + Clean Dock on Mobile */}
      <div className="chrome-panel relative z-10 mt-3 rounded-[28px] p-3 sm:p-3.5 md:px-5 md:py-3.5">
        {/* Agent Telemetry Row */}
        <div className="mb-2.5 flex flex-wrap items-center gap-3 border-b border-[#f5f0e8]/[0.08] pb-2.5 md:mb-3 md:pb-2.5 [@media(max-height:500px)]:hidden">
          <div className="flex shrink-0 items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-[#ddd6fe]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
            AUDIO
          </div>
          <TickerLine text={agentNarration} />

          {/* Mobile compact quick tools */}
          {!state.finished && activeCue && (
            <div className="flex shrink-0 items-center gap-1.5 md:hidden">
              {canEditCuts && (
                <button
                  onClick={() => setEditingCue(activeCue)}
                  title="Adjust hook IN/OUT"
                  className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] px-3 py-1.5 font-mono text-[11px] font-medium text-[#f5f0e8]"
                >
                  ✂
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
                className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] px-3 py-1.5 font-mono text-[11px] font-medium text-[#d6d0c7] disabled:opacity-30"
              >
                ✕
              </button>
              <button
                onClick={() => setPlayNextOpen(true)}
                title="Choose the next song"
                className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/14 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#ede9fe]"
              >
                ＋
              </button>
            </div>
          )}
        </div>

        {/* Mobile Transport Controls */}
        <div className="md:hidden">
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
              <BigActionButton onClick={triggerPlayFull} active={playFull} disabled={!activeCue}>
                {state.playFullAll ? "PLAY FULL: ON" : playFull ? "PLAYING FULL" : "PLAY FULL"}
              </BigActionButton>
            </div>
          )}
        </div>

        {/* Spotify-Style Desktop Mini Player Bar */}
        <div className="hidden items-center justify-between gap-6 md:flex">
          {/* Left: Track Artwork + Meta + Heart Like */}
          <div className="flex w-[30%] min-w-0 items-center gap-3.5">
            {activeCue ? (
              <>
                <button
                  type="button"
                  onClick={() => engine.togglePause()}
                  title={isPaused ? "Resume" : "Pause"}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[#f5f0e8]/18 bg-[#121116] shadow-[0_6px_20px_rgba(0,0,0,0.45)] transition hover:scale-105"
                >
                  {activeCue.artwork_url ? (
                    <img
                      src={activeCue.artwork_url}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[conic-gradient(from_0deg,#1a1824,#3a324d,#c4b5fd55,#1a1824)] font-mono text-xs text-[#ede9fe]">
                      ♪
                    </div>
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                    {activeCue.title}
                  </div>
                  <div className="truncate text-xs text-[#a19e99]">
                    {activeCue.artist}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleLikeCurrent()}
                  aria-label={isCurrentLiked ? "Unlike song" : "Like song"}
                  title={isCurrentLiked ? "Saved to Liked Songs" : "Like song (sign in required)"}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-base transition active:scale-90 ${
                    isCurrentLiked
                      ? "border-rose-400/70 bg-rose-500/20 text-rose-300"
                      : "border-transparent text-[#a19e99] hover:border-white/15 hover:text-rose-200"
                  }`}
                >
                  <span className={likePop ? "heart-pop inline-block" : "inline-block"}>
                    {isCurrentLiked ? "♥" : "♡"}
                  </span>
                </button>
              </>
            ) : (
              <span className="font-mono text-xs text-[#7c7873]">Waiting for track…</span>
            )}
          </div>

          {/* Center: Transport Cluster + Thin Spotify Progress Scrubber */}
          <div className="flex max-w-xl flex-1 flex-col items-center gap-2">
            {state.finished ? (
              <button
                onClick={onNewSet}
                className="chrome-cta-primary h-10 rounded-full px-7 font-display text-xs font-bold uppercase tracking-wider"
              >
                NEW SET
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={triggerPlayFull}
                  disabled={!activeCue}
                  className={`rounded-full border px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider transition disabled:opacity-35 ${
                    state.playFullAll || playFull
                      ? "border-[#c4b5fd]/75 bg-[#c4b5fd]/20 text-[#ede9fe]"
                      : "border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] text-[#a19e99] hover:border-white/35 hover:text-white"
                  }`}
                >
                  {state.playFullAll ? "Full: All On" : playFull ? "Full" : "Play Full"}
                </button>
                <button
                  type="button"
                  onClick={() => engine.togglePause()}
                  disabled={!activeCue}
                  aria-label={isPaused ? "Play" : "Pause"}
                  className="chrome-cta-primary flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold transition active:scale-95 disabled:opacity-35"
                >
                  {isPaused ? "▶" : "⏸"}
                </button>
                <button
                  type="button"
                  onClick={() => engine.skip()}
                  disabled={!activeCue || state.crossfading || state.waiting !== null}
                  className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.06] px-4 py-1.5 font-display text-xs font-bold uppercase tracking-wider text-[#f5f0e8] transition hover:border-[#c4b5fd]/60 hover:bg-[#c4b5fd]/15 disabled:opacity-35"
                >
                  {state.waiting ? "…" : "Skip →"}
                </button>
              </div>
            )}

            {/* Thin Interactive Seek Bar */}
            {pos && pos.duration > 0 && (
              <div className="flex w-full items-center gap-2.5 font-mono text-[10px] text-[#a19e99] tabular-nums">
                <span className="w-9 text-right">{fmtTime(pos.seconds)}</span>
                <div
                  role="slider"
                  aria-label="Seek track position"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(pos.duration)}
                  aria-valuenow={Math.round(pos.seconds)}
                  tabIndex={0}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    engine.seek(pct * pos.duration);
                  }}
                  className="group relative flex h-3 flex-1 cursor-pointer items-center"
                >
                  <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/15 transition-all group-hover:h-1.5">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#c4b5fd] to-[#f5f0e8]"
                      style={{ width: `${Math.min(100, Math.max(0, (pos.seconds / pos.duration) * 100))}%` }}
                    />
                  </div>
                  {cutAt !== null && !playFull && !state.playFullAll && (
                    <span
                      title={`Hook cut at ${fmtTime(cutAt)}`}
                      className="pointer-events-none absolute top-1/2 h-2.5 w-[2px] -translate-y-1/2 rounded-full bg-[#c4b5fd]"
                      style={{ left: `${Math.min(100, Math.max(0, (cutAt / pos.duration) * 100))}%` }}
                    />
                  )}
                </div>
                <span className="w-9">{fmtTime(pos.duration)}</span>
              </div>
            )}
          </div>

          {/* Right: Utility Controls */}
          <div className="flex w-[30%] items-center justify-end gap-2">
            {!state.finished && activeCue && (
              <>
                {canEditCuts && (
                  <button
                    onClick={() => setEditingCue(activeCue)}
                    title="Adjust hook IN/OUT"
                    className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] px-3 py-1.5 font-mono text-[11px] text-[#d6d0c7] transition hover:border-[#f5f0e8]/35 hover:text-white"
                  >
                    ✂ Cut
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
                  className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] px-3 py-1.5 font-mono text-[11px] text-[#d6d0c7] transition hover:border-[#f5f0e8]/35 hover:text-white disabled:opacity-30"
                >
                  ✕ Next
                </button>
                <button
                  onClick={() => setPlayNextOpen(true)}
                  title="Search YouTube or catalog to queue next"
                  className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/14 px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#ede9fe] transition hover:bg-[#c4b5fd]/25 hover:text-white"
                >
                  ＋ Play Next
                </button>
              </>
            )}
          </div>
        </div>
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
          categories={categories}
          onClose={() => setVibeOpen(false)}
          onApply={(next) => {
            setVibeOpen(false);
            onRetune(next)
              .then((first) => {
                setTransient({
                  text: `Retuned for ${describeAnswers(next, categories)}${first ? ` · Up next: ${first}` : ""}`,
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
