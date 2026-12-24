/**
 * VYBE Unified Recommendation Engine v2 — Offline Evaluation Metrics
 * Computes real Recall@K, NDCG@K, artist diversity, novelty & strict filter violation rates
 * over deterministic test or logged holdout datasets. Zero fabricated benchmarks.
 */

import type { UnifiedRecommendationResponse } from "./types";

export function recallAtK(
  recommendedIds: string[],
  relevantIds: Set<string>,
  k: number,
): number {
  if (relevantIds.size === 0 || k <= 0) return 0;
  const topK = recommendedIds.slice(0, k);
  const hits = topK.filter((id) => relevantIds.has(id)).length;
  return Number((hits / relevantIds.size).toFixed(4));
}

export function ndcgAtK(
  recommendedIds: string[],
  relevantIds: Set<string>,
  k: number,
): number {
  if (relevantIds.size === 0 || k <= 0) return 0;
  const topK = recommendedIds.slice(0, k);
  let dcg = 0;
  topK.forEach((id, idx) => {
    if (relevantIds.has(id)) {
      dcg += 1 / Math.log2(idx + 2);
    }
  });
  const idealHits = Math.min(k, relevantIds.size);
  let idcg = 0;
  for (let i = 0; i < idealHits; i++) {
    idcg += 1 / Math.log2(i + 2);
  }
  return idcg > 0 ? Number((dcg / idcg).toFixed(4)) : 0;
}

export function evaluateQueueQuality(
  res: UnifiedRecommendationResponse,
  opts: {
    expectedLanguage?: string | null;
    expectedMood?: string | null;
    seenSongIds?: Set<string>;
  } = {},
): {
  languageViolations: number;
  moodViolations: number;
  shortTrackViolations: number;
  artistDiversityRatio: number;
  noveltyRatio: number;
  avgBpmStep: number;
  avgEnergyStep: number;
} {
  const reqLang = opts.expectedLanguage?.toLowerCase() ?? null;
  const reqMood = opts.expectedMood?.toLowerCase() ?? null;
  const seen = opts.seenSongIds ?? new Set<string>();

  let languageViolations = 0;
  let moodViolations = 0;
  let shortTrackViolations = 0;
  let novelCount = 0;

  for (const r of res.ranked) {
    if (reqLang && reqLang !== "all" && r.track.song.language.toLowerCase() !== reqLang) {
      languageViolations += 1;
    }
    if (reqMood && reqMood !== "all" && !r.track.moodTags.includes(reqMood)) {
      moodViolations += 1;
    }
    if ((Number(r.track.song.duration_sec) || 0) < 60) {
      shortTrackViolations += 1;
    }
    if (!seen.has(r.track.song.song_id)) {
      novelCount += 1;
    }
  }

  return {
    languageViolations,
    moodViolations,
    shortTrackViolations,
    artistDiversityRatio: res.sequenceMetrics.artistDiversityRatio,
    noveltyRatio: res.ranked.length > 0 ? Number((novelCount / res.ranked.length).toFixed(4)) : 0,
    avgBpmStep: res.sequenceMetrics.avgBpmStep,
    avgEnergyStep: res.sequenceMetrics.avgEnergyStep,
  };
}
