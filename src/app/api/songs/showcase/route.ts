import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { isOfficialPlayableTrack } from "@/lib/domain/track-filter";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const songs = await db.listSongs({ includeInactive: false });
    const withArt = songs.filter(
      (s) =>
        s.artwork_url &&
        (Number(s.duration_sec) || 0) >= 60 &&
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
