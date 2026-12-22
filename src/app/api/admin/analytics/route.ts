import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { splitArtists } from "@/lib/db/party-engine";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      summary: {
        totalPlays: 0,
        totalCompletions: 0,
        totalSkips: 0,
        totalLikes: 0,
        completionRate: 0,
        skipRate: 0,
      },
      mostPlayed: [],
      mostLiked: [],
      mostSkipped: [],
      artists: [],
      daily: [],
      weekly: [],
    });
  }

  try {
    const sb = createSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json({ error: "Supabase unavailable" }, { status: 500 });
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const [songsRes, eventsRes, setsRes] = await Promise.all([
      sb.from("songs").select("song_id,title,artist,language,is_active"),
      sb
        .from("playback_events")
        .select("song_id,type,created_at,session_id")
        .gte("created_at", thirtyDaysAgo)
        .in("type", ["played", "play", "live", "complete", "skip", "playfull"])
        .order("created_at", { ascending: false })
        .limit(4000),
      sb.from("saved_sets").select("name,answers,songs"),
    ]);

    const songMap = new Map<string, { title: string; artist: string; language: string }>();
    for (const s of songsRes.data ?? []) {
      songMap.set(s.song_id as string, {
        title: (s.title as string) || (s.song_id as string),
        artist: (s.artist as string) || "Unknown",
        language: (s.language as string) || "hindi",
      });
    }

    const songStats = new Map<
      string,
      { song_id: string; title: string; artist: string; plays: number; completions: number; skips: number; likes: number }
    >();
    const artistStats = new Map<
      string,
      { artist: string; plays: number; completions: number; skips: number; likes: number }
    >();

    const getSongRow = (sid: string) => {
      let row = songStats.get(sid);
      if (!row) {
        const meta = songMap.get(sid);
        row = {
          song_id: sid,
          title: meta?.title || sid,
          artist: meta?.artist || "Unknown",
          plays: 0,
          completions: 0,
          skips: 0,
          likes: 0,
        };
        songStats.set(sid, row);
      }
      return row;
    };

    const getArtistRow = (name: string) => {
      const key = name.trim().toLowerCase();
      let row = artistStats.get(key);
      if (!row) {
        row = { artist: name.trim(), plays: 0, completions: 0, skips: 0, likes: 0 };
        artistStats.set(key, row);
      }
      return row;
    };

    // Likes from real Supabase saved_sets
    let totalLikes = 0;
    for (const set of setsRes.data ?? []) {
      const ans = set.answers as { ai_prompt?: string } | null;
      if (ans?.ai_prompt === "VYBE_LIKED_SONGS" || String(set.name ?? "").toLowerCase() === "liked songs") {
        for (const item of (set.songs as SavedSongEntry[]) ?? []) {
          if (!item?.song_id) continue;
          totalLikes += 1;
          const sr = getSongRow(item.song_id);
          if (sr.title === item.song_id && item.title) sr.title = item.title;
          if (sr.artist === "Unknown" && item.artist) sr.artist = item.artist;
          sr.likes += 1;
          for (const a of splitArtists(sr.artist)) getArtistRow(a).likes += 1;
        }
      }
    }

    // Daily (7 days) & Weekly (4 weeks) buckets
    const dailyMap = new Map<string, { label: string; plays: number; skips: number; completions: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
      dailyMap.set(key, { label, plays: 0, skips: 0, completions: 0 });
    }
    const weekly = [
      { label: "4w ago", plays: 0, skips: 0, completions: 0 },
      { label: "3w ago", plays: 0, skips: 0, completions: 0 },
      { label: "2w ago", plays: 0, skips: 0, completions: 0 },
      { label: "This wk", plays: 0, skips: 0, completions: 0 },
    ];

    let totalPlays = 0;
    let totalCompletions = 0;
    let totalSkips = 0;
    const nowMs = Date.now();

    for (const ev of eventsRes.data ?? []) {
      const sid = ev.song_id as string | null;
      if (!sid || sid.includes("|")) continue;
      const t = ev.type as string;
      const createdMs = Date.parse(ev.created_at as string);
      const dayKey = new Date(createdMs).toISOString().slice(0, 10);
      const daysAgo = (nowMs - createdMs) / 86_400_000;
      const wIdx = daysAgo < 7 ? 3 : daysAgo < 14 ? 2 : daysAgo < 21 ? 1 : daysAgo < 28 ? 0 : -1;

      const sr = getSongRow(sid);
      const arts = splitArtists(sr.artist);

      if (t === "skip") {
        totalSkips += 1;
        sr.skips += 1;
        for (const a of arts) getArtistRow(a).skips += 1;
        const dm = dailyMap.get(dayKey);
        if (dm) dm.skips += 1;
        if (wIdx >= 0) weekly[wIdx].skips += 1;
      } else if (t === "complete") {
        totalCompletions += 1;
        sr.completions += 1;
        for (const a of arts) getArtistRow(a).completions += 1;
        const dm = dailyMap.get(dayKey);
        if (dm) dm.completions += 1;
        if (wIdx >= 0) weekly[wIdx].completions += 1;
      } else {
        totalPlays += 1;
        sr.plays += 1;
        for (const a of arts) getArtistRow(a).plays += 1;
        const dm = dailyMap.get(dayKey);
        if (dm) dm.plays += 1;
        if (wIdx >= 0) weekly[wIdx].plays += 1;
      }
    }

    const withRates = [...songStats.values()].map((s) => {
      const denom = Math.max(1, s.plays + s.skips);
      return {
        ...s,
        skipRate: Math.round((s.skips / denom) * 100),
        completionRate: Math.round((s.completions / Math.max(1, s.plays)) * 100),
      };
    });

    const mostPlayed = [...withRates]
      .filter((s) => s.plays > 0)
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 15);
    const mostLiked = [...withRates]
      .filter((s) => s.likes > 0)
      .sort((a, b) => b.likes - a.likes)
      .slice(0, 15);
    const mostSkipped = [...withRates]
      .filter((s) => s.skips > 0)
      .sort((a, b) => b.skips - a.skips || b.skipRate - a.skipRate)
      .slice(0, 15);

    const artists = [...artistStats.values()]
      .filter((a) => a.artist !== "Unknown" && a.plays + a.likes + a.skips > 0)
      .map((a) => ({
        ...a,
        skipRate: Math.round((a.skips / Math.max(1, a.plays + a.skips)) * 100),
        completionRate: Math.round((a.completions / Math.max(1, a.plays)) * 100),
      }))
      .sort((a, b) => b.plays + b.likes * 2 - (a.plays + a.likes * 2))
      .slice(0, 15);

    const totalAttempts = Math.max(1, totalPlays + totalSkips);
    return NextResponse.json(
      {
        summary: {
          totalPlays,
          totalCompletions,
          totalSkips,
          totalLikes,
          completionRate: Math.round((totalCompletions / Math.max(1, totalPlays)) * 100),
          skipRate: Math.round((totalSkips / totalAttempts) * 100),
        },
        mostPlayed,
        mostLiked,
        mostSkipped,
        artists,
        daily: [...dailyMap.values()],
        weekly,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to compute analytics" },
      { status: 500 },
    );
  }
}
