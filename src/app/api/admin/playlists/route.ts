import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { resolveSmartPlaylistSongs } from "@/lib/db/party-engine";
import type { SmartPlaylist } from "@/lib/domain/types";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [playlists, songs] = await Promise.all([
    db.listSmartPlaylists(true),
    db.listSongs(),
  ]);
  return NextResponse.json({
    playlists: playlists.map((pl) => ({
      ...pl,
      song_count: resolveSmartPlaylistSongs(songs, pl).length,
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as Partial<SmartPlaylist>;
  if (!body.title?.trim()) {
    return NextResponse.json({ error: "Title required" }, { status: 400 });
  }
  const db = await getDb();
  const slug =
    body.slug?.trim() ||
    body.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const saved = await db.upsertSmartPlaylist({
    id: body.id || `pl_${randomBytes(6).toString("hex")}`,
    slug,
    title: body.title.trim(),
    subtitle: body.subtitle?.trim() || "Intelligent smart rotation",
    description: body.description?.trim() || "",
    mode: body.mode || "smart",
    accent: body.accent || "#00f0ff",
    rules: body.rules ?? {},
    pinned_song_ids: body.pinned_song_ids ?? [],
    is_featured: body.is_featured ?? true,
    created_by: auth.admin.email,
  });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "upsert_playlist",
    target_type: "smart_playlist",
    target_id: saved.id,
    details: { slug: saved.slug, title: saved.title },
  });

  return NextResponse.json({ ok: true, playlist: saved });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as Partial<SmartPlaylist> & { id?: string };
  if (!body.id) {
    return NextResponse.json({ error: "Missing playlist id" }, { status: 400 });
  }
  const db = await getDb();
  const existing = (await db.listSmartPlaylists(true)).find((p) => p.id === body.id);
  if (!existing) {
    return NextResponse.json({ error: "Playlist not found" }, { status: 404 });
  }

  const saved = await db.upsertSmartPlaylist({
    id: existing.id,
    slug: body.slug?.trim() || existing.slug,
    title: body.title?.trim() || existing.title,
    subtitle: body.subtitle !== undefined ? body.subtitle : existing.subtitle,
    description: body.description !== undefined ? body.description : existing.description,
    mode: body.mode || existing.mode,
    accent: body.accent || existing.accent,
    rules: body.rules ?? existing.rules,
    pinned_song_ids: body.pinned_song_ids ?? existing.pinned_song_ids,
    is_featured: body.is_featured !== undefined ? body.is_featured : existing.is_featured,
    created_by: existing.created_by,
  });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "update_playlist",
    target_type: "smart_playlist",
    target_id: saved.id,
    details: { title: saved.title, is_featured: saved.is_featured },
  });
  return NextResponse.json({ ok: true, playlist: saved });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const db = await getDb();
  const ok = await db.deleteSmartPlaylist(id);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "delete_playlist",
    target_type: "smart_playlist",
    target_id: id,
  });
  return NextResponse.json({ ok: true });
}
