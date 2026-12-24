/**
 * VYBE Unified Recommendation Engine v2 — Stage D AI DJ Sequence Optimizer
 * Orders the queue for smooth musical flow instead of naive descending score sort:
 * - Energy continuity
 * - BPM compatibility (including half-time / double-time tolerance)
 * - Mood & genre bridging
 * - Strict artist rotation (no back-to-back identical artists when alternatives exist)
 * - Subtle exploration slots (~25%) to keep discovery alive
 */

import { bpmSimilarity, genreSimilarity, moodSimilarity } from "@/lib/music/audio-profile";
import type { ScoredCandidate } from "./scoring";
import type { SequenceQualityMetrics } from "./types";

function splitArtists(rawArtist: string): string[] {
  return (rawArtist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1337;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pickWeightedTopK(
  items: { idx: number; score: number }[],
  k: number,
  rng: () => number,
): number {
  if (!items.length) return 0;
  items.sort((a, b) => b.score - a.score);
  const top = items.slice(0, Math.max(1, Math.min(k, items.length)));
  if (top.length === 1) return top[0].idx;
  const minS = top[top.length - 1].score;
  const weights = top.map((x) => Math.max(0.05, x.score - minS + 0.06));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].idx;
  }
  return top[0].idx;
}

export interface SequencedResult {
  items: { scored: ScoredCandidate; sequenceScore: number; isExploreSlot: boolean }[];
  metrics: SequenceQualityMetrics;
}

export function optimizeSequence(input: {
  scored: ScoredCandidate[];
  limit: number;
  artistMinGap?: number;
  regionalBoosts?: Record<string, number>;
  seed?: number;
  deterministic?: boolean;
}): SequencedResult {
  const { scored, limit, artistMinGap = 3, regionalBoosts = {}, seed = 1337, deterministic = false } = input;
  const rng = makeRng(seed);
  const pool = [...scored].sort((a, b) => b.totalScore - a.totalScore);
  const picked: { scored: ScoredCandidate; sequenceScore: number; isExploreSlot: boolean }[] = [];
  const usedArtistsWindow: string[][] = [];
  const artistCounts = new Map<string, number>();

  if (pool.length === 0) {
    return {
      items: [],
      metrics: {
        avgBpmStep: 0,
        avgEnergyStep: 0,
        uniqueArtists: 0,
        artistDiversityRatio: 0,
        exploreSlotCount: 0,
        moodFlow: [],
        genreFlow: [],
        languageFlow: [],
      },
    };
  }

  const take = (idx: number, seqScore: number, isExploreSlot: boolean) => {
    const [cand] = pool.splice(idx, 1);
    picked.push({ scored: cand, sequenceScore: Number(seqScore.toFixed(4)), isExploreSlot });
    const arts = splitArtists(cand.track.song.artist);
    usedArtistsWindow.push(arts);
    for (const a of arts) artistCounts.set(a, (artistCounts.get(a) ?? 0) + 1);
    return cand;
  };

  // Pick opening anchor (weighted top-5 when non-deterministic so refreshes feel fresh)
  if (deterministic) {
    take(0, pool[0].totalScore, false);
  } else {
    const anchorCands = pool.slice(0, Math.min(8, pool.length)).map((c, idx) => ({
      idx,
      score: c.totalScore,
    }));
    const aIdx = pickWeightedTopK(anchorCands, 5, rng);
    take(aIdx, pool[aIdx].totalScore, false);
  }

  const topRegional = Object.entries(regionalBoosts)
    .filter(([k, v]) => k !== "hindi" && k !== "english" && v >= 16)
    .map(([k]) => k);

  let bpmStepSum = 0;
  let energyStepSum = 0;
  let exploreSlotCount = 0;

  while (picked.length < limit && pool.length > 0) {
    const step = picked.length;
    const prev = picked[step - 1].scored.track;
    const prevArtists = usedArtistsWindow[usedArtistsWindow.length - 1] ?? [];
    const recentArtists = new Set(usedArtistsWindow.slice(-artistMinGap).flat());
    const recentLangs = picked.slice(-3).map((x) => x.scored.track.song.language.toLowerCase());
    const isExploreSlot = step >= 3 && step % 4 === 3;

    const candidates: { idx: number; score: number }[] = [];
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const t = cand.track;
      const arts = splitArtists(t.song.artist);

      const eDiff = Math.abs(prev.energy - t.energy);
      const bSim = bpmSimilarity(prev.bpm, t.bpm);
      const mSim = moodSimilarity(prev.moodCluster, t.moodCluster);
      const gSim = genreSimilarity(prev.genreCluster, t.genreCluster);
      const sharedMoodTag = prev.moodTags.some((m) => t.moodTags.includes(m));

      const smoothBonus =
        Math.max(0, 1 - eDiff / 0.55) * 0.12 +
        bSim * 0.09 +
        mSim * (isExploreSlot ? 0.06 : 0.09) +
        gSim * 0.05 +
        (sharedMoodTag ? 0.04 : 0);

      // Whiplash guard against abrupt energy jumps
      const whiplashPen = eDiff > 0.3 ? (eDiff - 0.3) * 0.45 : 0;

      // Strong artist rotation
      const backToBack = arts.some((a) => prevArtists.includes(a));
      const inGap = arts.some((a) => recentArtists.has(a));
      const repeats = Math.max(0, ...arts.map((a) => artistCounts.get(a) ?? 0));
      const artistPen = (backToBack ? 0.55 : 0) + (inGap ? 0.18 : 0) + repeats * 0.08;

      // Subtle regional cadence (never overrides explicit filters because Stage B already enforced them)
      const regionalCadence =
        topRegional.length > 0 &&
        topRegional.includes(t.song.language.toLowerCase()) &&
        !recentLangs.some((l) => topRegional.includes(l))
          ? 0.06
          : 0;

      const exploreBonus = isExploreSlot ? cand.components.discoveryFreshness * 0.12 : 0;
      const jitter = deterministic ? 0 : rng() * 0.03;

      const seqScore = cand.totalScore + smoothBonus + regionalCadence + exploreBonus - whiplashPen - artistPen + jitter;
      candidates.push({ idx: i, score: seqScore });
    }

    const chosenIdx = deterministic
      ? candidates.sort((a, b) => b.score - a.score)[0].idx
      : pickWeightedTopK(candidates, isExploreSlot ? 5 : 3, rng);
    const chosenScore = candidates.find((c) => c.idx === chosenIdx)?.score ?? pool[chosenIdx].totalScore;
    const chosen = take(chosenIdx, chosenScore, isExploreSlot);
    if (isExploreSlot) exploreSlotCount += 1;
    bpmStepSum += Math.abs(chosen.track.bpm - prev.bpm);
    energyStepSum += Math.abs(chosen.track.energy - prev.energy);
  }

  const transitions = Math.max(1, picked.length - 1);
  const allArtists = new Set(picked.map((p) => splitArtists(p.scored.track.song.artist)[0] ?? p.scored.track.song.artist));
  const moodFlow: string[] = [];
  const genreFlow: string[] = [];
  const languageFlow: string[] = [];
  for (const p of picked) {
    if (moodFlow[moodFlow.length - 1] !== p.scored.track.moodCluster) moodFlow.push(p.scored.track.moodCluster);
    if (genreFlow[genreFlow.length - 1] !== p.scored.track.genreCluster) genreFlow.push(p.scored.track.genreCluster);
    if (languageFlow[languageFlow.length - 1] !== p.scored.track.song.language) languageFlow.push(p.scored.track.song.language);
  }

  return {
    items: picked,
    metrics: {
      avgBpmStep: Number((bpmStepSum / transitions).toFixed(1)),
      avgEnergyStep: Number((energyStepSum / transitions).toFixed(3)),
      uniqueArtists: allArtists.size,
      artistDiversityRatio: Number((allArtists.size / Math.max(1, picked.length)).toFixed(2)),
      exploreSlotCount,
      moodFlow,
      genreFlow,
      languageFlow,
    },
  };
}
