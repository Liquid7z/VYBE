import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";

const voteSchema = z.object({
  session: z.string().trim().max(80).optional(),
  variant: z.number().int().min(0).max(20).optional(),
  answer: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  song_no: z.number().int().min(0).max(500).optional(),
});

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkRateLimit({ key: `vote:${ip}`, limit: 20, windowMs: 60_000 });
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  const bodyRes = await readJsonWithLimit(req, 4 * 1024);
  if (!bodyRes.ok) return bodyRes.response;
  const parsed = voteSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid vote payload" }, { status: 400 });
  }

  const identity = await getActiveSessionIdentity().catch(() => null);
  const d = parsed.data;
  const db = await getDb();
  await db.insertPlaybackEvents([
    {
      session_id: identity?.uid ? `user:${identity.uid}` : d.session || "anon",
      type: `ios-vote:${d.answer || "unknown"}`,
      at_sec: typeof d.song_no === "number" ? d.song_no : null,
      from_sec: typeof d.variant === "number" ? d.variant : null,
    },
  ]);
  return NextResponse.json({ ok: true });
}
