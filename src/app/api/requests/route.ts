import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const db = await getDb();
  const requests = await db.listSongRequests();
  return NextResponse.json({ requests });
}

export async function POST(req: NextRequest) {
  const body = (await req.json()) as {
    text?: string;
    session?: string;
    source?: string;
  };
  if (!body.text || body.text.trim().length < 2) {
    return NextResponse.json({ error: "Please enter a song name" }, { status: 400 });
  }
  const db = await getDb();
  const created = await db.createSongRequest({
    text: body.text,
    session_id: body.session || "anon",
    source: body.source || "manual",
  });
  return NextResponse.json({ ok: true, request: created });
}
