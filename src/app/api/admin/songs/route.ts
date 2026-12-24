import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { verifyYouTubeVideo } from "@/lib/music/search-provider";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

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
    add_tag?: string;
    remove_tag?: string;
  };
  if (!body.song_id) {
    return NextResponse.json({ error: "Missing song_id" }, { status: 400 });
  }
  const db = await getDb();
  const existing = await db.getSongById(body.song_id);
  if (!existing) {
    return NextResponse.json({ error: "Song not found" }, { status: 404 });
  }

  let nextTags = Array.isArray(body.tags) ? [...body.tags] : [...(existing.tags ?? [])];
  let moodMutated = false;

  if (typeof body.remove_tag === "string" && body.remove_tag.trim()) {
    const target = body.remove_tag.trim().toLowerCase();
    nextTags = nextTags.filter((t) => t.trim().toLowerCase() !== target);
    if (target.startsWith("mood:")) moodMutated = true;
  }

  if (typeof body.add_tag === "string" && body.add_tag.trim()) {
    const target = body.add_tag.trim().toLowerCase();
    if (!nextTags.some((t) => t.trim().toLowerCase() === target)) {
      nextTags.push(target);
    }
    if (target.startsWith("mood:")) moodMutated = true;
  }

  if (Array.isArray(body.tags)) {
    const prevMoods = (existing.tags ?? []).filter((t) => t.startsWith("mood:")).sort().join("|");
    const newMoods = nextTags.filter((t) => t.startsWith("mood:")).sort().join("|");
    if (prevMoods !== newMoods) moodMutated = true;
  }

  if (moodMutated && !nextTags.some((t) => t.toLowerCase() === "curator-tagged")) {
    nextTags.push("curator-tagged");
  }

  const { add_tag: _addTag, remove_tag: _remTag, ...songFields } = body;
  void _addTag;
  void _remTag;

  const saved = await db.upsertSong({
    ...existing,
    ...songFields,
    tags: [...new Set(nextTags)],
    song_id: existing.song_id,
  });

  if (moodMutated && isSupabaseAdminDbConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const rawProfiles = await readTrackAudioProfiles();
      const profiles = rawProfiles as unknown as Record<string, Record<string, unknown>>;
      const moods = saved.tags
        .filter((t) => t.startsWith("mood:"))
        .map((t) => t.slice(5).trim().toLowerCase())
        .filter(Boolean);
      profiles[saved.song_id] = {
        ...(profiles[saved.song_id] ?? { song_id: saved.song_id }),
        song_id: saved.song_id,
        moods,
        updated_at: new Date().toISOString(),
      };
      await sb.from("app_settings").upsert(
        {
          key: "track_audio_profiles",
          value: profiles,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    }
  }

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: body.remove_tag
      ? "remove_song_tag"
      : body.add_tag
        ? "add_song_tag"
        : "update_song",
    target_type: "song",
    target_id: saved.song_id,
    details: {
      add_tag: body.add_tag ?? null,
      remove_tag: body.remove_tag ?? null,
      tags_count: saved.tags.length,
    },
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
