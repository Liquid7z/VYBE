import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCuratorOrAdmin } from "@/lib/auth/curator-guard";
import { getDb } from "@/lib/db/repository";
import { MOOD_SELECTOR_OPTIONS } from "@/lib/music/audio-profile";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { checkRateLimit, readJsonWithLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ALLOWED_MOODS = new Set<string>([
  ...MOOD_SELECTOR_OPTIONS.map((m) => m.id).filter((id) => id !== "all"),
  "sufi",
  "pop",
]);

const CuratorActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_moods"),
    song_id: z.string().min(1).max(160),
    moods: z.array(z.string().min(1).max(40)).min(1).max(10),
  }),
  z.object({
    action: z.literal("flag_title_fix"),
    song_id: z.string().min(1).max(160),
    note: z.string().max(400).optional(),
    suggested_title: z.string().max(200).optional(),
    suggested_artist: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("reject"),
    song_id: z.string().min(1).max(160),
    reason: z.string().max(300).optional(),
  }),
]);

async function writeProfiles(profiles: Record<string, unknown>) {
  if (!isSupabaseAdminDbConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    {
      key: "track_audio_profiles",
      value: profiles,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireCuratorOrAdmin();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit({
    key: `curator:${auth.actor.id}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many curator actions. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const parsedJson = await readJsonWithLimit(req, 32_768);
  if (!parsedJson.ok) return parsedJson.response;

  const parsed = CuratorActionSchema.safeParse(parsedJson.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid curator payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const body = parsed.data;
  const db = await getDb();
  const songs = await db.listSongs({ includeInactive: true });
  const song = songs.find((s) => s.song_id === body.song_id);
  if (!song) {
    return NextResponse.json({ error: "Song not found" }, { status: 404 });
  }

  const rawProfiles = await readTrackAudioProfiles();
  const profiles = rawProfiles as unknown as Record<string, Record<string, unknown>>;
  const existingProfile = profiles[song.song_id] ?? { song_id: song.song_id };
  const now = new Date().toISOString();

  if (body.action === "set_moods") {
    const cleanMoods = [
      ...new Set(
        body.moods
          .map((m) => m.trim().toLowerCase())
          .filter((m) => ALLOWED_MOODS.has(m)),
      ),
    ];
    if (!cleanMoods.length) {
      return NextResponse.json({ error: "Select at least one valid mood tag" }, { status: 400 });
    }

    const baseTags = (song.tags ?? []).filter(
      (t) => !t.startsWith("mood:") && t !== "curator-tagged",
    );
    const nextTags = [...new Set([...baseTags, "curator-tagged", ...cleanMoods.map((m) => `mood:${m}`)])];

    const updatedSong = await db.upsertSong({
      ...song,
      tags: nextTags,
    });

    profiles[song.song_id] = {
      ...existingProfile,
      song_id: song.song_id,
      moods: cleanMoods,
      curator_tagged_by: auth.actor.email,
      curator_tagged_at: now,
      updated_at: now,
    };
    await writeProfiles(profiles);

    await db.logAdminAudit({
      admin_email: auth.actor.email,
      action: auth.isAdmin ? "admin_set_song_moods" : "curator_set_song_moods",
      target_type: "song",
      target_id: song.song_id,
      details: { title: song.title, moods: cleanMoods, role: auth.isAdmin ? "admin" : "curator" },
    });

    return NextResponse.json({
      ok: true,
      action: "set_moods",
      song_id: updatedSong.song_id,
      moods: cleanMoods,
      tags: updatedSong.tags,
    });
  }

  if (body.action === "flag_title_fix") {
    const note = body.note?.trim() || "Title/artist metadata needs fixing";
    const suggestedTitle = body.suggested_title?.trim() || null;
    const suggestedArtist = body.suggested_artist?.trim() || null;

    const nextTags = [...new Set([...(song.tags ?? []), "needs-title-fix"])];
    await db.upsertSong({
      ...song,
      unsure: true,
      tags: nextTags,
    });

    profiles[song.song_id] = {
      ...existingProfile,
      song_id: song.song_id,
      approval_status: "needs_review",
      review_note: note,
      suggested_title: suggestedTitle,
      suggested_artist: suggestedArtist,
      flagged_by: auth.actor.email,
      flagged_at: now,
      updated_at: now,
    };
    await writeProfiles(profiles);

    await db.logAdminAudit({
      admin_email: auth.actor.email,
      action: auth.isAdmin ? "admin_flag_title_fix" : "curator_flag_title_fix",
      target_type: "song",
      target_id: song.song_id,
      details: {
        title: song.title,
        note,
        suggested_title: suggestedTitle,
        suggested_artist: suggestedArtist,
        role: auth.isAdmin ? "admin" : "curator",
      },
    });

    return NextResponse.json({
      ok: true,
      action: "flag_title_fix",
      song_id: song.song_id,
      approval_status: "needs_review",
      note,
    });
  }

  // body.action === "reject"
  const reason = body.reason?.trim() || "Rejected from Discover by curator";
  await db.upsertSong({
    ...song,
    is_active: false,
  });

  profiles[song.song_id] = {
    ...existingProfile,
    song_id: song.song_id,
    approval_status: "rejected",
    rejected_reason: reason,
    rejected_by: auth.actor.email,
    rejected_at: now,
    updated_at: now,
  };
  await writeProfiles(profiles);

  await db.logAdminAudit({
    admin_email: auth.actor.email,
    action: auth.isAdmin ? "admin_reject_song" : "curator_reject_song",
    target_type: "song",
    target_id: song.song_id,
    details: { title: song.title, artist: song.artist, reason, role: auth.isAdmin ? "admin" : "curator" },
  });

  return NextResponse.json({
    ok: true,
    action: "reject",
    song_id: song.song_id,
    approval_status: "rejected",
  });
}
