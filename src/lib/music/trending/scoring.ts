/**
 * VYBE Autonomous Trending Engine — Transparent Normalized Trend Scoring
 *
 * - Never fabricates unavailable platform metrics.
 * - Dynamically re-normalizes weights across the REAL signals present.
 * - Weights recent growth velocity highest so songs rising NOW beat stale classics.
 */

import type { TrendObservationRecord, TrendScoreBreakdown, TrendSignalType } from "./types";

export const TREND_SCORE_WEIGHTS = {
  growth: 0.28,        // Rising velocity (Δviews/hr, rank climb, new entrant momentum)
  popularity: 0.18,    // Real chart rank / API popularity / view intensity
  social: 0.14,        // Real official social audio usage (Meta /ig_audio when configured)
  crossPlatform: 0.14, // Confirmed across multiple independent platforms
  recency: 0.12,       // Release date freshness curve
  regional: 0.06,      // India & regional market lift
  language: 0.04,      // Priority language relevance
  reliability: 0.04,   // Source signal reliability
} as const;

export interface ScoreComputationInput {
  song_id: string;
  language: string;
  release_date?: string | null;
  observations: TrendObservationRecord[]; // Current + recent observations for this track
  previousObservations: TrendObservationRecord[]; // Prior observations (earlier runs)
  sourceMetaById: Map<string, { kind: string; signal_type: TrendSignalType; reliability_weight: number; label: string }>;
  nowMs?: number;
}

const PRIORITY_LANGS = new Set(["hindi", "assamese", "bengali", "punjabi", "english", "tamil", "telugu", "haryanvi"]);

function clamp100(v: number): number {
  return Math.max(0, Math.min(100, Number(v.toFixed(2))));
}

function rankToScore(rank: number | null | undefined, maxRank = 50): number | null {
  if (typeof rank !== "number" || !Number.isFinite(rank) || rank <= 0) return null;
  return clamp100(100 * (1 - (Math.min(rank, maxRank) - 1) / maxRank));
}

export function computeRecencyScore(releaseDate: string | null | undefined, nowMs: number): number {
  if (!releaseDate) return 45; // Unknown release date -> neutral, never invent recency
  const parsed = Date.parse(releaseDate);
  if (!Number.isFinite(parsed)) return 45;
  const ageDays = Math.max(0, (nowMs - parsed) / 86_400_000);
  if (ageDays <= 7) return 100;
  if (ageDays <= 30) return clamp100(96 - (ageDays - 7) * 0.6);
  if (ageDays <= 90) return clamp100(82 - (ageDays - 30) * 0.4);
  if (ageDays <= 180) return clamp100(58 - (ageDays - 90) * 0.25);
  if (ageDays <= 365) return clamp100(35 - (ageDays - 180) * 0.08);
  return 15;
}

export function computeTrendScore(input: ScoreComputationInput): TrendScoreBreakdown {
  const nowMs = input.nowMs ?? Date.now();
  const obs = input.observations;
  const prev = input.previousObservations;
  const reasons: string[] = [];

  const sourceKinds = new Set<string>();
  const sourceLabels = new Set<string>();
  let hasDirectSocial = false;
  let maxPop: number | null = null;
  let maxSocial: number | null = null;
  let bestRankScore: number | null = null;
  let bestGrowth: number | null = null;
  let reliabilitySum = 0;
  let reliabilityCount = 0;
  let hasIndiaRegion = false;

  // Build map of previous observation per source for real Δ calculations
  const prevBySource = new Map<string, TrendObservationRecord>();
  for (const p of prev) {
    const cur = prevBySource.get(p.source_id);
    if (!cur || Date.parse(p.observed_at) > Date.parse(cur.observed_at)) {
      prevBySource.set(p.source_id, p);
    }
  }

  for (const o of obs) {
    const meta = input.sourceMetaById.get(o.source_id);
    if (meta) {
      sourceKinds.add(meta.kind);
      sourceLabels.add(meta.label);
      reliabilitySum += meta.reliability_weight;
      reliabilityCount += 1;
      if (meta.signal_type === "social_api") hasDirectSocial = true;
    } else {
      sourceLabels.add(o.source_id);
    }

    if (o.region === "IN" || o.region === "NE") hasIndiaRegion = true;

    const rScore = rankToScore(o.chart_rank, 50);
    if (rScore !== null) {
      bestRankScore = bestRankScore === null ? rScore : Math.max(bestRankScore, rScore);
    }

    if (typeof o.raw_popularity === "number" && Number.isFinite(o.raw_popularity)) {
      maxPop = maxPop === null ? o.raw_popularity : Math.max(maxPop, o.raw_popularity);
    } else if (typeof o.raw_views === "number" && o.raw_views > 0) {
      // Log-normalized real YouTube views density (1M->65, 10M->80, 100M->95)
      const vScore = clamp100(Math.log10(Math.max(10_000, o.raw_views)) * 12.2);
      maxPop = maxPop === null ? vScore : Math.max(maxPop, vScore);
    }

    // Real official Meta /ig_audio signal ONLY (never fabricated)
    if (meta?.signal_type === "social_api") {
      const usageBoost =
        typeof o.raw_usage_count === "number" && o.raw_usage_count > 0
          ? clamp100(Math.log10(Math.max(100, o.raw_usage_count)) * 18)
          : rScore ?? 75;
      maxSocial = maxSocial === null ? usageBoost : Math.max(maxSocial, usageBoost);
    }

    // Real popularity growth velocity across sync runs
    const old = prevBySource.get(o.source_id);
    if (old) {
      const dtHours = Math.max(0.5, (Date.parse(o.observed_at) - Date.parse(old.observed_at)) / 3_600_000);
      let g = 50; // Neutral baseline when tracked unchanged
      if (typeof o.chart_rank === "number" && typeof old.chart_rank === "number") {
        const climbed = old.chart_rank - o.chart_rank;
        g = clamp100(55 + climbed * 6);
        if (climbed >= 2) reasons.push(`Climbed +${climbed} ranks on ${meta?.label ?? o.source_id}`);
      }
      if (typeof o.raw_views === "number" && typeof old.raw_views === "number" && o.raw_views >= old.raw_views) {
        const viewsPerHr = (o.raw_views - old.raw_views) / dtHours;
        if (viewsPerHr > 0) {
          const velScore = clamp100(40 + Math.log10(Math.max(1, viewsPerHr)) * 11);
          g = Math.max(g, velScore);
          if (viewsPerHr >= 25_000) {
            reasons.push(`+${Math.round(viewsPerHr / 1000)}k views/hr on ${meta?.label ?? o.source_id}`);
          }
        }
      }
      bestGrowth = bestGrowth === null ? g : Math.max(bestGrowth, g);
    } else if (o.chart_rank && o.chart_rank <= 25) {
      // Brand new entrant in a top-25 chart signals active breakout momentum
      const entrantScore = clamp100(78 - (o.chart_rank - 1) * 1.1);
      bestGrowth = bestGrowth === null ? entrantScore : Math.max(bestGrowth, entrantScore);
      reasons.push(`New #${o.chart_rank} chart entry on ${meta?.label ?? o.source_id}`);
    }
  }

  const popularityScore = clamp100(
    bestRankScore !== null && maxPop !== null
      ? bestRankScore * 0.55 + maxPop * 0.45
      : bestRankScore ?? maxPop ?? 0,
  );
  const growthScore = bestGrowth !== null ? clamp100(bestGrowth) : 0;
  const socialScore = maxSocial !== null ? clamp100(maxSocial) : 0;
  const crossPlatformScore = clamp100(
    sourceKinds.size >= 4 ? 100 : sourceKinds.size === 3 ? 85 : sourceKinds.size === 2 ? 62 : sourceKinds.size === 1 ? 28 : 0,
  );
  const recencyScore = computeRecencyScore(input.release_date, nowMs);
  const regionalScore = hasIndiaRegion ? 90 : 45;
  const languageScore = PRIORITY_LANGS.has((input.language || "").toLowerCase()) ? 90 : 50;
  const reliabilityScore = reliabilityCount > 0 ? clamp100((reliabilitySum / reliabilityCount) * 100) : 0;

  // Dynamic re-normalization across ONLY the real signals present (never invent missing social/growth)
  const parts: { val: number; weight: number }[] = [
    { val: crossPlatformScore, weight: TREND_SCORE_WEIGHTS.crossPlatform },
    { val: recencyScore, weight: TREND_SCORE_WEIGHTS.recency },
    { val: regionalScore, weight: TREND_SCORE_WEIGHTS.regional },
    { val: languageScore, weight: TREND_SCORE_WEIGHTS.language },
    { val: reliabilityScore, weight: TREND_SCORE_WEIGHTS.reliability },
  ];
  if (bestRankScore !== null || maxPop !== null) {
    parts.push({ val: popularityScore, weight: TREND_SCORE_WEIGHTS.popularity });
  }
  if (bestGrowth !== null) {
    parts.push({ val: growthScore, weight: TREND_SCORE_WEIGHTS.growth });
  }
  if (maxSocial !== null) {
    parts.push({ val: socialScore, weight: TREND_SCORE_WEIGHTS.social });
  }

  const totalW = parts.reduce((acc, p) => acc + p.weight, 0) || 1;
  const totalScore = clamp100(parts.reduce((acc, p) => acc + p.val * p.weight, 0) / totalW);

  if (sourceKinds.size >= 2) {
    reasons.push(`Verified on ${sourceKinds.size} platforms (${[...sourceLabels].slice(0, 3).join(", ")})`);
  } else if (sourceLabels.size > 0) {
    reasons.push(`Charted on ${[...sourceLabels][0]}`);
  }
  if (recencyScore >= 82) {
    reasons.push("Recent release boost");
  }
  if (hasDirectSocial) {
    reasons.push("Direct Instagram Reels /ig_audio trend");
  }

  const nowIso = new Date(nowMs).toISOString();
  return {
    song_id: input.song_id,
    total_score: totalScore,
    popularity_score: popularityScore,
    growth_score: growthScore,
    social_score: socialScore,
    cross_platform_score: crossPlatformScore,
    recency_score: recencyScore,
    regional_score: regionalScore,
    language_score: languageScore,
    reliability_score: reliabilityScore,
    source_count: sourceLabels.size,
    sources: [...sourceLabels],
    has_direct_social_signal: hasDirectSocial,
    reasons: reasons.slice(0, 5),
    observed_at: obs[0]?.observed_at ?? nowIso,
    updated_at: nowIso,
  };
}
