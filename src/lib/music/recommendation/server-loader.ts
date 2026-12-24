/**
 * VYBE Unified Recommendation Engine v2 — Server Context Loader
 * Single shared Supabase/repository loader used by BOTH /api/discover and /api/autoplay.
 * Enforces strict server-verified user isolation and distinguishes impressions from plays.
 */

import { getDb } from "@/lib/db/repository";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { readIndianTrends, readRecommendationConfig } from "@/lib/music/rotation";
import { readUserListeningHistory } from "@/lib/music/user-history";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry, SmartPlaylist, SongCue } from "@/lib/domain/types";
import { toCanonicalEvent } from "./events";
import { buildUserMusicProfile } from "./profile";
import type {
  CanonicalMusicEvent,
  UserMusicProfile,
} from "./types";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface LoadedRecommendationContext {
  allSongs: SongCue[];
  songsById: Map<string, SongCue>;
  playlists: SmartPlaylist[];
  storedMetadata: Awaited<ReturnType<typeof readTrackAudioProfiles>>;
  coOccurrenceMap: Map<string, Map<string, number>>;
  globalPlayCounts: Map<string, number>;
  globalSkipRates: Map<string, number>;
  unavailableSongIds: Set<string>;
  trendingSongIds: Set<string>;
  nostalgicSongIds: Set<string>;
  profile: UserMusicProfile;
  recConfig: Awaited<ReturnType<typeof readRecommendationConfig>>;
  migrationFallbackActive: boolean;
}

function buildCoOccurrence(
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
        bump(ids[i], ids[j], 1.0);
        bump(ids[j], ids[i], 1.0);
      }
    }
  }

  for (const seq of sessionSequences) {
    for (let i = 0; i < seq.length - 1; i++) {
      bump(seq[i], seq[i + 1], 2.0);
      if (i + 2 < seq.length) bump(seq[i], seq[i + 2], 1.0);
    }
  }
  return map;
}

/**
 * Loads catalogue, global aggregated statistics, and strictly isolated per-user profile.
 * Client-provided `recentPlayed` and `skipped` are ONLY honored as supplemental session
 * hints when no server-side history exists yet (cold start / offline anonymous session).
 */
export async function loadRecommendationContext(input: {
  verifiedUserId: string | null;
  sessionId: string;
  clientRecentPlayed?: { id: string; at: number }[];
  clientSkippedIds?: string[];
}): Promise<LoadedRecommendationContext> {
  const [db, storedMetadata, trends, recConfig] = await Promise.all([
    getDb(),
    readTrackAudioProfiles(),
    readIndianTrends(),
    readRecommendationConfig(),
  ]);

  const [allSongs, playlists] = await Promise.all([
    db.listSongs({ includeInactive: false }),
    db.listSmartPlaylists(false),
  ]);
  const songsById = new Map(allSongs.map((s) => [s.song_id, s]));

  const globalPlayCounts = new Map<string, number>();
  const globalSkipRates = new Map<string, number>();
  const unavailableSongIds = new Set<string>();
  const sessionSequences: string[][] = [];
  const likedSongs: { song_id: string; artist?: string }[] = [];
  const savedSongIds = new Set<string>();
  const personalEvents: CanonicalMusicEvent[] = [];
  let migrationFallbackActive = true;

  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const cutoffIso = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();
      const [globalRes, sessionRes, likedRes, personalHistory] = await Promise.all([
        sb
          .from("playback_events")
          .select("session_id,song_id,type,at_sec,to_sec,created_at")
          .gte("created_at", cutoffIso)
          .in("type", [
            "play",
            "live",
            "played",
            "playfull",
            "complete",
            "skip",
            "song_started",
            "song_completed",
            "song_skipped",
            "song_replayed",
            "source_unavailable",
            "unavailable",
          ])
          .order("created_at", { ascending: false })
          .limit(1500),
        !input.verifiedUserId && input.sessionId && input.sessionId !== "anon"
          ? sb
              .from("playback_events")
              .select("song_id,type,at_sec,to_sec,created_at")
              .eq("session_id", input.sessionId)
              .gte("created_at", cutoffIso)
              .order("created_at", { ascending: false })
              .limit(300)
          : Promise.resolve({ data: [] }),
        input.verifiedUserId
          ? sb.from("saved_sets").select("name,answers,songs").eq("user_id", input.verifiedUserId)
          : Promise.resolve({ data: [] }),
        input.verifiedUserId ? readUserListeningHistory(input.verifiedUserId) : Promise.resolve([]),
      ]);

      // Probe whether migration 003 user_music_profiles exists (lightweight HEAD)
      try {
        const probe = await sb.from("user_music_profiles").select("user_id").limit(1);
        migrationFallbackActive = Boolean(probe.error);
      } catch {
        migrationFallbackActive = true;
      }

      // Extract authenticated user's durable likes & saved sets
      for (const s of likedRes.data ?? []) {
        const ans = s.answers as { ai_prompt?: string } | null;
        const isLikedSet =
          ans?.ai_prompt === "VYBE_LIKED_SONGS" || String(s.name ?? "").toLowerCase() === "liked songs";
        for (const item of (s.songs as SavedSongEntry[]) ?? []) {
          if (!item?.song_id) continue;
          if (isLikedSet) likedSongs.push({ song_id: item.song_id, artist: item.artist });
          else savedSongIds.add(item.song_id);
        }
      }

      // Global aggregated popularity & skip-rate stats (NO personal identity leakage)
      const bySession = new Map<string, string[]>();
      const skipCounts = new Map<string, number>();
      const attempts = new Map<string, number>();
      const unavailCounts = new Map<string, number>();

      for (const row of globalRes.data ?? []) {
        const sid = row.song_id as string | null;
        const sess = row.session_id as string | null;
        const t = String(row.type ?? "").toLowerCase();
        if (!sid || sid.includes("|")) continue;

        if (t === "unavailable" || t === "source_unavailable") {
          unavailCounts.set(sid, (unavailCounts.get(sid) ?? 0) + 1);
          continue;
        }
        attempts.set(sid, (attempts.get(sid) ?? 0) + 1);
        if (t === "skip" || t === "song_skipped") {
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
      for (const [sid, total] of attempts.entries()) {
        if (total >= 3) globalSkipRates.set(sid, (skipCounts.get(sid) ?? 0) / total);
      }
      for (const [sid, c] of unavailCounts.entries()) {
        if (c >= 2) unavailableSongIds.add(sid);
      }
      for (const seq of bySession.values()) {
        if (seq.length >= 2) sessionSequences.push(seq.reverse().slice(-30));
      }

      // Strictly isolated personal events (auth user_id ONLY, or anon session_id ONLY)
      if (input.verifiedUserId) {
        for (const h of personalHistory) {
          const ev = toCanonicalEvent({
            id: h.id,
            idempotency_key: h.idempotency_key ?? null,
            verifiedUserId: input.verifiedUserId,
            session_id: h.session_id || input.sessionId,
            song_id: h.song_id,
            type: h.type,
            occurred_at: h.created_at,
            listened_sec: h.listened_sec ?? null,
            duration_sec: h.duration_sec ?? null,
            completion_pct: h.completion_pct ?? null,
            skip_position_sec: h.skip_pos_sec ?? null,
            playback_source: h.source ?? "unknown",
            mood_context: h.mood_context ?? null,
            language_context: h.language_context ?? null,
            title: h.title ?? null,
            artist: h.artist ?? null,
          });
          if (ev) personalEvents.push(ev);
        }
      } else {
        for (const row of sessionRes.data ?? []) {
          const ev = toCanonicalEvent({
            verifiedUserId: null,
            session_id: input.sessionId,
            song_id: row.song_id as string | null,
            type: String(row.type ?? ""),
            occurred_at: String(row.created_at ?? new Date().toISOString()),
            listened_sec: (row as { at_sec?: number | null }).at_sec ?? null,
            duration_sec: (row as { to_sec?: number | null }).to_sec ?? null,
            skip_position_sec: (row as { at_sec?: number | null }).at_sec ?? null,
            playback_source: "unknown",
          });
          if (ev) personalEvents.push(ev);
        }
      }
    }
  }

  // Only supplement with client session hints if server has zero personal records for this actor
  if (personalEvents.length === 0) {
    for (const r of (input.clientRecentPlayed ?? []).slice(0, 60)) {
      if (!r?.id || !Number.isFinite(r.at)) continue;
      const ev = toCanonicalEvent({
        verifiedUserId: input.verifiedUserId,
        session_id: input.sessionId,
        song_id: r.id,
        type: "song_started",
        occurred_at: new Date(r.at).toISOString(),
        playback_source: "discover",
      });
      if (ev) personalEvents.push(ev);
    }
    for (const sid of (input.clientSkippedIds ?? []).slice(0, 40)) {
      const ev = toCanonicalEvent({
        verifiedUserId: input.verifiedUserId,
        session_id: input.sessionId,
        song_id: sid,
        type: "song_skipped",
        occurred_at: new Date().toISOString(),
        listened_sec: 10,
        skip_position_sec: 10,
        playback_source: "discover",
      });
      if (ev) personalEvents.push(ev);
    }
  }

  const playlistSongIds = new Set<string>(playlists.flatMap((pl) => pl.pinned_song_ids ?? []));
  const profile = buildUserMusicProfile({
    userId: input.verifiedUserId,
    sessionId: input.sessionId,
    events: personalEvents,
    songsById,
    storedMetadata,
    likedSongs,
    savedSongIds,
    playlistSongIds,
    config: {
      weeklyDislikedCap: recConfig.weeklyDislikedCap,
      earlySkipSec: recConfig.earlySkipSec,
      accidentalSkipSec: recConfig.accidentalSkipSec,
      nearEndCompletionPct: recConfig.nearEndPct,
    },
  });

  const trendingSongIds = new Set(trends.map((t) => t.song_id));
  const nostalgicSongIds = new Set(
    trends
      .filter((t) => t.popularity_growth === "revival" || t.release_year <= 2018)
      .map((t) => t.song_id),
  );

  return {
    allSongs,
    songsById,
    playlists,
    storedMetadata,
    coOccurrenceMap: buildCoOccurrence(playlists, sessionSequences),
    globalPlayCounts,
    globalSkipRates,
    unavailableSongIds,
    trendingSongIds,
    nostalgicSongIds,
    profile,
    recConfig,
    migrationFallbackActive,
  };
}
