import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/repository";
import { searchSongsInCatalog } from "@/lib/db/party-engine";
import { searchLiveMusic } from "@/lib/music/search-provider";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export interface UserSearchedSongEntry {
  song_id: string;
  title: string;
  artist: string;
  youtube_id: string;
  artwork_url?: string | null;
  platform_label?: string | null;
  query?: string | null;
  session_id?: string | null;
  count: number;
  last_queued_at: string;
}

async function logUserSearchedSong(entry: Omit<UserSearchedSongEntry, "count" | "last_queued_at">) {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", "user_searched_songs")
    .maybeSingle();
  const list: UserSearchedSongEntry[] = Array.isArray(data?.value)
    ? (data.value as UserSearchedSongEntry[])
    : [];
  const idx = list.findIndex((x) => x.youtube_id === entry.youtube_id || x.song_id === entry.song_id);
  const now = new Date().toISOString();
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...entry,
      count: (list[idx].count ?? 1) + 1,
      last_queued_at: now,
    };
  } else {
    list.unshift({
      ...entry,
      count: 1,
      last_queued_at: now,
    });
  }
  await sb.from("app_settings").upsert(
    {
      key: "user_searched_songs",
      value: list.slice(0, 200),
      updated_at: now,
    },
    { onConflict: "key" },
  );
}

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
  platform_label: z.string().nullable().optional(),
  query: z.string().nullable().optional(),
  session_id: z.string().nullable().optional(),
  from_user_play_next: z.boolean().optional(),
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
      song_id: d.song_id,
      title: d.title,
      artist: d.artist,
      youtube_ids: d.youtube_ids,
      preview_url: d.preview_url,
      artwork_url: d.artwork_url,
      duration_sec: d.duration_sec,
      entry_sec: d.entry_sec,
      exit_sec: d.exit_sec,
      play_full: d.play_full,
      language: d.language,
      subtype: d.subtype,
      energy: d.energy,
      heat: deterministicHeat(d.song_id, d.energy),
      source: d.from_user_play_next ? "user-search" : "youtube-search",
      tags: d.from_user_play_next ? ["live-search", "user-searched"] : ["live-search"],
      is_active: true,
    });

    if (d.from_user_play_next && d.youtube_ids[0]) {
      await logUserSearchedSong({
        song_id: saved.song_id,
        title: saved.title,
        artist: saved.artist,
        youtube_id: d.youtube_ids[0],
        artwork_url: d.artwork_url ?? null,
        platform_label: d.platform_label ?? "YouTube",
        query: d.query ?? null,
        session_id: d.session_id ?? null,
      }).catch(() => {});
    }

    return NextResponse.json({ ok: true, song: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save song" },
      { status: 500 },
    );
  }
}
