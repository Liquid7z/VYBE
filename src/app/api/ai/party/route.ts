import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateAiParty } from "@/lib/ai/party-architect";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

/**
 * SECURITY FIX: AI party prompt history is NEVER publicly readable.
 * - Verified admin sees all sessions.
 * - Authenticated user sees ONLY their own sessions (`user_id === identity.uid`).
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

  const all = await db.listAiPartySessions(isAdmin ? 50 : 100);
  const sessions = isAdmin
    ? all
    : all.filter((s) => s.user_id === identity.uid).slice(0, 20);

  return NextResponse.json(
    { sessions },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const aiPromptSchema = z.object({
  prompt: z.string().trim().min(3).max(600),
  session: z.string().trim().max(80).default("anon"),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `ai-party-post:${ip}`, limit: 15, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const bodyRes = await readJsonWithLimit(req, 12 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const parsed = aiPromptSchema.safeParse(bodyRes.data);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please enter a party prompt (3–600 characters)" },
        { status: 400 },
      );
    }
    const db = await getDb();
    const [allSongs, identity] = await Promise.all([
      db.listSongs(),
      getActiveSessionIdentity(),
    ]);

    const result = await generateAiParty(allSongs, parsed.data.prompt);
    const saved = await db.createAiPartySession({
      user_id: identity?.uid ?? null,
      session_id: identity?.uid ? `user:${identity.uid}` : parsed.data.session,
      prompt: parsed.data.prompt,
      parsed_intent: result.parsed_intent,
      arc_summary: result.arc_summary,
      cue_ids: result.cues.map((c) => c.song_id),
      provider: result.provider,
    });

    return NextResponse.json({
      ok: true,
      session: saved,
      ...result,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "AI generation failed" },
      { status: 500 },
    );
  }
}
