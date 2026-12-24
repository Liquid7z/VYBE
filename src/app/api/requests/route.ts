import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const createRequestSchema = z.object({
  text: z.string().trim().min(2, "Please enter a song name").max(180),
  session: z.string().trim().max(80).optional(),
  source: z.enum(["manual", "play_next", "review", "ai"]).optional().default("manual"),
});

/**
 * SECURITY FIX: Song requests are NEVER publicly readable.
 * - Verified admin sees all requests.
 * - Authenticated user sees ONLY requests scoped to their verified UID (`session_id = user:<uid>`).
 * - Unauthenticated callers receive 401.
 */
export async function GET() {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const db = await getDb();
  const profile = await db.getProfileById(identity.uid);
  const isAdmin = Boolean(profile && profile.is_active !== false && profile.role === "admin");

  const all = await db.listSongRequests();
  const requests = isAdmin
    ? all
    : all.filter((r) => r.session_id === `user:${identity.uid}`);

  return NextResponse.json(
    { requests },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = checkRateLimit({ key: `requests-post:${ip}`, limit: 15, windowMs: 60_000 });
  if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

  const bodyRes = await readJsonWithLimit(req, 8 * 1024);
  if (!bodyRes.ok) return bodyRes.response;
  const parsed = createRequestSchema.safeParse(bodyRes.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Please enter a song name" },
      { status: 400 },
    );
  }

  const identity = await getActiveSessionIdentity().catch(() => null);
  // Derive ownership server-side when authenticated; isolate anon session otherwise
  const scopedSessionId = identity?.uid
    ? `user:${identity.uid}`
    : `anon:${(parsed.data.session || "anon").slice(0, 60)}`;

  const db = await getDb();
  const created = await db.createSongRequest({
    text: parsed.data.text,
    session_id: scopedSessionId,
    source: parsed.data.source,
  });
  return NextResponse.json({ ok: true, request: created });
}
