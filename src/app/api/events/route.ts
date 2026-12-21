import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";

interface IncomingEvent {
  type: string;
  song_id?: string | null;
  video_id?: string | null;
  at_sec?: number | null;
  from_sec?: number | null;
  to_sec?: number | null;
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

    await db.insertPlaybackEvents(
      events.map((e) => ({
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

    // Record tune votes & apply instant-learn seeks when appropriate
    for (const e of events) {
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

    return NextResponse.json({ ok: true, count: events.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log events" },
      { status: 500 },
    );
  }
}
