/**
 * VYBE Unified Recommendation Engine v2 — Account-Isolated Taste Profile Builder
 * Separates:
 *   1. Long-term music taste (21-day half-life)
 *   2. Short-term session interest (4-hour half-life)
 * Across 9 preference dimensions: artist, genre, mood, language, era,
 * energy, BPM, time-of-day, and discovery-vs-familiarity.
 * Never mixes different users' events; handles cold-start gracefully.
 */

import type { SongCue } from "@/lib/domain/types";
import { buildTrackAudioProfile, type StoredTrackMetadata } from "@/lib/music/audio-profile";
import { classifySkipSeverity, deduplicateCanonicalEvents, timeDecayFactor } from "./events";
import type {
  AdaptiveSuppressionConfig,
  CanonicalMusicEvent,
  TimeWindow,
  TrackBehaviorStats,
  UserMusicProfile,
  UserTasteDimensions,
} from "./types";
import { DEFAULT_SUPPRESSION_CONFIG } from "./types";

function splitArtists(rawArtist: string): string[] {
  return (rawArtist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

function emptyDimensions(): UserTasteDimensions {
  return {
    artistAffinity: new Map(),
    genreAffinity: new Map(),
    moodAffinity: new Map(),
    languageAffinity: new Map(),
    eraAffinity: new Map(),
    energyPreference: null,
    bpmPreference: null,
    discoveryVsFamiliarity: 0.5,
    timeWindowMoods: {
      morning: new Map(),
      afternoon: new Map(),
      evening: new Map(),
      night: new Map(),
    },
    timeWindowLanguages: {
      morning: new Map(),
      afternoon: new Map(),
      evening: new Map(),
      night: new Map(),
    },
  };
}

function addScore(map: Map<string, number>, key: string | null | undefined, delta: number): void {
  const k = (key ?? "").trim().toLowerCase();
  if (!k || !Number.isFinite(delta) || delta === 0) return;
  map.set(k, (map.get(k) ?? 0) + delta);
}

function topKeys(map: Map<string, number>, limit: number): string[] {
  return [...map.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}

function songMoods(song: SongCue): string[] {
  const tags = (song.tags ?? [])
    .filter((t) => t.startsWith("mood:"))
    .map((t) => t.slice(5).trim().toLowerCase())
    .filter(Boolean);
  return tags.length > 0 ? [...new Set(tags)] : song.subtype ? [song.subtype.toLowerCase()] : [];
}

function eventTimeWindow(iso: string): TimeWindow {
  const ts = Date.parse(iso);
  const h = Number.isFinite(ts)
    ? Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          hour: "numeric",
          hour12: false,
        }).format(new Date(ts)),
      ) % 24
    : 19;
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 21) return "evening";
  return "night";
}

function emptyTrackStats(): TrackBehaviorStats {
  return {
    plays: 0,
    completions: 0,
    replays: 0,
    impressions: 0,
    totalSkips: 0,
    accidentalSkips: 0,
    earlySkips: 0,
    midSkips: 0,
    nearEndSkips: 0,
    recentSkips7d: 0,
    recentAppearances7d: 0,
    lastPlayedAt: null,
    lastSkippedAt: null,
    lastImpressionAt: null,
    avgCompletion: null,
    totalListenedSec: 0,
  };
}

export interface BuildProfileInput {
  userId: string | null; // Server-verified auth UID (null for anonymous)
  sessionId: string;
  events: CanonicalMusicEvent[];
  songsById: Map<string, SongCue>;
  storedMetadata?: Record<string, StoredTrackMetadata>;
  likedSongs?: { song_id: string; artist?: string }[];
  savedSongIds?: Set<string>;
  playlistSongIds?: Set<string>;
  nowMs?: number;
  config?: Partial<AdaptiveSuppressionConfig>;
}

/**
 * Builds one strictly isolated UserMusicProfile.
 * - Authenticated users ONLY consume events with `ev.user_id === userId`.
 * - Anonymous users ONLY consume events with `ev.user_id === null && ev.session_id === sessionId`.
 */
export function buildUserMusicProfile(input: BuildProfileInput): UserMusicProfile {
  const {
    userId,
    sessionId,
    songsById,
    storedMetadata = {},
    likedSongs = [],
    savedSongIds = new Set<string>(),
    playlistSongIds = new Set<string>(),
    nowMs = Date.now(),
  } = input;
  const cfg: AdaptiveSuppressionConfig = { ...DEFAULT_SUPPRESSION_CONFIG, ...input.config };
  const ownerKey = userId ? `user:${userId}` : `session:${sessionId || "anon"}`;

  // Strict account/session isolation — zero cross-user leakage
  const isolatedRaw = input.events.filter((ev) =>
    userId ? ev.user_id === userId : !ev.user_id && ev.session_id === sessionId,
  );
  const events = deduplicateCanonicalEvents(isolatedRaw);

  const longTerm = emptyDimensions();
  const shortTermSession = emptyDimensions();
  const trackStats = new Map<string, TrackBehaviorStats>();
  const artistRecentSkips = new Map<string, number>();
  const artistRecentPlays24h = new Map<string, number>();
  const likedSongIds = new Set<string>();
  const notInterestedSongIds = new Set<string>();
  const searchedSongIds = new Set<string>();
  const recentSessionSongIds: string[] = [];

  const getStats = (songId: string): TrackBehaviorStats => {
    let st = trackStats.get(songId);
    if (!st) {
      st = emptyTrackStats();
      trackStats.set(songId, st);
    }
    return st;
  };

  let ltEnergySum = 0;
  let ltEnergyW = 0;
  let ltBpmSum = 0;
  let ltBpmW = 0;
  let stEnergySum = 0;
  let stEnergyW = 0;
  let stBpmSum = 0;
  let stBpmW = 0;

  let totalPlays = 0;
  let totalCompletes = 0;
  let totalEarlySkips = 0;
  let totalReplays = 0;
  let totalListenSec = 0;

  const compSums = new Map<string, number>();
  const compCounts = new Map<string, number>();

  const sevenDaysAgo = nowMs - 7 * 24 * 3_600_000;
  const dayAgo = nowMs - 24 * 3_600_000;
  const sessionCutoff = nowMs - 6 * 3_600_000;
  const ltHalfLifeHours = cfg.longTermHalfLifeDays * 24;
  const stHalfLifeHours = cfg.shortTermHalfLifeHours;

  const applySignal = (
    song: SongCue,
    signal: number,
    ltWeight: number,
    stWeight: number,
    tw: TimeWindow,
    isRecentSession: boolean,
  ) => {
    const profile = buildTrackAudioProfile(song, storedMetadata[song.song_id]);
    const ltDelta = signal * ltWeight;
    const stDelta = signal * stWeight;

    for (const a of splitArtists(song.artist)) {
      addScore(longTerm.artistAffinity, a, ltDelta);
      if (isRecentSession) addScore(shortTermSession.artistAffinity, a, stDelta);
    }
    addScore(longTerm.genreAffinity, song.subtype, ltDelta);
    addScore(longTerm.languageAffinity, song.language, ltDelta);
    addScore(longTerm.eraAffinity, song.era, ltDelta * 0.6);

    const moods = songMoods(song);
    for (const m of moods) {
      addScore(longTerm.moodAffinity, m, ltDelta);
      if (signal > 0) addScore(longTerm.timeWindowMoods[tw], m, ltDelta);
      if (isRecentSession) {
        addScore(shortTermSession.moodAffinity, m, stDelta);
        if (signal > 0) addScore(shortTermSession.timeWindowMoods[tw], m, stDelta);
      }
    }
    if (signal > 0) {
      addScore(longTerm.timeWindowLanguages[tw], song.language, ltDelta);
    }
    if (isRecentSession) {
      addScore(shortTermSession.genreAffinity, song.subtype, stDelta);
      addScore(shortTermSession.languageAffinity, song.language, stDelta);
    }

    if (signal > 0) {
      ltEnergySum += profile.energy * ltDelta;
      ltEnergyW += ltDelta;
      ltBpmSum += profile.bpm * ltDelta;
      ltBpmW += ltDelta;
      if (isRecentSession) {
        stEnergySum += profile.energy * stDelta;
        stEnergyW += stDelta;
        stBpmSum += profile.bpm * stDelta;
        stBpmW += stDelta;
      }
    }
  };

  // 1. Explicit durable likes, saves & playlist additions (long-term anchors)
  for (const item of likedSongs) {
    if (!item?.song_id) continue;
    likedSongIds.add(item.song_id);
    const song = songsById.get(item.song_id);
    if (song) {
      applySignal(song, 3.0, 1.0, 0.35, "evening", false);
    } else if (item.artist) {
      for (const a of splitArtists(item.artist)) addScore(longTerm.artistAffinity, a, 2.2);
    }
  }
  for (const sid of savedSongIds) {
    const song = songsById.get(sid);
    if (song) applySignal(song, 2.2, 0.9, 0.2, "evening", false);
  }
  for (const pid of playlistSongIds) {
    const song = songsById.get(pid);
    if (song) applySignal(song, 1.4, 0.75, 0.1, "evening", false);
  }

  // 2. Chronological event processing (impressions kept strictly separate from plays!)
  const sorted = [...events].sort((a, b) => (Date.parse(a.occurred_at) || 0) - (Date.parse(b.occurred_at) || 0));

  for (const ev of sorted) {
    const ts = Date.parse(ev.occurred_at) || nowMs;
    const isRecentSession = ts >= sessionCutoff;
    const ltW = timeDecayFactor(ev.occurred_at, nowMs, ltHalfLifeHours);
    const stW = isRecentSession ? timeDecayFactor(ev.occurred_at, nowMs, stHalfLifeHours) : 0;
    const tw = eventTimeWindow(ev.occurred_at);

    // Explicit mood/language selections guide session direction without overwriting long-term taste
    if (ev.type === "mood_selected" && ev.mood_context && ev.mood_context !== "all") {
      addScore(shortTermSession.moodAffinity, ev.mood_context, 2.0 * Math.max(0.4, stW));
      continue;
    }
    if (ev.type === "language_selected" && ev.language_context && ev.language_context !== "all") {
      addScore(shortTermSession.languageAffinity, ev.language_context, 2.2 * Math.max(0.4, stW));
      continue;
    }

    if (!ev.song_id) continue;
    const song = songsById.get(ev.song_id);
    const stats = getStats(ev.song_id);
    if (ts >= sevenDaysAgo && ev.type !== "song_progress") {
      stats.recentAppearances7d += 1;
    }

    if (ev.type === "song_impression") {
      stats.impressions += 1;
      stats.lastImpressionAt = Math.max(stats.lastImpressionAt ?? 0, ts);
      continue;
    }

    if (ev.type === "song_progress") {
      if (typeof ev.listened_sec === "number" && ev.listened_sec > 0) {
        stats.totalListenedSec = Math.max(stats.totalListenedSec, ev.listened_sec);
      }
      continue;
    }

    if (ev.type === "song_liked") {
      likedSongIds.add(ev.song_id);
      if (song) applySignal(song, 3.2, ltW, stW, tw, isRecentSession);
      continue;
    }
    if (ev.type === "song_unliked") {
      likedSongIds.delete(ev.song_id);
      if (song) applySignal(song, -1.6, ltW, stW, tw, isRecentSession);
      continue;
    }
    if (ev.type === "song_saved" || ev.type === "playlist_added" || ev.type === "song_shared") {
      if (song) applySignal(song, 2.6, ltW, stW, tw, isRecentSession);
      continue;
    }
    if (ev.type === "playlist_removed") {
      if (song) applySignal(song, -1.1, ltW, stW, tw, isRecentSession);
      continue;
    }
    if (ev.type === "search_play_next") {
      searchedSongIds.add(ev.song_id);
      if (song) applySignal(song, 2.4, ltW, stW, tw, isRecentSession);
      if (isRecentSession) recentSessionSongIds.push(ev.song_id);
      continue;
    }
    if (ev.type === "not_interested") {
      notInterestedSongIds.add(ev.song_id);
      if (song) applySignal(song, -3.6, ltW, stW, tw, isRecentSession);
      continue;
    }

    if (ev.type === "song_started") {
      // Detect genuine replay if played previously > 20 minutes ago
      const prevPlay = stats.lastPlayedAt;
      const isReplay = prevPlay !== null && ts - prevPlay > 20 * 60_000;
      stats.plays += 1;
      stats.lastPlayedAt = Math.max(stats.lastPlayedAt ?? 0, ts);
      totalPlays += 1;
      if (isReplay) {
        stats.replays += 1;
        totalReplays += 1;
      }
      if (song) {
        if (ts >= dayAgo) {
          for (const a of splitArtists(song.artist)) {
            artistRecentPlays24h.set(a, (artistRecentPlays24h.get(a) ?? 0) + 1);
          }
        }
        applySignal(song, isReplay ? 2.4 : 0.65, ltW, stW, tw, isRecentSession);
      }
      if (isRecentSession) recentSessionSongIds.push(ev.song_id);
      continue;
    }

    if (ev.type === "song_replayed") {
      stats.replays += 1;
      stats.plays += 1;
      stats.lastPlayedAt = Math.max(stats.lastPlayedAt ?? 0, ts);
      totalReplays += 1;
      totalPlays += 1;
      if (song) applySignal(song, 2.8, ltW, stW, tw, isRecentSession);
      if (isRecentSession) recentSessionSongIds.push(ev.song_id);
      continue;
    }

    if (ev.type === "song_completed") {
      stats.completions += 1;
      stats.lastPlayedAt = Math.max(stats.lastPlayedAt ?? 0, ts);
      totalCompletes += 1;
      const dur = Math.max(60, ev.duration_sec ?? song?.duration_sec ?? 210);
      const lis = Math.min(dur, ev.listened_sec ?? dur);
      stats.totalListenedSec += lis;
      totalListenSec += lis;
      compSums.set(ev.song_id, (compSums.get(ev.song_id) ?? 0) + 1);
      compCounts.set(ev.song_id, (compCounts.get(ev.song_id) ?? 0) + 1);
      if (song) applySignal(song, 1.8, ltW, stW, tw, isRecentSession);
      if (isRecentSession) recentSessionSongIds.push(ev.song_id);
      continue;
    }

    if (ev.type === "song_skipped") {
      const dur = Math.max(60, ev.duration_sec ?? song?.duration_sec ?? 210);
      const lisRaw = ev.skip_position_sec ?? ev.listened_sec;
      const severity = classifySkipSeverity({
        listenedSec: lisRaw,
        durationSec: dur,
        accidentalSkipSec: cfg.accidentalSkipSec,
        earlySkipSec: cfg.earlySkipSec,
        nearEndCompletionPct: cfg.nearEndCompletionPct,
      });

      stats.totalSkips += 1;
      stats.lastSkippedAt = Math.max(stats.lastSkippedAt ?? 0, ts);
      if (ts >= sevenDaysAgo && severity !== "accidental") stats.recentSkips7d += 1;

      if (typeof lisRaw === "number" && lisRaw > 0) {
        const clamped = Math.min(dur, lisRaw);
        stats.totalListenedSec += clamped;
        totalListenSec += clamped;
        const pct = Math.min(1, clamped / dur);
        compSums.set(ev.song_id, (compSums.get(ev.song_id) ?? 0) + pct);
        compCounts.set(ev.song_id, (compCounts.get(ev.song_id) ?? 0) + 1);
      }

      if (severity === "accidental") {
        stats.accidentalSkips += 1;
        // Accidental interruption: negligible signal (0.0)
        continue;
      }

      let sig = -0.8;
      if (severity === "early") {
        stats.earlySkips += 1;
        totalEarlySkips += 1;
        sig = -2.2;
        if (song && ts >= sevenDaysAgo) {
          for (const a of splitArtists(song.artist)) {
            artistRecentSkips.set(a, (artistRecentSkips.get(a) ?? 0) + 1);
          }
        }
      } else if (severity === "mid") {
        stats.midSkips += 1;
        sig = -0.8;
      } else if (severity === "near_end") {
        stats.nearEndSkips += 1;
        sig = -0.15;
      }

      // Soften negative signal on an artist/mood when only 1 track was skipped — never wipe out whole taste
      if (song) applySignal(song, sig * 0.45, ltW, stW, tw, isRecentSession);
    }
  }

  for (const [sid, sum] of compSums.entries()) {
    const st = trackStats.get(sid);
    if (st) st.avgCompletion = Number((sum / Math.max(1, compCounts.get(sid) ?? 1)).toFixed(3));
  }

  // Adaptive temporary suppression (NEVER permanent bans; single skip NEVER suppresses!)
  const suppressedSongIds = new Set<string>();
  const repeatSuppressMs = cfg.repeatedSkipCooldownHours * 3_600_000;
  for (const [sid, st] of trackStats.entries()) {
    if (likedSongIds.has(sid)) continue; // Liked songs stay recoverable with softer cooldown
    const ageSinceSkip = st.lastSkippedAt ? nowMs - st.lastSkippedAt : Infinity;
    const hitWeeklyCap =
      st.earlySkips >= 2 &&
      st.recentAppearances7d >= Math.min(9, cfg.weeklyDislikedCap) &&
      ageSinceSkip < repeatSuppressMs;
    const repeatedEarlyRecently =
      st.earlySkips >= 2 && st.earlySkips >= st.completions + st.replays && ageSinceSkip < repeatSuppressMs;
    if (hitWeeklyCap || repeatedEarlyRecently) {
      suppressedSongIds.add(sid);
    }
  }

  longTerm.energyPreference = ltEnergyW > 0 ? Number((ltEnergySum / ltEnergyW).toFixed(3)) : null;
  longTerm.bpmPreference = ltBpmW > 0 ? Math.round(ltBpmSum / ltBpmW) : null;
  shortTermSession.energyPreference = stEnergyW > 0 ? Number((stEnergySum / stEnergyW).toFixed(3)) : null;
  shortTermSession.bpmPreference = stBpmW > 0 ? Math.round(stBpmSum / stBpmW) : null;

  // Discovery vs familiarity preference inferred from replay ratio vs unique plays
  const uniquePlayed = [...trackStats.values()].filter((s) => s.plays > 0).length;
  const replayRatio = totalPlays > 0 ? totalReplays / totalPlays : 0;
  const discoveryPref =
    uniquePlayed >= 3 ? Math.max(0.15, Math.min(0.9, Number((0.78 - replayRatio * 0.65).toFixed(2)))) : 0.65;
  longTerm.discoveryVsFamiliarity = discoveryPref;
  shortTermSession.discoveryVsFamiliarity = discoveryPref;

  const isColdStart = totalPlays + likedSongIds.size + totalCompletes < 3;
  const attempts = Math.max(1, totalPlays + totalEarlySkips);

  return {
    ownerKey,
    isAuthenticated: Boolean(userId),
    isColdStart,
    eventCount: events.length,
    longTerm,
    shortTermSession,
    trackStats,
    artistRecentSkips,
    artistRecentPlays24h,
    likedSongIds,
    savedSongIds,
    playlistSongIds,
    notInterestedSongIds,
    searchedSongIds,
    recentSessionSongIds: recentSessionSongIds.slice(-10),
    suppressedSongIds,
    summary: {
      topArtists: topKeys(longTerm.artistAffinity, 5),
      topGenres: topKeys(longTerm.genreAffinity, 4),
      topMoods: topKeys(longTerm.moodAffinity, 4),
      topLanguages: topKeys(longTerm.languageAffinity, 4),
      likedCount: likedSongIds.size,
      completionRate: totalPlays > 0 ? Math.round((totalCompletes / totalPlays) * 100) : 0,
      earlySkipRate: Math.round((totalEarlySkips / attempts) * 100),
      replayCount: totalReplays,
      totalListenMinutes: Math.round(totalListenSec / 60),
      suppressedCount: suppressedSongIds.size,
      discoveryPreference: discoveryPref,
      analyzedEvents: events.length,
      isColdStart,
    },
  };
}
