import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export interface AdminUserLikesRow {
  user_id: string;
  email: string;
  name: string | null;
  liked_count: number;
  updated_at: string;
  songs: SavedSongEntry[];
}

export interface AdminTopLikedSong {
  song_id: string;
  title: string;
  artist: string;
  likes_count: number;
  liked_by: string[];
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      summary: { totalLikes: 0, usersWithLikes: 0, uniqueSongsLiked: 0 },
      users: [],
      topSongs: [],
    });
  }

  try {
    const sb = createSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json({ error: "Supabase client unavailable" }, { status: 500 });
    }

    const [setsRes, profilesRes] = await Promise.all([
      sb
        .from("saved_sets")
        .select("id,user_id,name,answers,songs,updated_at,created_at")
        .order("updated_at", { ascending: false }),
      sb.from("profiles").select("id,email,name"),
    ]);

    const profileMap = new Map<string, { email: string; name: string | null }>();
    for (const p of profilesRes.data ?? []) {
      profileMap.set(p.id as string, {
        email: (p.email as string) || "unknown",
        name: (p.name as string | null) ?? null,
      });
    }

    const likedSets = (setsRes.data ?? []).filter((s) => {
      const answers = s.answers as { ai_prompt?: string } | null;
      return (
        answers?.ai_prompt === "VYBE_LIKED_SONGS" ||
        String(s.name ?? "").toLowerCase() === "liked songs"
      );
    });

    const userRows: AdminUserLikesRow[] = [];
    const topMap = new Map<string, AdminTopLikedSong>();
    let totalLikes = 0;

    for (const row of likedSets) {
      const uid = row.user_id as string;
      const prof = profileMap.get(uid);
      const displayLabel = prof?.name || prof?.email || uid.slice(0, 12);
      const rawSongs = Array.isArray(row.songs) ? (row.songs as SavedSongEntry[]) : [];
      if (!rawSongs.length) continue;

      totalLikes += rawSongs.length;
      userRows.push({
        user_id: uid,
        email: prof?.email || uid,
        name: prof?.name ?? null,
        liked_count: rawSongs.length,
        updated_at: (row.updated_at as string) || (row.created_at as string),
        songs: rawSongs,
      });

      for (const s of rawSongs) {
        if (!s?.song_id) continue;
        const existing = topMap.get(s.song_id);
        if (!existing) {
          topMap.set(s.song_id, {
            song_id: s.song_id,
            title: s.title || s.song_id,
            artist: s.artist || "Unknown",
            likes_count: 1,
            liked_by: [displayLabel],
          });
        } else {
          existing.likes_count += 1;
          if (!existing.liked_by.includes(displayLabel)) {
            existing.liked_by.push(displayLabel);
          }
        }
      }
    }

    userRows.sort((a, b) => b.liked_count - a.liked_count);
    const topSongs = [...topMap.values()]
      .sort((a, b) => b.likes_count - a.likes_count || a.title.localeCompare(b.title))
      .slice(0, 50);

    return NextResponse.json(
      {
        summary: {
          totalLikes,
          usersWithLikes: userRows.length,
          uniqueSongsLiked: topMap.size,
        },
        users: userRows,
        topSongs,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load user likes" },
      { status: 500 },
    );
  }
}
