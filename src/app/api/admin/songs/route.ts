import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { verifyYouTubeVideo } from "@/lib/music/search-provider";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const language = req.nextUrl.searchParams.get("language") || undefined;
  const search = req.nextUrl.searchParams.get("q") || undefined;
  const unsureOnly = req.nextUrl.searchParams.get("unsure") === "1";

  const songs = await db.listSongs({
    includeInactive: true,
    language,
    search,
    unsureOnly,
  });
  return NextResponse.json({ songs, total: songs.length });
}

const songUpsertSchema = z.object({
  song_id: z.string().min(2).max(100),
  title: z.string().min(1).max(140),
  artist: z.string().min(1).max(160),
  youtube_ids: z.array(z.string().min(5)).min(1),
  preview_url: z.string().nullable().optional(),
  artwork_url: z.string().nullable().optional(),
  duration_sec: z.number().int().min(15).max(3600),
  entry_sec: z.number().int().min(0),
  exit_sec: z.number().int().min(0).nullable().optional(),
  play_full: z.boolean().default(false),
  era: z.string().default("post2020"),
  language: z.string().default("hindi"),
  subtype: z.string().default("dance"),
  energy: z.number().int().min(1).max(10).default(7),
  tags: z.array(z.string()).default([]),
  style: z.string().default("film"),
  unsure: z.boolean().default(false),
  fame: z.number().int().min(1).max(5).default(3),
  is_active: z.boolean().default(true),
  verify_youtube: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const raw = await req.json();
  const parsed = songUpsertSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid song fields", issues: parsed.error.issues },
      { status: 400 },
    );
  }
  const d = parsed.data;
  if (d.verify_youtube && d.youtube_ids[0]) {
    const check = await verifyYouTubeVideo(d.youtube_ids[0]);
    if (!check.ok) {
      return NextResponse.json(
        { error: `YouTube video ${d.youtube_ids[0]} could not be verified via oEmbed.` },
        { status: 400 },
      );
    }
  }

  const db = await getDb();
  const saved = await db.upsertSong({
    ...d,
    heat: deterministicHeat(d.song_id, d.energy),
    source: "admin",
  });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "upsert_song",
    target_type: "song",
    target_id: saved.song_id,
    details: { title: saved.title, language: saved.language, entry_sec: saved.entry_sec },
  });

  return NextResponse.json({ ok: true, song: saved });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as Partial<z.infer<typeof songUpsertSchema>> & {
    song_id?: string;
  };
  if (!body.song_id) {
    return NextResponse.json({ error: "Missing song_id" }, { status: 400 });
  }
  const db = await getDb();
  const existing = await db.getSongById(body.song_id);
  if (!existing) {
    return NextResponse.json({ error: "Song not found" }, { status: 404 });
  }

  const saved = await db.upsertSong({
    ...existing,
    ...body,
    song_id: existing.song_id,
  });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "update_song",
    target_type: "song",
    target_id: saved.song_id,
    details: body as Record<string, unknown>,
  });

  return NextResponse.json({ ok: true, song: saved });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const songId = req.nextUrl.searchParams.get("song_id");
  if (!songId) {
    return NextResponse.json({ error: "Missing song_id" }, { status: 400 });
  }
  const db = await getDb();
  const ok = await db.deleteSong(songId);
  if (!ok) {
    return NextResponse.json({ error: "Song not found" }, { status: 404 });
  }

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "delete_song",
    target_type: "song",
    target_id: songId,
  });

  return NextResponse.json({ ok: true });
}
