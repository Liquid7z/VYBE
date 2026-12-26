import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { runAutonomousTrendingSync } from "@/lib/music/trending/engine";
import { MOOD_OCCASION_CATALOG } from "@/lib/music/trending/mood-discovery";
import { deriveAccurateMoodTags, inferLanguageFromTrack, slugifySongId } from "@/lib/music/trending/quality";
import {
  isMigration007Applied,
  readTrendConfig,
  readTrendReviewQueue,
  readTrendRuns,
  readTrendScores,
  readTrendSources,
  writeTrendConfig,
  writeTrendReviewQueue,
  writeTrendScores,
  writeTrendSources,
} from "@/lib/music/trending/storage";
import { AUTO_TRENDING_PLAYLISTS, type SyncTier } from "@/lib/music/trending/types";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [config, sources, runs, scores, reviews, playlists, migration007] = await Promise.all([
    readTrendConfig(),
    readTrendSources(),
    readTrendRuns(20),
    readTrendScores(),
    readTrendReviewQueue(),
    db.listSmartPlaylists(true),
    isMigration007Applied(),
  ]);

  const lastCompletedRun = runs.find((r) => r.status !== "running") ?? null;
  const activeRun = runs.find((r) => r.status === "running") ?? null;
  const baseMs = lastCompletedRun?.finished_at ? Date.parse(lastCompletedRun.finished_at) : Date.now();
  const nextScheduledIso = new Date(baseMs + config.light_interval_hours * 3_600_000).toISOString();

  const plBySlug = new Map(playlists.map((p) => [p.slug, p]));
  const autoPlaylists = AUTO_TRENDING_PLAYLISTS.map((spec) => {
    const existing = plBySlug.get(spec.slug);
    return {
      ...spec,
      exists: Boolean(existing),
      track_count: existing?.pinned_song_ids?.length ?? 0,
      updated_at: existing?.updated_at ?? null,
    };
  });

  const topScoredTracks = Object.values(scores)
    .sort((a, b) => b.total_score - a.total_score)
    .slice(0, 60);

  return NextResponse.json(
    {
      schema_007_applied: migration007,
      config,
      last_sync: lastCompletedRun,
      active_sync: activeRun,
      next_scheduled_sync: nextScheduledIso,
      sources,
      runs,
      playlists: autoPlaylists,
      reviews: reviews.filter((r) => r.status === "pending"),
      all_reviews_count: reviews.length,
      top_scored_tracks: topScoredTracks,
      mood_catalog: MOOD_OCCASION_CATALOG.map((m) => ({
        tag: m.tag,
        label: m.label,
        occasion_hint: m.occasion_hint,
      })),
      cron_secret_configured: Boolean((process.env.CRON_SECRET || "").trim().length >= 16),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("sync_now"),
    tier: z.enum(["light", "daily", "weekly"]).optional(),
    sourceIds: z.array(z.string().max(80)).optional(),
    targetMoods: z.array(z.string().max(40)).max(6).optional(),
  }),
  z.object({
    action: z.literal("toggle_source"),
    sourceId: z.string().min(1).max(80),
    enabled: z.boolean().optional(),
    excluded: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("update_config"),
    light_interval_hours: z.number().min(1).max(24).optional(),
    daily_interval_hours: z.number().min(6).max(72).optional(),
    max_duration_sec: z.number().min(60).max(360).optional(),
    min_duration_sec: z.number().min(60).max(240).optional(),
    decay_days: z.number().min(3).max(90).optional(),
    max_new_imports_per_run: z.number().min(1).max(40).optional(),
  }),
  z.object({
    action: z.literal("approve_review"),
    reviewId: z.string().min(1).max(120),
  }),
  z.object({
    action: z.literal("reject_review"),
    reviewId: z.string().min(1).max(120),
  }),
  z.object({
    action: z.literal("remove_track"),
    songId: z.string().min(1).max(160),
  }),
]);

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rawBody = await req.json().catch(() => null);
  const parsed = ActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid trending admin payload" }, { status: 400 });
  }

  const body = parsed.data;
  const db = await getDb();

  if (body.action === "sync_now") {
    const tier: SyncTier = body.tier ?? "daily";
    const result = await runAutonomousTrendingSync({
      tier,
      triggeredBy: `admin:${auth.admin.email}`,
      force: true,
      sourceIds: body.sourceIds,
      targetMoods: body.targetMoods,
    });
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "autonomous_trending_sync",
      target_type: "trending_engine",
      details: {
        tier,
        status: result.run.status,
        discovered: result.run.discovered_count,
        imported: result.run.imported_count,
        duplicates: result.run.duplicates_rejected,
      },
    });
    return NextResponse.json({ ok: true, ...result });
  }

  if (body.action === "toggle_source") {
    const sources = await readTrendSources();
    const next = sources.map((s) =>
      s.id === body.sourceId
        ? {
            ...s,
            enabled: body.enabled !== undefined ? body.enabled : s.enabled,
            excluded: body.excluded !== undefined ? body.excluded : s.excluded,
            last_status: body.excluded ? ("skipped_excluded" as const) : s.configured ? s.last_status : ("not_configured" as const),
          }
        : s,
    );
    await writeTrendSources(next);
    if (body.excluded !== undefined) {
      const cfg = await readTrendConfig();
      const ex = new Set(cfg.excluded_source_ids);
      if (body.excluded) ex.add(body.sourceId);
      else ex.delete(body.sourceId);
      await writeTrendConfig({ excluded_source_ids: [...ex] });
    }
    return NextResponse.json({ ok: true, sources: next });
  }

  if (body.action === "update_config") {
    const { action: _, ...patch } = body;
    void _;
    const config = await writeTrendConfig(patch);
    return NextResponse.json({ ok: true, config });
  }

  if (body.action === "reject_review") {
    const reviews = await readTrendReviewQueue();
    const next = reviews.map((r) =>
      r.id === body.reviewId
        ? { ...r, status: "rejected" as const, reviewed_by: auth.admin.email, reviewed_at: new Date().toISOString() }
        : r,
    );
    await writeTrendReviewQueue(next);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "approve_review") {
    const reviews = await readTrendReviewQueue();
    const item = reviews.find((r) => r.id === body.reviewId);
    if (!item) return NextResponse.json({ error: "Review item not found" }, { status: 404 });

    const ytId = item.candidate.verified_youtube_id || item.candidate.youtube_id;
    if (!ytId) return NextResponse.json({ error: "No playable YouTube ID attached" }, { status: 400 });

    const title = item.candidate.title || item.raw_title;
    const artist = item.candidate.artist || item.raw_artist;
    const dur = Math.max(60, Math.min(360, Number(item.candidate.duration_sec) || 210));
    const lang = inferLanguageFromTrack({
      title,
      artist,
      channel: item.candidate.verified_channel,
      languageHint: item.candidate.language_hint,
    });
    const energy = item.candidate.bpm ? Math.max(4, Math.min(9, Math.round((item.candidate.bpm - 62) / 9.5))) : 7;
    const moods = deriveAccurateMoodTags({ title, artist, genreHint: item.candidate.genre_hint, energy, bpm: item.candidate.bpm });
    const songId = slugifySongId(title, artist, ytId.slice(0, 5));

    const saved = await db.upsertSong({
      song_id: songId,
      title,
      artist,
      youtube_ids: [ytId],
      artwork_url: item.candidate.artwork_url ?? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      duration_sec: dur,
      entry_sec: Math.round(Math.max(15, Math.min(dur * 0.25, 48))),
      exit_sec: Math.min(dur - 10, Math.round(Math.max(15, Math.min(dur * 0.25, 48))) + 62),
      play_full: false,
      era: "post2020",
      language: lang,
      subtype: moods[0] || "pop",
      energy,
      tags: ["official-verified", "admin-approved", "trend-engine", ...moods.map((m) => `mood:${m}`)],
      style: moods[0] || "pop",
      unsure: false,
      fame: 4,
      heat: deterministicHeat(`${songId}:${title}`, energy),
      source: "trend:admin-approved",
      is_active: true,
    });

    if (isSupabaseAdminDbConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        const rawProfiles = await readTrackAudioProfiles();
        const profiles = { ...(rawProfiles as unknown as Record<string, Record<string, unknown>>) };
        profiles[saved.song_id] = {
          song_id: saved.song_id,
          isrc: item.candidate.isrc ?? null,
          bpm: item.candidate.bpm ?? null,
          release_date: item.candidate.release_date ?? null,
          official_channel: item.candidate.verified_channel ?? null,
          official_verified: true,
          approval_status: "approved",
          moods,
          updated_at: new Date().toISOString(),
        };
        await sb.from("app_settings").upsert(
          { key: "track_audio_profiles", value: profiles, updated_at: new Date().toISOString() },
          { onConflict: "key" },
        );
      }
    }

    const next = reviews.map((r) =>
      r.id === item.id
        ? {
            ...r,
            status: "approved" as const,
            matched_song_id: saved.song_id,
            reviewed_by: auth.admin.email,
            reviewed_at: new Date().toISOString(),
          }
        : r,
    );
    await writeTrendReviewQueue(next);
    return NextResponse.json({ ok: true, song: saved });
  }

  // remove_track
  const songs = await db.listSongs({ includeInactive: true });
  const target = songs.find((s) => s.song_id === body.songId);
  if (target) {
    await db.upsertSong({ ...target, is_active: false });
  }
  const scores = await readTrendScores();
  delete scores[body.songId];
  await writeTrendScores(scores);
  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "remove_trending_track",
    target_type: "song",
    target_id: body.songId,
  });
  return NextResponse.json({ ok: true });
}
