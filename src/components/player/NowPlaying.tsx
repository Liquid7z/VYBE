"use client";

import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import { FloatingMiniPlayer } from "@/lib/client/document-pip";
import type { EngineEvent, EngineState, PlayerEngine } from "@/lib/client/player-engine";
import { describeAnswers, fmtTime, INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import type { CategoryRecord, PartyAnswers, SongCue } from "@/lib/domain/types";
import { ChangeVibeModal } from "./ChangeVibeModal";
import { CuratorSongModal } from "./CuratorSongModal";
import { CutEditorModal } from "./CutEditorModal";
import { Deck } from "./Deck";
import { LikeAuthModal } from "./LikeAuthModal";
import { PlayNextModal } from "./PlayNextModal";

import { LANGUAGE_SELECTOR_OPTIONS, MOOD_SELECTOR_OPTIONS, type ListeningContext } from "@/lib/music/audio-profile";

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
  canCurate?: boolean;
  listeningContext?: ListeningContext;
  onContextChange?: (ctx: ListeningContext) => void | Promise<void>;
  activeMood?: string;
  onMoodChange?: (moodId: string) => void | Promise<void>;
  activeLanguage?: string;
  onLanguageChange?: (langId: string) => void | Promise<void>;
  onAutoplayFromSeed?: (cue: SongCue) => void;
  onAuthChange?: () => void;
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
  canCurate = false,
  listeningContext,
  onContextChange,
  activeMood = "all",
  onMoodChange,
  activeLanguage = "all",
  onLanguageChange,
  onAutoplayFromSeed,
  onAuthChange,
}: NowPlayingProps) {
  const [vibeOpen, setVibeOpen] = useState(false);
  const [moodOpen, setMoodOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [playNextOpen, setPlayNextOpen] = useState(false);
  const [editingCue, setEditingCue] = useState<SongCue | null>(null);
  const [curatingCue, setCuratingCue] = useState<SongCue | null>(null);
  const [authModalSong, setAuthModalSong] = useState<SongCue | null>(null);

  const [pos, setPos] = useState<{ seconds: number; duration: number } | null>(null);
  const [cutAt, setCutAt] = useState<number | null>(null);
  const [transient, setTransient] = useState<{ text: string; until: number } | null>(null);
  const [sweepKey, setSweepKey] = useState(0);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [likePop, setLikePop] = useState(false);
  const [likeAuthed, setLikeAuthed] = useState(false);
  const [ctxEnabled, setCtxEnabled] = useState({ riders: true, room: true, party: true });

  useEffect(() => {
    let active = true;
    fetch("/api/context-modes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { riders?: boolean; room?: boolean; party?: boolean }) => {
        if (active) {
          setCtxEnabled({
            riders: d.riders !== false,
            room: d.room !== false,
            party: d.party !== false,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const [miniOpen, setMiniOpen] = useState(false);
  const pipRef = useRef<FloatingMiniPlayer | null>(null);
  const [, setTick] = useState(0);

  const liveDeck = state.live ? state.decks[state.live] : null;
  const idleDeck = state.live ? state.decks[state.live === "A" ? "B" : "A"] : null;
  const liveCue = liveDeck?.status === "live" ? liveDeck.cue : null;
  const activeCue = liveDeck?.cue ?? null;
  const nextCue = idleDeck?.cue ?? null;

  // Smooth dual-row switching animation whenever the mobile UP NEXT track changes
  const prevNextCueRef = useRef<SongCue | null>(null);
  const [exitingNextCue, setExitingNextCue] = useState<{ cue: SongCue; key: number } | null>(null);
  const [upNextSeq, setUpNextSeq] = useState(0);

  useEffect(() => {
    const prev = prevNextCueRef.current;
    if (nextCue?.song_id && prev && prev.song_id !== nextCue.song_id) {
      const seq = upNextSeq + 1;
      setExitingNextCue({ cue: prev, key: seq });
      setUpNextSeq(seq);
      const t = setTimeout(() => {
        setExitingNextCue((curr) => (curr?.key === seq ? null : curr));
      }, 560);
      prevNextCueRef.current = nextCue;
      return () => clearTimeout(t);
    }
    if (nextCue?.song_id && !prev) {
      prevNextCueRef.current = nextCue;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextCue?.song_id]);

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

  const persistLike = async (cue: SongCue, nextLiked: boolean) => {
    const sid = cue.song_id;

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
          title: cue.title,
          artist: cue.artist,
          action: nextLiked ? "like" : "unlike",
        }),
      });
      if (res.status === 401) {
        setLikeAuthed(false);
        setLikedIds((prev) => {
          const copy = new Set(prev);
          copy.delete(sid);
          return copy;
        });
        if (typeof window !== "undefined") window.focus();
        setAuthModalSong(cue);
        setTransient({
          text: "Sign in to save — music keeps playing in background",
          until: Date.now() + 4500,
        });
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { likedIds?: string[] };
        if (data.likedIds) setLikedIds(new Set(data.likedIds));
        setTransient({
          text: nextLiked
            ? `♥ Saved "${cue.title}" to your Liked Songs`
            : `Removed "${cue.title}" from Liked Songs`,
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

  const toggleLikeCurrent = async () => {
    if (!activeCue) return;
    if (!likeAuthed) {
      if (typeof window !== "undefined") window.focus();
      setAuthModalSong(activeCue);
      setTransient({
        text: "Sign in to save — music keeps playing in background",
        until: Date.now() + 4500,
      });
      return;
    }

    const nextLiked = !likedIds.has(activeCue.song_id);
    await persistLike(activeCue, nextLiked);
  };

  useEffect(() => {
    const t = setInterval(() => {
      setPos(engine.getPosition());
      setCutAt(engine.getCutAt());
      setTick((x) => x + 1);
    }, 250);
    return () => clearInterval(t);
  }, [engine]);

  // Subtle liquid-chrome shimmer sheen on every song change / crossfade
  const prevFade = useRef(false);
  const prevSongIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.crossfading && !prevFade.current) setSweepKey((k) => k + 1);
    prevFade.current = state.crossfading;
  }, [state.crossfading]);
  useEffect(() => {
    const id = liveCue?.song_id ?? null;
    if (!id) return;
    if (prevSongIdRef.current && prevSongIdRef.current !== id) {
      setSweepKey((k) => k + 1);
    }
    prevSongIdRef.current = id;
  }, [liveCue?.song_id]);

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
            return `Skipped ${e.cue.title}${nextCue ? ` · next: ${nextCue.title}` : ""}`;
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

  const toggleLikeRef = useRef(toggleLikeCurrent);
  toggleLikeRef.current = toggleLikeCurrent;

  const openFloatingMini = async () => {
    if (!activeCue) return;
    if (!pipRef.current) {
      pipRef.current = new FloatingMiniPlayer({
        onTogglePause: () => engine.togglePause(),
        onSkip: () => engine.skip(),
        onToggleLike: () => void toggleLikeRef.current(),
        onClose: () => setMiniOpen(false),
      });
    }
    const ok = await pipRef.current.open({
      title: activeCue.title,
      artist: activeCue.artist,
      artworkUrl: activeCue.artwork_url,
      language: activeCue.language,
      isPaused,
      isLiked: Boolean(likedIds.has(activeCue.song_id)),
      positionSec: pos?.seconds ?? 0,
      durationSec: pos?.duration ?? activeCue.duration_sec ?? 0,
    });
    setMiniOpen(ok);
    if (!ok) {
      setTransient({
        text: "Browser blocked floating mini player — allow pop-ups or use Chrome/Brave/Edge",
        until: Date.now() + 5000,
      });
    }
  };
  const openMiniRef = useRef(openFloatingMini);
  openMiniRef.current = openFloatingMini;

  // Keep Document Picture-in-Picture Floating Mini Player synced live
  useEffect(() => {
    if (!pipRef.current?.isOpen() || !activeCue) return;
    pipRef.current.update({
      title: activeCue.title,
      artist: activeCue.artist,
      artworkUrl: activeCue.artwork_url,
      language: activeCue.language,
      isPaused,
      isLiked: Boolean(likedIds.has(activeCue.song_id)),
      positionSec: pos?.seconds ?? 0,
      durationSec: pos?.duration ?? activeCue.duration_sec ?? 0,
    });
  }, [activeCue, isPaused, likedIds, pos?.seconds, pos?.duration]);

  // Register MediaSession metadata & OS/Browser controls (play/pause/skip/PiP)
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !activeCue) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeCue.title,
        artist: activeCue.artist,
        album: "VYBE",
        artwork: activeCue.artwork_url
          ? [{ src: activeCue.artwork_url, sizes: "512x512", type: "image/jpeg" }]
          : [],
      });
      navigator.mediaSession.playbackState = isPaused ? "paused" : "playing";
      navigator.mediaSession.setActionHandler("play", () => engine.resume());
      navigator.mediaSession.setActionHandler("pause", () => engine.pause());
      navigator.mediaSession.setActionHandler("nexttrack", () => engine.skip());
      navigator.mediaSession.setActionHandler("enterpictureinpicture" as MediaSessionAction, () => {
        void openMiniRef.current();
      });
    } catch {
      // ignore unsupported handlers
    }
  }, [activeCue, isPaused, engine]);

  useEffect(() => {
    return () => {
      pipRef.current?.close();
    };
  }, []);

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
          ? `Up next: ${nextCue.title} in ${Math.ceil(left)}s`
          : `Ending set in ${Math.ceil(left)}s`;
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
      className="relative z-10 flex h-dvh max-h-dvh flex-col overflow-hidden overscroll-none px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-6 sm:pb-5 sm:pt-4 [@media(max-height:500px)]:overflow-y-auto lg:px-8"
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
      <header className="studio-nav relative z-30 flex h-11 shrink-0 items-center gap-2 rounded-full px-3 sm:h-14 sm:gap-4 sm:px-5">
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <BrandMark className="h-6 w-6 rounded-full sm:h-7 sm:w-7" />
          <span className="mercury-title font-display text-xs font-bold tracking-[0.06em] sm:text-base">
            VYBE
          </span>
        </div>

        {answers && !state.finished && (
          <button
            onClick={() => setVibeOpen(true)}
            className="flex min-w-0 max-w-[44vw] items-center gap-1.5 rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-2.5 py-1 text-[10px] text-[#d6d0c7] transition hover:border-[#c4b5fd]/55 hover:text-white sm:gap-2.5 sm:px-3.5 sm:py-1.5 sm:text-xs"
          >
            <span className="min-w-0 truncate max-md:hidden">{describeAnswers(answers, categories)}</span>
            <span className="shrink-0 font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#c4b5fd] sm:text-[10px]">
              <span className="md:hidden">VIBE · </span>CHANGE
            </span>
          </button>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          {pos && liveCue && !state.finished && (
            <button
              onClick={() => engine.togglePause()}
              aria-label={isPaused ? "Resume (space)" : "Pause (space)"}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] tabular-nums transition sm:gap-2 sm:px-3.5 sm:py-1.5 sm:text-xs ${
                isPaused
                  ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/15 text-[#ede9fe]"
                  : "border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.05] text-[#f5f0e8] hover:border-[#f5f0e8]/30"
              }`}
            >
              {isPaused ? (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3 shrink-0" aria-hidden="true">
                  <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.68-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3 shrink-0" aria-hidden="true">
                  <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
                  <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
                </svg>
              )}
              <span className={isPaused ? "clock-blink" : ""}>
                {fmtTime(pos.seconds)} / {fmtTime(pos.duration)}
              </span>
            </button>
          )}
          <ExitButton onExit={onExit} confirm size="md" />
        </div>
      </header>

      {/* Dual-Deck Stage (generous clip padding so all 4 rounded corners & borders render smoothly!) */}
      <div
        className="relative z-10 mt-2 flex min-h-0 flex-1 items-center overflow-x-clip py-1 sm:mt-4 md:mt-6 md:block md:[container-type:size]"
        style={{ overflowClipMargin: "18px" }}
      >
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
          onCurate={canCurate && state.decks.A.cue ? () => setCuratingCue(state.decks.A.cue) : undefined}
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
          onCurate={canCurate && state.decks.B.cue ? () => setCuratingCue(state.decks.B.cue) : undefined}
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

      {/* Single Clean Next-Song Card with smooth switching transition on song change */}
      {!state.finished && nextCue && (
        <div
          aria-label={`Up next: ${nextCue.title} by ${nextCue.artist}`}
          className="chrome-panel relative z-10 mt-1.5 w-full max-w-full shrink-0 overflow-hidden rounded-[20px] border border-[#f5f0e8]/14 bg-[#111018]/85 md:hidden"
        >
          {/* Chrome shimmer streak across card on each transition */}
          {upNextSeq > 0 && (
            <div
              key={`sw-${upNextSeq}`}
              aria-hidden="true"
              className="upnext-sweep pointer-events-none absolute inset-y-0 left-0 z-20 w-1/3 bg-gradient-to-r from-transparent via-[#c4b5fd]/30 to-transparent"
            />
          )}

          {/* Outgoing track sliding out left */}
          {exitingNextCue && (
            <div
              key={`out-${exitingNextCue.key}`}
              aria-hidden="true"
              className="upnext-out pointer-events-none absolute inset-0 flex items-center gap-3 px-3 py-2.5"
            >
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-[#16151f]">
                {exitingNextCue.cue.artwork_url ? (
                  <img
                    src={exitingNextCue.cue.artwork_url}
                    alt=""
                    decoding="async"
                    className="h-full w-full object-cover object-center"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-[#c4b5fd]">
                    ♪
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-[#a19e99]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#c4b5fd]/75" />
                  <span>Up Next</span>
                  <span className="text-[#7c7873]">·</span>
                  <span className="uppercase text-[#c4b5fd]">{exitingNextCue.cue.language}</span>
                </div>
                <div className="mt-0.5 truncate font-display text-sm font-bold leading-snug text-[#f5f0e8]">
                  {exitingNextCue.cue.title}
                </div>
                <div className="truncate text-[11px] text-[#a19e99]">
                  {exitingNextCue.cue.artist}
                </div>
              </div>
            </div>
          )}

          {/* Incoming active UP NEXT track sliding in right */}
          <div
            key={`in-${nextCue.song_id}-${upNextSeq}`}
            className={`relative z-10 flex items-center gap-2.5 px-2.5 py-2 ${
              upNextSeq > 0 ? "upnext-in" : ""
            }`}
          >
            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-[#16151f]">
              {nextCue.artwork_url ? (
                <img
                  src={nextCue.artwork_url}
                  alt=""
                  decoding="async"
                  className="h-full w-full object-cover object-center"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-xs text-[#c4b5fd]">
                  ♪
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-[#a19e99]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]/85" />
                <span>Up Next</span>
                <span className="text-[#7c7873]">·</span>
                <span className="uppercase text-[#c4b5fd]">{nextCue.language}</span>
              </div>
              <div className="mt-0.5 truncate font-display text-sm font-bold leading-snug text-[#f5f0e8]">
                {nextCue.title}
              </div>
              <div className="truncate text-[11px] text-[#a19e99]">
                {nextCue.artist}
                {nextCue.entry_sec > 0 && nextCue.exit_sec
                  ? ` · ${fmtTime(nextCue.entry_sec)}–${fmtTime(nextCue.exit_sec)}`
                  : ""}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clean Floating Capsule Console Dock */}
      <div className="chrome-panel relative z-10 mt-1.5 shrink-0 rounded-[20px] p-2 sm:mt-3 sm:rounded-[28px] sm:p-4">
        {/* Agent Telemetry & Controls (stacked cleanly on mobile, single row on desktop) */}
        <div className="mb-1.5 flex flex-col gap-1.5 border-b border-[#f5f0e8]/[0.08] pb-1.5 sm:mb-3 sm:gap-2.5 sm:pb-3 lg:flex-row lg:items-center lg:gap-3 [@media(max-height:500px)]:hidden">
          {/* Status / Narration Line — full width on mobile so ticker never clips! */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-widest text-[#ddd6fe] sm:text-[10px]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
              OFFICIAL
            </div>
            <TickerLine text={agentNarration} />
          </div>

          {/* Modes, Mood & Quick Actions — ZERO clipping grid on mobile, inline on desktop */}
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-2">
            {onContextChange && !state.finished && (ctxEnabled.riders || ctxEnabled.room || ctxEnabled.party) && (
              <div className="flex flex-wrap items-center gap-1.5 lg:flex-nowrap lg:shrink-0 lg:gap-1">
                {(
                  [
                    { id: "riders", label: "🏍 Riders" },
                    { id: "room", label: "🛏 Room" },
                    { id: "party", label: "🎉 Party" },
                  ] as const
                )
                  .filter((ctx) => ctxEnabled[ctx.id])
                  .map((ctx) => {
                  const active = listeningContext === ctx.id;
                  return (
                    <button
                      key={ctx.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        const next = active ? "auto" : ctx.id;
                        void onContextChange(next);
                        setTransient({
                          text:
                            next === "auto"
                              ? "Mode toggle OFF · playing balanced trending official mix"
                              : `${ctx.label} mode ON · jumping to ${ctx.label.replace(/^[^\s]+\s*/, "")} tracks`,
                          until: Date.now() + 4500,
                        });
                      }}
                      className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1.5 font-mono text-[10px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c4b5fd] active:scale-[0.96] lg:flex-none lg:py-1 ${
                        active
                          ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c] shadow-[0_0_14px_rgba(196,181,253,0.42)]"
                          : "border-white/12 bg-white/[0.03] text-[#a19e99] hover:border-[#c4b5fd]/50 hover:text-white"
                      }`}
                    >
                      <span>{ctx.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-nowrap lg:shrink-0">
              <div className="flex min-w-0 items-center gap-1.5">
              {onMoodChange && !state.finished && (
                <div className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={moodOpen}
                    aria-pressed={activeMood !== "all"}
                    onClick={() => {
                      setLangOpen(false);
                      setMoodOpen((o) => !o);
                    }}
                    className={`flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 font-mono text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c4b5fd] lg:py-1 ${
                      activeMood !== "all" || moodOpen
                        ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c] shadow-[0_0_14px_rgba(196,181,253,0.4)]"
                        : "border-[#c4b5fd]/35 bg-[#c4b5fd]/10 text-[#ede9fe] hover:border-[#c4b5fd]/70"
                    }`}
                  >
                    <span>
                      {MOOD_SELECTOR_OPTIONS.find((m) => m.id === activeMood)?.emoji ?? "✦"}
                    </span>
                    <span className="truncate">
                      {activeMood === "all"
                        ? "Mood"
                        : MOOD_SELECTOR_OPTIONS.find((m) => m.id === activeMood)?.label ?? activeMood}
                    </span>
                  </button>
                  {activeMood !== "all" && (
                    <button
                      type="button"
                      aria-label="Clear selected mood"
                      onClick={() => {
                        void onMoodChange("all");
                        setMoodOpen(false);
                        setTransient({
                          text: "Mood cleared · playing balanced official mix",
                          until: Date.now() + 4500,
                        });
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 text-[10px] text-[#d6d0c7] transition hover:border-white/40 hover:text-white"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )}

              {onLanguageChange && !state.finished && (
                <div className="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={langOpen}
                    aria-pressed={activeLanguage !== "all"}
                    onClick={() => {
                      setMoodOpen(false);
                      setLangOpen((o) => !o);
                    }}
                    className={`flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 font-mono text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c4b5fd] lg:py-1 ${
                      activeLanguage !== "all" || langOpen
                        ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c] shadow-[0_0_14px_rgba(196,181,253,0.4)]"
                        : "border-[#c4b5fd]/35 bg-[#c4b5fd]/10 text-[#ede9fe] hover:border-[#c4b5fd]/70"
                    }`}
                  >
                    <span>
                      {LANGUAGE_SELECTOR_OPTIONS.find((l) => l.id === activeLanguage)?.emoji ?? "🌐"}
                    </span>
                    <span className="truncate">
                      {activeLanguage === "all"
                        ? "Language"
                        : LANGUAGE_SELECTOR_OPTIONS.find((l) => l.id === activeLanguage)?.label ?? activeLanguage}
                    </span>
                  </button>
                  {activeLanguage !== "all" && (
                    <button
                      type="button"
                      aria-label="Clear selected language"
                      onClick={() => {
                        void onLanguageChange("all");
                        setLangOpen(false);
                        setTransient({
                          text: "Language filter OFF · playing your balanced regional & trending mix",
                          until: Date.now() + 4500,
                        });
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 text-[10px] text-[#d6d0c7] transition hover:border-white/40 hover:text-white"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )}
              </div>

              {!state.finished && activeCue && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openFloatingMini()}
                    title="Pop out always-on-top floating Mini Player"
                    className={`hidden rounded-full border px-3 py-1 font-mono text-[10px] font-medium transition md:inline-flex md:items-center md:gap-1 ${
                      miniOpen
                        ? "border-[#c4b5fd] bg-[#c4b5fd]/20 text-[#ede9fe]"
                        : "border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
                    }`}
                  >
                    ⧉ {miniOpen ? "MINI OPEN" : "MINI"}
                  </button>
                  {canEditCuts && (
                    <button
                      onClick={() => setEditingCue(activeCue)}
                      title="Adjust hook IN/OUT"
                      aria-label="Edit cut"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] font-mono text-[11px] font-medium text-[#f5f0e8] transition hover:border-[#f5f0e8]/35 sm:w-auto sm:px-3"
                    >
                      ✂ <span className="ml-1 hidden xl:inline">CUT</span>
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
                    aria-label="Remove next song"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] font-mono text-[11px] font-medium text-[#d6d0c7] transition hover:border-[#f5f0e8]/35 hover:text-white disabled:opacity-30 sm:w-auto sm:px-3"
                  >
                    ✕<span className="ml-1 hidden xl:inline"> NEXT</span>
                  </button>
                  <button
                    onClick={() => setPlayNextOpen(true)}
                    title="Search YouTube or catalog to queue next"
                    aria-label="Play next"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/14 font-mono text-[11px] font-semibold text-[#ede9fe] transition hover:border-[#c4b5fd] hover:bg-[#c4b5fd]/25 hover:text-white sm:w-auto sm:px-3"
                  >
                    ＋<span className="ml-1 hidden xl:inline"> PLAY NEXT</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Expandable Mood Selector Tray (horizontal scroll on phones, wrap on desktop) */}
        {moodOpen && onMoodChange && !state.finished && (
          <div className="no-scrollbar mb-2.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-[#f5f0e8]/[0.08] pb-2.5 sm:mb-3 sm:flex-wrap sm:overflow-visible sm:pb-3">
            {MOOD_SELECTOR_OPTIONS.map((m) => {
              const selected = activeMood === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    const next = selected && m.id !== "all" ? "all" : m.id;
                    void onMoodChange(next);
                    setMoodOpen(false);
                    setTransient({
                      text:
                        next === "all"
                          ? "Mood cleared · playing balanced official mix"
                          : `${m.emoji} Mood: ${m.label} · smoothly queuing matching tracks`,
                      until: Date.now() + 5000,
                    });
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition active:scale-[0.97] ${
                    selected
                      ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                      : "border-white/12 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
                  }`}
                >
                  {m.emoji} {m.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Expandable Language Selector Tray (only chosen language plays more!) */}
        {langOpen && onLanguageChange && !state.finished && (
          <div className="no-scrollbar mb-2.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-[#f5f0e8]/[0.08] pb-2.5 sm:mb-3 sm:flex-wrap sm:overflow-visible sm:pb-3">
            {LANGUAGE_SELECTOR_OPTIONS.map((lang) => {
              const selected = activeLanguage === lang.id;
              return (
                <button
                  key={lang.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    const next = selected && lang.id !== "all" ? "all" : lang.id;
                    void onLanguageChange(next);
                    setLangOpen(false);
                    setTransient({
                      text:
                        next === "all"
                          ? "Language filter OFF · playing your balanced regional & trending mix"
                          : `${lang.emoji} ${lang.label} ON · playing ${lang.label} tracks`,
                      until: Date.now() + 5000,
                    });
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition active:scale-[0.97] ${
                    selected
                      ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                      : "border-white/12 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
                  }`}
                >
                  {lang.emoji} {lang.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Clean 2-Button Transport Dock */}
        {state.finished ? (
          <div className="flex gap-3">
            <BigActionButton onClick={onNewSet} primary>
              NEW SET
            </BigActionButton>
          </div>
        ) : isPaused ? (
          <div className="flex gap-3">
            <BigActionButton onClick={() => engine.resume()} primary>
              <span className="inline-flex items-center justify-center gap-2">
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0" aria-hidden="true">
                  <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.68-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
                </svg>
                RESUME
              </span>
            </BigActionButton>
          </div>
        ) : (
          <div className="flex gap-2 sm:gap-3">
            <BigActionButton
              onClick={() => engine.togglePause()}
              disabled={!activeCue}
              className="md:hidden !px-3 !text-xs border-[#c4b5fd]/55 bg-[#c4b5fd]/14 text-[#ede9fe]"
            >
              <span className="inline-flex items-center justify-center gap-1.5">
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                  <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
                  <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
                </svg>
                PAUSE
              </span>
            </BigActionButton>
            <BigActionButton
              onClick={() => engine.skip()}
              primary
              disabled={!activeCue || state.crossfading || state.waiting !== null}
              className="max-md:!px-3 max-md:!text-xs"
            >
              {state.waiting ? "LOADING…" : "SKIP"}
            </BigActionButton>
            <BigActionButton
              onClick={triggerPlayFull}
              active={playFull}
              disabled={!activeCue}
              className="max-md:!px-3 max-md:!text-xs"
            >
              <span className="md:hidden">{state.playFullAll ? "FULL ON" : playFull ? "FULL" : "FULL"}</span>
              <span className="hidden md:inline">
                {state.playFullAll ? "PLAY FULL: ON (ALL)" : playFull ? "PLAYING FULL" : "PLAY FULL"}
              </span>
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

      <CuratorSongModal
        song={curatingCue}
        onClose={() => setCuratingCue(null)}
        onMoodsSaved={(songId, moods, tags) => {
          if (liveDeck?.cue?.song_id === songId) {
            liveDeck.cue.tags = tags;
          }
          setTransient({
            text: `⚑ Tagged with: ${moods.join(", ")}`,
            until: Date.now() + 5500,
          });
        }}
        onFlagged={(_songId, note) => {
          setTransient({
            text: `⚑ Flagged for title fix: ${note}`,
            until: Date.now() + 5500,
          });
        }}
        onRejected={(songId, title) => {
          setTransient({
            text: `⚑ Rejected "${title}" — removed from Discover`,
            until: Date.now() + 5500,
          });
          if (activeCue?.song_id === songId) {
            engine.skip();
          }
        }}
      />

      {playNextOpen && (
        <PlayNextModal
          playedIds={playedIds()}
          liveId={activeCue?.song_id ?? null}
          onClose={() => setPlayNextOpen(false)}
          onPick={(cue) => {
            setPlayNextOpen(false);
            engine.playNext(cue);
            onAutoplayFromSeed?.(cue);
            setTransient({
              text: `Your pick: ${cue.title} · queuing similar official songs`,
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

      <LikeAuthModal
        song={authModalSong}
        onClose={() => setAuthModalSong(null)}
        onSuccess={(_user, targetSong) => {
          setAuthModalSong(null);
          setLikeAuthed(true);
          onAuthChange?.();
          void persistLike(targetSong, true);
        }}
      />
    </main>
  );
}
