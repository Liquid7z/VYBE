import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { generateAiParty } from "@/lib/ai/party-architect";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const db = await getDb();
  const sessions = await db.listAiPartySessions(20);
  return NextResponse.json({ sessions });
}

const aiPromptSchema = z.object({
  prompt: z.string().min(3).max(600),
  session: z.string().default("anon"),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const parsed = aiPromptSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Please enter a party prompt (min 3 chars)" }, { status: 400 });
    }
    const db = await getDb();
    const [allSongs, identity] = await Promise.all([
      db.listSongs(),
      getActiveSessionIdentity(),
    ]);

    const result = await generateAiParty(allSongs, parsed.data.prompt);
    const saved = await db.createAiPartySession({
      user_id: identity?.uid ?? null,
      session_id: parsed.data.session,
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
