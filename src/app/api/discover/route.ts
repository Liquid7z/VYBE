import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { computeSkipProfile, scoreSkipPenalty, splitArtists } from "@/lib/db/party-engine";
import {
  isOfficialPlayableTrack,
  isOfficialYouTubeChannel,
} from "@/lib/domain/track-filter";
import {
  resolveEffectiveContext,
  sequenceDiscoverMix,
  type CooldownEntry,
  type ListeningContext,
} from "@/lib/music/audio-profile";
import { searchYouTubeLive } from "@/lib/music/search-provider";
import {
  isSpotifyApiConfigured,
  readTrackAudioProfiles,
  readTrendingSyncState,
  triggerBackgroundTrendingSyncIfStale,
} from "@/lib/music/trending-sync";
import {
  getRegionalLanguageBoosts,
  getTimeDayRotation,
  readIndianTrends,
  readRecommendationConfig,
} from "@/lib/music/rotation";
import { resolveUserRegion } from "@/lib/playlists/playlist-hub";
import { buildUserTasteProfile, type RawListeningEvent } from "@/lib/music/user-taste";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import { estimateSessionMood } from "@/lib/music/recommendation-engine";
import { readUserListeningHistory } from "@/lib/music/user-history";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry, SmartPlaylist, SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const MIN_DISCOVER_DURATION_SEC = 60;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// Infinite Official YouTube/Spotify mood queries — streams fresh tracks whenever a pool runs low
const MOOD_INFINITE_QUERIES: Record<string, string[]> = {
  sad: [
    "arijit singh sad heartbreak songs T-Series official",
    "b praak sad hindi punjabi songs Sony Music India official",
    "english sad heartbreak ballad official music video VEVO",
    "jubin nautiyal emotional sad song T-Series official",
  ],
  love: [
    "latest hindi romantic love songs T-Series Sony Music India official",
    "arijit singh romantic songs Zee Music Company official",
    "english romantic love songs official music video VEVO",
  ],
  romantic: [
    "latest bollywood romantic songs T-Series YRF Sony Music official",
    "hindi romantic melody Zee Music Company Saregama official",
    "english romantic ballads official music video VEVO",
  ],
  focus: [
    "ludovico einaudi yiruma max richter official",
    "tycho bonobo ambient electronic official",
    "hans zimmer film score instrumental official",
  ],
  dance: [
    "bollywood dance songs T-Series YRF Sony Music India official",
    "punjabi dance party hits official music video",
    "global pop dance hits official music video VEVO",
  ],
  chill: [
    "hindi indie acoustic chill songs official",
    "anuv jain mitraz prateek kuhad official song",
    "english bedroom pop chill songs official",
  ],
  "late-night": [
    "hindi late night soulful songs Sony Music India Zee Music official",
    "english late night R&B chill official music video",
  ],
  hiphop: [
    "desi hip hop official music video Kalamkaar Gully Gang Mass Appeal",
    "latest punjabi hip hop official song",
    "english hip hop trending official music video VEVO",
  ],
  gangsta: [
    "karan aujla shubh sidhu moose wala official song",
    "krsna divine raftaar dhanda nyoliwala official video",
  ],
  party: [
    "hindi party dance songs T-Series YRF official",
    "punjabi club party bangers official music video",
  ],
  roadtrip: [
    "hindi road trip highway songs Zee Music Sony Music India official",
    "punjabi long drive songs official",
  ],
  "feel-good": [
    "hindi feel good happy songs T-Series Sony Music India official",
    "english feel good pop hits official music video",
  ],
  dark: [
    "dark hip hop trap official music video VEVO",
    "the weeknd travis scott dark official video",
  ],
  aggressive: [
    "hard desi rap drill official Kalamkaar Gully Gang",
    "aggressive hip hop official music video",
  ],
};

// Official YouTube Hindi-first discovery fallback queries by listening context
const CONTEXT_OFFICIAL_YT_QUERIES: Record<Exclude<ListeningContext, "auto">, string[]> = {
  riders: [
    "hindi road trip melodic romantic songs Zee Music Company official",
    "bollywood highway drive soulful songs T-Series Sony Music India",
    "coke studio hindi soulful travel songs official",
  ],
  room: [
    "hindi acoustic chill romantic T-Series official",
    "hindi sufi soulful songs Sony Music India YRF",
    "arijit singh chill official T-Series Zee Music",
  ],
  party: [
    "hindi party dance songs T-Series YRF official",
    "bollywood club bangers Sony Music India Zee Music",
    "latest hindi dance hits Tips Official T-Series",
  ],
};

interface DiscoverRequestPayload {
  count?: number;
  fresh?: boolean;
  vibe?: string;
  context?: ListeningContext;
  mood?: string | null;
  language?: string | null;
  region?: string | null;
  clientHour?: number | null;
  clientTimezone?: string | null;
  session?: string | null;
  seedId?: string | null;
  nonce?: number;
  exclude?: string[];
  skipped?: string[];
  recentPlayed?: { id: string; at: number }[];
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds Spotify-style collaborative co-occurrence matrix from real Supabase
 * curated playlists (co-membership) + real sequential listening sessions.
 */
function buildCoOccurrenceMap(
  playlists: SmartPlaylist[],
  sessionSequences: string[][],
): Map<string, Map<string, number>> {
  const map = new Map<string, Map<string, number>>();
  const bump = (a: string, b: string, weight: number) => {
    if (!a || !b || a === b) return;
    let inner = map.get(a);
    if (!inner) {
      inner = new Map();
      map.set(a, inner);
    }
    inner.set(b, (inner.get(b) ?? 0) + weight);
  };

  for (const pl of playlists) {
    const ids = pl.pinned_song_ids ?? [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        bump(ids[i], ids[j], 1);
        bump(ids[j], ids[i], 1);
      }
    }
  }

  for (const seq of sessionSequences) {
    for (let i = 0; i < seq.length - 1; i++) {
      bump(seq[i], seq[i + 1], 2.2);
      if (i + 2 < seq.length) bump(seq[i], seq[i + 2], 1.1);
    }
  }
  return map;
}

async function readServerPlayHistory(
  sessionId: string | null | undefined,
  userId?: string | null,
): Promise<{
  cooldownMap: Map<string, CooldownEntry>;
  globalPlayCounts: Map<string, number>;
  skipRateMap: Map<string, number>;
  likedSongIds: Set<string>;
  likedArtists: Set<string>;
  likedSongsList: { song_id: string; artist?: string }[];
  sessionEvents: RawListeningEvent[];
  sessionSequences: string[][];
  lastUnskippedSongIds: string[];
  serverSkippedIds: string[];
}> {
  const cooldownMap = new Map<string, CooldownEntry>();
  const globalPlayCounts = new Map<string, number>();
  const skipRateMap = new Map<string, number>();
  const likedSongIds = new Set<string>();
  const likedArtists = new Set<string>();
  const likedSongsList: { song_id: string; artist?: string }[] = [];
  const sessionEvents: RawListeningEvent[] = [];
  const sessionSequences: string[][] = [];
  const serverSkippedIds: string[] = [];
  const lastUnskippedSongIds: string[] = [];

  if (!isSupabaseConfigured()) {
    return {
      cooldownMap,
      globalPlayCounts,
      skipRateMap,
      likedSongIds,
      likedArtists,
      likedSongsList,
      sessionEvents,
      sessionSequences,
      lastUnskippedSongIds,
      serverSkippedIds,
    };
  }

  try {
    const sb = createSupabaseAdminClient();
    if (!sb) {
      return {
        cooldownMap,
        globalPlayCounts,
        skipRateMap,
        likedSongIds,
        likedArtists,
        likedSongsList,
        sessionEvents,
        sessionSequences,
        lastUnskippedSongIds,
        serverSkippedIds,
      };
    }

    const cutoffIso = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();
    const [globalRes, sessionRes, likedRes, personalHistory] = await Promise.all([
      sb
        .from("playback_events")
        .select("session_id,song_id,type,created_at")
        .gte("created_at", cutoffIso)
        .in("type", ["play", "live", "playfull", "complete", "skip", "end", "played"])
        .order("created_at", { ascending: false })
        .limit(1200),
      sessionId && sessionId !== "anon"
        ? sb
            .from("playback_events")
            .select("song_id,type,at_sec,to_sec,created_at")
            .eq("session_id", sessionId)
            .gte("created_at", cutoffIso)
            .in("type", ["play", "live", "complete", "skip", "playfull", "end"])
            .order("created_at", { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [], error: null }),
      userId
        ? sb.from("saved_sets").select("name,answers,songs").eq("user_id", userId)
        : Promise.resolve({ data: [] }),
      userId ? readUserListeningHistory(userId) : Promise.resolve([]),
    ]);

    for (const s of likedRes.data ?? []) {
      const ans = s.answers as { ai_prompt?: string } | null;
      if (ans?.ai_prompt === "VYBE_LIKED_SONGS" || String(s.name ?? "").toLowerCase() === "liked songs") {
        for (const item of (s.songs as SavedSongEntry[]) ?? []) {
          if (item?.song_id) {
            likedSongIds.add(item.song_id);
            likedSongsList.push({ song_id: item.song_id, artist: item.artist });
          }
          if (item?.artist) {
            for (const a of splitArtists(item.artist)) likedArtists.add(a.toLowerCase());
          }
        }
      }
    }

    const bySession = new Map<string, string[]>();
    const skipCounts = new Map<string, number>();
    const attemptCounts = new Map<string, number>();
    for (const row of globalRes.data ?? []) {
      const sid = row.song_id as string | null;
      const sess = row.session_id as string | null;
      if (!sid || sid.includes("|")) continue;
      attemptCounts.set(sid, (attemptCounts.get(sid) ?? 0) + 1);
      if (row.type === "skip") {
        skipCounts.set(sid, (skipCounts.get(sid) ?? 0) + 1);
        continue;
      }
      globalPlayCounts.set(sid, (globalPlayCounts.get(sid) ?? 0) + 1);
      if (sess) {
        const list = bySession.get(sess) ?? [];
        if (list[list.length - 1] !== sid) list.push(sid);
        bySession.set(sess, list);
      }
    }
    for (const [sid, total] of attemptCounts.entries()) {
      if (total >= 2) skipRateMap.set(sid, (skipCounts.get(sid) ?? 0) / total);
    }
    for (const seq of bySession.values()) {
      if (seq.length >= 2) sessionSequences.push(seq.reverse().slice(-30));
    }

    // Prioritize authenticated user's persistent Supabase history (cross-device, survives logout/login)
    const personalRows: RawListeningEvent[] = personalHistory.length
      ? personalHistory
          .filter((h) => h.type !== "like" && h.type !== "unlike" && h.type !== "playlist_add")
          .map((h) => ({
            song_id: h.song_id,
            type: h.type === "replay" ? "play" : h.type,
            at_sec: h.skip_pos_sec ?? h.listened_sec ?? h.at_sec ?? null,
            to_sec: h.duration_sec ?? null,
            created_at: h.created_at,
          }))
      : (sessionRes.data ?? []).map((row) => ({
          song_id: row.song_id as string | null,
          type: row.type as string,
          at_sec: (row as { at_sec?: number | null }).at_sec ?? null,
          to_sec: (row as { to_sec?: number | null }).to_sec ?? null,
          created_at: row.created_at as string,
        }));

    for (const row of personalRows) {
      const sid = row.song_id;
      if (!sid || sid.includes("|")) continue;
      sessionEvents.push(row);
      const at = Date.parse(row.created_at);
      if (!Number.isFinite(at)) continue;

      if (row.type === "skip") {
        serverSkippedIds.push(sid);
      } else if (lastUnskippedSongIds.length < 5 && !lastUnskippedSongIds.includes(sid)) {
        lastUnskippedSongIds.push(sid);
      }

      const prev = cooldownMap.get(sid);
      if (!prev) {
        cooldownMap.set(sid, { song_id: sid, lastPlayedAt: at, playCount: 1 });
      } else {
        prev.playCount += 1;
        if (at > prev.lastPlayedAt) prev.lastPlayedAt = at;
      }
    }
  } catch {
    // non-fatal
  }

  return {
    cooldownMap,
    globalPlayCounts,
    skipRateMap,
    likedSongIds,
    likedArtists,
    likedSongsList,
    sessionEvents,
    sessionSequences,
    lastUnskippedSongIds,
    serverSkippedIds,
  };
}

async function handleDiscover(payload: DiscoverRequestPayload, reqHeaders?: Headers) {
  triggerBackgroundTrendingSyncIfStale();

  const limit = Math.max(6, Math.min(40, Number.isFinite(payload.count) ? Number(payload.count) : 18));
  const vibe = (payload.vibe ?? "").trim();
  const effectiveContext = resolveEffectiveContext(payload.context);
  const region = resolveUserRegion(reqHeaders ?? new Headers(), payload.region ?? null);
  const regionalBoosts = getRegionalLanguageBoosts(region.code);

  const identity = await getActiveSessionIdentity().catch(() => null);
  const [db, storedMetadata, syncState, serverHistory, trends, recConfig] = await Promise.all([
    getDb(),
    readTrackAudioProfiles(),
    readTrendingSyncState(),
    readServerPlayHistory(payload.session, identity?.uid),
    readIndianTrends(),
    readRecommendationConfig(),
  ]);
  const rotation = getTimeDayRotation(new Date(), payload.clientHour, payload.clientTimezone);

  const [allSongs, playlists] = await Promise.all([
    db.listSongs({ includeInactive: false }),
    db.listSmartPlaylists(false),
  ]);
  const songsById = new Map(allSongs.map((s) => [s.song_id, s]));

  // Strict server-side gates: >= 60s, approved only (NEVER pending/rejected/needs_review), official only
  let shortFilteredCount = 0;
  let unofficialFilteredCount = 0;
  const officialFullSongs = allSongs.filter((s) => {
    const dur = Number(s.duration_sec) || 0;
    if (dur < MIN_DISCOVER_DURATION_SEC) {
      shortFilteredCount += 1;
      return false;
    }
    if (!isTrackApprovedForPublic(s.song_id, storedMetadata as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>)) {
      unofficialFilteredCount += 1;
      return false;
    }
    if (!isOfficialPlayableTrack(s, MIN_DISCOVER_DURATION_SEC)) {
      unofficialFilteredCount += 1;
      return false;
    }
    return true;
  });

  // Merge client 7-day history + server Supabase playback_events cooldowns
  const cooldownMap = new Map<string, CooldownEntry>(serverHistory.cooldownMap);
  const now = Date.now();
  for (const entry of payload.recentPlayed ?? []) {
    if (!entry?.id || !Number.isFinite(entry.at)) continue;
    if (now - entry.at > SEVEN_DAYS_MS) continue;
    const prev = cooldownMap.get(entry.id);
    if (!prev) {
      cooldownMap.set(entry.id, { song_id: entry.id, lastPlayedAt: entry.at, playCount: 1 });
    } else {
      if (entry.at > prev.lastPlayedAt) prev.lastPlayedAt = entry.at;
      prev.playCount += 1;
    }
  }

  // Recent artist cooldowns (last 24h)
  const artistCooldownMap = new Map<string, number>();
  const twentyFourAgo = now - 24 * 60 * 60 * 1000;
  for (const cd of cooldownMap.values()) {
    if (cd.lastPlayedAt < twentyFourAgo) continue;
    const song = songsById.get(cd.song_id);
    if (!song) continue;
    for (const a of splitArtists(song.artist)) {
      const k = a.toLowerCase();
      artistCooldownMap.set(k, (artistCooldownMap.get(k) ?? 0) + 1);
    }
  }

  const skippedIds = [
    ...new Set([...(payload.skipped ?? []), ...serverHistory.serverSkippedIds]),
  ].slice(0, 200);
  const skipProfile = computeSkipProfile(allSongs, skippedIds);

  // HARD-EXCLUDE BOTH previously played AND skipped songs so Discover NEVER repeats them!
  const excludeIds = new Set([...(payload.exclude ?? []), ...skippedIds].filter(Boolean));
  const excludeTitles = new Set(
    allSongs.filter((s) => excludeIds.has(s.song_id)).map((s) => normTitle(s.title)),
  );
  const excludeYtIds = new Set(
    allSongs.filter((s) => excludeIds.has(s.song_id)).flatMap((s) => s.youtube_ids ?? []),
  );

  // CoSeRNN-style short-term session songs (last 3–5 unskipped tracks)
  const recentSessionSongs = serverHistory.lastUnskippedSongIds
    .map((id) => songsById.get(id))
    .filter((s): s is SongCue => Boolean(s));
  const seedId = payload.seedId || serverHistory.lastUnskippedSongIds[0] || null;
  const seedSong = seedId ? songsById.get(seedId) ?? null : null;

  let candidates: SongCue[] = officialFullSongs;
  if (vibe.length >= 2) {
    const vLower = vibe.toLowerCase();
    const matched = officialFullSongs.filter((s) =>
      `${s.title} ${s.artist} ${s.language} ${s.subtype} ${s.style} ${(s.tags ?? []).join(" ")}`
        .toLowerCase()
        .includes(vLower),
    );
    if (matched.length >= 6) candidates = matched;
  }

  // Infinite Discovery: when unplayed tracks for this mood/language/mode drop below limit + 6,
  // stream fresh official songs live from Spotify (when configured) & official YouTube label channels!
  const reqMoodKey = (payload.mood ?? "").toLowerCase().trim();
  const reqLangKey = (payload.language ?? "").toLowerCase().trim();
  const hasLangFilter = Boolean(reqLangKey && reqLangKey !== "all");

  if (hasLangFilter) {
    // MANDATORY language filter: never silently switch languages to fill the queue
    candidates = candidates.filter((s) => s.language.toLowerCase() === reqLangKey);
  }

  const moodPoolCount = reqMoodKey && reqMoodKey !== "all"
    ? candidates.filter(
        (s) =>
          !excludeIds.has(s.song_id) &&
          !cooldownMap.has(s.song_id) &&
          (s.tags ?? []).some((t) => t.toLowerCase() === `mood:${reqMoodKey}`),
      ).length
    : candidates.filter((s) => !excludeIds.has(s.song_id) && !cooldownMap.has(s.song_id)).length;
  const unplayedCount = moodPoolCount;
  const liveAdditions: SongCue[] = [];

  if (unplayedCount < limit + 6) {
    const moodQueries = reqMoodKey && MOOD_INFINITE_QUERIES[reqMoodKey];
    const queries = moodQueries || CONTEXT_OFFICIAL_YT_QUERIES[effectiveContext];
    const query = hasLangFilter
      ? `${reqLangKey} ${reqMoodKey && reqMoodKey !== "all" ? reqMoodKey : "latest hit"} official song`
      : vibe.length >= 2
        ? `${vibe} T-Series YRF Sony Music official`
        : queries[Math.floor(Math.random() * queries.length)];
    const live = await searchYouTubeLive(query, 14, { officialOnly: true });
    for (const item of live) {
      if (!isOfficialPlayableTrack(item, MIN_DISCOVER_DURATION_SEC)) continue;
      if (!isOfficialYouTubeChannel(item.platform_label ?? "", `${item.title} ${item.artist}`)) {
        unofficialFilteredCount += 1;
        continue;
      }
      const nt = normTitle(item.title);
      if (
        excludeIds.has(item.song_id) ||
        excludeTitles.has(nt) ||
        item.youtube_ids.some((id) => excludeYtIds.has(id))
      ) {
        continue;
      }
      const dur = Math.max(60, Number(item.duration_sec) || 210);
      const entrySec = Math.round(Math.max(10, Math.min(dur * 0.34, dur * 0.20)));
      const exitSec = Math.min(dur - 10, entrySec + 68);
      const liveSubtype =
        reqMoodKey === "sad"
          ? "sad"
          : reqMoodKey === "love" || reqMoodKey === "romantic"
            ? "romantic"
            : reqMoodKey === "chill" || reqMoodKey === "late-night" || reqMoodKey === "focus"
              ? "chill"
              : reqMoodKey === "dance"
                ? "dance"
                : reqMoodKey === "hiphop" || reqMoodKey === "gangsta"
                  ? "hiphop"
                  : item.subtype;
      const liveEnergy =
        reqMoodKey === "sad" || reqMoodKey === "focus"
          ? 3
          : reqMoodKey === "love" || reqMoodKey === "romantic" || reqMoodKey === "chill" || reqMoodKey === "late-night"
            ? 4
            : reqMoodKey === "dance"
              ? 8
              : item.energy;
      liveAdditions.push({
        ...item,
        language: hasLangFilter ? reqLangKey : item.language,
        subtype: liveSubtype,
        energy: liveEnergy,
        tags: [
          ...(item.tags ?? []),
          ...(reqMoodKey && reqMoodKey !== "all" ? [`mood:${reqMoodKey}`] : []),
          "official-verified",
        ],
        entry_sec: entrySec,
        exit_sec: exitSec,
        play_full: false,
      });
    }
  }

  const coOccurrenceMap = buildCoOccurrenceMap(playlists, serverHistory.sessionSequences);
  const playlistSongIds = new Set<string>(playlists.flatMap((pl) => pl.pinned_song_ids ?? []));
  const userTaste = buildUserTasteProfile({
    events: serverHistory.sessionEvents,
    songsById,
    likedSongs: serverHistory.likedSongsList,
    playlistSongIds,
    weeklyDislikedCap: recConfig.weeklyDislikedCap,
    earlySkipSec: recConfig.earlySkipSec,
    accidentalSkipSec: recConfig.accidentalSkipSec,
    nearEndPct: recConfig.nearEndPct,
  });
  const trendingSongIds = new Set(trends.map((t) => t.song_id));
  const nostalgicSongIds = new Set(
    trends.filter((t) => t.popularity_growth === "revival" || t.release_year <= 2018).map((t) => t.song_id),
  );
  const combinedCandidates = [...candidates, ...liveAdditions];
  const { cues, diagnostics } = sequenceDiscoverMix(combinedCandidates, {
    limit,
    context: effectiveContext,
    moodFilter: payload.mood ?? null,
    storedMetadata,
    seedSong,
    recentSessionSongs,
    coOccurrenceMap,
    cooldownMap,
    artistCooldownMap,
    globalPlayCounts: serverHistory.globalPlayCounts,
    likedSongIds: serverHistory.likedSongIds,
    likedArtists: serverHistory.likedArtists,
    skipRateMap: serverHistory.skipRateMap,
    userTaste,
    trendingSongIds,
    nostalgicSongIds,
    rotationPreferredMoods: rotation.preferredMoods,
    timeWindow: rotation.timeWindow,
    regionalBoosts,
    preferredLanguage: hasLangFilter ? reqLangKey : null,
    dailySeed: rotation.dailySeed,
    refreshSeed: payload.nonce ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
    skipPenaltyFn: (song) => scoreSkipPenalty(song, skipProfile),
    excludeIds,
    excludeTitles,
    excludeYtIds,
    shortFilteredCount,
    unofficialFilteredCount,
  });

  const sessionMood = estimateSessionMood({
    explicitMood: reqMoodKey && reqMoodKey !== "all" ? reqMoodKey : null,
    sessionSongs: recentSessionSongs.map((s) => ({
      song_id: s.song_id,
      title: s.title,
      artist: s.artist,
      language: s.language,
      subtype: s.subtype,
      energy: s.energy,
      duration_sec: s.duration_sec,
      tags: s.tags ?? [],
      youtube_ids: s.youtube_ids ?? [],
    })),
    recentEvents: serverHistory.sessionEvents.slice(0, 20).map((e) => ({
      user_id: identity?.uid ?? "anon",
      session_id: payload.session ?? "anon",
      song_id: e.song_id,
      type: e.type,
      listened_sec: e.at_sec ?? null,
      duration_sec: e.to_sec ?? null,
      created_at: e.created_at,
    })),
    learnedTimeMood: userTaste.summary.topMoods[0] ?? rotation.preferredMoods[0] ?? null,
  });

  return NextResponse.json(
    {
      cues,
      remaining_catalog: Math.max(0, unplayedCount - cues.length),
      unlimited: true,
      playback_mode: "single_official",
      mix_meta: {
        ...diagnostics,
        session_mood: sessionMood,
        rotation: {
          day: rotation.dayName,
          slot: rotation.slotId,
          time_window: rotation.timeWindow,
          label: rotation.label,
          preferred_moods: rotation.preferredMoods,
        },
        region: {
          code: region.code,
          label: region.label,
          source: region.source,
          boosts: regionalBoosts,
        },
        trend_db_count: trends.length,
        weekly_disliked_cap: recConfig.weeklyDislikedCap,
        taste_summary: userTaste.summary,
        trending_last_synced: syncState.last_synced_at,
        trending_sources: syncState.sources,
        spotify_connected: isSpotifyApiConfigured(),
        min_duration_sec: MIN_DISCOVER_DURATION_SEC,
        official_only: true,
        strict_filters: {
          language: hasLangFilter ? reqLangKey : null,
          mood: reqMoodKey && reqMoodKey !== "all" ? reqMoodKey : null,
          empty_match: cues.length === 0 && (hasLangFilter || Boolean(reqMoodKey && reqMoodKey !== "all")),
          message:
            cues.length === 0 && (hasLangFilter || Boolean(reqMoodKey && reqMoodKey !== "all"))
              ? `No more approved tracks match ${hasLangFilter ? reqLangKey : "this language"}${reqMoodKey && reqMoodKey !== "all" ? ` + ${reqMoodKey}` : ""}. Never silently switching filters.`
              : null,
        },
      },
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

export async function GET(req: NextRequest) {
  try {
    const excludeParam = req.nextUrl.searchParams.get("exclude") ?? "";
    const skippedParam = req.nextUrl.searchParams.get("skipped") ?? "";
    const countParam = Number(req.nextUrl.searchParams.get("count") ?? "18");

    return await handleDiscover(
      {
        count: countParam,
        fresh: req.nextUrl.searchParams.get("fresh") === "1",
        vibe: req.nextUrl.searchParams.get("vibe") ?? "",
        context: (req.nextUrl.searchParams.get("context") as ListeningContext) ?? "auto",
        mood: req.nextUrl.searchParams.get("mood") ?? null,
        language: req.nextUrl.searchParams.get("language") ?? null,
        region: req.nextUrl.searchParams.get("region") ?? null,
        clientHour: req.nextUrl.searchParams.has("hour") ? Number(req.nextUrl.searchParams.get("hour")) : null,
        session: req.nextUrl.searchParams.get("session"),
        seedId: req.nextUrl.searchParams.get("seed"),
        exclude: excludeParam.split(",").map((x) => x.trim()).filter(Boolean),
        skipped: skippedParam.split(",").map((x) => x.trim()).filter(Boolean),
      },
      req.headers,
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as DiscoverRequestPayload;
    return await handleDiscover(body, req.headers);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}
