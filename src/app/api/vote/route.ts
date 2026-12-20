import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    session?: string;
    variant?: number;
    answer?: string;
    song_no?: number;
  };
  const db = await getDb();
  await db.insertPlaybackEvents([
    {
      session_id: body.session || "anon",
      type: `ios-vote:${body.answer || "unknown"}`,
      at_sec: typeof body.song_no === "number" ? body.song_no : null,
      from_sec: typeof body.variant === "number" ? body.variant : null,
    },
  ]);
  return NextResponse.json({ ok: true });
}
