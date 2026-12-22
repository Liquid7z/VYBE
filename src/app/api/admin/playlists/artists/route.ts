import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import {
  ARTIST_ROSTER,
  ensureDailyArtistRotation,
  getTracksForArtist,
  readTrackAudioProfiles,
  type ArtistRole,
} from "@/lib/playlists/playlist-hub";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [allSongs, events, profiles] = await Promise.all([
    db.listSongs({ includeInactive: false }),
    db.listPlaybackEvents(300),
    readTrackAudioProfiles(),
  ]);
  const playCounts = new Map<string, number>();
  for (const ev of events) {
    if ((ev.type === "played" || ev.type === "play" || ev.type === "live") && ev.song_id) {
      playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
    }
  }

  const { state, featured } = await ensureDailyArtistRotation(allSongs, playCounts, profiles);
  const roster = ARTIST_ROSTER.map((cand) => ({
    id: cand.id,
    name: cand.name,
    role: cand.role,
    tagline: cand.tagline,
    accent: cand.accent,
    track_count: getTracksForArtist(allSongs, cand, playCounts, profiles, 30).length,
  })).filter((r) => r.track_count >= 2);

  return NextResponse.json({ state, featured, roster });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as {
    forceRotate?: boolean;
    adminOverride?: Partial<Record<ArtistRole, string | null>>;
    clearOverride?: boolean;
  };

  const db = await getDb();
  const [allSongs, events, profiles] = await Promise.all([
    db.listSongs({ includeInactive: false }),
    db.listPlaybackEvents(300),
    readTrackAudioProfiles(),
  ]);
  const playCounts = new Map<string, number>();
  for (const ev of events) {
    if ((ev.type === "played" || ev.type === "play" || ev.type === "live") && ev.song_id) {
      playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
    }
  }

  const { state, featured } = await ensureDailyArtistRotation(allSongs, playCounts, profiles, {
    forceRotate: Boolean(body.forceRotate),
    adminOverride: body.clearOverride ? {} : body.adminOverride,
  });

  await db
    .logAdminAudit({
      admin_email: auth.admin.email,
      action: body.forceRotate ? "rotate_daily_artists" : "override_daily_artists",
      target_type: "daily_artists",
      details: {
        date: state.date,
        artists: state.artists.map((a) => `${a.role}:${a.name}`),
      },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, state, featured });
}
