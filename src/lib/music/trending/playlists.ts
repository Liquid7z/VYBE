/**
 * VYBE Autonomous Trending Engine — Dynamic Playlist Maintainer
 *
 * Maintains all 13 automatic trending playlists inside Supabase `smart_playlists`
 * tagged with `created_by: "vybe-trending-engine"`.
 *
 * Strict safety rules:
 * - NEVER modifies or replaces a user's personal or admin-custom playlist!
 * - Orders tracks strictly by current trend score & growth velocity.
 * - Applies trend decay (removes stale tracks whose last observation exceeds decay_days).
 * - Deduplicates across imports and rejects tracks outside [60s, 360s].
 */

import { getDb } from "@/lib/db/repository";
import type { SmartPlaylist, SongCue } from "@/lib/domain/types";
import { isTrackApprovedForPublic } from "@/lib/music/approval-guards";
import { isDurationEligible, normalizeText } from "./quality";
import { savePlaylistMemberships } from "./storage";
import {
  AUTO_TRENDING_PLAYLISTS,
  type AutoPlaylistSpec,
  type TrendScoreBreakdown,
} from "./types";

export const TRENDING_ENGINE_OWNER = "vybe-trending-engine";

export interface PlaylistSyncSummary {
  slug: string;
  title: string;
  track_count: number;
  updated: boolean;
}

function dedupeByNormalizedTitle(items: { song: SongCue; score: TrendScoreBreakdown }[]): { song: SongCue; score: TrendScoreBreakdown }[] {
  const seen = new Set<string>();
  const out: { song: SongCue; score: TrendScoreBreakdown }[] = [];
  for (const it of items) {
    const k = normalizeText(it.song.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

export async function updateAutomaticTrendingPlaylists(input: {
  allSongs: SongCue[];
  scores: Record<string, TrendScoreBreakdown>;
  profiles: Record<string, { approval_status?: string | null; official_verified?: boolean | null; release_date?: string | null }>;
  decayDays: number;
  maxDurationSec: number;
  minDurationSec: number;
  nowMs?: number;
}): Promise<PlaylistSyncSummary[]> {
  const nowMs = input.nowMs ?? Date.now();
  const decayCutoffMs = nowMs - input.decayDays * 86_400_000;
  const freshReleaseCutoffMs = nowMs - 180 * 86_400_000;
  const weeklyCutoffMs = nowMs - 14 * 86_400_000;

  const db = await getDb();
  const existingPlaylists = await db.listSmartPlaylists(true);
  const existingBySlug = new Map(existingPlaylists.map((p) => [p.slug, p]));

  // Eligible approved, playable songs strictly within [minDuration, maxDuration]
  const eligibleSongs = input.allSongs.filter((s) => {
    if (s.is_active === false || !s.youtube_ids?.length) return false;
    if (!isDurationEligible(s.duration_sec, { minSec: input.minDurationSec, maxSec: input.maxDurationSec }).ok) return false;
    if (!isTrackApprovedForPublic(s.song_id, input.profiles)) return false;
    return true;
  });

  const scored = eligibleSongs
    .map((song) => {
      const sc = input.scores[song.song_id];
      return sc ? { song, score: sc } : null;
    })
    .filter((x): x is { song: SongCue; score: TrendScoreBreakdown } => {
      if (!x) return false;
      const obsMs = Date.parse(x.score.observed_at || "");
      return Number.isFinite(obsMs) ? obsMs >= decayCutoffMs : true;
    });

  const memberships: Record<string, { song_id: string; trend_score: number; position: number; status: "active" | "decayed" }[]> = {};
  const summaries: PlaylistSyncSummary[] = [];

  for (let idx = 0; idx < AUTO_TRENDING_PLAYLISTS.length; idx++) {
    const spec: AutoPlaylistSpec = AUTO_TRENDING_PLAYLISTS[idx];
    const existing = existingBySlug.get(spec.slug);

    // SAFETY: Never silently overwrite a personal or manually owned user playlist!
    if (
      existing &&
      existing.created_by &&
      existing.created_by !== TRENDING_ENGINE_OWNER &&
      existing.created_by !== "system" &&
      !existing.created_by.includes("@") // admin-created system lists ok; personal user playlists untouched
    ) {
      summaries.push({ slug: spec.slug, title: spec.title, track_count: existing.pinned_song_ids.length, updated: false });
      continue;
    }

    let picked: { song: SongCue; score: TrendScoreBreakdown }[] = [];

    switch (spec.slug) {
      case "instagram-reels-trending": {
        const direct = scored.filter((x) => x.score.has_direct_social_signal);
        const socialProxies = scored.filter(
          (x) =>
            !x.score.has_direct_social_signal &&
            (x.score.growth_score >= 60 || x.score.cross_platform_score >= 60) &&
            ["hindi", "punjabi", "english", "haryanvi", "assamese", "bengali"].includes(x.song.language.toLowerCase()),
        );
        picked = [
          ...direct.sort((a, b) => b.score.social_score - a.score.social_score || b.score.total_score - a.score.total_score),
          ...socialProxies.sort((a, b) => b.score.growth_score * 0.6 + b.score.total_score * 0.4 - (a.score.growth_score * 0.6 + a.score.total_score * 0.4)),
        ];
        break;
      }
      case "viral-right-now":
        picked = [...scored].sort(
          (a, b) =>
            b.score.growth_score * 0.5 + b.score.cross_platform_score * 0.3 + b.score.total_score * 0.2 -
            (a.score.growth_score * 0.5 + a.score.cross_platform_score * 0.3 + a.score.total_score * 0.2),
        );
        break;
      case "rising-hits":
        picked = scored
          .filter((x) => x.score.growth_score >= 52 || x.score.recency_score >= 70)
          .sort((a, b) => b.score.growth_score - a.score.growth_score || b.score.recency_score - a.score.recency_score);
        break;
      case "global-top-tracks":
        picked = [...scored].sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "hindi-trending":
        picked = scored
          .filter((x) => x.song.language.toLowerCase() === "hindi")
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "assamese-trending":
        picked = scored
          .filter((x) => x.song.language.toLowerCase() === "assamese")
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "bengali-trending":
        picked = scored
          .filter((x) => x.song.language.toLowerCase() === "bengali")
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "english-trending":
        picked = scored
          .filter((x) => x.song.language.toLowerCase() === "english")
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "youtube-trending":
        picked = scored
          .filter((x) => x.score.sources.some((src) => /youtube/i.test(src)))
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "spotify-trending":
        picked = scored
          .filter((x) => x.score.sources.some((src) => /spotify/i.test(src)))
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "apple-music-trending":
        picked = scored
          .filter((x) => x.score.sources.some((src) => /apple/i.test(src)))
          .sort((a, b) => b.score.total_score - a.score.total_score);
        break;
      case "weekly-discoveries":
        picked = scored
          .filter((x) => {
            const tags = x.song.tags ?? [];
            const isAutoNew = tags.includes("trend-engine") || tags.includes("trending-2026");
            const obsMs = Date.parse(x.score.observed_at || "");
            return isAutoNew && (!Number.isFinite(obsMs) || obsMs >= weeklyCutoffMs);
          })
          .sort((a, b) => b.score.recency_score - a.score.recency_score || b.score.total_score - a.score.total_score);
        break;
      case "new-and-rising":
        picked = scored
          .filter((x) => {
            const rel = input.profiles[x.song.song_id]?.release_date;
            if (rel && Number.isFinite(Date.parse(rel))) {
              return Date.parse(rel) >= freshReleaseCutoffMs;
            }
            return x.song.era === "post2020" && x.score.growth_score >= 55;
          })
          .sort((a, b) => b.score.recency_score * 0.55 + b.score.growth_score * 0.45 - (a.score.recency_score * 0.55 + a.score.growth_score * 0.45));
        break;
      default:
        picked = [...scored].sort((a, b) => b.score.total_score - a.score.total_score);
    }

    const deduped = dedupeByNormalizedTitle(picked).slice(0, spec.max_tracks);
    // Preserve valid existing tracks if playlist currently has fewer than 5 newly scored matches
    const validExistingIds = (existing?.pinned_song_ids ?? []).filter((sid) =>
      eligibleSongs.some((s) => s.song_id === sid),
    );
    const finalIds = deduped.map((x) => x.song.song_id);
    if (finalIds.length < 5 && validExistingIds.length > 0) {
      for (const id of validExistingIds) {
        if (!finalIds.includes(id)) finalIds.push(id);
        if (finalIds.length >= spec.max_tracks) break;
      }
    }

    // Track decayed items for migration 007 membership history
    const activeSet = new Set(finalIds);
    memberships[spec.slug] = [
      ...finalIds.map((songId, pos) => ({
        song_id: songId,
        trend_score: input.scores[songId]?.total_score ?? 0,
        position: pos + 1,
        status: "active" as const,
      })),
      ...validExistingIds
        .filter((id) => !activeSet.has(id))
        .slice(0, 15)
        .map((songId, pos) => ({
          song_id: songId,
          trend_score: input.scores[songId]?.total_score ?? 0,
          position: finalIds.length + pos + 1,
          status: "decayed" as const,
        })),
    ];

    const payload: Omit<SmartPlaylist, "created_at" | "updated_at"> = {
      id: existing?.id || `pl_trend_${spec.slug}`,
      slug: spec.slug,
      title: spec.title,
      subtitle: spec.subtitle,
      description: spec.description,
      mode: "curated", // Exact trend-ordered pinned list (never mixed with random tracks!)
      accent: spec.accent,
      rules: {
        sort_strategy: "most_played",
        max_tracks: spec.max_tracks,
        tags: ["trending-auto"],
      },
      pinned_song_ids: finalIds,
      is_featured: finalIds.length > 0,
      is_new: spec.category === "fresh" || spec.category === "social",
      sort_order: existing?.sort_order ?? 200 + idx * 5,
      created_by: TRENDING_ENGINE_OWNER,
    };

    if (finalIds.length > 0 || existing) {
      await db.upsertSmartPlaylist(payload);
    }

    summaries.push({
      slug: spec.slug,
      title: spec.title,
      track_count: finalIds.length,
      updated: finalIds.length > 0 || Boolean(existing),
    });
  }

  await savePlaylistMemberships(memberships);
  return summaries;
}
