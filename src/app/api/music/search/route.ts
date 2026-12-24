import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { searchSongsInCatalog } from "@/lib/db/party-engine";
import { searchLiveMusic } from "@/lib/music/search-provider";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

export interface UserSearchedSongEntry {
  song_id: string;
  title: string;
  artist: string;
  youtube_id: string;
  artwork_url?: string | null;
  platform_label?: string | null;
  query?: string | null;
  session_id?: string | null;
  user_id?: string | null;
  count: number;
  last_queued_at: string;
}

async function logUserSearchedSong(entry: Omit<UserSearchedSongEntry, "count" | "last_queued_at">) {
  if (!isSupabaseAdminDbConfigured()) return;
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
  const ip = getClientIp(req);
  const rl = checkRateLimit({ key: `music-search-get:${ip}`, limit: 45, windowMs: 60_000 });
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  const q = (req.nextUrl.searchParams.get("q")?.trim() ?? "").slice(0, 120);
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

const queueOrLogSchema = z.object({
  song_id: z.string().min(2).max(120),
  title: z.string().min(1).max(180),
  artist: z.string().min(1).max(180),
  youtube_ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{6,20}$/)).min(1).max(4),
  preview_url: z.string().max(400).nullable().optional(),
  artwork_url: z.string().max(500).nullable().optional(),
  duration_sec: z.number().int().min(30).max(3600).default(210),
  entry_sec: z.number().int().min(0).max(3500).default(30),
  exit_sec: z.number().int().min(0).max(3600).nullable().optional(),
  play_full: z.boolean().default(false),
  language: z.string().max(40).optional(),
  subtype: z.string().max(40).optional(),
  energy: z.number().int().min(1).max(10).default(7),
  platform_label: z.string().max(60).nullable().optional(),
  query: z.string().max(120).nullable().optional(),
  session_id: z.string().max(80).nullable().optional(),
  from_user_play_next: z.boolean().optional(),
});

/**
 * SECURITY FIX (Catalogue Poisoning Protection):
 * Public POST /api/music/search NEVER writes arbitrary user-supplied tracks directly
 * into the global active `public.songs` catalogue.
 * Instead, it logs the searched track into `app_settings.user_searched_songs` for Admin
 * review/staging and returns a temporary playable track object for Play Next.
 * Admin promotion to `public.songs` is strictly performed via `/api/admin/songs` or
 * `/api/admin/discover/queue` with `requireAdmin()`.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `music-search-post:${ip}`, limit: 25, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const bodyRes = await readJsonWithLimit(req, 16 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const parsed = queueOrLogSchema.safeParse(bodyRes.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid song payload" }, { status: 400 });
    }

    const identity = await getActiveSessionIdentity().catch(() => null);
    const d = parsed.data;
    const db = await getDb();

    // If song already exists in the approved global catalogue, return the authoritative record
    const existing = await db.getSongById(d.song_id);
    if (existing) {
      return NextResponse.json({
        ok: true,
        temporary: false,
        approved: existing.is_active !== false,
        song: existing,
      });
    }

    // Log user search/Play-Next selection for Admin discovery review (never poisons global songs table)
    if (d.youtube_ids[0]) {
      await logUserSearchedSong({
        song_id: d.song_id,
        title: d.title.trim(),
        artist: d.artist.trim(),
        youtube_id: d.youtube_ids[0],
        artwork_url: d.artwork_url ?? null,
        platform_label: d.platform_label ?? "YouTube",
        query: d.query ?? null,
        session_id: d.session_id ?? null,
        user_id: identity?.uid ?? null,
      }).catch(() => {});
    }

    // Return a temporary Play Next cue marked unapproved / non-catalogue
    const temporarySong = {
      song_id: d.song_id,
      title: d.title.trim(),
      artist: d.artist.trim(),
      youtube_ids: d.youtube_ids,
      preview_url: d.preview_url ?? null,
      artwork_url: d.artwork_url ?? null,
      duration_sec: d.duration_sec,
      entry_sec: d.entry_sec,
      exit_sec: d.exit_sec ?? null,
      play_full: d.play_full,
      era: "post2020",
      language: d.language?.trim().toLowerCase() || "unknown",
      subtype: d.subtype?.trim().toLowerCase() || "pop",
      energy: d.energy,
      heat: deterministicHeat(d.song_id, d.energy),
      tags: ["temporary-play-next", "unverified-search"],
      style: d.subtype?.trim().toLowerCase() || "pop",
      unsure: true,
      fame: 3,
      source: "user-search-temp",
      is_active: false,
    };

    return NextResponse.json({
      ok: true,
      temporary: true,
      approved: false,
      song: temporarySong,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to queue searched song" },
      { status: 500 },
    );
  }
}
