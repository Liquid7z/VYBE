import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import type { PartyAnswers, SavedSongEntry } from "@/lib/domain/types";

export async function GET() {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ sets: [] }, { status: 401 });
  }
  const db = await getDb();
  const sets = await db.listSavedSets(identity.uid);
  return NextResponse.json({ sets });
}

const createSetSchema = z.object({
  name: z.string().max(60).optional().nullable(),
  answers: z.record(z.unknown()),
  songs: z
    .array(
      z.object({
        song_id: z.string(),
        title: z.string(),
        artist: z.string(),
        skipped: z.boolean().optional(),
        r: z.string().optional(),
      }),
    )
    .min(1),
  city: z.string().max(80).optional().nullable(),
});

export async function POST(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const raw = await req.json();
  const parsed = createSetSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid set data" }, { status: 400 });
  }
  const db = await getDb();
  await db.upsertProfile({ id: identity.uid, email: identity.email, role: identity.role });
  const saved = await db.createSavedSet({
    user_id: identity.uid,
    name: parsed.data.name,
    answers: parsed.data.answers as unknown as PartyAnswers,
    songs: parsed.data.songs as SavedSongEntry[],
    city: parsed.data.city ?? null,
  });
  return NextResponse.json({ id: saved.id, set: saved });
}

export async function PATCH(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const body = (await req.json()) as { id?: string; name?: string };
  if (!body.id || typeof body.name !== "string") {
    return NextResponse.json({ error: "Missing id or name" }, { status: 400 });
  }
  const db = await getDb();
  const ok = await db.renameSavedSet(body.id, identity.uid, body.name);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function DELETE(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }
  const db = await getDb();
  const ok = await db.deleteSavedSet(id, identity.uid);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Not found" }, { status: 404 });
}
