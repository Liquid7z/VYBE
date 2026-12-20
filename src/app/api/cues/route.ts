import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";

export async function POST(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  const host = req.headers.get("host") || "";
  const isLocal = host.startsWith("127.0.0.1") || host.startsWith("localhost");

  if (!isLocal && identity?.role !== "admin") {
    return NextResponse.json({ error: "Admin authorization required" }, { status: 403 });
  }

  const body = (await req.json()) as {
    action?: string;
    song_id?: string;
    entry_sec?: number;
    exit_sec?: number | null;
    play_full?: boolean;
  };

  if (!body.song_id || typeof body.entry_sec !== "number") {
    return NextResponse.json({ error: "Missing song_id or entry_sec" }, { status: 400 });
  }

  const db = await getDb();
  const updated = await db.applyTuneConsensus(
    body.song_id,
    Math.max(0, Math.round(body.entry_sec)),
    body.play_full ? null : body.exit_sec ?? null,
    Boolean(body.play_full),
  );
  if (!updated) {
    return NextResponse.json({ error: "Song not found" }, { status: 404 });
  }

  await db.logAdminAudit({
    admin_email: identity?.email ?? "localhost-dj",
    action: "cut_edit",
    target_type: "song",
    target_id: body.song_id,
    details: {
      entry_sec: updated.entry_sec,
      exit_sec: updated.exit_sec,
      play_full: updated.play_full,
    },
  });

  return NextResponse.json({ ok: true, live: true, song: updated });
}
