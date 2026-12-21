import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { resolveSmartPlaylistSongs } from "@/lib/db/party-engine";
import type { SmartPlaylist } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [playlists, songs, events] = await Promise.all([
    db.listSmartPlaylists(true),
    db.listSongs(),
    db.listPlaybackEvents(300),
  ]);
  const playCounts = new Map<string, number>();
  for (const ev of events) {
    if (ev.type === "played" && ev.song_id) {
      playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
    }
  }
  return NextResponse.json({
    playlists: playlists.map((pl) => ({
      ...pl,
      song_count: resolveSmartPlaylistSongs(songs, pl, playCounts).length,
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
    is_new: body.is_new ?? false,
    sort_order: body.sort_order,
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

  const body = (await req.json()) as Partial<SmartPlaylist> & {
    id?: string;
    move?: "up" | "down";
    add_song_id?: string;
    remove_song_id?: string;
    move_song?: { song_id: string; direction: "up" | "down" };
  };
  if (!body.id) {
    return NextResponse.json({ error: "Missing playlist id" }, { status: 400 });
  }
  const db = await getDb();
  const allPlaylists = await db.listSmartPlaylists(true);
  const idx = allPlaylists.findIndex((p) => p.id === body.id);
  if (idx < 0) {
    return NextResponse.json({ error: "Playlist not found" }, { status: 404 });
  }
  const existing = allPlaylists[idx];

  // Move playlist up/down
  if (body.move === "up" || body.move === "down") {
    const swapIdx = body.move === "up" ? idx - 1 : idx + 1;
    if (swapIdx >= 0 && swapIdx < allPlaylists.length) {
      const reordered = [...allPlaylists];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapIdx, 0, moved);
      for (let i = 0; i < reordered.length; i++) {
        const nextOrder = (i + 1) * 10;
        if (reordered[i].sort_order !== nextOrder) {
          await db.upsertSmartPlaylist({ ...reordered[i], sort_order: nextOrder });
        }
      }
      await db.logAdminAudit({
        admin_email: auth.admin.email,
        action: "reorder_playlist",
        target_type: "smart_playlist",
        target_id: existing.id,
        details: { move: body.move },
      });
    }
    const [updatedList, songs] = await Promise.all([db.listSmartPlaylists(true), db.listSongs()]);
    return NextResponse.json({
      ok: true,
      playlists: updatedList.map((pl) => ({
        ...pl,
        song_count: resolveSmartPlaylistSongs(songs, pl).length,
      })),
    });
  }

  let nextPinned = body.pinned_song_ids ?? [...(existing.pinned_song_ids ?? [])];
  if (body.add_song_id && !nextPinned.includes(body.add_song_id)) {
    nextPinned = [...nextPinned, body.add_song_id];
  }
  if (body.remove_song_id) {
    nextPinned = nextPinned.filter((sid) => sid !== body.remove_song_id);
  }
  if (body.move_song) {
    const sIdx = nextPinned.indexOf(body.move_song.song_id);
    if (sIdx >= 0) {
      const swapIdx = body.move_song.direction === "up" ? sIdx - 1 : sIdx + 1;
      if (swapIdx >= 0 && swapIdx < nextPinned.length) {
        const copy = [...nextPinned];
        const [moved] = copy.splice(sIdx, 1);
        copy.splice(swapIdx, 0, moved);
        nextPinned = copy;
      }
    }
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
    pinned_song_ids: nextPinned,
    is_featured: body.is_featured !== undefined ? body.is_featured : existing.is_featured,
    is_new: body.is_new !== undefined ? body.is_new : existing.is_new,
    sort_order: body.sort_order !== undefined ? body.sort_order : existing.sort_order,
    created_by: existing.created_by,
  });

  const songs = await db.listSongs();
  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "update_playlist",
    target_type: "smart_playlist",
    target_id: saved.id,
    details: {
      title: saved.title,
      is_featured: saved.is_featured,
      is_new: saved.is_new,
      pinned_count: nextPinned.length,
    },
  });
  return NextResponse.json({
    ok: true,
    playlist: { ...saved, song_count: resolveSmartPlaylistSongs(songs, saved).length },
  });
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
