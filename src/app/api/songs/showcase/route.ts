import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { isOfficialPlayableTrack } from "@/lib/domain/track-filter";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const [songs, profiles] = await Promise.all([
      db.listSongs({ includeInactive: false }),
      readTrackAudioProfiles(),
    ]);
    const withArt = songs.filter(
      (s) =>
        s.artwork_url &&
        (Number(s.duration_sec) || 0) >= 60 &&
        isTrackApprovedForPublic(
          s.song_id,
          profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
        ) &&
        isOfficialPlayableTrack(s, 60),
    );
    // Prioritize Hindi + popular tracks with real artwork for the loading showcase
    const ranked = [...withArt].sort((a, b) => {
      const ha = a.language === "hindi" ? 10 : 0;
      const hb = b.language === "hindi" ? 10 : 0;
      return hb + (b.fame ?? 3) * 3 + Math.random() * 6 - (ha + (a.fame ?? 3) * 3 + Math.random() * 6);
    });
    const items = ranked.slice(0, 12).map((s) => ({
      song_id: s.song_id,
      title: s.title,
      artist: s.artist,
      artwork_url: s.artwork_url,
      tag: (s.subtype || s.language).toUpperCase(),
    }));
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ items: [] });
  }
}
