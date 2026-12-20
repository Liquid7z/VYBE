import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const db = await getDb();
  const summary = await db.getTuneSummary();
  return NextResponse.json(summary);
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    song_id?: string;
    session?: string;
    vote_type?: "start" | "end" | "seek";
    proposed_sec?: number;
    confirmed?: boolean;
  };
  if (!body.song_id || typeof body.proposed_sec !== "number") {
    return NextResponse.json({ error: "Invalid vote" }, { status: 400 });
  }
  const db = await getDb();
  const vote = await db.recordTuneVote({
    song_id: body.song_id,
    session_id: body.session || "anon",
    vote_type: body.vote_type || "start",
    proposed_sec: Math.round(body.proposed_sec),
    confirmed: Boolean(body.confirmed),
  });
  return NextResponse.json({ ok: true, vote });
}
