import type { SongCue } from "@/lib/domain/types";

function splitArtists(rawArtist: string): string[] {
  return (rawArtist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

export interface RawListeningEvent {
  song_id: string | null;
  type: string;
  at_sec?: number | null;
  to_sec?: number | null;
  created_at: string;
}

export interface UserTasteSummary {
  topMoods: string[];
  topArtists: string[];
  topLanguages: string[];
  likedCount: number;
  playlistSavedCount: number;
  completionRate: number;
  skipCount: number;
  earlySkipCount: number;
  suppressedCount: number;
  replayCount: number;
  totalListenMinutes: number;
  peakWindow: "morning" | "afternoon" | "evening" | "late-night";
  analyzedEvents: number;
}

export type TimeWindow = "morning" | "afternoon" | "evening" | "night";

export interface UserTasteProfile {
  likedSongIds: Set<string>;
  playlistSavedIds: Set<string>;
  preferredArtists: Map<string, number>;
  preferredLanguages: Map<string, number>;
  preferredGenres: Map<string, number>;
  preferredMoods: Map<string, number>;
  timeWindowMoods: Record<TimeWindow, Map<string, number>>;
  timeWindowLanguages: Record<TimeWindow, Map<string, number>>;
  replayedSongCounts: Map<string, number>;
  completedSongCounts: Map<string, number>;
  totalListenSecBySong: Map<string, number>;
  avgListenRatio: Map<string, number>;
  avgSkipSecBySong: Map<string, number>;
  earlySkipCountsBySong: Map<string, number>;
  weeklyAppearancesBySong: Map<string, number>;
  suppressedSongIds: Set<string>; // Capped (<10/week) after repeated early intentional skips
  frequentSkipSongIds: Set<string>;
  skipCountsBySong: Map<string, number>;
  summary: UserTasteSummary;
}

function addScore(map: Map<string, number>, key: string, delta: number) {
  const k = key.trim().toLowerCase();
  if (!k) return;
  map.set(k, (map.get(k) ?? 0) + delta);
}

function topKeys(map: Map<string, number>, n: number): string[] {
  return [...map.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

/**
 * Advanced per-user listening intelligence built strictly from real Supabase
 * playback_events, saved_sets (likes/saves), and smart_playlists additions.
 *
 * Skip-position semantics:
 * - <= accidentalSkipSec (2s): accidental interruption -> zero penalty
 * - 3s..earlySkipSec (15s): strong intentional early skip -> strong negative signal
 * - mid-song skip: moderate negative signal
 * - >= nearEndPct (80%): listened nearly full -> mild cooldown only
 * - NEVER permanently bans a song after a single skip!
 */
export function buildUserTasteProfile(input: {
  events: RawListeningEvent[];
  songsById: Map<string, SongCue>;
  likedSongs: { song_id: string; artist?: string }[];
  playlistSongIds?: Set<string>;
  weeklyDislikedCap?: number;
  earlySkipSec?: number;
  accidentalSkipSec?: number;
  nearEndPct?: number;
}): UserTasteProfile {
  const {
    events,
    songsById,
    likedSongs,
    playlistSongIds = new Set<string>(),
    weeklyDislikedCap = 6,
    earlySkipSec = 15,
    accidentalSkipSec = 2,
    nearEndPct = 0.8,
  } = input;

  const likedSongIds = new Set<string>();
  const preferredArtists = new Map<string, number>();
  const preferredLanguages = new Map<string, number>();
  const preferredGenres = new Map<string, number>();
  const preferredMoods = new Map<string, number>();
  const timeWindowMoods: Record<TimeWindow, Map<string, number>> = {
    morning: new Map(),
    afternoon: new Map(),
    evening: new Map(),
    night: new Map(),
  };
  const timeWindowLanguages: Record<TimeWindow, Map<string, number>> = {
    morning: new Map(),
    afternoon: new Map(),
    evening: new Map(),
    night: new Map(),
  };
  const replayedSongCounts = new Map<string, number>();
  const completedSongCounts = new Map<string, number>();
  const totalListenSecBySong = new Map<string, number>();
  const listenSumBySong = new Map<string, number>();
  const listenCountBySong = new Map<string, number>();
  const skipSecSumBySong = new Map<string, number>();
  const earlySkipCountsBySong = new Map<string, number>();
  const weeklyAppearancesBySong = new Map<string, number>();
  const playCountsBySong = new Map<string, number>();
  const skipCountsBySong = new Map<string, number>();
  const hourBuckets = { morning: 0, afternoon: 0, evening: 0, "late-night": 0 };

  let totalPlays = 0;
  let totalCompletes = 0;
  let totalSkips = 0;
  let totalEarlySkips = 0;
  let totalListenSec = 0;
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  // 1. Explicit positive signals: Likes, Saves & Playlist Additions
  for (const item of likedSongs) {
    if (!item?.song_id) continue;
    likedSongIds.add(item.song_id);
    const song = songsById.get(item.song_id);
    for (const a of splitArtists(song?.artist || item.artist || "")) {
      addScore(preferredArtists, a, 6.5);
    }
    if (song) {
      addScore(preferredLanguages, song.language, 4);
      addScore(preferredGenres, song.subtype, 4);
      for (const t of song.tags ?? []) {
        if (t.startsWith("mood:")) addScore(preferredMoods, t.slice(5), 5.5);
      }
    }
  }
  for (const pid of playlistSongIds) {
    const song = songsById.get(pid);
    if (!song) continue;
    for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, 2);
    addScore(preferredGenres, song.subtype, 1.5);
  }

  // 2. Analyze real playback events with skip position & duration precision
  for (const ev of events) {
    const sid = ev.song_id;
    if (!sid || sid.includes("|")) continue;
    const song = songsById.get(sid);
    const dur = Math.max(60, Number(song?.duration_sec) || 210);
    const t = ev.type;
    const createdMs = Date.parse(ev.created_at);

    if (Number.isFinite(createdMs)) {
      if (createdMs >= sevenDaysAgo) {
        weeklyAppearancesBySong.set(sid, (weeklyAppearancesBySong.get(sid) ?? 0) + 1);
      }
      const hourIst = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Kolkata",
          hour: "numeric",
          hour12: false,
        }).format(new Date(createdMs)),
      );
      if (hourIst >= 5 && hourIst < 12) hourBuckets.morning += 1;
      else if (hourIst >= 12 && hourIst < 17) hourBuckets.afternoon += 1;
      else if (hourIst >= 17 && hourIst < 22) hourBuckets.evening += 1;
      else hourBuckets["late-night"] += 1;

      if (song && (t === "play" || t === "played" || t === "live" || t === "complete" || t === "playfull")) {
        const tw: TimeWindow =
          hourIst >= 5 && hourIst < 12
            ? "morning"
            : hourIst >= 12 && hourIst < 17
              ? "afternoon"
              : hourIst >= 17 && hourIst < 21
                ? "evening"
                : "night";
        const twWeight = t === "complete" || t === "playfull" ? 2.5 : 1.0;
        addScore(timeWindowLanguages[tw], song.language, twWeight);
        for (const tag of song.tags ?? []) {
          if (tag.startsWith("mood:")) addScore(timeWindowMoods[tw], tag.slice(5), twWeight);
        }
      }
    }

    if (t === "skip") {
      totalSkips += 1;
      const atSec = Number.isFinite(ev.at_sec) ? Math.max(0, Number(ev.at_sec)) : -1;
      const listenedSec =
        atSec >= 0 && song?.entry_sec !== undefined && atSec >= song.entry_sec
          ? atSec - Number(song.entry_sec || 0)
          : atSec >= 0
            ? atSec
            : -1;
      const pct = listenedSec >= 0 ? Math.min(1, listenedSec / dur) : 0.25;

      // Distinguish accidental interruptions vs early intentional skips vs near-end skips
      if (listenedSec >= 0 && listenedSec <= accidentalSkipSec) {
        continue; // Accidental tap/interruption -> zero negative signal
      }

      skipCountsBySong.set(sid, (skipCountsBySong.get(sid) ?? 0) + 1);
      if (listenedSec >= 0) {
        totalListenSec += Math.min(dur, listenedSec);
        totalListenSecBySong.set(sid, (totalListenSecBySong.get(sid) ?? 0) + Math.min(dur, listenedSec));
        skipSecSumBySong.set(sid, (skipSecSumBySong.get(sid) ?? 0) + listenedSec);
        listenSumBySong.set(sid, (listenSumBySong.get(sid) ?? 0) + pct);
        listenCountBySong.set(sid, (listenCountBySong.get(sid) ?? 0) + 1);
      }

      let pen = -1.2;
      if (pct >= nearEndPct) {
        pen = -0.15; // Listened nearly full -> very mild
      } else if (listenedSec >= 0 && listenedSec <= earlySkipSec) {
        pen = -3.8; // Strong early intentional skip
        totalEarlySkips += 1;
        earlySkipCountsBySong.set(sid, (earlySkipCountsBySong.get(sid) ?? 0) + 1);
      }

      if (song) {
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, pen * 0.45);
        addScore(preferredGenres, song.subtype, pen * 0.45);
        for (const tag of song.tags ?? []) {
          if (tag.startsWith("mood:")) addScore(preferredMoods, tag.slice(5), pen * 0.35);
        }
      }
      continue;
    }

    if (t === "complete" || t === "playfull") {
      totalCompletes += 1;
      completedSongCounts.set(sid, (completedSongCounts.get(sid) ?? 0) + 1);
      const fullSec = Math.min(dur, Number(ev.to_sec ?? dur) || dur);
      totalListenSec += fullSec;
      totalListenSecBySong.set(sid, (totalListenSecBySong.get(sid) ?? 0) + fullSec);
      listenSumBySong.set(sid, (listenSumBySong.get(sid) ?? 0) + 1);
      listenCountBySong.set(sid, (listenCountBySong.get(sid) ?? 0) + 1);
      if (song) {
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, 3.8);
        addScore(preferredLanguages, song.language, 2.2);
        addScore(preferredGenres, song.subtype, 2.8);
        for (const tag of song.tags ?? []) {
          if (tag.startsWith("mood:")) addScore(preferredMoods, tag.slice(5), 3);
        }
      }
    }

    if (t === "play" || t === "played" || t === "live" || t === "complete" || t === "playfull") {
      totalPlays += 1;
      playCountsBySong.set(sid, (playCountsBySong.get(sid) ?? 0) + 1);
      if (song && t !== "complete" && t !== "playfull") {
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, 1.2);
        addScore(preferredLanguages, song.language, 0.8);
        addScore(preferredGenres, song.subtype, 0.9);
      }
    }
  }

  // 3. Identify replayed favorites & strongly disliked tracks capped (<10/week, NEVER banned on 1 skip!)
  let replayCount = 0;
  for (const [sid, plays] of playCountsBySong.entries()) {
    const skips = skipCountsBySong.get(sid) ?? 0;
    if (plays >= 2 && skips < plays) {
      replayedSongCounts.set(sid, plays);
      replayCount += 1;
    }
  }

  const frequentSkipSongIds = new Set<string>();
  const suppressedSongIds = new Set<string>();
  for (const [sid, skips] of skipCountsBySong.entries()) {
    const plays = playCountsBySong.get(sid) ?? 0;
    const earlySkips = earlySkipCountsBySong.get(sid) ?? 0;
    const wkCount = weeklyAppearancesBySong.get(sid) ?? 0;
    // Require >=2 skips (never ban on 1 single skip!)
    if (skips >= 2 && (earlySkips >= 2 || skips > plays)) {
      frequentSkipSongIds.add(sid);
      if (wkCount >= Math.min(9, weeklyDislikedCap)) {
        suppressedSongIds.add(sid);
      }
    }
  }

  const avgListenRatio = new Map<string, number>();
  for (const [sid, sum] of listenSumBySong.entries()) {
    avgListenRatio.set(sid, sum / (listenCountBySong.get(sid) ?? 1));
  }

  const avgSkipSecBySong = new Map<string, number>();
  for (const [sid, sum] of skipSecSumBySong.entries()) {
    avgSkipSecBySong.set(sid, Math.round(sum / (skipCountsBySong.get(sid) ?? 1)));
  }

  const peakWindow = (
    Object.entries(hourBuckets).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "late-night"
  ) as UserTasteSummary["peakWindow"];

  return {
    likedSongIds,
    playlistSavedIds: playlistSongIds,
    preferredArtists,
    preferredLanguages,
    preferredGenres,
    preferredMoods,
    timeWindowMoods,
    timeWindowLanguages,
    replayedSongCounts,
    completedSongCounts,
    totalListenSecBySong,
    avgListenRatio,
    avgSkipSecBySong,
    earlySkipCountsBySong,
    weeklyAppearancesBySong,
    suppressedSongIds,
    frequentSkipSongIds,
    skipCountsBySong,
    summary: {
      topMoods: topKeys(preferredMoods, 3),
      topArtists: topKeys(preferredArtists, 4),
      topLanguages: topKeys(preferredLanguages, 3),
      likedCount: likedSongIds.size,
      playlistSavedCount: playlistSongIds.size,
      completionRate: totalPlays > 0 ? Math.round((totalCompletes / totalPlays) * 100) : 0,
      skipCount: totalSkips,
      earlySkipCount: totalEarlySkips,
      suppressedCount: suppressedSongIds.size,
      replayCount,
      totalListenMinutes: Math.round(totalListenSec / 60),
      peakWindow,
      analyzedEvents: events.length,
    },
  };
}

/**
 * Computes a personalized relevance score (-65..+70) for a candidate song.
 * Rewards likes, playlist saves, replays, completion rate & listen duration;
 * penalizes repeated early skips more heavily than near-ending skips.
 */
export function scoreUserTasteAffinity(
  song: SongCue,
  taste: UserTasteProfile | null | undefined,
  timeWindow?: TimeWindow | null,
): number {
  if (!taste) return 0;
  let score = 0;

  if (taste.likedSongIds.has(song.song_id)) score += 24;
  if (taste.playlistSavedIds.has(song.song_id)) score += 8;
  if (taste.replayedSongCounts.has(song.song_id)) {
    score += Math.min(20, (taste.replayedSongCounts.get(song.song_id) ?? 1) * 5);
  }
  if (taste.completedSongCounts.has(song.song_id)) score += 12;

  const listenRatio = taste.avgListenRatio.get(song.song_id);
  if (listenRatio !== undefined) {
    if (listenRatio >= 0.72) score += 14;
    else if (listenRatio < 0.18) score -= 18;
  }

  for (const a of splitArtists(song.artist)) {
    const av = taste.preferredArtists.get(a.toLowerCase()) ?? 0;
    if (av > 0) score += Math.min(18, av * 1.4);
    else if (av < 0) score += Math.max(-20, av * 2);
  }

  const lv = taste.preferredLanguages.get(song.language.toLowerCase()) ?? 0;
  if (lv > 0) score += Math.min(10, lv * 0.9);

  const gv = taste.preferredGenres.get((song.subtype || "").toLowerCase()) ?? 0;
  if (gv > 0) score += Math.min(12, gv * 1.2);
  else if (gv < 0) score += Math.max(-16, gv * 1.5);

  let moodBoost = 0;
  for (const t of song.tags ?? []) {
    if (!t.startsWith("mood:")) continue;
    const mv = taste.preferredMoods.get(t.slice(5).toLowerCase()) ?? 0;
    if (mv > 0) moodBoost = Math.max(moodBoost, Math.min(14, mv * 1.1));
    else if (mv < 0) moodBoost = Math.min(moodBoost, Math.max(-14, mv * 1.2));
  }
  score += moodBoost;

  // Learned time-of-day personal habits (morning/afternoon/evening/night)
  if (timeWindow && taste.timeWindowMoods?.[timeWindow]) {
    const twLang = taste.timeWindowLanguages[timeWindow].get(song.language.toLowerCase()) ?? 0;
    if (twLang > 0) score += Math.min(9, twLang * 1.3);
    let twMoodBest = 0;
    for (const t of song.tags ?? []) {
      if (!t.startsWith("mood:")) continue;
      const v = taste.timeWindowMoods[timeWindow].get(t.slice(5).toLowerCase()) ?? 0;
      if (v > twMoodBest) twMoodBest = v;
    }
    if (twMoodBest > 0) score += Math.min(11, twMoodBest * 1.4);
  }

  // Smart skip suppression (stronger on repeated early intentional skips)
  const earlySkips = taste.earlySkipCountsBySong.get(song.song_id) ?? 0;
  if (taste.suppressedSongIds.has(song.song_id)) score -= 65;
  else if (taste.frequentSkipSongIds.has(song.song_id)) score -= 48;
  else if (earlySkips >= 1) score -= 22;
  else score -= Math.min(18, (taste.skipCountsBySong.get(song.song_id) ?? 0) * 8);

  return Math.max(-65, Math.min(70, score));
}
