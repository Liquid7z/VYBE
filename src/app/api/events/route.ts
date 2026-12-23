import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";
import { appendUserListeningHistoryBatch, type UserHistoryEntry } from "@/lib/music/user-history";
import { computeCompletion, normalizeEventType } from "@/lib/music/recommendation-engine";

interface IncomingEvent {
  type: string;
  idempotency_key?: string | null;
  song_id?: string | null;
  title?: string | null;
  artist?: string | null;
  video_id?: string | null;
  at_sec?: number | null;
  from_sec?: number | null;
  to_sec?: number | null;
  listened_sec?: number | null;
  duration_sec?: number | null;
  completion_pct?: number | null;
  lang?: string | null;
  ago_sec?: number | null;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      events?: IncomingEvent[];
      session?: string;
      src?: string | null;
      pass?: string | null;
    };
    const events = Array.isArray(body.events) ? body.events.slice(0, 100) : [];
    const session = typeof body.session === "string" ? body.session : "anon";
    const db = await getDb();

    const identity = await getActiveSessionIdentity().catch(() => null);
    if (identity?.uid) {
      await db.touchProfileSeen(identity.uid).catch(() => {});
    }

    // Deduplicate by idempotency_key OR identical (song_id, normalized type, 5s bucket)
    const seenBatch = new Set<string>();
    const dedupedEvents = events.filter((e) => {
      if (e.idempotency_key) {
        if (seenBatch.has(`idem:${e.idempotency_key}`)) return false;
        seenBatch.add(`idem:${e.idempotency_key}`);
      }
      const norm = normalizeEventType(e.type) ?? e.type;
      const k = `${norm}:${e.song_id ?? ""}:${Math.round((e.at_sec ?? 0) / 5)}`;
      if (e.song_id && norm !== "song_progress") {
        if (seenBatch.has(k)) return false;
        seenBatch.add(k);
      }
      return true;
    });

    await db.insertPlaybackEvents(
      dedupedEvents.map((e) => ({
        session_id: session,
        type: String(e.type || "unknown").slice(0, 40),
        song_id: e.song_id ?? null,
        video_id: e.video_id ?? null,
        at_sec: typeof e.at_sec === "number" ? e.at_sec : null,
        from_sec: typeof e.from_sec === "number" ? e.from_sec : null,
        to_sec: typeof e.to_sec === "number" ? e.to_sec : null,
        lang: e.lang ?? null,
        traffic_source: body.src ?? null,
        pass_token: body.pass ?? null,
        ago_sec: typeof e.ago_sec === "number" ? e.ago_sec : null,
      })),
    );

    // Persist strictly isolated per-user listening history in Supabase
    if (identity?.uid) {
      const userEntries: (Omit<UserHistoryEntry, "id" | "created_at"> & { created_at?: string })[] = [];
      for (const e of dedupedEvents) {
        if (!e.song_id || e.song_id.includes("|")) continue;
        const canonical = normalizeEventType(e.type);
        const mappedType: UserHistoryEntry["type"] | null =
          canonical === "song_started" || e.type === "live" || e.type === "play" || e.type === "played"
            ? "play"
            : canonical === "song_completed" || e.type === "complete"
              ? "complete"
              : canonical === "song_skipped" || e.type === "skip"
                ? "skip"
                : canonical === "song_liked"
                  ? "like"
                  : canonical === "song_unliked"
                    ? "unlike"
                    : canonical === "song_replayed"
                      ? "replay"
                      : canonical === "playlist_added"
                        ? "playlist_add"
                        : e.type === "playfull"
                          ? "playfull"
                          : e.type === "cut"
                            ? "cut"
                            : null;
        if (!mappedType) continue;
        const dur =
          typeof e.duration_sec === "number" && e.duration_sec > 0
            ? e.duration_sec
            : mappedType === "complete" && typeof e.to_sec === "number" && e.to_sec > 0
              ? e.to_sec
              : null;
        const listened =
          typeof e.listened_sec === "number" && e.listened_sec >= 0
            ? e.listened_sec
            : typeof e.at_sec === "number" && e.at_sec >= 0 && mappedType === "skip"
              ? e.at_sec
              : null;
        const completionPct =
          typeof e.completion_pct === "number"
            ? e.completion_pct
            : mappedType === "complete"
              ? 100
              : dur && listened !== null
                ? Math.round(computeCompletion(listened, dur) * 100)
                : null;
        userEntries.push({
          song_id: e.song_id,
          title: e.title ?? undefined,
          artist: e.artist ?? undefined,
          type: mappedType,
          at_sec: typeof e.at_sec === "number" ? e.at_sec : null,
          listened_sec: listened,
          duration_sec: dur,
          completion_pct: completionPct,
          skip_pos_sec: mappedType === "skip" && typeof e.at_sec === "number" ? e.at_sec : null,
          source: "live",
        });
      }
      if (userEntries.length) {
        await appendUserListeningHistoryBatch(identity.uid, userEntries);
      }
    }

    // Record tune votes & apply instant-learn seeks when appropriate
    for (const e of dedupedEvents) {
      if (!e.song_id) continue;
      if (e.type === "tune" && typeof e.to_sec === "number") {
        await db.recordTuneVote({
          song_id: e.song_id,
          session_id: session,
          vote_type: "start",
          proposed_sec: Math.round(e.to_sec),
          confirmed: e.from_sec === e.to_sec,
        });
      } else if (e.type === "tune-end" && typeof e.to_sec === "number") {
        await db.recordTuneVote({
          song_id: e.song_id,
          session_id: session,
          vote_type: "end",
          proposed_sec: Math.round(e.to_sec),
          confirmed: e.from_sec === e.to_sec,
        });
      } else if (e.type === "seek" && typeof e.to_sec === "number") {
        await db.recordTuneVote({
          song_id: e.song_id,
          session_id: session,
          vote_type: "seek",
          proposed_sec: Math.round(e.to_sec),
          confirmed: false,
        });
        if (e.lang && INSTANT_LEARN_LANGUAGES.has(e.lang)) {
          const song = await db.getSongById(e.song_id);
          if (song && e.to_sec < song.duration_sec - 20) {
            await db.applyTuneConsensus(
              e.song_id,
              Math.round(e.to_sec),
              song.exit_sec,
              song.play_full,
            );
          }
        }
      }
    }

    return NextResponse.json({ ok: true, count: dedupedEvents.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log events" },
      { status: 500 },
    );
  }
}
