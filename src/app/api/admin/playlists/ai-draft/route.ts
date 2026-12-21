import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { resolveSmartPlaylistSongs } from "@/lib/db/party-engine";
import { searchLiveMusic, type LiveMusicSearchResult } from "@/lib/music/search-provider";
import type { SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

interface TrendingChartHit {
  title: string;
  artist: string;
  source: string;
  artwork_url?: string | null;
  preview_url?: string | null;
}

function norm(input: string): string {
  return input
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 4000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "VYBE-AI-Curator/1.0" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchExternalTrending(focus?: string): Promise<{
  chartHits: TrendingChartHit[];
  youtubeTrending: LiveMusicSearchResult[];
}> {
  const ytQuery =
    focus?.trim() && focus.trim().length >= 3
      ? `${focus.trim()} trending songs`
      : "top trending bollywood punjabi pop songs 2025";

  const [deezerChart, appleIn, appleUs, ytTrending] = await Promise.all([
    fetchJsonSafe<{
      data?: {
        title?: string;
        preview?: string;
        artist?: { name?: string };
        album?: { cover_medium?: string };
      }[];
    }>("https://api.deezer.com/chart/0/tracks?limit=15"),
    fetchJsonSafe<{
      feed?: { results?: { name?: string; artistName?: string; artworkUrl100?: string }[] };
    }>("https://rss.applemarketingtools.com/api/v2/in/music/most-played/12/songs.json"),
    fetchJsonSafe<{
      feed?: { results?: { name?: string; artistName?: string; artworkUrl100?: string }[] };
    }>("https://rss.applemarketingtools.com/api/v2/us/music/most-played/10/songs.json"),
    searchLiveMusic(ytQuery, 8),
  ]);

  const chartHits: TrendingChartHit[] = [];
  for (const r of appleIn?.feed?.results ?? []) {
    if (r.name && r.artistName) {
      chartHits.push({
        title: r.name,
        artist: r.artistName,
        source: "India Top Charts",
        artwork_url: r.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
      });
    }
  }
  for (const r of appleUs?.feed?.results ?? []) {
    if (r.name && r.artistName) {
      chartHits.push({
        title: r.name,
        artist: r.artistName,
        source: "Global Top Charts",
        artwork_url: r.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
      });
    }
  }
  for (const d of deezerChart?.data ?? []) {
    if (d.title && d.artist?.name) {
      chartHits.push({
        title: d.title,
        artist: d.artist.name,
        source: "Deezer Global Chart",
        artwork_url: d.album?.cover_medium ?? null,
        preview_url: d.preview ?? null,
      });
    }
  }

  return { chartHits, youtubeTrending: ytTrending };
}

async function tryLlmCurate(params: {
  focus: string;
  topPlayedSummary: string;
  topLanguages: string[];
  avgEnergy: number;
  externalTrendsSummary: string;
  candidates: SongCue[];
}): Promise<{
  title: string;
  subtitle: string;
  description: string;
  analysis_summary: string;
  selected_ids: string[];
} | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!geminiKey && !openaiKey) return null;

  const candidateList = params.candidates
    .slice(0, 45)
    .map((s) => `${s.song_id} | ${s.title} - ${s.artist} | ${s.language}:${s.subtype} | E${s.energy}`)
    .join("\n");

  const systemPrompt =
    "You are VYBE's AI Music Director. Analyze VYBE listener play history + live YouTube/Spotify/Chart trends, and curate a tight 12-16 track playlist from the candidate song_ids. Respond ONLY in JSON: { title, subtitle, description, analysis_summary, selected_ids: string[] }.";
  const userPrompt = `Focus: ${params.focus || "Best blend of VYBE most-listened songs & global/India trending hits"}
Top VYBE Listener Plays: ${params.topPlayedSummary}
Top VYBE Languages: ${params.topLanguages.join(", ")} (Avg Energy ${params.avgEnergy.toFixed(1)}/10)
External YouTube/Spotify/Chart Trends: ${params.externalTrendsSummary}

Candidates (pick 12-16 exact song_ids):
${candidateList}`;

  try {
    let rawText = "";
    if (geminiKey) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.4 },
          }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      }
    } else if (openaiKey) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.4,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        rawText = data.choices?.[0]?.message?.content ?? "";
      }
    }
    if (!rawText) return null;
    const parsed = JSON.parse(rawText) as {
      title?: string;
      subtitle?: string;
      description?: string;
      analysis_summary?: string;
      selected_ids?: string[];
    };
    if (!parsed.title || !Array.isArray(parsed.selected_ids) || !parsed.selected_ids.length) {
      return null;
    }
    return {
      title: parsed.title.slice(0, 80),
      subtitle: (parsed.subtitle ?? "AI-curated from VYBE listeners & live charts").slice(0, 140),
      description: (parsed.description ?? "").slice(0, 300),
      analysis_summary: parsed.analysis_summary ?? "",
      selected_ids: parsed.selected_ids,
    };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      focus?: string;
      avoid_duplicates?: boolean;
      discover_new?: boolean;
    };
    const focus = body.focus?.trim() ?? "";
    const avoidDuplicates = body.avoid_duplicates !== false;

    const db = await getDb();
    const [allSongs, events, requests, existingPlaylists] = await Promise.all([
      db.listSongs({ includeInactive: false }),
      db.listPlaybackEvents(500),
      db.listSongRequests(),
      db.listSmartPlaylists(true),
    ]);

    // Track songs already pinned in existing playlists so AI avoids repeating the same songs
    const usedInOtherPlaylists = new Set<string>();
    const playlistUsageCount = new Map<string, number>();
    for (const pl of existingPlaylists) {
      for (const sid of pl.pinned_song_ids ?? []) {
        usedInOtherPlaylists.add(sid);
        playlistUsageCount.set(sid, (playlistUsageCount.get(sid) ?? 0) + 1);
      }
    }

    const songMap = new Map(allSongs.map((s) => [s.song_id, s]));
    const playCounts = new Map<string, number>();
    const skipCounts = new Map<string, number>();
    const langCounts = new Map<string, number>();
    let energySum = 0;
    let energyN = 0;

    for (const ev of events) {
      if (!ev.song_id) continue;
      if (ev.type === "played" || ev.type === "playfull") {
        playCounts.set(ev.song_id, (playCounts.get(ev.song_id) ?? 0) + 1);
        const s = songMap.get(ev.song_id);
        if (s) {
          langCounts.set(s.language, (langCounts.get(s.language) ?? 0) + 1);
          energySum += s.energy;
          energyN += 1;
        }
      } else if (ev.type === "skip") {
        skipCounts.set(ev.song_id, (skipCounts.get(ev.song_id) ?? 0) + 1);
      }
    }

    const topPlayedSongs = [...playCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ song: songMap.get(id), count }))
      .filter((x): x is { song: SongCue; count: number } => Boolean(x.song));

    const topLanguages = [...langCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([lang]) => lang);
    const effectiveTopLangs = topLanguages.length ? topLanguages : ["hindi", "punjabi", "english"];
    const avgEnergy = energyN > 0 ? energySum / energyN : 7.8;

    const { chartHits, youtubeTrending } = await fetchExternalTrending(focus);
    const chartNorms = chartHits.map((c) => norm(c.title));
    const focusTerms = norm(focus)
      .split(" ")
      .filter((w) => w.length >= 3);

    // Score catalog songs by VYBE listener plays + skip health + external chart match + focus match + anti-duplicate penalty
    const scored = allSongs
      .map((s) => {
        const plays = playCounts.get(s.song_id) ?? 0;
        const skips = skipCounts.get(s.song_id) ?? 0;
        const sNorm = norm(s.title);
        const chartBoost = chartNorms.some((cn) => cn && (cn.includes(sNorm) || sNorm.includes(cn)))
          ? 24
          : 0;
        const focusBoost = focusTerms.some(
          (w) =>
            s.title.toLowerCase().includes(w) ||
            s.artist.toLowerCase().includes(w) ||
            s.language.toLowerCase().includes(w) ||
            s.subtype.toLowerCase().includes(w) ||
            (s.tags ?? []).some((t) => t.toLowerCase().includes(w)),
        )
          ? 24
          : 0;
        const langBoost = effectiveTopLangs.includes(s.language) ? 5 : 0;
        const eraBoost = s.era === "post2020" ? 5 : 0;
        const energyBoost = Math.max(0, 6 - Math.abs(s.energy - avgEnergy));
        const dupPenalty = avoidDuplicates ? (playlistUsageCount.get(s.song_id) ?? 0) * 18 : 0;
        const score =
          plays * 14 -
          skips * 4 +
          chartBoost +
          focusBoost +
          langBoost +
          eraBoost +
          energyBoost +
          (s.fame ?? 3) * 2.5 -
          dupPenalty;
        return { song: s, score, plays, chartBoost };
      })
      .sort((a, b) => b.score - a.score);

    const freshPool = avoidDuplicates
      ? scored.filter((x) => !usedInOtherPlaylists.has(x.song.song_id))
      : scored;
    const candidateSource = freshPool.length >= 12 ? freshPool : scored;
    const candidates = candidateSource.slice(0, 50).map((x) => x.song);

    const topPlayedSummary =
      topPlayedSongs
        .slice(0, 8)
        .map((x) => `${x.song.title} (${x.count} plays)`)
        .join(", ") || "Fresh session — using catalog fame & trending heuristics";
    const externalTrendsSummary = [
      ...chartHits.slice(0, 10).map((c) => `${c.title} - ${c.artist} [${c.source}]`),
      ...youtubeTrending.slice(0, 5).map((y) => `${y.title} - ${y.artist} [YouTube]`),
    ].join("; ");

    const llmResult = await tryLlmCurate({
      focus: focus
        ? `${focus} (IMPORTANT: avoid songs already overused in other playlists)`
        : "Unique fresh blend of VYBE most-listened songs & global/India trending hits",
      topPlayedSummary,
      topLanguages: effectiveTopLangs,
      avgEnergy,
      externalTrendsSummary,
      candidates,
    });

    const uniquePick: string[] = [];
    const rawPicked =
      llmResult?.selected_ids.filter((id) => songMap.has(id)) ??
      candidateSource.slice(0, 15).map((x) => x.song.song_id);
    for (const id of rawPicked) {
      if (!uniquePick.includes(id)) uniquePick.push(id);
      if (uniquePick.length >= 16) break;
    }
    const selectedIds = uniquePick;

    const freshCount = selectedIds.filter((id) => !usedInOtherPlaylists.has(id)).length;
    const title =
      llmResult?.title ||
      (focus ? `AI Mix: ${focus.slice(0, 38)}` : "AI Pulse: VYBE Fresh & Trending");
    const subtitle =
      llmResult?.subtitle ||
      `${freshCount}/${selectedIds.length} unique tracks · ${events.length} listener events + ${chartHits.length + youtubeTrending.length} live chart hits`;
    const description =
      llmResult?.description ||
      `Private AI draft blending unique VYBE catalog tracks with live YouTube/streaming trends. Review & publish when ready.`;

    const analysisSummary =
      llmResult?.analysis_summary ||
      `Analyzed ${events.length} playback events across ${allSongs.length} tracks (${freshCount}/${selectedIds.length} tracks are fresh & unused in other playlists). Top listener categories: ${effectiveTopLangs.join(", ")} (avg energy ${avgEnergy.toFixed(1)}/10). Cross-referenced ${chartHits.length} India/Global streaming chart hits and ${youtubeTrending.length} YouTube trending results.${requests.filter((r) => r.status === "pending").length ? ` (${requests.filter((r) => r.status === "pending").length} pending user request(s) noted.)` : ""}`;

    // Collect trending external tracks not yet in the VYBE catalog so admin can 1-click import & pin them
    const catalogTitles = new Set(allSongs.map((s) => norm(s.title)));
    const externalTrending = youtubeTrending
      .filter((yt) => !catalogTitles.has(norm(yt.title)))
      .slice(0, 8);

    const slugBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);

    const draft = await db.upsertSmartPlaylist({
      id: `pl_ai_${randomBytes(4).toString("hex")}`,
      slug: `${slugBase}-${randomBytes(2).toString("hex")}`,
      title,
      subtitle,
      description,
      mode: "curated",
      accent: "#c4b5fd",
      rules: {},
      pinned_song_ids: selectedIds,
      is_featured: false, // Private draft until Admin reviews, edits, and clicks Show / Make Public
      is_new: true,
      sort_order: 5,
      created_by: auth.admin.email,
    });

    const cues = resolveSmartPlaylistSongs(allSongs, draft, playCounts);

    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "ai_draft_playlist",
      target_type: "smart_playlist",
      target_id: draft.id,
      details: {
        title: draft.title,
        tracks: selectedIds.length,
        used_llm: Boolean(llmResult),
      },
    });

    return NextResponse.json({
      ok: true,
      draft: { ...draft, song_count: cues.length },
      cues,
      analysis: {
        used_llm: Boolean(llmResult),
        summary: analysisSummary,
        events_analyzed: events.length,
        top_languages: effectiveTopLangs,
        avg_energy: Number(avgEnergy.toFixed(1)),
        top_vybe_songs: topPlayedSongs.slice(0, 6).map((x) => ({
          song_id: x.song.song_id,
          title: x.song.title,
          artist: x.song.artist,
          plays: x.count,
        })),
        chart_hits: chartHits.slice(0, 8),
        external_trending: externalTrending,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate AI draft playlist" },
      { status: 500 },
    );
  }
}
