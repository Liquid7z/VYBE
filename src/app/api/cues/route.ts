import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { readJsonWithLimit } from "@/lib/security/rate-limit";

const cuePatchSchema = z.object({
  action: z.string().max(40).optional(),
  song_id: z.string().min(1).max(120),
  entry_sec: z.number().finite().min(0).max(3600),
  exit_sec: z.number().finite().min(0).max(3600).nullable().optional(),
  play_full: z.boolean().optional(),
});

/**
 * SECURITY FIX: Removed spoofable Host-header `localhost` bypass!
 * Editing global song hook timings ALWAYS requires verified server-side Admin privileges.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const bodyRes = await readJsonWithLimit(req, 16 * 1024);
  if (!bodyRes.ok) return bodyRes.response;
  const parsed = cuePatchSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid cue payload" }, { status: 400 });
  }

  const body = parsed.data;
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
    admin_email: auth.admin.email,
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
