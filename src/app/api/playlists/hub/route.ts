import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { resolveSmartPlaylistSongs } from "@/lib/db/party-engine";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import { AUTO_PLAYLIST_SLUGS, AUTO_TRENDING_PLAYLISTS } from "@/lib/music/trending/types";
import {
  buildTrendingNearYouTracks,
  buildVirtualRegionalPlaylist,
  ENGLISH_SECTION_SLUGS,
  ensureDailyArtistRotation,
  HINDI_SECTION_SLUGS,
  readTrackAudioProfiles,
  REGIONAL_SECTION_SLUGS,
  resolveUserRegion,
} from "@/lib/playlists/playlist-hub";
import type { SmartPlaylist } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const regionOverride = req.nextUrl.searchParams.get("region");
    const region = resolveUserRegion(req.headers, regionOverride);

    const db = await getDb();
    const [allSongs, events, dbPlaylists, profiles] = await Promise.all([
      db.listSongs({ includeInactive: false }),
      db.listPlaybackEvents(400),
      db.listSmartPlaylists(false),
      readTrackAudioProfiles(),
    ]);

    // Real play counts from Supabase playback_events
    const playCounts = new Map<string, number>();
    for (const ev of events) {
      if ((ev.type === "played" || ev.type === "play" || ev.type === "live" || ev.type === "playfull") && ev.song_id) {
        playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
      }
    }

    // 1. Daily Artist Top Bangers (consistent across ALL users via Supabase, rotates every 24h IST)
    const { state: rotationState, featured: dailyArtists } = await ensureDailyArtistRotation(
      allSongs,
      playCounts,
      profiles,
    );

    // Enrich DB playlists with strict >= 60s & admin-approved tracks only
    const fullSongs = allSongs.filter(
      (s) =>
        (Number(s.duration_sec) || 0) >= 60 &&
        isTrackApprovedForPublic(
          s.song_id,
          profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
        ),
    );
    const enrichedMap = new Map<string, SmartPlaylist>();
    const enrichedList: SmartPlaylist[] = dbPlaylists.map((pl) => {
      const tracks = resolveSmartPlaylistSongs(fullSongs, pl, playCounts);
      const item: SmartPlaylist = { ...pl, song_count: tracks.length };
      enrichedMap.set(pl.slug, item);
      return item;
    });

    // 2. Hindi Music Section
    const hindi = HINDI_SECTION_SLUGS.map((slug) => enrichedMap.get(slug)).filter(
      (p): p is SmartPlaylist => Boolean(p && (p.song_count ?? 0) > 0),
    );

    // 3. English Music Section
    const english = ENGLISH_SECTION_SLUGS.map((slug) => enrichedMap.get(slug)).filter(
      (p): p is SmartPlaylist => Boolean(p && (p.song_count ?? 0) > 0),
    );

    // 4. Assamese & Regional Section (with real geo-aware Trending Near You)
    const nearYouTracks = buildTrendingNearYouTracks(fullSongs, region, playCounts, profiles, 18);
    const nearYouPlaylist = buildVirtualRegionalPlaylist(region, nearYouTracks);
    const regional = [
      ...REGIONAL_SECTION_SLUGS.filter((slug) => slug !== "trending-near-you")
        .map((slug) => enrichedMap.get(slug))
        .filter((p): p is SmartPlaylist => Boolean(p && (p.song_count ?? 0) > 0)),
      nearYouPlaylist,
    ];

    // 5. Autonomous Trending & Social Playlists (all 13 live auto-maintained lists)
    const trending = AUTO_TRENDING_PLAYLISTS.map((spec) => enrichedMap.get(spec.slug)).filter(
      (p): p is SmartPlaylist => Boolean(p && (p.song_count ?? 0) > 0),
    );

    // Remaining curated/featured playlists not already shown in primary sections
    const usedSlugs = new Set([
      ...HINDI_SECTION_SLUGS,
      ...ENGLISH_SECTION_SLUGS,
      ...REGIONAL_SECTION_SLUGS,
      ...AUTO_PLAYLIST_SLUGS,
    ]);
    const more = enrichedList.filter((p) => !usedSlugs.has(p.slug));

    return NextResponse.json(
      {
        rotation_date: rotationState.date,
        next_rotation_iso: rotationState.next_rotation_iso,
        region,
        daily_artists: dailyArtists,
        sections: {
          trending,
          hindi,
          english,
          regional,
          more,
        },
        trending_near_you_count: nearYouTracks.length,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load playlists hub" },
      { status: 500 },
    );
  }
}
