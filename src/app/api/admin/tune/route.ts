import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [consensus, unsureSongs] = await Promise.all([
    db.listTuneConsensus(),
    db.listSongs({ unsureOnly: true }),
  ]);
  return NextResponse.json({ consensus, unsureSongs });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as {
    action?: "apply" | "dismiss";
    song_id?: string;
    entry_sec?: number;
    exit_sec?: number | null;
    play_full?: boolean;
  };
  if (!body.song_id || !body.action) {
    return NextResponse.json({ error: "Missing song_id or action" }, { status: 400 });
  }
  const db = await getDb();

  if (body.action === "dismiss") {
    await db.dismissTuneVotes(body.song_id);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "dismiss_tune_votes",
      target_type: "song",
      target_id: body.song_id,
    });
    return NextResponse.json({ ok: true });
  }

  const song = await db.getSongById(body.song_id);
  if (!song) return NextResponse.json({ error: "Song not found" }, { status: 404 });

  const updated = await db.applyTuneConsensus(
    body.song_id,
    typeof body.entry_sec === "number" ? Math.max(0, Math.round(body.entry_sec)) : song.entry_sec,
    body.play_full ? null : body.exit_sec !== undefined ? body.exit_sec : song.exit_sec,
    Boolean(body.play_full),
  );

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "apply_tune_consensus",
    target_type: "song",
    target_id: body.song_id,
    details: {
      entry_sec: updated?.entry_sec,
      exit_sec: updated?.exit_sec,
      play_full: updated?.play_full,
    },
  });

  return NextResponse.json({ ok: true, song: updated });
}
