"use client";

import gsap from "gsap";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ChristmasFX, ShaadiFX } from "@/components/chrome/FestiveOverlays";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { NowPlaying } from "@/components/player/NowPlaying";
import {
  fetchCatalog,
  fetchCategories,
  fetchCutFixes,
  fetchMore,
  fetchNavItems,
  fetchPartyModes,
  fetchSet,
  fetchSongsByIds,
  freeSetsUsed,
  markFreeSetUsed,
  REPLAY_STORAGE_KEY,
  savePendingSet,
  saveSet,
  signIn,
  useMe,
} from "@/lib/client/api";
import { PlayerEngine, type EngineEvent, type EngineState } from "@/lib/client/player-engine";
import {
  captureSource,
  getLastDiscoverBatchIds,
  getLastPlayedSongId,
  getRecentPlayHistory,
  getRecentlyPlayedIds,
  getRecentlySkippedIds,
  isIOS,
  keepAwake,
  logJump,
  logSkip,
  recordLastDiscoverBatch,
  recordRecentlyPlayed,
  reportEvent,
  reportIosVote,
  sessionId,
  setActiveTelemetryUser,
} from "@/lib/client/telemetry";
import { expandLanguages, expandSubtypes, LANGUAGES, occasionOf, xmasOf } from "@/lib/domain/catalog-meta";
import type { ListeningContext } from "@/lib/music/audio-profile";
import type { CategoryRecord, CrowdSize, NavItemRecord, OccasionId, PartyAnswers, PartyModeRecord, SavedSongEntry, SetBuildResponse, SongCue, TimeVibe, XmasKindId } from "@/lib/domain/types";
import { FreeLimitPaywall, WelcomeOnboarding } from "./OnboardingAndPaywall";
import { PartyWizard } from "./PartyWizard";
import { SetReview } from "./SetReview";
import { SetSummary } from "./SetSummary";

const PLAYED_MILESTONES = new Set([1, 3, 5, 10, 20, 30, 50, 75, 100]);
const TAGLINES = [
  "Liquid metal drops straight into the hook.",
  "Every song starts at the peak.",
  "Plug in. Sculpt the room. Crossfade.",
  "No dead air. Zero intro lag.",
  "Autonomous AI aux, engineered in chrome.",
];

interface ShowcaseTile {
  song_id: string;
  title: string;
  artist: string;
  artwork_url: string;
  tag: string;
}

const DESKTOP_TILE_POSITIONS = [
  "left-[3.5%] top-[10%] -rotate-3",
  "right-[3.5%] top-[10%] rotate-3",
  "left-[6%] top-[40%] rotate-2",
  "right-[6%] top-[39%] -rotate-2",
  "left-[3.5%] bottom-[16%] rotate-3",
  "right-[3.5%] bottom-[16%] -rotate-3",
  "left-[20%] top-[6%] rotate-1",
  "right-[20%] bottom-[8%] -rotate-1",
];

function PopTileCard({
  tile,
  wrapperClass = "",
  tiltClass = "",
}: {
  tile: ShowcaseTile;
  wrapperClass?: string;
  tiltClass?: string;
}) {
  return (
    <div className={`${wrapperClass} ${tiltClass}`}>
      <div
        data-pop-tile
        className="flex items-center gap-2.5 rounded-2xl border border-[#f5f0e8]/14 bg-[#121118]/78 p-1.5 pr-3 shadow-[0_14px_34px_rgba(0,0,0,0.48)] backdrop-blur-xl will-change-transform sm:p-2 sm:pr-3.5"
      >
        <img
          src={tile.artwork_url}
          alt=""
          loading="eager"
          decoding="async"
          className="h-9 w-9 shrink-0 rounded-xl object-cover sm:h-10 sm:w-10"
        />
        <div className="min-w-0 text-left">
          <div className="truncate font-display text-[11px] font-bold leading-tight text-[#f5f0e8] sm:text-xs">
            {tile.title}
          </div>
          <div className="truncate font-mono text-[9px] tracking-wider text-[#a19e99]">
            {tile.artist}
          </div>
        </div>
      </div>
    </div>
  );
}

function SplashView({ children }: { children?: React.ReactNode }) {
  const rootRef = useRef<HTMLElement | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [tiles, setTiles] = useState<ShowcaseTile[]>([]);

  useEffect(() => {
    setLine(TAGLINES[Math.floor(Math.random() * TAGLINES.length)]);
  }, []);

  useEffect(() => {
    if (children) return;
    let active = true;
    fetch("/api/songs/showcase", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { items?: ShowcaseTile[] }) => {
        if (active && Array.isArray(d.items) && d.items.length) {
          setTiles(d.items.slice(0, 8));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [children]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.fromTo(
        "[data-splash-mark]",
        { scale: 0.72, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.6)" },
      )
        .fromTo(
          "[data-splash-letter]",
          { y: 22, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.42, stagger: 0.05 },
          "-=0.28",
        )
        .fromTo(
          "[data-splash-sub]",
          { y: 10, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.34, stagger: 0.06 },
          "-=0.2",
        );

      gsap.to("[data-splash-mark]", {
        y: -5,
        duration: 2.1,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
      });

      gsap.fromTo(
        "[data-splash-rail]",
        { xPercent: -110 },
        { xPercent: 220, duration: 1.3, repeat: -1, ease: "power2.inOut" },
      );
    }, el);

    return () => ctx.revert();
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !tiles.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const ctx = gsap.context(() => {
      const popEls = gsap.utils.toArray<HTMLElement>("[data-pop-tile]");
      gsap.fromTo(
        popEls,
        { scale: 0.78, opacity: 0, y: 16 },
        {
          scale: 1,
          opacity: 1,
          y: 0,
          duration: 0.52,
          stagger: 0.09,
          ease: "back.out(1.4)",
          onComplete: () => {
            popEls.forEach((node, i) => {
              gsap.to(node, {
                y: i % 2 === 0 ? -6 : 6,
                duration: 2.4 + (i % 3) * 0.45,
                repeat: -1,
                yoyo: true,
                ease: "sine.inOut",
                delay: i * 0.12,
              });
            });
          },
        },
      );
    }, el);

    return () => ctx.revert();
  }, [tiles]);

  const mobileTop = tiles.slice(0, 2);
  const mobileBottom = tiles.slice(2, 4);

  return (
    <main
      ref={rootRef}
      className="relative z-10 flex min-h-dvh flex-col items-center justify-center overflow-hidden px-5 py-6 text-center"
    >
      {/* Mobile Safe-Zone Non-Overlapping Popping Songs (1+1 on short phones, 2+2 on tall phones) */}
      {!children && tiles.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col justify-between px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] md:hidden [@media(max-height:520px)]:hidden"
        >
          <div className="flex flex-col gap-2">
            {mobileTop.map((tile, idx) => (
              <PopTileCard
                key={`mt-${tile.song_id}`}
                tile={tile}
                wrapperClass={`max-w-[78%] sm:max-w-[230px] ${
                  idx === 0 ? "self-start" : "self-end [@media(max-height:680px)]:hidden"
                }`}
                tiltClass={idx === 0 ? "-rotate-2" : "rotate-2"}
              />
            ))}
          </div>

          <div className="min-h-[240px] flex-1 [@media(max-height:680px)]:min-h-[220px]" />

          <div className="flex flex-col gap-2">
            {mobileBottom.map((tile, idx) => (
              <PopTileCard
                key={`mb-${tile.song_id}`}
                tile={tile}
                wrapperClass={`max-w-[78%] sm:max-w-[230px] ${
                  idx === 0 ? "self-end" : "self-start [@media(max-height:680px)]:hidden"
                }`}
                tiltClass={idx === 0 ? "-rotate-2" : "rotate-2"}
              />
            ))}
          </div>
        </div>
      )}

      {/* Desktop Outer-Perimeter Popping Songs Field */}
      {!children && tiles.length > 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden overflow-hidden md:block">
          {tiles.map((tile, idx) => (
            <PopTileCard
              key={`dt-${tile.song_id}`}
              tile={tile}
              wrapperClass={`absolute max-w-[220px] ${DESKTOP_TILE_POSITIONS[idx % DESKTOP_TILE_POSITIONS.length]}`}
            />
          ))}
        </div>
      )}

      {/* Open Floating Hero (no heavy opaque box cutting through songs) */}
      <div className="relative z-10 flex w-full max-w-md flex-col items-center px-4 py-3">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-10 -inset-y-8 -z-10 rounded-full bg-[radial-gradient(closest-side,rgba(9,9,13,0.72),rgba(9,9,13,0.32)_55%,transparent)]"
        />

        <div data-splash-mark className="relative mb-5 flex items-center justify-center will-change-transform">
          <span
            aria-hidden="true"
            className="splash-ring-pulse pointer-events-none absolute h-20 w-20 rounded-full border border-[#c4b5fd]/40"
          />
          <span
            aria-hidden="true"
            className="splash-ring-pulse pointer-events-none absolute h-20 w-20 rounded-full border border-[#f5f0e8]/25 [animation-delay:0.9s]"
          />
          <BrandMark className="relative h-14 w-14 rounded-full shadow-[0_0_46px_rgba(196,181,253,0.45)] sm:h-16 sm:w-16" />
        </div>

        <h1
          aria-label="VYBE"
          className="flex items-center justify-center font-display text-[clamp(48px,11vw,78px)] font-bold leading-none tracking-[-0.03em]"
        >
          {"VYBE".split("").map((ch, idx) => (
            <span
              key={idx}
              data-splash-letter
              className="mercury-title inline-block will-change-transform"
            >
              {ch}
            </span>
          ))}
        </h1>

        <p
          data-splash-sub
          className="mt-2.5 font-mono text-[10px] uppercase tracking-[0.28em] text-[#c4b5fd]/95"
        >
          Popping Fresh Audio Sets
        </p>

        {!children && (
          <>
            <div
              data-splash-sub
              className="mt-6 h-[3px] w-44 overflow-hidden rounded-full bg-[#f5f0e8]/12 sm:w-52"
            >
              <div
                data-splash-rail
                className="h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#c4b5fd] to-[#f5f0e8] will-change-transform"
              />
            </div>

            <p
              data-splash-sub
              className={`mt-4 min-h-[1.2em] max-w-[280px] text-xs font-medium text-slate-200/85 sm:max-w-sm sm:text-sm ${
                line ? "" : "invisible"
              }`}
            >
              {line ?? "."}
            </p>
            <p data-splash-sub className="mt-4 max-w-xs text-[11px] text-slate-400">
              <Link href="/songs" className="text-slate-300 underline decoration-white/25 hover:text-white">
                Song lists
              </Link>{" "}
              ·{" "}
              <Link href="/playlists" className="text-slate-300 underline decoration-white/25 hover:text-white">
                Smart Playlists
              </Link>
            </p>
          </>
        )}
        {children && (
          <div data-splash-sub className="mt-7">
            {children}
          </div>
        )}
      </div>
    </main>
  );
}

export function LiquidChromePartyApp({
  initialMode,
}: {
  initialMode?: "discover";
} = {}) {
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<PlayerEngine | null>(null);

  const [engineEpoch, setEngineEpoch] = useState(0);
  const [engineReady, setEngineReady] = useState(false);
  const [playersMounted, setPlayersMounted] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [engineState, setEngineState] = useState<EngineState | null>(null);
  const [engineEvents, setEngineEvents] = useState<(EngineEvent & { n: number })[]>([]);
  const eventSeqRef = useRef(0);

  const [stage, setStage] = useState<"funnel" | "building" | "review" | "playing" | "summary" | "welcome">("funnel");
  const fromPopStateRef = useRef(false);
  const lastHistoryStageRef = useRef<string>("funnel");

  // Preserve playback, queue & player state across browser Back/Forward
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.history.state?.vybeStage) {
      window.history.replaceState({ vybeStage: "funnel" }, "", window.location.pathname + window.location.search);
    }
    const onPopState = (e: PopStateEvent) => {
      const target = e.state?.vybeStage as typeof stage | undefined;
      if (!target || target === "building") {
        fromPopStateRef.current = true;
        setStage("funnel");
        return;
      }
      fromPopStateRef.current = true;
      setStage(target);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (stage === "building") return;
    if (fromPopStateRef.current) {
      fromPopStateRef.current = false;
      lastHistoryStageRef.current = stage;
      return;
    }
    if (lastHistoryStageRef.current !== stage) {
      lastHistoryStageRef.current = stage;
      window.history.pushState({ vybeStage: stage }, "", window.location.pathname + window.location.search);
    }
  }, [stage]);
  const [shaadi, setShaadi] = useState<{ on: boolean; occasion: OccasionId | null }>({
    on: false,
    occasion: null,
  });
  const [christmas, setChristmas] = useState<{ on: boolean; kind: XmasKindId | null }>({
    on: false,
    kind: null,
  });

  const [catalog, setCatalog] = useState<{ counts: Record<string, number>; unsure: number } | null>(null);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [partyModes, setPartyModes] = useState<PartyModeRecord[]>([]);
  const [navItems, setNavItems] = useState<NavItemRecord[] | undefined>(undefined);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);

  const [funnelErr, setFunnelErr] = useState<string | null>(null);
  const [listeningContext, setListeningContext] = useState<ListeningContext>("auto");
  const listeningContextRef = useRef<ListeningContext>("auto");
  listeningContextRef.current = listeningContext;
  const [activeMood, setActiveMood] = useState<string>("all");
  const activeMoodRef = useRef<string>("all");
  activeMoodRef.current = activeMood;
  const [activeLanguage, setActiveLanguage] = useState<string>("all");
  const activeLanguageRef = useRef<string>("all");
  activeLanguageRef.current = activeLanguage;

  useEffect(() => {
    try {
      const saved = localStorage.getItem("vybe.context") as ListeningContext | null;
      if (saved === "riders" || saved === "room" || saved === "party" || saved === "auto") {
        setListeningContext(saved);
      }
      const savedMood = localStorage.getItem("vybe.mood");
      if (savedMood && savedMood.length <= 24) {
        setActiveMood(savedMood);
        activeMoodRef.current = savedMood;
      }
      const savedLang = localStorage.getItem("vybe.language");
      if (savedLang && savedLang.length <= 24) {
        setActiveLanguage(savedLang);
        activeLanguageRef.current = savedLang;
      }
    } catch {
      // ignore
    }
  }, []);

  const updateListeningContext = useCallback((ctx: ListeningContext) => {
    setListeningContext(ctx);
    listeningContextRef.current = ctx;
    try {
      localStorage.setItem("vybe.context", ctx);
    } catch {
      // ignore
    }
  }, []);

  const liveTrackStartRef = useRef<{ songId: string; startedMs: number; pausedMs: number; pausedAt: number | null } | null>(null);

  const [answers, setAnswers] = useState<PartyAnswers | null>(null);
  const [buildResult, setBuildResult] = useState<(SetBuildResponse & { fillersSet: Set<string> }) | null>(null);

  const moreCursorRef = useRef<string | null>(null);
  const moreBackoffRef = useRef(0);
  const fetchingMoreRef = useRef(false);
  const discoverModeRef = useRef(false);
  const discoverSeenIdsRef = useRef<Set<string>>(new Set());
  const discoverLastSeedRef = useRef<string | null>(null);
  const cleanupPlaybackRef = useRef<(() => void)[]>([]);
  const playedLogRef = useRef<SavedSongEntry[]>([]);
  const partyStartedAtRef = useRef(0);

  const [summarySongs, setSummarySongs] = useState<SavedSongEntry[]>([]);
  const [saveState, setSaveState] = useState<"saving" | "saved" | "failed" | null>(null);
  const [setName, setSetName] = useState("");
  const [savedPendingOnSignIn, setSavedPendingOnSignIn] = useState(false);

  const iosVariantRef = useRef<{ variant: number; askAt: number; asked?: boolean } | null>(null);
  const [iosAskSongNo, setIosAskSongNo] = useState<number | null>(null);

  const me = useMe();
  useEffect(() => {
    setActiveTelemetryUser(me.user?.id ?? null);
  }, [me.user?.id]);
  const finishPartyRef = useRef<() => void>(() => {});
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 1600);
    return () => clearTimeout(t);
  }, []);

  useEffect(captureSource, []);

  // Load initial catalog counts, dynamic categories, party modes & navbar items
  useEffect(() => {
    let cancelled = false;
    const load = (attempt: number) => {
      Promise.all([fetchCatalog(), fetchCategories(), fetchPartyModes(), fetchNavItems()])
        .then(([res, cats, modes, nav]) => {
          if (!cancelled) {
            setCatalog(res);
            setCategories(cats);
            setCategoriesLoaded(true);
            setPartyModes(modes);
            if (nav !== null) setNavItems(nav);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          if (attempt < 3) setTimeout(() => load(attempt + 1), 1200 * attempt);
          else setCatalogErr(err instanceof Error ? err.message : "Catalog error");
        });
    };
    load(1);
    return () => {
      cancelled = true;
    };
  }, []);

  // Mount dual YouTube players in clean SINGLE-TRACK mode (no overlapping song merge)
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host) return;
    let mode: "stop" | "single" = "stop";
    if (isIOS()) {
      mode = "single";
      iosVariantRef.current = { variant: 4, askAt: 4 };
    }
    const engine = new PlayerEngine(host, {
      handoff: mode,
      crossfadeMs: 0,
      styleHost: false,
      onDeckChange: setEngineState,
      onLog: (msg) => console.log("[VYBE]", msg),
      onEvent: (ev) => {
        const n = ++eventSeqRef.current;
        setEngineEvents((prev) => [...prev.slice(-19), { ...ev, n }]);
        if (ev.type === "live") {
          liveTrackStartRef.current = {
            songId: ev.cue.song_id,
            startedMs: Date.now(),
            pausedMs: 0,
            pausedAt: null,
          };
          recordRecentlyPlayed(ev.cue);
          playedLogRef.current.push({
            song_id: ev.cue.song_id,
            title: ev.cue.title,
            artist: ev.cue.artist,
            r: ev.cue.r,
          });
          const count = playedLogRef.current.length;
          // Log every track start to per-user persistent history (+ milestone global stats)
          reportEvent({
            type: PLAYED_MILESTONES.has(count) ? "played" : "live",
            song_id: ev.cue.song_id,
            title: ev.cue.title,
            artist: ev.cue.artist,
            video_id: ev.cue.youtube_ids[0] ?? null,
            at_sec: count,
            duration_sec: ev.cue.duration_sec,
            playback_source: discoverModeRef.current ? "discover" : "set",
            mood_context: activeMoodRef.current !== "all" ? activeMoodRef.current : null,
            language_context: activeLanguageRef.current !== "all" ? activeLanguageRef.current : ev.cue.language,
            to_sec: (Date.now() - partyStartedAtRef.current) / 1000,
          });
          if (iosVariantRef.current && count === iosVariantRef.current.askAt && !iosVariantRef.current.asked) {
            iosVariantRef.current.asked = true;
            setTimeout(() => setIosAskSongNo(count), 4000);
          }
        } else if (ev.type === "paused") {
          if (liveTrackStartRef.current && liveTrackStartRef.current.pausedAt === null) {
            liveTrackStartRef.current.pausedAt = Date.now();
          }
        } else if (ev.type === "resumed") {
          if (liveTrackStartRef.current && liveTrackStartRef.current.pausedAt !== null) {
            liveTrackStartRef.current.pausedMs += Date.now() - liveTrackStartRef.current.pausedAt;
            liveTrackStartRef.current.pausedAt = null;
          }
        } else if (ev.type === "complete") {
          const st = liveTrackStartRef.current;
          const realListened =
            st && st.songId === ev.cue.song_id
              ? Math.max(0, (Date.now() - st.startedMs - st.pausedMs) / 1000)
              : ev.duration;
          const dur = Math.max(1, ev.duration || ev.cue.duration_sec || 1);
          reportEvent({
            type: "complete",
            song_id: ev.cue.song_id,
            title: ev.cue.title,
            artist: ev.cue.artist,
            video_id: ev.cue.youtube_ids[0] ?? null,
            at_sec: ev.at,
            listened_sec: Math.min(dur, realListened),
            duration_sec: dur,
            completion_pct: 100,
            playback_source: discoverModeRef.current ? "discover" : "set",
            mood_context: activeMoodRef.current !== "all" ? activeMoodRef.current : null,
            language_context: activeLanguageRef.current !== "all" ? activeLanguageRef.current : ev.cue.language,
            to_sec: dur,
          });
        } else if (ev.type === "skip") {
          const item = [...playedLogRef.current].reverse().find((x) => x.song_id === ev.cue.song_id);
          if (item) item.skipped = true;
          const st = liveTrackStartRef.current;
          const realListened =
            st && st.songId === ev.cue.song_id
              ? Math.max(
                  0,
                  ((st.pausedAt ?? Date.now()) - st.startedMs - st.pausedMs) / 1000,
                )
              : Math.max(0, ev.at - (ev.cue.entry_sec || 0));
          const dur = Math.max(1, ev.cue.duration_sec || 210);
          logSkip(ev.cue.song_id, realListened);
          reportEvent({
            type: "skip",
            song_id: ev.cue.song_id,
            title: ev.cue.title,
            artist: ev.cue.artist,
            video_id: ev.cue.youtube_ids[0] ?? null,
            at_sec: realListened,
            listened_sec: realListened,
            duration_sec: dur,
            completion_pct: Math.min(100, Math.round((realListened / dur) * 100)),
            playback_source: discoverModeRef.current ? "discover" : "set",
            mood_context: activeMoodRef.current !== "all" ? activeMoodRef.current : null,
            language_context: activeLanguageRef.current !== "all" ? activeLanguageRef.current : ev.cue.language,
          });
        } else if (ev.type === "seek") {
          logJump(ev.cue.song_id, ev.from, ev.to);
          reportEvent({
            type: "seek",
            song_id: ev.cue.song_id,
            video_id: ev.cue.youtube_ids[0] ?? null,
            from_sec: ev.from,
            to_sec: ev.to,
            lang: ev.cue.language,
          });
        } else if (ev.type === "playfull") {
          reportEvent({
            type: "playfull",
            song_id: ev.cue.song_id,
            video_id: ev.cue.youtube_ids[0] ?? null,
            at_sec: ev.at,
          });
        } else if (ev.type === "unavailable") {
          reportEvent({
            type: "unavailable",
            song_id: ev.cue.song_id,
            video_id: `x:${ev.reasons.join(",")}`.slice(0, 20),
            at_sec: ev.waited,
            to_sec: (Date.now() - partyStartedAtRef.current) / 1000,
          });
        } else if (ev.type === "finished") {
          finishPartyRef.current();
        }
      },
    });
    engineRef.current = engine;
    setEngineReady(false);

    let unmounted = false;
    engine.init().then(
      () => {
        if (!unmounted) {
          setEngineReady(true);
          setPlayersMounted(true);
        }
      },
      (err) => {
        if (!unmounted) setYtError(err instanceof Error ? err.message : "YouTube unavailable");
      },
    );

    return () => {
      unmounted = true;
      engine.destroy();
      engineRef.current = null;
    };
  }, [engineEpoch, me.settings?.crossfade_ms]);

  // 3-minute cut-fix sync
  useEffect(() => {
    const applied = new Map<string, string>();
    const timer = setInterval(async () => {
      const eng = engineRef.current;
      if (!eng) return;
      try {
        const fixes = await fetchCutFixes(eng.heldSongIds());
        for (const [id, fix] of Object.entries(fixes)) {
          const sig = `${fix.entry_sec}|${fix.exit_sec}|${fix.play_full}`;
          if (applied.get(id) !== sig) {
            applied.set(id, sig);
            eng.applyCut(id, fix.entry_sec, fix.exit_sec, fix.play_full);
          }
        }
      } catch {
        // ignore
      }
    }, 180000);
    return () => clearInterval(timer);
  }, []);

  const clearLocks = useCallback(() => {
    cleanupPlaybackRef.current.forEach((fn) => fn());
    cleanupPlaybackRef.current = [];
  }, []);
  useEffect(() => clearLocks, [clearLocks]);

  // Auto-refill upcoming queue
  useEffect(() => {
    if (stage !== "playing") return;
    const timer = setInterval(() => {
      const eng = engineRef.current;
      const cursor = moreCursorRef.current;
      if (!eng || fetchingMoreRef.current || Date.now() < moreBackoffRef.current) return;
      if (eng.upcoming().length >= 10) return;

      if (discoverModeRef.current || cursor === "discover") {
        fetchingMoreRef.current = true;
        const exclude = [...new Set([...discoverSeenIdsRef.current, ...getRecentlyPlayedIds()])].slice(-200);
        const skipped = getRecentlySkippedIds().slice(0, 100);
        const upcoming = eng.upcoming();
        const seedId =
          upcoming[upcoming.length - 1]?.song_id ??
          discoverLastSeedRef.current ??
          getLastPlayedSongId();
        fetch("/api/discover", {
          method: "POST",
          headers: { "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            count: 16,
            context: listeningContextRef.current,
            mood: activeMoodRef.current !== "all" ? activeMoodRef.current : undefined,
            language: activeLanguageRef.current !== "all" ? activeLanguageRef.current : undefined,
            clientHour: new Date().getHours(),
            clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            session: sessionId(),
            seedId,
            exclude,
            skipped,
            recentPlayed: getRecentPlayHistory(),
          }),
        })
          .then((r) => r.json())
          .then((data: { cues?: SongCue[] }) => {
            const fresh = (data.cues ?? []).filter((c) => !discoverSeenIdsRef.current.has(c.song_id));
            if (!fresh.length) return;
            fresh.forEach((c) => discoverSeenIdsRef.current.add(c.song_id));
            discoverLastSeedRef.current = fresh[fresh.length - 1].song_id;
            engineRef.current?.append(fresh);
          })
          .catch(() => {
            moreBackoffRef.current = Date.now() + 15000;
          })
          .finally(() => {
            fetchingMoreRef.current = false;
          });
        return;
      }

      if (!cursor) return;
      fetchingMoreRef.current = true;
      fetchMore(cursor)
        .then((res) => {
          if (moreCursorRef.current === cursor) {
            moreCursorRef.current = res.more;
            engineRef.current?.append(res.cues);
          }
        })
        .catch(() => {
          moreBackoffRef.current = Date.now() + 20000;
        })
        .finally(() => {
          fetchingMoreRef.current = false;
        });
    }, 5000);
    return () => clearInterval(timer);
  }, [stage]);

  const [funnelKey, setFunnelKey] = useState(0);

  const handleShaadi = useCallback((on: boolean, occasion: OccasionId | null) => {
    setShaadi((prev) => (prev.on === on && prev.occasion === occasion ? prev : { on, occasion }));
  }, []);

  const handleChristmas = useCallback((on: boolean, kind: XmasKindId | null) => {
    setChristmas((prev) => (prev.on === on && prev.kind === kind ? prev : { on, kind }));
  }, []);

  const resetHome = useCallback(() => {
    if (stage === "playing") {
      clearLocks();
      setEngineState(null);
      setEngineEvents([]);
      setEngineEpoch((e) => e + 1);
    }
    setAnswers(null);
    setBuildResult(null);
    discoverModeRef.current = false;
    discoverSeenIdsRef.current.clear();
    discoverLastSeedRef.current = null;
    setShaadi({ on: false, occasion: null });
    setChristmas({ on: false, kind: null });
    setFunnelKey((k) => k + 1);
    setStage("funnel");
  }, [stage, clearLocks]);

  const endPartyToSummary = useCallback(() => {
    const played = playedLogRef.current.slice();
    if (!played.length) {
      resetHome();
      return;
    }
    clearLocks();
    setEngineState(null);
    setEngineEvents([]);
    setEngineEpoch((e) => e + 1);
    setSummarySongs(played);
    setSaveState(null);
    setSetName("");
    setStage("summary");
  }, [clearLocks, resetHome]);

  finishPartyRef.current = endPartyToSummary;

  const startParty = useCallback(
    (cues: SongCue[]) => {
      const eng = engineRef.current;
      if (!eng || !engineReady) return;
      playedLogRef.current = [];
      partyStartedAtRef.current = Date.now();
      if (!me.user) markFreeSetUsed();
      eng.setMinDuration(discoverModeRef.current ? 60 : 0);
      eng.setPlayFullAll(false);
      eng.start(cues);
      moreCursorRef.current = buildResult?.more ?? null;
      moreBackoffRef.current = 0;
      setStage("playing");
      cleanupPlaybackRef.current.push(keepAwake());

      if (answers) {
        reportEvent({
          type: "start",
          song_id: `${answers.languages.join("+")}|${answers.time}|${answers.crowd}`.slice(0, 160),
          at_sec: cues.length,
        });
      }
    },
    [engineReady, me.user, buildResult?.more, answers],
  );

  const launchDiscover = useCallback((overrideCtx?: ListeningContext, autoStart = false) => {
    const chosenCtx = overrideCtx ?? listeningContextRef.current;
    if (overrideCtx) updateListeningContext(overrideCtx);
    setFunnelErr(null);
    setStage("building");
    discoverModeRef.current = true;
    discoverSeenIdsRef.current.clear();
    const lastBatch = getLastDiscoverBatchIds();
    const recent = [...new Set([...getRecentlyPlayedIds(), ...lastBatch])].slice(0, 180);
    const skipped = getRecentlySkippedIds().slice(0, 100);
    const seedId = getLastPlayedSongId();
    recent.forEach((id) => discoverSeenIdsRef.current.add(id));
    fetch("/api/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        count: 20,
        fresh: true,
        context: chosenCtx,
        mood: activeMoodRef.current !== "all" ? activeMoodRef.current : undefined,
        language: activeLanguageRef.current !== "all" ? activeLanguageRef.current : undefined,
        clientHour: new Date().getHours(),
        clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        nonce: Date.now() ^ Math.floor(Math.random() * 0x7fffffff),
        session: sessionId(),
        seedId,
        exclude: recent,
        skipped,
        recentPlayed: getRecentPlayHistory(),
      }),
    })
      .then((r) => r.json())
      .then(
        (data: {
          cues?: SongCue[];
          mix_meta?: { context_label?: string; hindi_ratio?: number; avg_bpm_step?: number };
        }) => {
          const cues = data.cues ?? [];
          if (!cues.length) {
            discoverModeRef.current = false;
            setFunnelErr("Could not load verified official Discover tracks right now.");
            setStage("funnel");
            return;
          }
          cues.forEach((c) => discoverSeenIdsRef.current.add(c.song_id));
          recordLastDiscoverBatch(cues.map((c) => c.song_id));
          discoverLastSeedRef.current = cues[cues.length - 1].song_id;
          const ctxLabel = data.mix_meta?.context_label ?? "Official Mix";
          const hindiPct =
            data.mix_meta?.hindi_ratio !== undefined
              ? ` · ${Math.round(data.mix_meta.hindi_ratio * 100)}% Hindi`
              : "";
          const a: PartyAnswers = {
            languages: ["hindi", "punjabi", "english"],
            subtypes: [],
            time: "peak",
            crowd: "medium",
            ai_prompt: `Discover · ${ctxLabel}`,
          };
          setAnswers(a);
          setBuildResult({
            cues,
            fillers: [],
            fillersSet: new Set(),
            note: `∞ ${ctxLabel} · Verified official single tracks${hindiPct}`,
            more: "discover",
          });
          if (autoStart && engineRef.current) {
            playedLogRef.current = [];
            partyStartedAtRef.current = Date.now();
            if (!me.user) markFreeSetUsed();
            engineRef.current.setMinDuration(60);
            engineRef.current.setPlayFullAll(false);
            engineRef.current.start(cues);
            moreCursorRef.current = "discover";
            moreBackoffRef.current = 0;
            setStage("playing");
            cleanupPlaybackRef.current.push(keepAwake());
          } else {
            setStage("review");
          }
        },
      )
      .catch(() => {
        discoverModeRef.current = false;
        setFunnelErr("Couldn't start Discover mode right now.");
        setStage("funnel");
      });
  }, [updateListeningContext, me.user]);

  // Single consolidated live Discover refresh helper (eliminates 3 duplicated fetch blocks)
  const refreshDiscoverQueue = useCallback(
    async (opts: {
      nextContext?: ListeningContext;
      nextMood?: string;
      nextLanguage?: string;
      switchImmediately?: boolean;
    }) => {
      const ctx = opts.nextContext ?? listeningContextRef.current;
      const mood = opts.nextMood ?? activeMoodRef.current;
      const lang = opts.nextLanguage ?? activeLanguageRef.current;
      if (!engineRef.current) return;

      discoverModeRef.current = true;
      moreCursorRef.current = "discover";
      const played = playedLogRef.current.map((s) => s.song_id);
      const exclude = [...new Set([...played, ...getRecentlyPlayedIds()])].slice(-180);
      try {
        const res = await fetch("/api/discover", {
          method: "POST",
          headers: { "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            count: 18,
            fresh: true,
            context: ctx,
            mood: mood !== "all" ? mood : undefined,
            language: lang !== "all" ? lang : undefined,
            clientHour: new Date().getHours(),
            clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            nonce: Date.now() ^ Math.floor(Math.random() * 0x7fffffff),
            session: sessionId(),
            exclude,
            skipped: getRecentlySkippedIds().slice(0, 100),
            recentPlayed: getRecentPlayHistory(),
          }),
        });
        const data = (await res.json()) as {
          cues?: SongCue[];
          mix_meta?: { strict_filters?: { empty_match?: boolean; message?: string | null } };
        };
        if (data.cues?.length) {
          setFunnelErr(null);
          data.cues.forEach((c) => discoverSeenIdsRef.current.add(c.song_id));
          discoverLastSeedRef.current = data.cues[data.cues.length - 1].song_id;
          // Record lightweight impression for the leading queued recommendation
          reportEvent({
            type: "song_impression",
            song_id: data.cues[0].song_id,
            playback_source: "discover",
            mood_context: mood !== "all" ? mood : null,
            language_context: lang !== "all" ? lang : null,
          });
          engineRef.current.requeue(data.cues);
          // Immediately transition WITHOUT logging a false skip!
          if (opts.switchImmediately) engineRef.current.switchNow();
        } else if (data.mix_meta?.strict_filters?.message) {
          setFunnelErr(data.mix_meta.strict_filters.message);
        }
      } catch {
        setFunnelErr("Could not refresh Discover queue right now.");
      }
    },
    [],
  );

  const handleContextSwitchLive = useCallback(
    async (nextCtx: ListeningContext) => {
      updateListeningContext(nextCtx);
      await refreshDiscoverQueue({
        nextContext: nextCtx,
        switchImmediately: nextCtx !== "auto",
      });
    },
    [updateListeningContext, refreshDiscoverQueue],
  );

  const handleMoodChangeLive = useCallback(
    async (moodId: string) => {
      setActiveMood(moodId);
      activeMoodRef.current = moodId;
      try {
        localStorage.setItem("vybe.mood", moodId);
      } catch {
        // ignore
      }
      reportEvent({
        type: "mood_selected",
        mood_context: moodId,
        language_context: activeLanguageRef.current !== "all" ? activeLanguageRef.current : null,
        playback_source: "discover",
      });
      await refreshDiscoverQueue({
        nextMood: moodId,
        switchImmediately: moodId !== "all",
      });
    },
    [refreshDiscoverQueue],
  );

  const handleLanguageChangeLive = useCallback(
    async (langId: string) => {
      setActiveLanguage(langId);
      activeLanguageRef.current = langId;
      try {
        localStorage.setItem("vybe.language", langId);
      } catch {
        // ignore
      }
      reportEvent({
        type: "language_selected",
        language_context: langId,
        mood_context: activeMoodRef.current !== "all" ? activeMoodRef.current : null,
        playback_source: "discover",
      });
      await refreshDiscoverQueue({
        nextLanguage: langId,
        switchImmediately: langId !== "all",
      });
    },
    [refreshDiscoverQueue],
  );

  const handleAutoplayFromSeed = useCallback((seedCue: SongCue) => {
    const exclude = [
      ...new Set([
        seedCue.song_id,
        ...playedLogRef.current.map((s) => s.song_id),
        ...getRecentlyPlayedIds(),
      ]),
    ].slice(-200);
    fetch("/api/autoplay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        seedSong: seedCue,
        context: listeningContextRef.current,
        mood: activeMoodRef.current !== "all" ? activeMoodRef.current : undefined,
        language: activeLanguageRef.current !== "all" ? activeLanguageRef.current : undefined,
        clientHour: new Date().getHours(),
        clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        session: sessionId(),
        exclude,
        skipped: getRecentlySkippedIds().slice(0, 100),
        recentPlayed: getRecentPlayHistory(),
        count: 14,
      }),
    })
      .then((r) => r.json())
      .then((data: { cues?: SongCue[] }) => {
        const fresh = (data.cues ?? []).filter((c) => c.song_id !== seedCue.song_id);
        const eng = engineRef.current;
        if (!eng || !fresh.length) return;
        fresh.forEach((c) => discoverSeenIdsRef.current.add(c.song_id));
        discoverLastSeedRef.current = fresh[fresh.length - 1].song_id;
        // Keep the user's searched pick first if it hasn't started playing yet
        const liveId = engineState?.live ? engineState.decks[engineState.live].cue?.song_id : null;
        if (liveId === seedCue.song_id) {
          eng.requeue(fresh);
        } else {
          eng.requeue([seedCue, ...fresh]);
        }
      })
      .catch(() => {});
  }, [engineState]);

  const handleRetune = async (next: PartyAnswers) => {
    const played = new Set(playedLogRef.current.map((s) => s.song_id));
    const res = await fetchSet(next, [...played], moreCursorRef.current);
    res.cues = res.cues.filter((c) => !played.has(c.song_id));
    engineRef.current?.requeue(res.cues);
    moreCursorRef.current = res.more;
    moreBackoffRef.current = 0;
    setAnswers(next);
    return res.cues[0]?.title ?? null;
  };

  // Auto-refresh Discover queue every time user comes back online
  useEffect(() => {
    const onOnline = () => {
      if (!discoverModeRef.current || fetchingMoreRef.current) return;
      fetchingMoreRef.current = true;
      const exclude = [...discoverSeenIdsRef.current].slice(-200);
      fetch("/api/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          count: 16,
          fresh: true,
          context: listeningContextRef.current,
          mood: activeMoodRef.current !== "all" ? activeMoodRef.current : undefined,
          language: activeLanguageRef.current !== "all" ? activeLanguageRef.current : undefined,
          clientHour: new Date().getHours(),
          clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          session: sessionId(),
          seedId: discoverLastSeedRef.current ?? getLastPlayedSongId(),
          exclude,
          skipped: getRecentlySkippedIds().slice(0, 100),
          recentPlayed: getRecentPlayHistory(),
        }),
      })
        .then((r) => r.json())
        .then((data: { cues?: SongCue[] }) => {
          const fresh = (data.cues ?? []).filter((c) => !discoverSeenIdsRef.current.has(c.song_id));
          if (!fresh.length) return;
          fresh.forEach((c) => discoverSeenIdsRef.current.add(c.song_id));
          discoverLastSeedRef.current = fresh[fresh.length - 1].song_id;
          if (stage === "playing") {
            engineRef.current?.append(fresh);
          } else if (stage === "review") {
            setBuildResult((prev) =>
              prev ? { ...prev, cues: fresh, note: "∞ Discover refreshed · back online with fresh songs" } : prev,
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          fetchingMoreRef.current = false;
        });
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [stage]);

  // Handle post-signin redirect (?signedin=1 / ?welcome=1) and stray /?code= fallback
  const handledAuthRef = useRef(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const strayCode = params.get("code");
    if (strayCode && !handledAuthRef.current) {
      handledAuthRef.current = true;
      window.location.replace(`/api/auth/callback?code=${encodeURIComponent(strayCode)}`);
      return;
    }
    if (!me.loaded || handledAuthRef.current) return;
    if (params.has("welcome") || params.has("signedin") || params.has("signin")) {
      handledAuthRef.current = true;
      window.history.replaceState(null, "", "/");
      if (me.user) {
        void savePendingSet().then(setSavedPendingOnSignIn);
        if (params.has("welcome") || !me.user.use_case) {
          setStage("welcome");
        }
      }
    }
  }, [me.loaded, me.user]);

  // Handle deep-link ?set=...&lang=...&kind=... or ?playlist=slug or ?ai=sessionId
  const autoDiscoverStartedRef = useRef(false);
  useEffect(() => {
    if (!playersMounted || !me.loaded || autoDiscoverStartedRef.current) return;
    if (initialMode === "discover") {
      autoDiscoverStartedRef.current = true;
      launchDiscover(undefined, true);
      return;
    }
    const params = new URLSearchParams(window.location.search);

    const playlistSlug = params.get("playlist");
    if (params.get("discover") === "1") {
      autoDiscoverStartedRef.current = true;
      window.history.replaceState(null, "", "/discover");
      launchDiscover(undefined, true);
      return;
    }
    if (playlistSlug) {
      window.history.replaceState(null, "", "/");
      setStage("building");
      const recent = getRecentlyPlayedIds().slice(0, 100).join(",");
      const skipped = getRecentlySkippedIds().slice(0, 60).join(",");
      fetch(
        `/api/playlists?slug=${encodeURIComponent(playlistSlug)}&recent=${encodeURIComponent(recent)}&skipped=${encodeURIComponent(skipped)}&t=${Date.now()}`,
        { cache: "no-store" },
      )
        .then((r) => r.json())
        .then((data: { playlist?: { title: string; rules?: { languages?: string[]; subtypes?: string[]; time?: TimeVibe; crowd?: CrowdSize } }; cues?: SongCue[] }) => {
          if (!data.cues?.length) return setStage("funnel");
          const rules = data.playlist?.rules;
          const a: PartyAnswers = {
            languages: rules?.languages ?? ["hindi", "punjabi", "english"],
            subtypes: rules?.subtypes ?? [],
            time: rules?.time ?? "peak",
            crowd: rules?.crowd ?? "medium",
          };
          setAnswers(a);
          setBuildResult({
            cues: data.cues,
            fillers: [],
            fillersSet: new Set(),
            note: `${data.playlist?.title ?? playlistSlug} · smart playlist ready`,
            more: null,
          });
          setStage("review");
        })
        .catch(() => setStage("funnel"));
      return;
    }

    const setTitle = params.get("set");
    if (setTitle) {
      window.history.replaceState(null, "", "/");
      const langs = expandLanguages((params.get("lang") ?? "").split(",")).filter((id) =>
        LANGUAGES.some((l) => l.id === id),
      );
      if (!langs.length) return;
      const subs = expandSubtypes((params.get("kind") ?? "").split(",")).filter((s) =>
        langs.includes(s.split(":")[0]),
      );
      const a: PartyAnswers = { languages: langs, subtypes: subs, time: "peak", crowd: "medium" };
      setAnswers(a);
      setStage("building");
      fetchSet(a)
        .then((res) => {
          setBuildResult({ ...res, note: `${setTitle.slice(0, 60)}, ready to play. Tap APPROVE & PLAY` });
          setStage("review");
        })
        .catch(() => setStage("funnel"));
    }
  }, [playersMounted, me.loaded]);

  // Handle saved-set / AI session replay via localStorage
  useEffect(() => {
    if (!playersMounted) return;
    let raw: { songs?: string[]; cues?: SongCue[]; answers?: PartyAnswers; note?: string; arc_summary?: string } | null = null;
    try {
      raw = JSON.parse(localStorage.getItem(REPLAY_STORAGE_KEY) ?? "null");
      localStorage.removeItem(REPLAY_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (!raw) return;

    if (raw.cues?.length) {
      setAnswers(
        raw.answers ?? { languages: ["hindi"], subtypes: [], time: "peak", crowd: "medium" },
      );
      setBuildResult({
        cues: raw.cues,
        fillers: [],
        fillersSet: new Set(),
        note: raw.note ?? "Ready to play",
        arc_summary: raw.arc_summary ?? null,
        more: null,
      });
      setStage("review");
      return;
    }

    if (raw.songs?.length) {
      setStage("building");
      fetchSongsByIds(raw.songs.slice(0, 300))
        .then((cues) => {
          if (!cues.length) return setStage("funnel");
          setAnswers(
            raw!.answers ?? { languages: [], subtypes: [], time: "peak", crowd: "medium" },
          );
          setBuildResult({
            cues,
            fillers: [],
            fillersSet: new Set(),
            note: raw!.note ?? "Your saved set",
            more: null,
          });
          setStage("review");
        })
        .catch(() => setStage("funnel"));
    }
  }, [playersMounted]);

  const activeShaadi = stage === "funnel" ? shaadi : { on: Boolean(answers?.occasion), occasion: answers?.occasion ?? null };
  const activeXmas = stage === "funnel" ? christmas : { on: Boolean(answers?.christmas), kind: xmasOf(answers?.christmas)?.id ?? null };

  const liveEnergy =
    stage === "playing" && engineState?.live
      ? engineState.decks[engineState.live].cue?.energy ?? 7
      : 5;

  const activeAccentHex = activeShaadi.on
    ? occasionOf(activeShaadi.occasion)?.accent ?? "#ffb703"
    : activeXmas.on
      ? xmasOf(activeXmas.kind)?.accent ?? "#ffd25e"
      : "#c4b5fd";

  const freeLimit = me.settings?.free_sets_limit ?? 3;
  const hitPaywall =
    stage === "funnel" &&
    me.loaded &&
    me.enabled &&
    !me.user &&
    me.settings?.guest_mode_enabled === false &&
    freeSetsUsed() >= freeLimit;

  let body: React.ReactNode;
  if (ytError) {
    body = (
      <SplashView>
        <p className="text-2xl text-white/80">Couldn&apos;t initialize YouTube playback.</p>
        <p className="mt-2 text-lg text-white/50">{ytError}</p>
        <button
          onClick={() => window.location.reload()}
          className="chrome-cta-primary mt-8 h-16 rounded-3xl px-10 font-display text-3xl"
        >
          TRY AGAIN
        </button>
      </SplashView>
    );
  } else if (!playersMounted || !splashDone) {
    body = <SplashView />;
  } else if (catalogErr) {
    body = (
      <SplashView>
        <p className="text-2xl text-white/80">Couldn&apos;t load music catalog.</p>
        <button
          onClick={() => window.location.reload()}
          className="chrome-cta-primary mt-8 h-16 rounded-3xl px-10 font-display text-3xl"
        >
          TRY AGAIN
        </button>
      </SplashView>
    );
  } else if (!catalog) {
    body = <SplashView />;
  } else if (hitPaywall) {
    body = <FreeLimitPaywall />;
  } else if (stage === "funnel") {
    body = (
      <PartyWizard
        key={`funnel-${funnelKey}`}
        counts={catalog.counts}
        categories={categories}
        categoriesLoaded={categoriesLoaded}
        partyModes={partyModes}
        navItems={navItems}
        error={funnelErr}
        me={me}
        onHome={resetHome}
        onDiscover={launchDiscover}
        listeningContext={listeningContext}
        onContextChange={updateListeningContext}
        onShaadi={handleShaadi}
        onChristmas={handleChristmas}
        onAiGenerated={({ answers: aiAnswers, cues, arc_summary }) => {
          setAnswers(aiAnswers);
          setBuildResult({
            cues,
            fillers: [],
            fillersSet: new Set(),
            note: "Synthesized by VYBE AI Architect",
            arc_summary,
            more: null,
          });
          setStage("review");
        }}
        onDone={(picked) => {
          setAnswers(picked);
          setFunnelErr(null);
          setStage("building");
          fetchSet(picked)
            .then((res) => {
              setBuildResult(res);
              setStage("review");
            })
            .catch(() => {
              setFunnelErr("Couldn't build that set right now. Try again.");
              setStage("funnel");
            });
        }}
      />
    );
  } else if (stage === "building") {
    body = <SplashView />;
  } else if (stage === "review" && buildResult && answers) {
    body = (
      <SetReview
        key={JSON.stringify(answers)}
        result={buildResult}
        ready={engineReady}
        onApprove={startParty}
        onBack={() => setStage("funnel")}
        onHome={resetHome}
      />
    );
  } else if (stage === "playing" && engineRef.current && engineState) {
    body = (
      <NowPlaying
        engine={engineRef.current}
        state={engineState}
        events={engineEvents}
        onNewSet={endPartyToSummary}
        onExit={endPartyToSummary}
        answers={answers}
        counts={catalog.counts}
        categories={categories}
        onRetune={handleRetune}
        playedIds={() => playedLogRef.current.map((s) => s.song_id)}
        canCurate={Boolean(me.user && (me.user.role === "admin" || me.user.is_curator))}
        listeningContext={listeningContext}
        onContextChange={handleContextSwitchLive}
        activeMood={activeMood}
        onMoodChange={handleMoodChangeLive}
        activeLanguage={activeLanguage}
        onLanguageChange={handleLanguageChangeLive}
        onAutoplayFromSeed={handleAutoplayFromSeed}
        onAuthChange={() => void me.refresh()}
      />
    );
  } else if (stage === "summary") {
    body = (
      <SetSummary
        songs={summarySongs}
        signInEnabled={me.enabled}
        signedIn={Boolean(me.user)}
        saved={saveState}
        name={setName}
        onName={setSetName}
        onNewSet={resetHome}
        tune={{ waiting: catalog.unsure, dj: me.user?.use_case === "dj" }}
        onSave={() => {
          if (!me.user) {
            signIn({ name: setName, answers, songs: summarySongs });
            return;
          }
          setSaveState("saving");
          saveSet({
            name: setName,
            answers: answers ?? { languages: ["hindi"], subtypes: [], time: "peak", crowd: "medium" },
            songs: summarySongs,
          }).then((id) => setSaveState(id ? "saved" : "failed"));
        }}
      />
    );
  } else if (stage === "welcome") {
    body = (
      <WelcomeOnboarding
        name={me.user?.name ?? null}
        setSaved={savedPendingOnSignIn}
        onDone={() => {
          void me.refresh();
          resetHome();
        }}
      />
    );
  } else {
    body = <SplashView />;
  }

  return (
    <div className="chrome-root">
      <LiquidChromeCanvas
        energy={liveEnergy}
        crossfading={Boolean(engineState?.crossfading)}
        paused={Boolean(engineState?.paused && stage === "playing")}
        accentHex={activeAccentHex}
        subtle={stage !== "funnel"}
      />
      <ShaadiFX on={activeShaadi.on} occasion={activeShaadi.occasion} calm={stage === "playing"} />
      <ChristmasFX on={activeXmas.on} kind={activeXmas.kind} calm={stage === "playing"} />

      {body}

      {stage !== "playing" && engineState?.live && !engineState.finished && (
        <button
          type="button"
          onClick={() => setStage("playing")}
          className="chrome-panel fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full border border-[#c4b5fd]/55 bg-[#15141d]/92 px-4 py-2.5 font-display text-xs font-bold text-[#ede9fe] shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-xl transition hover:border-[#c4b5fd] hover:bg-[#1e1c2b]"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#c4b5fd]" />
          <span className="max-w-[160px] truncate">
            {engineState.decks[engineState.live].cue?.title ?? "Back to Player"}
          </span>
          <span className="font-mono text-[10px] text-[#c4b5fd]">OPEN →</span>
        </button>
      )}

      {iosAskSongNo !== null && stage === "playing" && iosVariantRef.current && (
        <div
          role="dialog"
          aria-label="Quick question"
          className="chrome-panel fixed inset-x-[4vw] top-[16vh] z-40 mx-auto max-w-md rounded-2xl border-2 border-[var(--color-lime)] px-4 py-3"
        >
          <p className="font-display text-lg uppercase tracking-wide text-white">
            Did this song start quieter than the last one?
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => {
                reportIosVote(iosVariantRef.current!.variant, "quiet", iosAskSongNo);
                setIosAskSongNo(null);
              }}
              className="flex-1 rounded-full border border-white/30 px-3 py-2 font-display uppercase"
            >
              Yes, quieter
            </button>
            <button
              onClick={() => {
                reportIosVote(iosVariantRef.current!.variant, "same", iosAskSongNo);
                setIosAskSongNo(null);
              }}
              className="flex-1 rounded-full border border-white/30 px-3 py-2 font-display uppercase"
            >
              No, same
            </button>
          </div>
        </div>
      )}

      <div
        ref={playerHostRef}
        aria-hidden="true"
        className="lc-players"
        data-visible={stage === "playing" ? "true" : "false"}
      />
    </div>
  );
}
