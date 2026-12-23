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
  completionRate: number;
  skipCount: number;
  replayCount: number;
  peakWindow: "morning" | "afternoon" | "evening" | "late-night";
  analyzedEvents: number;
}

export interface UserTasteProfile {
  likedSongIds: Set<string>;
  preferredArtists: Map<string, number>;
  preferredLanguages: Map<string, number>;
  preferredGenres: Map<string, number>;
  preferredMoods: Map<string, number>;
  replayedSongCounts: Map<string, number>;
  completedSongCounts: Map<string, number>;
  avgListenRatio: Map<string, number>;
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
 * Builds a genuine per-user taste profile strictly from real Supabase playback_events
 * and saved_sets (VYBE_LIKED_SONGS). Zero mock data or fake statistics.
 */
export function buildUserTasteProfile(input: {
  events: RawListeningEvent[];
  songsById: Map<string, SongCue>;
  likedSongs: { song_id: string; artist?: string }[];
}): UserTasteProfile {
  const { events, songsById, likedSongs } = input;

  const likedSongIds = new Set<string>();
  const preferredArtists = new Map<string, number>();
  const preferredLanguages = new Map<string, number>();
  const preferredGenres = new Map<string, number>();
  const preferredMoods = new Map<string, number>();
  const replayedSongCounts = new Map<string, number>();
  const completedSongCounts = new Map<string, number>();
  const listenSumBySong = new Map<string, number>();
  const listenCountBySong = new Map<string, number>();
  const playCountsBySong = new Map<string, number>();
  const skipCountsBySong = new Map<string, number>();
  const hourBuckets = { morning: 0, afternoon: 0, evening: 0, "late-night": 0 };

  let totalPlays = 0;
  let totalCompletes = 0;
  let totalSkips = 0;

  // 1. Likes carry the strongest explicit positive signal
  for (const item of likedSongs) {
    if (!item?.song_id) continue;
    likedSongIds.add(item.song_id);
    const song = songsById.get(item.song_id);
    const artRaw = song?.artist || item.artist || "";
    for (const a of splitArtists(artRaw)) addScore(preferredArtists, a, 6);
    if (song) {
      addScore(preferredLanguages, song.language, 4);
      addScore(preferredGenres, song.subtype, 4);
      for (const t of song.tags ?? []) {
        if (t.startsWith("mood:")) addScore(preferredMoods, t.slice(5), 5);
      }
    }
  }

  // 2. Analyze real playback events (plays, completions, playfull, duration, skips)
  for (const ev of events) {
    const sid = ev.song_id;
    if (!sid || sid.includes("|")) continue;
    const song = songsById.get(sid);
    const t = ev.type;

    const createdMs = Date.parse(ev.created_at);
    if (Number.isFinite(createdMs)) {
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
    }

    if (t === "skip") {
      totalSkips += 1;
      skipCountsBySong.set(sid, (skipCountsBySong.get(sid) ?? 0) + 1);
      if (song) {
        const fastSkip = Number.isFinite(ev.at_sec) && (ev.at_sec ?? 0) < 20;
        const pen = fastSkip ? -2.2 : -1.1;
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, pen * 0.5);
        addScore(preferredGenres, song.subtype, pen * 0.5);
        for (const tag of song.tags ?? []) {
          if (tag.startsWith("mood:")) addScore(preferredMoods, tag.slice(5), pen * 0.4);
        }
      }
      continue;
    }

    if (t === "complete" || t === "playfull") {
      totalCompletes += 1;
      completedSongCounts.set(sid, (completedSongCounts.get(sid) ?? 0) + 1);
      if (song) {
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, 3.5);
        addScore(preferredLanguages, song.language, 2.2);
        addScore(preferredGenres, song.subtype, 2.5);
        for (const tag of song.tags ?? []) {
          if (tag.startsWith("mood:")) addScore(preferredMoods, tag.slice(5), 2.8);
        }
      }
    }

    if (t === "play" || t === "played" || t === "live" || t === "complete" || t === "playfull") {
      totalPlays += 1;
      playCountsBySong.set(sid, (playCountsBySong.get(sid) ?? 0) + 1);

      const dur = Math.max(60, Number(song?.duration_sec) || 210);
      const listened = Number(ev.to_sec ?? ev.at_sec ?? 0);
      if (Number.isFinite(listened) && listened > 5 && listened <= dur * 1.2) {
        const ratio = Math.min(1, listened / dur);
        listenSumBySong.set(sid, (listenSumBySong.get(sid) ?? 0) + ratio);
        listenCountBySong.set(sid, (listenCountBySong.get(sid) ?? 0) + 1);
      }

      if (song && t !== "complete" && t !== "playfull") {
        for (const a of splitArtists(song.artist)) addScore(preferredArtists, a, 1.2);
        addScore(preferredLanguages, song.language, 0.8);
        addScore(preferredGenres, song.subtype, 0.9);
      }
    }
  }

  // 3. Identify genuinely replayed favorites vs frequently skipped tracks
  let replayCount = 0;
  for (const [sid, plays] of playCountsBySong.entries()) {
    const skips = skipCountsBySong.get(sid) ?? 0;
    if (plays >= 2 && skips < plays) {
      replayedSongCounts.set(sid, plays);
      replayCount += 1;
    }
  }

  const frequentSkipSongIds = new Set<string>();
  for (const [sid, skips] of skipCountsBySong.entries()) {
    const plays = playCountsBySong.get(sid) ?? 0;
    if (skips >= 2 && skips >= plays) {
      frequentSkipSongIds.add(sid);
    }
  }

  const avgListenRatio = new Map<string, number>();
  for (const [sid, sum] of listenSumBySong.entries()) {
    const cnt = listenCountBySong.get(sid) ?? 1;
    avgListenRatio.set(sid, sum / cnt);
  }

  const peakWindow = (
    Object.entries(hourBuckets).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "late-night"
  ) as UserTasteSummary["peakWindow"];

  return {
    likedSongIds,
    preferredArtists,
    preferredLanguages,
    preferredGenres,
    preferredMoods,
    replayedSongCounts,
    completedSongCounts,
    avgListenRatio,
    frequentSkipSongIds,
    skipCountsBySong,
    summary: {
      topMoods: topKeys(preferredMoods, 3),
      topArtists: topKeys(preferredArtists, 4),
      topLanguages: topKeys(preferredLanguages, 3),
      likedCount: likedSongIds.size,
      completionRate: totalPlays > 0 ? Math.round((totalCompletes / totalPlays) * 100) : 0,
      skipCount: totalSkips,
      replayCount,
      peakWindow,
      analyzedEvents: events.length,
    },
  };
}

/**
 * Computes a personalized relevance score (-55..+65) for a candidate song based on
 * the user's real listening behaviour, likes, replays, completion rate, and skips.
 */
export function scoreUserTasteAffinity(song: SongCue, taste: UserTasteProfile | null | undefined): number {
  if (!taste) return 0;
  let score = 0;

  if (taste.likedSongIds.has(song.song_id)) score += 22;
  if (taste.replayedSongCounts.has(song.song_id)) {
    score += Math.min(18, (taste.replayedSongCounts.get(song.song_id) ?? 1) * 5);
  }
  if (taste.completedSongCounts.has(song.song_id)) score += 10;

  const listenRatio = taste.avgListenRatio.get(song.song_id);
  if (listenRatio !== undefined) {
    if (listenRatio >= 0.7) score += 12;
    else if (listenRatio < 0.2) score -= 12;
  }

  for (const a of splitArtists(song.artist)) {
    const av = taste.preferredArtists.get(a.toLowerCase()) ?? 0;
    if (av > 0) score += Math.min(16, av * 1.4);
    else if (av < 0) score += Math.max(-18, av * 2);
  }

  const lv = taste.preferredLanguages.get(song.language.toLowerCase()) ?? 0;
  if (lv > 0) score += Math.min(10, lv * 0.9);

  const gv = taste.preferredGenres.get((song.subtype || "").toLowerCase()) ?? 0;
  if (gv > 0) score += Math.min(12, gv * 1.2);
  else if (gv < 0) score += Math.max(-14, gv * 1.5);

  let moodBoost = 0;
  for (const t of song.tags ?? []) {
    if (!t.startsWith("mood:")) continue;
    const mv = taste.preferredMoods.get(t.slice(5).toLowerCase()) ?? 0;
    if (mv > 0) moodBoost = Math.max(moodBoost, Math.min(14, mv * 1.1));
    else if (mv < 0) moodBoost = Math.min(moodBoost, Math.max(-14, mv * 1.2));
  }
  score += moodBoost;

  if (taste.frequentSkipSongIds.has(song.song_id)) score -= 52;
  else score -= Math.min(28, (taste.skipCountsBySong.get(song.song_id) ?? 0) * 12);

  return Math.max(-55, Math.min(65, score));
}
