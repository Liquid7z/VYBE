import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { resolveSmartPlaylistSongs, computeSkipProfile, scoreSkipPenalty } from "@/lib/db/party-engine";
import { isTrackApprovedForPublic } from "@/lib/music/approval-guards";
import {
  ARTIST_ROSTER,
  buildTrendingNearYouTracks,
  buildVirtualArtistPlaylist,
  buildVirtualRegionalPlaylist,
  getTracksForArtist,
  readTrackAudioProfiles,
  resolveUserRegion,
} from "@/lib/playlists/playlist-hub";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

function isOwnedByIdentity(
  createdBy: string | null | undefined,
  identity: { uid: string; email: string; role: "user" | "admin" },
): boolean {
  if (!createdBy) return false;
  return createdBy === identity.uid || createdBy.toLowerCase() === identity.email.toLowerCase();
}

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("slug");
  const db = await getDb();
  const [allSongsRaw, events, profiles] = await Promise.all([
    db.listSongs(),
    db.listPlaybackEvents(400),
    readTrackAudioProfiles(),
  ]);
  const allSongs = allSongsRaw.filter(
    (s) =>
      (Number(s.duration_sec) || 0) >= 60 &&
      isTrackApprovedForPublic(
        s.song_id,
        profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
      ),
  );
  const playCounts = new Map<string, number>();
  for (const ev of events) {
    if ((ev.type === "played" || ev.type === "play" || ev.type === "live" || ev.type === "playfull") && ev.song_id) {
      playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
    }
  }

  if (slug) {
    if (slug.startsWith("artist-")) {
      const artistId = slug.slice("artist-".length);
      const cand = ARTIST_ROSTER.find((c) => c.id === artistId);
      if (!cand) {
        return NextResponse.json({ error: "Artist collection not found" }, { status: 404 });
      }
      const tracks = getTracksForArtist(allSongs, cand, playCounts, profiles, 20);
      const virtualEntry = {
        id: cand.id,
        name: cand.name,
        role: cand.role,
        slug: `artist-${cand.id}`,
        tagline: cand.tagline,
        accent: cand.accent,
        artwork_url: tracks.find((t) => t.artwork_url)?.artwork_url ?? null,
        track_count: tracks.length,
        top_tracks: tracks,
      };
      return NextResponse.json(
        { playlist: buildVirtualArtistPlaylist(virtualEntry), cues: tracks },
        { headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    if (slug === "trending-near-you") {
      const region = resolveUserRegion(req.headers, req.nextUrl.searchParams.get("region"));
      const tracks = buildTrendingNearYouTracks(allSongs, region, playCounts, profiles, 22);
      return NextResponse.json(
        { playlist: buildVirtualRegionalPlaylist(region, tracks), cues: tracks },
        { headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    const pl = await db.getSmartPlaylistBySlug(slug);
    if (!pl) {
      return NextResponse.json({ error: "Playlist not found" }, { status: 404 });
    }
    const recentSet = new Set(
      (req.nextUrl.searchParams.get("recent") ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    );
    const skippedIds = (req.nextUrl.searchParams.get("skipped") ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const skipProfile = computeSkipProfile(allSongs, skippedIds);
    const baseCues = resolveSmartPlaylistSongs(allSongs, pl, playCounts);

    const cues =
      recentSet.size > 0 || skipProfile.hasSkips
        ? baseCues
            .map((c) => {
              const playedPen = recentSet.has(c.song_id) ? 1000 : 0;
              const skipPen = scoreSkipPenalty(c, skipProfile);
              return {
                cue:
                  skipProfile.topSkippedLabel && !playedPen && skipPen === 0
                    ? { ...c, dj_note: c.dj_note || "Matched to your taste" }
                    : c,
                sortScore: playedPen + skipPen - Math.random() * 6,
              };
            })
            .sort((a, b) => a.sortScore - b.sortScore)
            .map((x) => x.cue)
        : baseCues;

    return NextResponse.json(
      { playlist: { ...pl, song_count: cues.length }, cues },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  const playlists = await db.listSmartPlaylists(false);
  const enriched = playlists.map((pl) => ({
    ...pl,
    song_count: resolveSmartPlaylistSongs(allSongs, pl, playCounts).length,
  }));
  return NextResponse.json(
    { playlists: enriched },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

const createPlaylistSchema = z.object({
  id: z.string().max(80).optional(),
  slug: z.string().min(2).max(64).optional(),
  title: z.string().min(2).max(80),
  subtitle: z.string().max(140).default("Custom Intelligent Playlist"),
  description: z.string().max(300).default(""),
  mode: z.enum(["curated", "smart", "ai"]).default("smart"),
  accent: z.string().max(24).default("#00f0ff"),
  rules: z.object({
    languages: z.array(z.string().max(40)).max(20).optional(),
    subtypes: z.array(z.string().max(40)).max(40).optional(),
    tags: z.array(z.string().max(40)).max(40).optional(),
    energy_min: z.number().int().min(1).max(10).optional(),
    energy_max: z.number().int().min(1).max(10).optional(),
    era: z.string().max(24).nullable().optional(),
    time: z.enum(["bangers", "warmup", "peak", "winddown"]).optional(),
    crowd: z.enum(["small", "medium", "large"]).optional(),
    sort_strategy: z
      .enum(["energy_arc", "bangers_first", "chill_wave", "fame", "shuffle", "most_played"])
      .optional(),
    max_tracks: z.number().int().min(5).max(100).optional(),
  }),
  pinned_song_ids: z.array(z.string().max(120)).max(120).default([]),
  is_featured: z.boolean().default(false),
});

/**
 * SECURITY FIX:
 * - Requires authenticated session for ALL playlist creation/editing.
 * - Global curated / featured playlists require verified Admin role (DB-checked).
 * - Non-admin users can create/edit ONLY their own non-featured user playlists.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `playlists-post:${ip}`, limit: 20, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const identity = await getActiveSessionIdentity();
    if (!identity) {
      return NextResponse.json({ error: "Sign in required to create or edit playlists" }, { status: 401 });
    }

    const bodyRes = await readJsonWithLimit(req, 32 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const parsed = createPlaylistSchema.safeParse(bodyRes.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid playlist payload" }, { status: 400 });
    }

    const db = await getDb();
    const profile = await db.getProfileById(identity.uid);
    const isVerifiedAdmin = Boolean(profile && profile.is_active !== false && profile.role === "admin");

    const d = parsed.data;
    const wantsGlobalCurated = d.mode === "curated" || d.is_featured === true;
    if (wantsGlobalCurated && !isVerifiedAdmin) {
      return NextResponse.json(
        { error: "Admin role required to publish global featured or curated playlists" },
        { status: 403 },
      );
    }

    // Ownership check if modifying an existing playlist
    if (d.id || d.slug) {
      const existingList = await db.listSmartPlaylists(true);
      const existing = existingList.find((p) => (d.id && p.id === d.id) || (d.slug && p.slug === d.slug));
      if (existing && !isVerifiedAdmin && !isOwnedByIdentity(existing.created_by, identity)) {
        return NextResponse.json(
          { error: "Forbidden: You can only modify playlists you created" },
          { status: 403 },
        );
      }
    }

    const slug =
      d.slug ||
      `${d.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")}-${randomBytes(2).toString("hex")}`;

    const saved = await db.upsertSmartPlaylist({
      id: d.id || `pl_${randomBytes(6).toString("hex")}`,
      slug,
      title: d.title,
      subtitle: d.subtitle,
      description: d.description,
      mode: isVerifiedAdmin ? d.mode : "smart",
      accent: d.accent,
      rules: d.rules,
      pinned_song_ids: d.pinned_song_ids,
      is_featured: isVerifiedAdmin ? d.is_featured : false,
      created_by: identity.uid,
    });

    const allSongs = await db.listSongs();
    const cues = resolveSmartPlaylistSongs(allSongs, saved);
    return NextResponse.json({ ok: true, playlist: { ...saved, song_count: cues.length }, cues });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save playlist" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing playlist id" }, { status: 400 });
  }

  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const db = await getDb();
  const profile = await db.getProfileById(identity.uid);
  const isVerifiedAdmin = Boolean(profile && profile.is_active !== false && profile.role === "admin");

  const existingList = await db.listSmartPlaylists(true);
  const existing = existingList.find((p) => p.id === id);
  if (!existing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!isVerifiedAdmin && (existing.mode === "curated" || existing.is_featured || !isOwnedByIdentity(existing.created_by, identity))) {
    return NextResponse.json(
      { error: "Forbidden: Only admins or the playlist owner can delete this playlist" },
      { status: 403 },
    );
  }

  const ok = await db.deleteSmartPlaylist(id);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
