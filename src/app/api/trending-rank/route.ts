import { NextResponse } from "next/server";
import { readMostPlayedConfig } from "@/lib/music/most-played-config";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const config = await readMostPlayedConfig();
    if (!config.enabled) {
      return NextResponse.json(
        { enabled: false, title: config.title, items: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { enabled: true, title: config.title, mode: "live", items: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const sb = createSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json({ enabled: false, items: [] }, { headers: { "Cache-Control": "no-store" } });
    }

    const [songsRes, eventsRes, setsRes, profiles] = await Promise.all([
      sb
        .from("songs")
        .select("song_id,title,artist,artwork_url,language,subtype,duration_sec,is_active")
        .eq("is_active", true),
      sb
        .from("playback_events")
        .select("song_id,type")
        .in("type", ["played", "play", "live", "complete", "playfull"])
        .limit(4000),
      sb.from("saved_sets").select("user_id,name,answers,songs"),
      readTrackAudioProfiles(),
    ]);

    const songMap = new Map<
      string,
      {
        song_id: string;
        title: string;
        artist: string;
        artwork_url: string | null;
        language: string;
        subtype: string;
        duration_sec: number;
      }
    >();
    for (const s of songsRes.data ?? []) {
      const sid = s.song_id as string;
      if (
        !isTrackApprovedForPublic(
          sid,
          profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
        )
      ) {
        continue;
      }
      songMap.set(sid, {
        song_id: s.song_id as string,
        title: (s.title as string) || (s.song_id as string),
        artist: (s.artist as string) || "Unknown",
        artwork_url: (s.artwork_url as string | null) ?? null,
        language: (s.language as string) || "hindi",
        subtype: (s.subtype as string) || "pop",
        duration_sec: Math.max(60, Number(s.duration_sec) || 210),
      });
    }

    // Real play counts
    const playCounts = new Map<string, number>();
    for (const ev of eventsRes.data ?? []) {
      const sid = ev.song_id as string | null;
      if (!sid || sid.includes("|")) continue;
      playCounts.set(sid, (playCounts.get(sid) ?? 0) + 1);
    }

    // Distinct users who liked each song (aggregated count only, zero user PII!)
    const likeUsersBySong = new Map<string, Set<string>>();
    for (const st of setsRes.data ?? []) {
      const ans = st.answers as { ai_prompt?: string } | null;
      if (ans?.ai_prompt !== "VYBE_LIKED_SONGS" && String(st.name ?? "").toLowerCase() !== "liked songs") {
        continue;
      }
      const uid = String(st.user_id ?? "");
      for (const item of (st.songs as SavedSongEntry[]) ?? []) {
        if (!item?.song_id) continue;
        const set = likeUsersBySong.get(item.song_id) ?? new Set<string>();
        set.add(uid || `anon-${set.size}`);
        likeUsersBySong.set(item.song_id, set);
      }
    }

    let items: {
      rank: number;
      song_id: string;
      title: string;
      artist: string;
      artwork_url: string | null;
      language: string;
      subtype: string;
      plays: number;
      likes: number;
    }[] = [];

    if (config.useCustomValues && config.customEntries.length > 0) {
      items = [...config.customEntries]
        .sort((a, b) => (a.rank || 99) - (b.rank || 99))
        .slice(0, config.limit)
        .map((c, idx) => {
          const s = songMap.get(c.song_id);
          if (!s) return null;
          return {
            rank: c.rank || idx + 1,
            song_id: s.song_id,
            title: s.title,
            artist: s.artist,
            artwork_url: s.artwork_url,
            language: s.language,
            subtype: s.subtype,
            plays: Math.max(0, Number(c.plays) || 0),
            likes: Math.max(0, Number(c.likes) || 0),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
    } else {
      const allIds = new Set<string>([...playCounts.keys(), ...likeUsersBySong.keys()]);
      items = [...allIds]
        .map((id) => {
          const s = songMap.get(id);
          if (!s) return null;
          return {
            rank: 0,
            song_id: s.song_id,
            title: s.title,
            artist: s.artist,
            artwork_url: s.artwork_url,
            language: s.language,
            subtype: s.subtype,
            plays: playCounts.get(id) ?? 0,
            likes: likeUsersBySong.get(id)?.size ?? 0,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => b.plays - a.plays || b.likes - a.likes)
        .slice(0, config.limit)
        .map((item, idx) => ({ ...item, rank: idx + 1 }));
    }

    return NextResponse.json(
      {
        enabled: true,
        title: config.title,
        mode: config.useCustomValues ? "custom" : "live",
        items,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ enabled: false, items: [] }, { status: 500 });
  }
}
