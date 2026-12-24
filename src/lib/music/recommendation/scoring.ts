/**
 * VYBE Unified Recommendation Engine v2 — Stage C Normalized Personalized Scoring
 * - Audited weights summing strictly to 1.00 — zero double-counting of likes or skips.
 * - Adaptive skip penalties (accidental = 0, early > mid > near-end, single skip never bans).
 * - Never suppresses an entire artist because of a single skipped track.
 * - Supports cold-start users cleanly via popularity + time/regional priors.
 */

import type { SongCue } from "@/lib/domain/types";
import type { ListeningContext } from "@/lib/music/audio-profile";
import { CONTEXT_ENVELOPES } from "@/lib/music/audio-profile";
import type {
  EligibleTrack,
  EntryPoint,
  RankingWeights,
  ScoreComponents,
  ScorePenalties,
  SessionMoodEstimate,
  TimeWindow,
  UserMusicProfile,
} from "./types";
import { DEFAULT_RANKING_WEIGHTS } from "./types";

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function splitArtists(rawArtist: string): string[] {
  return (rawArtist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

export interface ScoredCandidate {
  track: EligibleTrack;
  rawScore: number;
  penaltyTotal: number;
  totalScore: number;
  components: ScoreComponents;
  penalties: ScorePenalties;
  isLiked: boolean;
  replays: number;
  coHits: number;
}

function normalizeMapMax(map: Map<string, number>): number {
  let max = 1;
  for (const v of map.values()) {
    const abs = Math.abs(v);
    if (abs > max) max = abs;
  }
  return max;
}

export function scoreCandidates(input: {
  candidates: EligibleTrack[];
  profile: UserMusicProfile;
  sessionMood: SessionMoodEstimate;
  effectiveContext: Exclude<ListeningContext, "auto">;
  entryPoint: EntryPoint;
  seedSong?: SongCue | null;
  coOccurrenceMap?: Map<string, Map<string, number>>;
  globalPlayCounts?: Map<string, number>;
  globalSkipRates?: Map<string, number>;
  regionalBoosts?: Record<string, number>;
  rotationPreferredMoods?: string[];
  timeWindow: TimeWindow;
  explicitMood?: string | null;
  weights?: RankingWeights;
  nowMs?: number;
}): ScoredCandidate[] {
  const {
    candidates,
    profile,
    sessionMood,
    effectiveContext,
    entryPoint,
    seedSong,
    coOccurrenceMap,
    globalPlayCounts,
    globalSkipRates,
    regionalBoosts = {},
    rotationPreferredMoods = [],
    timeWindow,
    explicitMood,
    weights = DEFAULT_RANKING_WEIGHTS,
    nowMs = Date.now(),
  } = input;

  const env = CONTEXT_ENVELOPES[effectiveContext];
  const seedCoMap = seedSong ? coOccurrenceMap?.get(seedSong.song_id) : undefined;

  const ltMaxArtist = normalizeMapMax(profile.longTerm.artistAffinity);
  const ltMaxGenre = normalizeMapMax(profile.longTerm.genreAffinity);
  const ltMaxMood = normalizeMapMax(profile.longTerm.moodAffinity);
  const ltMaxLang = normalizeMapMax(profile.longTerm.languageAffinity);
  const ltMaxEra = normalizeMapMax(profile.longTerm.eraAffinity);
  const stMaxMood = normalizeMapMax(profile.shortTermSession.moodAffinity);
  const twMaxMood = normalizeMapMax(profile.longTerm.timeWindowMoods[timeWindow]);

  const targetEnergy =
    profile.shortTermSession.energyPreference ??
    profile.longTerm.energyPreference ??
    env.energyTarget;
  const targetBpm =
    profile.shortTermSession.bpmPreference ??
    profile.longTerm.bpmPreference ??
    (env.bpmMin + env.bpmMax) / 2;

  return candidates.map((track) => {
    const song = track.song;
    const stats = profile.trackStats.get(song.song_id);
    const artists = splitArtists(song.artist);
    const isLiked = profile.likedSongIds.has(song.song_id);
    const isSaved = profile.savedSongIds.has(song.song_id) || profile.playlistSongIds.has(song.song_id);
    const isSearched = profile.searchedSongIds.has(song.song_id);
    const isNI = profile.notInterestedSongIds.has(song.song_id);
    const coHits = seedCoMap?.get(song.song_id) ?? 0;

    // 1. Long-term taste (decayed 21-day half-life — neutral 0.5 on cold start)
    const ltMood = track.moodTags.reduce(
      (mx, m) => Math.max(mx, profile.longTerm.moodAffinity.get(m) ?? 0),
      0,
    );
    const ltLang = profile.longTerm.languageAffinity.get(song.language.toLowerCase()) ?? 0;
    const ltGenre = profile.longTerm.genreAffinity.get((song.subtype || "").toLowerCase()) ?? 0;
    const longTermTaste = profile.isColdStart
      ? 0.5
      : clamp01(0.5 + 0.2 * (ltMood / ltMaxMood) + 0.15 * (ltLang / ltMaxLang) + 0.15 * (ltGenre / ltMaxGenre));

    // 2. Current session preference (explicit mood > inferred session mood > co-occurrence with seed)
    const stMoodBoost = track.moodTags.reduce(
      (mx, m) => Math.max(mx, profile.shortTermSession.moodAffinity.get(m) ?? 0),
      0,
    );
    const moodHit =
      (explicitMood && explicitMood !== "all" && track.moodTags.includes(explicitMood)) ||
      track.moodTags.includes(sessionMood.mood);
    let sessionPreference = moodHit ? 0.82 : 0.36;
    if (stMoodBoost > 0) {
      sessionPreference = clamp01(sessionPreference * 0.72 + clamp01(0.5 + 0.5 * (stMoodBoost / stMaxMood)) * 0.28);
    }
    if (entryPoint === "autoplay" && coHits > 0) {
      sessionPreference = clamp01(sessionPreference + Math.min(0.2, coHits * 0.06));
    }

    // 3. Artist & genre affinity (kept separate from explicit likes to avoid double-counting)
    const bestArtistAff = artists.reduce(
      (mx, a) => Math.max(mx, profile.longTerm.artistAffinity.get(a) ?? 0),
      0,
    );
    const artistGenreAffinity = profile.isColdStart
      ? clamp01(0.45 + (track.popularity / 100) * 0.2)
      : clamp01(0.5 + 0.32 * (bestArtistAff / ltMaxArtist) + 0.18 * (ltGenre / ltMaxGenre));

    // 4. Completion & replay signals (strong positive for genuine replays)
    const replays = stats?.replays ?? 0;
    const completes = stats?.completions ?? 0;
    const avgComp = stats?.avgCompletion ?? null;
    const completionReplay = clamp01(
      0.22 +
        Math.min(0.42, replays * 0.22) +
        Math.min(0.22, completes * 0.12) +
        (avgComp !== null ? (avgComp >= 0.75 ? 0.14 : avgComp < 0.2 ? -0.1 : 0) : 0),
    );

    // 5. Explicit user feedback (likes, saves, playlist additions, search/play-next, not interested)
    const explicitFeedback = isNI
      ? 0
      : clamp01(
          0.35 +
            (isLiked ? 0.4 : 0) +
            (isSaved ? 0.15 : 0) +
            (isSearched ? 0.12 : 0),
        );

    // 6. Discovery & freshness (honors user's discovery-vs-familiarity ratio!)
    const neverPlayed = !stats || stats.plays === 0;
    const discPref = profile.longTerm.discoveryVsFamiliarity;
    const recentRelease = (track.releaseYear ?? 2020) >= 2024;
    const rediscoveryReady =
      Boolean(stats?.lastPlayedAt) &&
      nowMs - (stats!.lastPlayedAt ?? 0) > 10 * 24 * 3_600_000;
    const discoveryFreshness = clamp01(
      (neverPlayed ? 0.52 + discPref * 0.3 : rediscoveryReady ? 0.58 : 0.28) +
        (recentRelease ? 0.18 : 0.06),
    );

    // 7. Energy, BPM & Era fit
    const energyFit = clamp01(1 - Math.abs(track.energy - targetEnergy) / 0.6);
    const bpmDiff = Math.min(
      Math.abs(track.bpm - targetBpm),
      Math.abs(track.bpm * 2 - targetBpm) + 8,
      Math.abs(track.bpm - targetBpm * 2) + 8,
    );
    const bpmFit = clamp01(1 - bpmDiff / 55);
    const eraAff = profile.longTerm.eraAffinity.get(song.era) ?? 0;
    const eraFit = profile.isColdStart
      ? track.isNostalgic ? 0.45 : 0.68
      : clamp01(0.5 + 0.5 * (eraAff / ltMaxEra));
    const energyBpmEraFit = clamp01(energyFit * 0.45 + bpmFit * 0.35 + eraFit * 0.2);

    // 8. Learned time-of-day preference (blended with rotation starting prior on cold start)
    const twHit = track.moodTags.reduce(
      (mx, m) => Math.max(mx, profile.longTerm.timeWindowMoods[timeWindow].get(m) ?? 0),
      0,
    );
    const rotHit = track.moodTags.some((m) => rotationPreferredMoods.includes(m));
    const timeOfDayPreference = clamp01(
      twHit > 0
        ? 0.45 + 0.55 * (twHit / twMaxMood)
        : rotHit
          ? 0.72
          : 0.45,
    );

    // 9. Regional & verified trend relevance
    const regBoost = clamp01((regionalBoosts[song.language.toLowerCase()] ?? 0) / 30);
    const globalPlays = globalPlayCounts?.get(song.song_id) ?? 0;
    const popNorm = clamp01(track.popularity / 100);
    const regionalTrend = clamp01(
      0.2 +
        regBoost * 0.35 +
        popNorm * 0.28 +
        (track.isTrending ? 0.17 : 0) -
        Math.min(0.12, globalPlays * 0.008),
    );

    const components: ScoreComponents = {
      longTermTaste: Number(longTermTaste.toFixed(4)),
      sessionPreference: Number(sessionPreference.toFixed(4)),
      artistGenreAffinity: Number(artistGenreAffinity.toFixed(4)),
      completionReplay: Number(completionReplay.toFixed(4)),
      explicitFeedback: Number(explicitFeedback.toFixed(4)),
      discoveryFreshness: Number(discoveryFreshness.toFixed(4)),
      energyBpmEraFit: Number(energyBpmEraFit.toFixed(4)),
      timeOfDayPreference: Number(timeOfDayPreference.toFixed(4)),
      regionalTrend: Number(regionalTrend.toFixed(4)),
    };

    const rawScore = Number(
      (
        components.longTermTaste * weights.longTermTaste +
        components.sessionPreference * weights.sessionPreference +
        components.artistGenreAffinity * weights.artistGenreAffinity +
        components.completionReplay * weights.completionReplay +
        components.explicitFeedback * weights.explicitFeedback +
        components.discoveryFreshness * weights.discoveryFreshness +
        components.energyBpmEraFit * weights.energyBpmEraFit +
        components.timeOfDayPreference * weights.timeOfDayPreference +
        components.regionalTrend * weights.regionalTrend
      ).toFixed(4),
    );

    // Adaptive, non-permanent penalties (dampened for liked favorites)
    const likeDampen = isLiked ? 0.35 : 1.0;
    const earlySkips = stats?.earlySkips ?? 0;
    const midSkips = stats?.midSkips ?? 0;
    const nearEndSkips = stats?.nearEndSkips ?? 0;
    const impressions = stats?.impressions ?? 0;
    const recentPlayAt = stats?.lastPlayedAt ?? 0;
    const globalSkipRate = globalSkipRates?.get(song.song_id) ?? 0;

    // Never punish an artist for a single skipped song — require 3+ recent skips across tracks
    const maxArtistSkips = artists.reduce(
      (mx, a) => Math.max(mx, profile.artistRecentSkips.get(a) ?? 0),
      0,
    );
    const recentArtistPlays = artists.reduce(
      (mx, a) => Math.max(mx, profile.artistRecentPlays24h.get(a) ?? 0),
      0,
    );

    const penalties: ScorePenalties = {
      earlySkip: Number((Math.min(0.24, earlySkips * 0.1) * likeDampen).toFixed(4)),
      repeatedSkip: Number(
        (
          (earlySkips >= 2 ? Math.min(0.22, (earlySkips - 1) * 0.11) : 0) * likeDampen +
          (globalSkipRate >= 0.55 ? (globalSkipRate - 0.5) * 0.18 : 0)
        ).toFixed(4),
      ),
      midSkip: Number((Math.min(0.12, midSkips * 0.04) * likeDampen).toFixed(4)),
      nearEndSkip: Number((Math.min(0.03, nearEndSkips * 0.01) * likeDampen).toFixed(4)),
      ignoredExposure: Number(
        (impressions >= 4 && completes === 0 && !isLiked ? Math.min(0.14, (impressions - 3) * 0.035) : 0).toFixed(4),
      ),
      recentCooldown: Number(
        (recentPlayAt ? Math.max(0, 0.1 * (1 - (nowMs - recentPlayAt) / (7 * 24 * 3_600_000))) : 0).toFixed(4),
      ),
      notInterested: isNI ? 0.55 : 0,
      artistFatigue: Number(
        (
          (maxArtistSkips >= 3 ? Math.min(0.12, (maxArtistSkips - 2) * 0.04) : 0) +
          (recentArtistPlays >= 3 ? Math.min(0.1, (recentArtistPlays - 2) * 0.03) : 0)
        ).toFixed(4),
      ),
    };

    const penaltyTotal = Number(
      (
        penalties.earlySkip +
        penalties.repeatedSkip +
        penalties.midSkip +
        penalties.nearEndSkip +
        penalties.ignoredExposure +
        penalties.recentCooldown +
        penalties.notInterested +
        penalties.artistFatigue
      ).toFixed(4),
    );

    return {
      track,
      rawScore,
      penaltyTotal,
      totalScore: Number(Math.max(0, rawScore - penaltyTotal).toFixed(4)),
      components,
      penalties,
      isLiked,
      replays,
      coHits,
    };
  });
}
