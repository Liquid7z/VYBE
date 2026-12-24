import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { splitArtists } from "@/lib/db/party-engine";
import { readIndianTrends, readRecommendationConfig } from "@/lib/music/rotation";
import { RECOMMENDATION_MODEL_VERSION } from "@/lib/music/recommendation/types";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const [trends, recConfig] = await Promise.all([
    readIndianTrends(),
    readRecommendationConfig(),
  ]);

  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      summary: {
        totalPlays: 0,
        totalCompletions: 0,
        totalSkips: 0,
        totalLikes: 0,
        completionRate: 0,
        skipRate: 0,
        avgSkipSec: 0,
        earlySkipRate: 0,
        acceptRate: 0,
        totalListenMinutes: 0,
        repeatPlays: 0,
      },
      favouriteMoods: [],
      mostPlayed: [],
      mostLiked: [],
      mostSkipped: [],
      artists: [],
      daily: [],
      weekly: [],
      trends,
      recommendationConfig: recConfig,
    });
  }

  try {
    const sb = createSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json({ error: "Supabase unavailable" }, { status: 500 });
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const [songsRes, eventsRes, setsRes, mig002Probe, mig003Probe] = await Promise.all([
      sb.from("songs").select("song_id,title,artist,language,subtype,tags,duration_sec,source,is_active"),
      sb
        .from("playback_events")
        .select("song_id,type,at_sec,to_sec,created_at,session_id")
        .gte("created_at", thirtyDaysAgo)
        .in("type", [
          "played", "play", "live", "complete", "skip", "playfull",
          "song_impression", "impression",
          "song_started", "song_completed", "song_skipped", "song_replayed",
          "unavailable", "source_unavailable",
        ])
        .order("created_at", { ascending: false })
        .limit(4000),
      sb.from("saved_sets").select("name,answers,songs"),
      sb.from("discovered_tracks").select("id").limit(1),
      sb.from("user_music_profiles").select("user_id").limit(1),
    ]);

    const songMap = new Map<
      string,
      { title: string; artist: string; language: string; duration_sec: number; tags: string[] }
    >();
    for (const s of songsRes.data ?? []) {
      songMap.set(s.song_id as string, {
        title: (s.title as string) || (s.song_id as string),
        artist: (s.artist as string) || "Unknown",
        language: (s.language as string) || "hindi",
        duration_sec: Math.max(60, Number(s.duration_sec) || 210),
        tags: (s.tags as string[]) ?? [],
      });
    }

    const songStats = new Map<
      string,
      {
        song_id: string;
        title: string;
        artist: string;
        plays: number;
        completions: number;
        skips: number;
        earlySkips: number;
        likes: number;
        skipSecSum: number;
        listenSecSum: number;
      }
    >();
    const artistStats = new Map<
      string,
      { artist: string; plays: number; completions: number; skips: number; likes: number }
    >();
    const moodCounts = new Map<string, number>();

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
          earlySkips: 0,
          likes: 0,
          skipSecSum: 0,
          listenSecSum: 0,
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
          for (const tag of songMap.get(item.song_id)?.tags ?? []) {
            if (tag.startsWith("mood:")) {
              const m = tag.slice(5);
              moodCounts.set(m, (moodCounts.get(m) ?? 0) + 2);
            }
          }
        }
      }
    }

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
    let totalImpressions = 0;
    let totalUnavailableEvents = 0;
    let totalCompletions = 0;
    let totalSkips = 0;
    let totalEarlySkips = 0;
    let skipSecTotal = 0;
    let skipSecCount = 0;
    let totalListenSec = 0;
    const unavailableBySong = new Map<string, number>();
    const nowMs = Date.now();

    for (const ev of eventsRes.data ?? []) {
      const sid = ev.song_id as string | null;
      if (!sid || sid.includes("|")) continue;
      const t = String(ev.type ?? "").toLowerCase();
      if (t === "song_impression" || t === "impression") {
        totalImpressions += 1;
        continue;
      }
      if (t === "unavailable" || t === "source_unavailable") {
        totalUnavailableEvents += 1;
        unavailableBySong.set(sid, (unavailableBySong.get(sid) ?? 0) + 1);
        continue;
      }
      const createdMs = Date.parse(ev.created_at as string);
      const dayKey = new Date(createdMs).toISOString().slice(0, 10);
      const daysAgo = (nowMs - createdMs) / 86_400_000;
      const wIdx = daysAgo < 7 ? 3 : daysAgo < 14 ? 2 : daysAgo < 21 ? 1 : daysAgo < 28 ? 0 : -1;

      const sr = getSongRow(sid);
      const meta = songMap.get(sid);
      const dur = meta?.duration_sec ?? 210;
      const arts = splitArtists(sr.artist);

      if (t === "skip" || t === "song_skipped") {
        totalSkips += 1;
        sr.skips += 1;
        const atSec = Number(ev.at_sec);
        if (Number.isFinite(atSec) && atSec >= 0) {
          skipSecTotal += atSec;
          skipSecCount += 1;
          sr.skipSecSum += atSec;
          sr.listenSecSum += Math.min(dur, atSec);
          totalListenSec += Math.min(dur, atSec);
          if (atSec > recConfig.accidentalSkipSec && atSec <= recConfig.earlySkipSec) {
            totalEarlySkips += 1;
            sr.earlySkips += 1;
          }
        }
        for (const a of arts) getArtistRow(a).skips += 1;
        const dm = dailyMap.get(dayKey);
        if (dm) dm.skips += 1;
        if (wIdx >= 0) weekly[wIdx].skips += 1;
      } else if (t === "complete") {
        totalCompletions += 1;
        sr.completions += 1;
        const cSec = Math.min(dur, Number(ev.to_sec ?? dur) || dur);
        sr.listenSecSum += cSec;
        totalListenSec += cSec;
        for (const a of arts) getArtistRow(a).completions += 1;
        for (const tag of meta?.tags ?? []) {
          if (tag.startsWith("mood:")) {
            const m = tag.slice(5);
            moodCounts.set(m, (moodCounts.get(m) ?? 0) + 1.5);
          }
        }
        const dm = dailyMap.get(dayKey);
        if (dm) dm.completions += 1;
        if (wIdx >= 0) weekly[wIdx].completions += 1;
      } else {
        totalPlays += 1;
        sr.plays += 1;
        for (const a of arts) getArtistRow(a).plays += 1;
        for (const tag of meta?.tags ?? []) {
          if (tag.startsWith("mood:")) {
            const m = tag.slice(5);
            moodCounts.set(m, (moodCounts.get(m) ?? 0) + 1);
          }
        }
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
        avgSkipSec: s.skips > 0 ? Math.round(s.skipSecSum / s.skips) : 0,
        listenMinutes: Number((s.listenSecSum / 60).toFixed(1)),
      };
    });

    const repeatPlays = withRates.filter((s) => s.plays >= 2).length;
    const mostPlayed = [...withRates].filter((s) => s.plays > 0).sort((a, b) => b.plays - a.plays).slice(0, 15);
    const mostLiked = [...withRates].filter((s) => s.likes > 0).sort((a, b) => b.likes - a.likes).slice(0, 15);
    const mostSkipped = [...withRates].filter((s) => s.skips > 0).sort((a, b) => b.skips - a.skips || b.skipRate - a.skipRate).slice(0, 15);
    const favouriteMoods = [...moodCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([mood, score]) => ({ mood, score: Math.round(score) }));

    const artists = [...artistStats.values()]
      .filter((a) => a.artist !== "Unknown" && a.plays + a.likes + a.skips > 0)
      .map((a) => ({
        ...a,
        skipRate: Math.round((a.skips / Math.max(1, a.plays + a.skips)) * 100),
        completionRate: Math.round((a.completions / Math.max(1, a.plays)) * 100),
      }))
      .sort((a, b) => b.plays + b.likes * 2 - (a.plays + a.likes * 2))
      .slice(0, 15);

    const catalogueByLanguage: Record<string, number> = {};
    const catalogueByMood: Record<string, number> = {};
    const catalogueByGenre: Record<string, number> = {};
    const catalogueBySource: Record<string, number> = {};
    for (const s of songsRes.data ?? []) {
      if (s.is_active === false) continue;
      const lang = String(s.language || "unknown").toLowerCase();
      catalogueByLanguage[lang] = (catalogueByLanguage[lang] ?? 0) + 1;
      const genre = String(s.subtype || "unknown").toLowerCase();
      catalogueByGenre[genre] = (catalogueByGenre[genre] ?? 0) + 1;
      const src = String((s as { source?: string }).source || "unknown").toLowerCase();
      catalogueBySource[src] = (catalogueBySource[src] ?? 0) + 1;
      for (const tag of (s.tags as string[]) ?? []) {
        if (tag.startsWith("mood:")) {
          const m = tag.slice(5).toLowerCase();
          catalogueByMood[m] = (catalogueByMood[m] ?? 0) + 1;
        }
      }
    }

    const brokenSources = [...unavailableBySong.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([song_id, failures]) => ({
        song_id,
        title: songMap.get(song_id)?.title ?? song_id,
        artist: songMap.get(song_id)?.artist ?? "Unknown",
        failures,
      }));

    const mostReplayed = [...withRates]
      .filter((s) => s.plays >= 2)
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 15);
    const totalAttempts = Math.max(1, totalPlays + totalSkips);
    return NextResponse.json(
      {
        modelVersion: RECOMMENDATION_MODEL_VERSION,
        migrationStatus: {
          migration001: "applied",
          migration002_discover_approval: mig002Probe.error ? "not_applied" : "applied",
          migration003_recommendation_engine: mig003Probe.error ? "not_applied" : "applied",
        },
        summary: {
          totalPlays,
          totalImpressions,
          totalUnavailableEvents,
          totalCompletions,
          totalSkips,
          totalLikes,
          completionRate: Math.round((totalCompletions / Math.max(1, totalPlays)) * 100),
          skipRate: Math.round((totalSkips / totalAttempts) * 100),
          avgSkipSec: skipSecCount > 0 ? Math.round(skipSecTotal / skipSecCount) : 0,
          earlySkipRate: Math.round((totalEarlySkips / totalAttempts) * 100),
          acceptRate: Math.round(((totalPlays + totalCompletions) / Math.max(1, totalPlays + totalCompletions + totalEarlySkips)) * 100),
          likeConversionRate: Number(((totalLikes / Math.max(1, totalPlays)) * 100).toFixed(1)),
          totalListenMinutes: Math.round(totalListenSec / 60),
          repeatPlays,
        },
        impressionsVsPlays: {
          impressions: totalImpressions,
          plays: totalPlays,
          playThroughRate: totalImpressions > 0 ? Number(((totalPlays / totalImpressions) * 100).toFixed(1)) : null,
        },
        brokenSources,
        favouriteMoods,
        mostPlayed,
        mostReplayed,
        mostLiked,
        mostSkipped,
        catalogueCoverage: {
          byLanguage: catalogueByLanguage,
          byMood: catalogueByMood,
          byGenre: catalogueByGenre,
          bySource: catalogueBySource,
        },
        artists,
        daily: [...dailyMap.values()],
        weekly,
        trends,
        recommendationConfig: recConfig,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Analytics failed" },
      { status: 500 },
    );
  }
}
