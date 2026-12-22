import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { computeSkipProfile, scoreSkipPenalty, splitArtists } from "@/lib/db/party-engine";
import { isOfficialPlayableTrack } from "@/lib/domain/track-filter";
import {
  buildTrackAudioProfile,
  sequenceDiscoverMix,
  type CooldownEntry,
  type MoodCluster,
} from "@/lib/music/audio-profile";
import { searchLiveMusic } from "@/lib/music/search-provider";
import {
  isSpotifyApiConfigured,
  readTrackAudioProfiles,
  readTrendingSyncState,
  triggerBackgroundTrendingSyncIfStale,
} from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const MIN_DISCOVER_DURATION_SEC = 60;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const MOOD_LIVE_QUERIES: Record<MoodCluster, string> = {
  chill: "hindi english chill acoustic official audio",
  acoustic: "indian unplugged acoustic ballad official audio",
  sufi: "sufi soulful hindi songs official audio",
  romantic: "romantic bollywood love songs official audio",
  indie: "indian indie pop hits official audio",
  roadtrip: "bollywood punjabi roadtrip songs official audio",
  pop: "trending pop hits official audio",
  dance: "bollywood punjabi dance hits official audio",
  party: "trending party songs official audio",
  hiphop: "desi hip hop rap official audio",
  trap: "punjabi trap drill songs official audio",
  edm: "trending electronic dance house official audio",
  mass: "tamil telugu mass dance hits official audio",
};

interface DiscoverRequestPayload {
  count?: number;
  fresh?: boolean;
  vibe?: string;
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

async function readServerPlayHistory(sessionId: string | null | undefined): Promise<{
  cooldownMap: Map<string, CooldownEntry>;
  globalPlayCounts: Map<string, number>;
  lastUnskippedSongId: string | null;
  serverSkippedIds: string[];
}> {
  const cooldownMap = new Map<string, CooldownEntry>();
  const globalPlayCounts = new Map<string, number>();
  const serverSkippedIds: string[] = [];
  let lastUnskippedSongId: string | null = null;

  if (!isSupabaseConfigured()) {
    return { cooldownMap, globalPlayCounts, lastUnskippedSongId, serverSkippedIds };
  }

  try {
    const sb = createSupabaseAdminClient();
    if (!sb) return { cooldownMap, globalPlayCounts, lastUnskippedSongId, serverSkippedIds };

    const cutoffIso = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();

    const [globalRes, sessionRes] = await Promise.all([
      sb
        .from("playback_events")
        .select("song_id,type")
        .gte("created_at", cutoffIso)
        .in("type", ["play", "live", "playfull", "end", "played"])
        .order("created_at", { ascending: false })
        .limit(1000),
      sessionId && sessionId !== "anon"
        ? sb
            .from("playback_events")
            .select("song_id,type,created_at")
            .eq("session_id", sessionId)
            .gte("created_at", cutoffIso)
            .in("type", ["play", "live", "skip", "playfull", "end"])
            .order("created_at", { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [], error: null }),
    ]);

    for (const row of globalRes.data ?? []) {
      const sid = row.song_id as string | null;
      if (!sid || sid.includes("|")) continue;
      globalPlayCounts.set(sid, (globalPlayCounts.get(sid) ?? 0) + 1);
    }

    for (const row of sessionRes.data ?? []) {
      const sid = row.song_id as string | null;
      if (!sid || sid.includes("|")) continue;
      const at = Date.parse(row.created_at as string);
      if (!Number.isFinite(at)) continue;

      if (row.type === "skip") {
        serverSkippedIds.push(sid);
      } else if (!lastUnskippedSongId) {
        lastUnskippedSongId = sid;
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
    // non-fatal; client history still applies
  }

  return { cooldownMap, globalPlayCounts, lastUnskippedSongId, serverSkippedIds };
}

async function handleDiscover(payload: DiscoverRequestPayload) {
  // Fire-and-forget rate-limited trending sync (at most once per 6h)
  triggerBackgroundTrendingSyncIfStale();

  const limit = Math.max(6, Math.min(40, Number.isFinite(payload.count) ? Number(payload.count) : 18));
  const vibe = (payload.vibe ?? "").trim();

  const [db, storedMetadata, syncState, serverHistory] = await Promise.all([
    getDb(),
    readTrackAudioProfiles(),
    readTrendingSyncState(),
    readServerPlayHistory(payload.session),
  ]);

  const allSongs = await db.listSongs({ includeInactive: false });
  const songsById = new Map(allSongs.map((s) => [s.song_id, s]));

  // Strictly remove tracks shorter than 60s and unofficial versions from Discover (DB records stay intact)
  let shortFilteredCount = 0;
  const officialFullSongs = allSongs.filter((s) => {
    const dur = Number(s.duration_sec) || 0;
    if (dur < MIN_DISCOVER_DURATION_SEC) {
      shortFilteredCount += 1;
      return false;
    }
    return isOfficialPlayableTrack(s, MIN_DISCOVER_DURATION_SEC);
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

  // Compute recent artist cooldowns from songs played in the last 24h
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

  // Merge skipped IDs from client + server
  const skippedIds = [
    ...new Set([...(payload.skipped ?? []), ...serverHistory.serverSkippedIds]),
  ].slice(0, 120);
  const skipProfile = computeSkipProfile(allSongs, skippedIds);

  const excludeIds = new Set((payload.exclude ?? []).filter(Boolean));
  const excludeTitles = new Set(
    allSongs.filter((s) => excludeIds.has(s.song_id)).map((s) => normTitle(s.title)),
  );
  const excludeYtIds = new Set(
    allSongs.filter((s) => excludeIds.has(s.song_id)).flatMap((s) => s.youtube_ids ?? []),
  );

  // Pick seed track for smooth continuous mood/energy continuation
  const seedId = payload.seedId || serverHistory.lastUnskippedSongId || null;
  const seedSong = seedId ? songsById.get(seedId) ?? null : null;

  // Build candidate pool (optional vibe filter gently narrows to matching query when provided)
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

  // If the unplayed catalog pool is getting low, fetch mood-matched official >=60s live tracks first
  const unplayedCount = candidates.filter(
    (s) => !excludeIds.has(s.song_id) && !cooldownMap.has(s.song_id),
  ).length;
  const liveAdditions: SongCue[] = [];

  if (unplayedCount < limit + 4) {
    const anchorMood = seedSong
      ? buildTrackAudioProfile(seedSong, storedMetadata[seedSong.song_id]).mood
      : "pop";
    const query = vibe.length >= 2 ? `${vibe} official audio` : MOOD_LIVE_QUERIES[anchorMood];
    const live = await searchLiveMusic(query, 12);
    for (const item of live) {
      if (!isOfficialPlayableTrack(item, MIN_DISCOVER_DURATION_SEC)) {
        if ((Number(item.duration_sec) || 0) < MIN_DISCOVER_DURATION_SEC) {
          shortFilteredCount += 1;
        }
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
      liveAdditions.push({
        ...item,
        entry_sec: 0,
        exit_sec: null,
        play_full: true,
      });
    }
  }

  const combinedCandidates = [...candidates, ...liveAdditions];
  const { cues, diagnostics } = sequenceDiscoverMix(combinedCandidates, {
    limit,
    storedMetadata,
    seedSong,
    cooldownMap,
    artistCooldownMap,
    globalPlayCounts: serverHistory.globalPlayCounts,
    refreshSeed: payload.nonce ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
    skipPenaltyFn: (song) => scoreSkipPenalty(song, skipProfile),
    excludeIds,
    excludeTitles,
    excludeYtIds,
    shortFilteredCount,
  });

  return NextResponse.json(
    {
      cues,
      remaining_catalog: Math.max(0, unplayedCount - cues.length),
      unlimited: true,
      mix_meta: {
        ...diagnostics,
        trending_last_synced: syncState.last_synced_at,
        trending_sources: syncState.sources,
        trending_imported_total: syncState.imported_count,
        spotify_connected: isSpotifyApiConfigured(),
        min_duration_sec: MIN_DISCOVER_DURATION_SEC,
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

    return await handleDiscover({
      count: countParam,
      fresh: req.nextUrl.searchParams.get("fresh") === "1",
      vibe: req.nextUrl.searchParams.get("vibe") ?? "",
      session: req.nextUrl.searchParams.get("session"),
      seedId: req.nextUrl.searchParams.get("seed"),
      exclude: excludeParam.split(",").map((x) => x.trim()).filter(Boolean),
      skipped: skippedParam.split(",").map((x) => x.trim()).filter(Boolean),
    });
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
    return await handleDiscover(body);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}
