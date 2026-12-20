import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { searchLiveMusic } from "@/lib/music/search-provider";
import { deterministicHeat } from "@/lib/domain/catalog-meta";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const status = req.nextUrl.searchParams.get("status") || undefined;
  const db = await getDb();
  const requests = await db.listSongRequests(status);
  return NextResponse.json({ requests });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as {
    id?: string;
    action?: "fulfill-auto" | "fulfill" | "archive" | "reopen";
    fulfilled_song_id?: string | null;
  };
  if (!body.id || !body.action) {
    return NextResponse.json({ error: "Missing id or action" }, { status: 400 });
  }
  const db = await getDb();

  if (body.action === "fulfill-auto") {
    const all = await db.listSongRequests();
    const target = all.find((r) => r.id === body.id);
    if (!target) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    const matches = await searchLiveMusic(target.text, 3);
    if (!matches.length) {
      return NextResponse.json(
        { error: "Could not find a live match automatically; add the track manually." },
        { status: 404 },
      );
    }
    const pick = matches[0];
    const savedSong = await db.upsertSong({
      ...pick,
      heat: deterministicHeat(pick.song_id, pick.energy),
      source: "request-fulfilled",
      is_active: true,
    });
    const updated = await db.updateSongRequest(body.id, {
      status: "fulfilled",
      fulfilled_song_id: savedSong.song_id,
    });
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "auto_fulfill_request",
      target_type: "song_request",
      target_id: body.id,
      details: { song_id: savedSong.song_id, title: savedSong.title },
    });
    return NextResponse.json({ ok: true, request: updated, song: savedSong });
  }

  const nextStatus =
    body.action === "fulfill"
      ? "fulfilled"
      : body.action === "archive"
        ? "archived"
        : "pending";
  const updated = await db.updateSongRequest(body.id, {
    status: nextStatus,
    fulfilled_song_id: body.fulfilled_song_id ?? null,
  });
  if (!updated) return NextResponse.json({ error: "Request not found" }, { status: 404 });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: `request_${body.action}`,
    target_type: "song_request",
    target_id: body.id,
  });

  return NextResponse.json({ ok: true, request: updated });
}
