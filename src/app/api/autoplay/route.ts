import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { computeSkipProfile, scoreSkipPenalty, splitArtists } from "@/lib/db/party-engine";
import { isOfficialPlayableTrack } from "@/lib/domain/track-filter";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import {
  sequenceDiscoverMix,
  type CooldownEntry,
  type ListeningContext,
} from "@/lib/music/audio-profile";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry, SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Spotify-style Autoplay Next-Song API.
 * Called whenever a searched/Play-Next song finishes or starts playing,
 * generating a smooth queue of musically similar verified official tracks.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      seedSong?: SongCue;
      context?: ListeningContext;
      mood?: string | null;
      session?: string | null;
      exclude?: string[];
      skipped?: string[];
      recentPlayed?: { id: string; at: number }[];
      count?: number;
    };

    const seedSong = body.seedSong;
    if (!seedSong?.song_id) {
      return NextResponse.json({ error: "seedSong is required" }, { status: 400 });
    }

    const limit = Math.max(6, Math.min(20, Number(body.count) || 12));
    const db = await getDb();
    const identity = await getActiveSessionIdentity().catch(() => null);

    const [allSongs, playlists, storedMetadata] = await Promise.all([
      db.listSongs({ includeInactive: false }),
      db.listSmartPlaylists(false),
      readTrackAudioProfiles(),
    ]);

    const officialSongs = allSongs.filter(
      (s) =>
        (Number(s.duration_sec) || 0) >= 60 &&
        isTrackApprovedForPublic(s.song_id, storedMetadata as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>) &&
        isOfficialPlayableTrack(s, 60),
    );

    // Fetch real liked songs + 7-day play/skip/complete events from Supabase
    const likedSongIds = new Set<string>();
    const likedArtists = new Set<string>();
    const cooldownMap = new Map<string, CooldownEntry>();
    const globalPlayCounts = new Map<string, number>();
    const skipCounts = new Map<string, number>();
    const attemptCounts = new Map<string, number>();
    const serverSkippedIds: string[] = [];

    if (isSupabaseConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        const cutoffIso = new Date(Date.now() - SEVEN_DAYS_MS).toISOString();
        const [evRes, setsRes] = await Promise.all([
          sb
            .from("playback_events")
            .select("session_id,song_id,type,created_at")
            .gte("created_at", cutoffIso)
            .in("type", ["played", "play", "live", "complete", "skip", "playfull"])
            .order("created_at", { ascending: false })
            .limit(1000),
          identity?.uid
            ? sb.from("saved_sets").select("name,answers,songs").eq("user_id", identity.uid)
            : Promise.resolve({ data: [] }),
        ]);

        for (const s of setsRes.data ?? []) {
          const ans = s.answers as { ai_prompt?: string } | null;
          if (ans?.ai_prompt === "VYBE_LIKED_SONGS" || String(s.name ?? "").toLowerCase() === "liked songs") {
            for (const item of (s.songs as SavedSongEntry[]) ?? []) {
              if (item?.song_id) likedSongIds.add(item.song_id);
              if (item?.artist) {
                for (const a of splitArtists(item.artist)) likedArtists.add(a.toLowerCase());
              }
            }
          }
        }

        for (const row of evRes.data ?? []) {
          const sid = row.song_id as string | null;
          if (!sid || sid.includes("|")) continue;
          const isSkip = row.type === "skip";
          attemptCounts.set(sid, (attemptCounts.get(sid) ?? 0) + 1);
          if (isSkip) {
            skipCounts.set(sid, (skipCounts.get(sid) ?? 0) + 1);
            if (body.session && row.session_id === body.session) serverSkippedIds.push(sid);
          } else {
            globalPlayCounts.set(sid, (globalPlayCounts.get(sid) ?? 0) + 1);
          }
          if (body.session && row.session_id === body.session) {
            const at = Date.parse(row.created_at as string);
            if (Number.isFinite(at)) {
              const prev = cooldownMap.get(sid);
              if (!prev) cooldownMap.set(sid, { song_id: sid, lastPlayedAt: at, playCount: 1 });
              else {
                prev.playCount += 1;
                if (at > prev.lastPlayedAt) prev.lastPlayedAt = at;
              }
            }
          }
        }
      }
    }

    const skipRateMap = new Map<string, number>();
    for (const [sid, total] of attemptCounts.entries()) {
      if (total >= 2) {
        skipRateMap.set(sid, (skipCounts.get(sid) ?? 0) / total);
      }
    }

    // Co-occurrence from curated playlists
    const coOccurrenceMap = new Map<string, Map<string, number>>();
    for (const pl of playlists) {
      const ids = pl.pinned_song_ids ?? [];
      if (!ids.includes(seedSong.song_id)) continue;
      const inner = coOccurrenceMap.get(seedSong.song_id) ?? new Map<string, number>();
      for (const id of ids) {
        if (id !== seedSong.song_id) inner.set(id, (inner.get(id) ?? 0) + 1);
      }
      coOccurrenceMap.set(seedSong.song_id, inner);
    }

    const now = Date.now();
    for (const entry of body.recentPlayed ?? []) {
      if (!entry?.id || !Number.isFinite(entry.at) || now - entry.at > SEVEN_DAYS_MS) continue;
      const prev = cooldownMap.get(entry.id);
      if (!prev) cooldownMap.set(entry.id, { song_id: entry.id, lastPlayedAt: entry.at, playCount: 1 });
      else {
        prev.playCount += 1;
        if (entry.at > prev.lastPlayedAt) prev.lastPlayedAt = entry.at;
      }
    }

    const excludeIds = new Set([...(body.exclude ?? []), seedSong.song_id]);
    const excludeTitles = new Set([normTitle(seedSong.title)]);
    const excludeYtIds = new Set(seedSong.youtube_ids ?? []);
    const skippedIds = [...new Set([...(body.skipped ?? []), ...serverSkippedIds])].slice(0, 120);
    const skipProfile = computeSkipProfile(allSongs, skippedIds);

    const { cues, diagnostics } = sequenceDiscoverMix(officialSongs, {
      limit,
      context: body.context ?? "auto",
      moodFilter: body.mood ?? null,
      storedMetadata,
      seedSong,
      recentSessionSongs: [seedSong],
      coOccurrenceMap,
      cooldownMap,
      artistCooldownMap: new Map(),
      globalPlayCounts,
      likedSongIds,
      likedArtists,
      skipRateMap,
      refreshSeed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
      skipPenaltyFn: (song) => scoreSkipPenalty(song, skipProfile),
      excludeIds,
      excludeTitles,
      excludeYtIds,
    });

    return NextResponse.json(
      {
        cues: cues.map((c) => ({
          ...c,
          dj_note: `Autoplay · similar to ${seedSong.title.slice(0, 20)}`,
        })),
        diagnostics,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Autoplay failed" },
      { status: 500 },
    );
  }
}
