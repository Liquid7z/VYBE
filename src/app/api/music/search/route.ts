import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/repository";
import { searchSongsInCatalog } from "@/lib/db/party-engine";
import { searchLiveMusic } from "@/lib/music/search-provider";
import { deterministicHeat } from "@/lib/domain/catalog-meta";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  const exclude = req.nextUrl.searchParams.get("exclude");
  const live = req.nextUrl.searchParams.get("live") !== "0";

  if (q.length < 2) {
    return NextResponse.json({ local: [], external: [], combined: [] });
  }

  const db = await getDb();
  const allSongs = await db.listSongs();
  const local = searchSongsInCatalog(allSongs, q, exclude);

  const externalRaw = live ? await searchLiveMusic(q, 10) : [];
  const localYoutubeIds = new Set(local.flatMap((s) => s.youtube_ids));
  const localIds = new Set(local.map((s) => s.song_id));
  const external = externalRaw.filter(
    (e) =>
      !localIds.has(e.song_id) &&
      !e.youtube_ids.some((id) => localYoutubeIds.has(id)),
  );

  return NextResponse.json({
    local: local.map((s) => ({ ...s, external: false, verified_embed: true })),
    external,
    combined: [
      ...local.map((s) => ({ ...s, external: false, verified_embed: true })),
      ...external,
    ],
  });
}

const importSchema = z.object({
  song_id: z.string().min(2),
  title: z.string().min(1),
  artist: z.string().min(1),
  youtube_ids: z.array(z.string().min(5)).min(1),
  preview_url: z.string().nullable().optional(),
  artwork_url: z.string().nullable().optional(),
  duration_sec: z.number().int().positive().default(210),
  entry_sec: z.number().int().min(0).default(30),
  exit_sec: z.number().int().min(0).nullable().optional(),
  play_full: z.boolean().default(false),
  language: z.string().default("english"),
  subtype: z.string().default("pop"),
  energy: z.number().int().min(1).max(10).default(7),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const parsed = importSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid song payload" }, { status: 400 });
    }
    const db = await getDb();
    const d = parsed.data;
    const saved = await db.upsertSong({
      ...d,
      heat: deterministicHeat(d.song_id, d.energy),
      source: "youtube-search",
      tags: ["live-search"],
      is_active: true,
    });
    return NextResponse.json({ ok: true, song: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save song" },
      { status: 500 },
    );
  }
}
