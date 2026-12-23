import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { appendUserListeningHistory } from "@/lib/music/user-history";
import type { SavedSet, SavedSongEntry } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const LIKED_SET_MARKER = "VYBE_LIKED_SONGS";
const LIKED_SET_NAME = "Liked Songs";

function findLikedSet(sets: SavedSet[]): SavedSet | undefined {
  return sets.find(
    (s) =>
      s.answers?.ai_prompt === LIKED_SET_MARKER ||
      (s.name ?? "").toLowerCase() === "liked songs",
  );
}

export async function GET() {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json(
      { authenticated: false, likedIds: [], songs: [] },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }
  const db = await getDb();
  const sets = await db.listSavedSets(identity.uid);
  const liked = findLikedSet(sets);
  const songs = liked?.songs ?? [];
  return NextResponse.json(
    {
      authenticated: true,
      setId: liked?.id ?? null,
      likedIds: songs.map((s) => s.song_id),
      songs,
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

const toggleLikeSchema = z.object({
  song_id: z.string().min(1).max(120),
  title: z.string().min(1).max(160),
  artist: z.string().min(1).max(180),
  action: z.enum(["toggle", "like", "unlike"]).optional().default("toggle"),
});

export async function POST(req: NextRequest) {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required to sync likes" }, { status: 401 });
  }

  try {
    const raw = await req.json();
    const parsed = toggleLikeSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid song payload" }, { status: 400 });
    }
    const { song_id, title, artist, action } = parsed.data;
    const db = await getDb();
    await db.upsertProfile({ id: identity.uid, email: identity.email, role: identity.role });
    const sets = await db.listSavedSets(identity.uid);
    const existing = findLikedSet(sets);
    const currentSongs: SavedSongEntry[] = existing?.songs ?? [];
    const exists = currentSongs.some((s) => s.song_id === song_id);

    const shouldLike =
      action === "like" ? true : action === "unlike" ? false : !exists;

    let nextSongs: SavedSongEntry[];
    if (shouldLike) {
      nextSongs = exists
        ? currentSongs
        : [{ song_id, title, artist }, ...currentSongs].slice(0, 300);
    } else {
      nextSongs = currentSongs.filter((s) => s.song_id !== song_id);
    }

    // Update Liked Songs by replacing the existing saved set cleanly (zero schema migration!)
    if (existing) {
      await db.deleteSavedSet(existing.id, identity.uid);
    }
    let setId: string | null = null;
    if (nextSongs.length > 0) {
      const saved = await db.createSavedSet({
        user_id: identity.uid,
        name: LIKED_SET_NAME,
        answers: {
          languages: ["hindi", "punjabi", "english"],
          subtypes: [],
          time: "peak",
          crowd: "medium",
          ai_prompt: LIKED_SET_MARKER,
        },
        songs: nextSongs,
        city: null,
      });
      setId = saved.id;
    }

    await appendUserListeningHistory(identity.uid, {
      song_id,
      title,
      artist,
      type: shouldLike ? "like" : "unlike",
      source: "liked_songs",
    });

    return NextResponse.json({
      ok: true,
      liked: shouldLike,
      setId,
      likedIds: nextSongs.map((s) => s.song_id),
      songs: nextSongs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save liked song" },
      { status: 500 },
    );
  }
}
