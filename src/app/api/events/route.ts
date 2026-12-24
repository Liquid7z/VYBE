import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import {
  deduplicateCanonicalEvents,
  toCanonicalEvent,
} from "@/lib/music/recommendation/events";
import type { CanonicalEventType } from "@/lib/music/recommendation/types";
import { appendUserListeningHistoryBatch, type UserHistoryEntry } from "@/lib/music/user-history";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";

const incomingEventSchema = z.object({
  type: z.string().trim().min(1).max(40),
  idempotency_key: z.string().max(128).nullable().optional(),
  song_id: z.string().max(120).nullable().optional(),
  title: z.string().max(180).nullable().optional(),
  artist: z.string().max(180).nullable().optional(),
  video_id: z.string().max(64).nullable().optional(),
  at_sec: z.number().finite().min(0).max(10000).nullable().optional(),
  from_sec: z.number().finite().min(0).max(10000).nullable().optional(),
  to_sec: z.number().finite().min(0).max(10000).nullable().optional(),
  listened_sec: z.number().finite().min(0).max(10000).nullable().optional(),
  duration_sec: z.number().finite().min(0).max(10000).nullable().optional(),
  completion_pct: z.number().finite().min(0).max(100).nullable().optional(),
  playback_source: z.string().max(40).nullable().optional(),
  mood_context: z.string().max(40).nullable().optional(),
  language_context: z.string().max(40).nullable().optional(),
  lang: z.string().max(40).nullable().optional(),
  ago_sec: z.number().finite().min(0).max(86400).nullable().optional(),
});

const eventsPayloadSchema = z.object({
  events: z.array(incomingEventSchema).max(100).default([]),
  session: z.string().trim().max(80).optional(),
  src: z.string().max(80).nullable().optional(),
  pass: z.string().max(120).nullable().optional(),
});

function mapCanonicalToHistoryType(t: CanonicalEventType): UserHistoryEntry["type"] | null {
  switch (t) {
    case "song_impression":
      return "song_impression";
    case "song_started":
      return "play";
    case "song_completed":
      return "complete";
    case "song_skipped":
      return "skip";
    case "song_liked":
      return "like";
    case "song_unliked":
      return "unlike";
    case "song_replayed":
      return "replay";
    case "song_saved":
      return "save";
    case "song_shared":
      return "share";
    case "playlist_added":
      return "playlist_add";
    case "playlist_removed":
      return "playlist_remove";
    case "search_play_next":
      return "search_play_next";
    case "not_interested":
      return "not_interested";
    case "source_unavailable":
      return "source_unavailable";
    default:
      return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `events:${ip}`, limit: 90, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const bodyRes = await readJsonWithLimit(req, 64 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const parsed = eventsPayloadSchema.safeParse(bodyRes.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid events payload" }, { status: 400 });
    }
    const body = parsed.data;
    const rawEvents = body.events;
    const session = body.session && body.session.trim() ? body.session.trim() : "anon";
    const db = await getDb();

    // ALWAYS derive user identity strictly from verified server session (never trust body.user_id)
    const identity = await getActiveSessionIdentity().catch(() => null);
    if (identity?.uid) {
      await db.touchProfileSeen(identity.uid).catch(() => {});
    }

    const nowMs = Date.now();
    const normalizedEntries = rawEvents
      .map((raw) => {
        const occurredAt =
          typeof raw.ago_sec === "number" && Number.isFinite(raw.ago_sec) && raw.ago_sec >= 0
            ? new Date(nowMs - raw.ago_sec * 1000).toISOString()
            : new Date(nowMs).toISOString();
        const canonical = toCanonicalEvent({
          idempotency_key: raw.idempotency_key ?? null,
          verifiedUserId: identity?.uid ?? null,
          session_id: session,
          song_id: raw.song_id ?? null,
          type: raw.type,
          occurred_at: occurredAt,
          listened_sec:
            typeof raw.listened_sec === "number"
              ? raw.listened_sec
              : raw.type === "skip" && typeof raw.at_sec === "number"
                ? raw.at_sec
                : null,
          duration_sec:
            typeof raw.duration_sec === "number" && raw.duration_sec > 0
              ? raw.duration_sec
              : raw.type === "complete" && typeof raw.to_sec === "number" && raw.to_sec > 0
                ? raw.to_sec
                : null,
          completion_pct: raw.completion_pct ?? null,
          skip_position_sec: typeof raw.at_sec === "number" ? raw.at_sec : null,
          playback_source: raw.playback_source ?? body.src ?? "unknown",
          mood_context: raw.mood_context ?? null,
          language_context: raw.language_context ?? raw.lang ?? null,
          title: raw.title ?? null,
          artist: raw.artist ?? null,
          video_id: raw.video_id ?? null,
        });
        return { raw, canonical };
      })
      .filter((x) => x.raw?.type);

    const dedupedCanonical = deduplicateCanonicalEvents(
      normalizedEntries
        .map((x) => x.canonical)
        .filter((c): c is NonNullable<typeof c> => Boolean(c)),
    );

    const keptKeys = new Set(dedupedCanonical.map((c) => c.idempotency_key));
    const playbackRows = normalizedEntries
      .filter(({ raw, canonical }) => {
        if (!canonical) return true; // Keep tune/seek/UI telemetry events
        return keptKeys.has(canonical.idempotency_key);
      })
      .map(({ raw, canonical }) => ({
        session_id: session,
        type: String(raw.type || canonical?.type || "unknown").slice(0, 40),
        song_id: raw.song_id ?? canonical?.song_id ?? null,
        video_id: raw.video_id ?? null,
        at_sec: typeof raw.at_sec === "number" ? raw.at_sec : null,
        from_sec: typeof raw.from_sec === "number" ? raw.from_sec : null,
        to_sec: typeof raw.to_sec === "number" ? raw.to_sec : null,
        lang: raw.lang ?? raw.language_context ?? null,
        traffic_source: body.src ?? null,
        pass_token: body.pass ?? null,
        ago_sec: typeof raw.ago_sec === "number" ? raw.ago_sec : null,
      }));

    let ingestionFailures = 0;
    try {
      await db.insertPlaybackEvents(playbackRows);
    } catch {
      ingestionFailures += 1;
    }

    // Strictly isolated per-user persistent listening history (authenticated UID only)
    let historyWritten = 0;
    if (identity?.uid && dedupedCanonical.length > 0) {
      const userEntries: (Omit<UserHistoryEntry, "id" | "created_at"> & { created_at?: string })[] = [];
      for (const c of dedupedCanonical) {
        if (!c.song_id) continue;
        const hType = mapCanonicalToHistoryType(c.type);
        if (!hType) continue;
        userEntries.push({
          idempotency_key: c.idempotency_key,
          session_id: c.session_id,
          song_id: c.song_id,
          title: c.title ?? undefined,
          artist: c.artist ?? undefined,
          type: hType,
          at_sec: c.skip_position_sec ?? c.listened_sec ?? null,
          listened_sec: c.listened_sec,
          duration_sec: c.duration_sec,
          completion_pct: c.completion_pct !== null ? Math.round(c.completion_pct * 100) : null,
          skip_pos_sec: c.skip_position_sec,
          mood_context: c.mood_context,
          language_context: c.language_context,
          source: c.playback_source,
          created_at: c.occurred_at,
        });
      }
      if (userEntries.length > 0) {
        const res = await appendUserListeningHistoryBatch(identity.uid, userEntries);
        historyWritten = res.written;
        if (res.failed) ingestionFailures += 1;
      }
    }

    // Preserve crowd tune voting & instant-learn hook seeks
    for (const { raw } of normalizedEntries) {
      if (!raw.song_id) continue;
      if (raw.type === "tune" && typeof raw.to_sec === "number") {
        await db.recordTuneVote({
          song_id: raw.song_id,
          session_id: session,
          vote_type: "start",
          proposed_sec: Math.round(raw.to_sec),
          confirmed: raw.from_sec === raw.to_sec,
        });
      } else if (raw.type === "tune-end" && typeof raw.to_sec === "number") {
        await db.recordTuneVote({
          song_id: raw.song_id,
          session_id: session,
          vote_type: "end",
          proposed_sec: Math.round(raw.to_sec),
          confirmed: raw.from_sec === raw.to_sec,
        });
      } else if (raw.type === "seek" && typeof raw.to_sec === "number") {
        await db.recordTuneVote({
          song_id: raw.song_id,
          session_id: session,
          vote_type: "seek",
          proposed_sec: Math.round(raw.to_sec),
          confirmed: false,
        });
        if (raw.lang && INSTANT_LEARN_LANGUAGES.has(raw.lang)) {
          const song = await db.getSongById(raw.song_id);
          if (song && raw.to_sec < song.duration_sec - 20) {
            await db.applyTuneConsensus(
              raw.song_id,
              Math.round(raw.to_sec),
              song.exit_sec,
              song.play_full,
            );
          }
        }
      }
    }

    return NextResponse.json({
      ok: ingestionFailures === 0,
      accepted: playbackRows.length,
      history_written: historyWritten,
      ingestion_failures: ingestionFailures,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log events" },
      { status: 500 },
    );
  }
}
