/**
 * VYBE Unified Recommendation Engine v2 — Authoritative Orchestrator Service
 * Pure & deterministic core pipeline shared by /api/discover, /api/autoplay, and evaluation tests.
 * Zero next/headers imports so it executes cleanly in any runtime.
 */

import { buildExplanation } from "./explanations";
import { estimateSessionMoodV2, resolveContextMode } from "./context";
import { retrieveAndFilterTracks } from "./filters";
import { scoreCandidates } from "./scoring";
import { optimizeSequence } from "./sequence";
import {
  DEFAULT_RANKING_WEIGHTS,
  DEFAULT_SUPPRESSION_CONFIG,
  RECOMMENDATION_MODEL_VERSION,
  type RankedTrackResult,
  type UnifiedRecommendationRequest,
  type UnifiedRecommendationResponse,
} from "./types";

export function runUnifiedRecommendationService(
  req: UnifiedRecommendationRequest,
): UnifiedRecommendationResponse {
  const limit = Math.max(1, Math.min(40, Number(req.limit) || 18));
  const nowMs = req.nowMs ?? Date.now();
  const timeWindow = req.timeWindow ?? "evening";
  const cfg = { ...DEFAULT_SUPPRESSION_CONFIG, ...req.config };
  const weights = req.weights ?? DEFAULT_RANKING_WEIGHTS;
  const storedMetadata = req.storedMetadata ?? {};

  const reqLang = (req.explicitLanguage ?? "").trim().toLowerCase();
  const hasLangFilter = Boolean(reqLang && reqLang !== "all");
  const reqMood = (req.explicitMood ?? "").trim().toLowerCase();
  const hasMoodFilter = Boolean(reqMood && reqMood !== "all");
  const explicitContext =
    req.context === "riders" || req.context === "room" || req.context === "party"
      ? req.context
      : null;
  const effectiveContext = resolveContextMode(req.context);

  const songsById = new Map(req.catalogue.map((s) => [s.song_id, s]));
  const sessionMood = estimateSessionMoodV2({
    explicitMood: hasMoodFilter ? reqMood : null,
    songsById,
    profile: req.profile,
    timeWindow,
    rotationPreferredMoods: req.rotationPreferredMoods,
  });

  // Stages A & B — Retrieve + Hard Filter strictly BEFORE scoring
  const filterRes = retrieveAndFilterTracks({
    catalogue: req.catalogue,
    storedMetadata,
    profile: req.profile,
    explicitLanguage: hasLangFilter ? reqLang : null,
    explicitMood: hasMoodFilter ? reqMood : null,
    explicitContext,
    effectiveContext,
    vibeQuery: req.vibeQuery ?? null,
    excludeIds: req.excludeIds,
    unavailableSongIds: req.unavailableSongIds,
    trendingSongIds: req.trendingSongIds,
    nostalgicSongIds: req.nostalgicSongIds,
    nowMs,
    config: cfg,
  });

  let candidates = filterRes.eligible;

  // Healthy long-term rediscovery: if unplayed pool ran dry ONLY due to cooldowns,
  // recycle the oldest non-suppressed matching tracks while STILL honoring strict language/mood!
  if (candidates.length === 0 && filterRes.rediscoveryPool.length > 0 && req.entryPoint === "discover") {
    candidates = filterRes.rediscoveryPool.slice(0, Math.max(limit * 2, 16));
  }

  if (candidates.length === 0) {
    const scope = [
      hasLangFilter ? reqLang : null,
      hasMoodFilter ? reqMood : null,
      explicitContext ? explicitContext : null,
    ]
      .filter(Boolean)
      .join(" + ");
    return {
      modelVersion: RECOMMENDATION_MODEL_VERSION,
      entryPoint: req.entryPoint,
      ranked: [],
      cues: [],
      sessionMood,
      effectiveContext,
      filterDiagnostics: filterRes.diagnostics,
      sequenceMetrics: {
        avgBpmStep: 0,
        avgEnergyStep: 0,
        uniqueArtists: 0,
        artistDiversityRatio: 0,
        exploreSlotCount: 0,
        moodFlow: [],
        genreFlow: [],
        languageFlow: [],
      },
      emptyCatalogueReason: scope
        ? `No approved playable tracks match ${scope}. Filters remain locked (never silently switching).`
        : "No approved playable tracks are currently eligible.",
      coverageSignal: {
        language: hasLangFilter ? reqLang : null,
        mood: hasMoodFilter ? reqMood : null,
        matchingBeforeCooldown: filterRes.matchingBeforeCooldown,
        eligibleAfterCooldown: 0,
        needsAdminExpansion: filterRes.matchingBeforeCooldown < 12,
      },
    };
  }

  // Stage C — Normalized Personalized Scoring
  const scored = scoreCandidates({
    candidates,
    profile: req.profile,
    sessionMood,
    effectiveContext,
    entryPoint: req.entryPoint,
    seedSong: req.seedSong ?? null,
    coOccurrenceMap: req.coOccurrenceMap,
    globalPlayCounts: req.globalPlayCounts,
    globalSkipRates: req.globalSkipRates,
    regionalBoosts: req.regionalBoosts,
    rotationPreferredMoods: req.rotationPreferredMoods,
    timeWindow,
    explicitMood: hasMoodFilter ? reqMood : null,
    weights,
    nowMs,
  });

  // Stage D — Sequence-Aware AI DJ Optimization
  const seed = ((req.refreshSeed ?? 0) ^ (req.dailySeed ?? 0)) >>> 0;
  const sequenced = optimizeSequence({
    scored,
    limit,
    artistMinGap: cfg.artistMinGap,
    regionalBoosts: req.regionalBoosts,
    seed: seed || 1337,
    deterministic: req.refreshSeed === undefined,
  });

  const ranked: RankedTrackResult[] = sequenced.items.map(({ scored: sc, sequenceScore, isExploreSlot }) => {
    const explanation = buildExplanation({
      track: sc.track,
      entryPoint: req.entryPoint,
      seedTitle: req.seedSong?.title ?? null,
      explicitMood: hasMoodFilter ? reqMood : null,
      explicitLanguage: hasLangFilter ? reqLang : null,
      isLiked: sc.isLiked,
      replays: sc.replays,
      isExploreSlot,
      components: sc.components,
      penalties: sc.penalties,
    });

    const song = sc.track.song;
    const dur = Math.max(60, Number(song.duration_sec) || 210);
    const hasHook =
      (Number(song.entry_sec) || 0) > 0 &&
      Number(song.exit_sec) > Number(song.entry_sec) + 20;
    const fallbackEntry = Math.round(Math.max(10, Math.min(dur * 0.34, dur * 0.2)));
    const fallbackExit = Math.min(dur - 10, fallbackEntry + 68);

    return {
      track: sc.track,
      cue: {
        ...song,
        entry_sec: hasHook ? Number(song.entry_sec) : fallbackEntry,
        exit_sec: hasHook ? Number(song.exit_sec) : fallbackExit,
        play_full: false,
        dj_note: explanation.badge,
        recommendation_reason: explanation.headline,
        model_version: RECOMMENDATION_MODEL_VERSION,
        audio_profile: {
          bpm: sc.track.bpm,
          energy: sc.track.energy,
          danceability: sc.track.danceability,
          valence: sc.track.valence,
          mood: sc.track.moodCluster,
          genre: sc.track.genreCluster,
          popularity: sc.track.popularity,
          official_channel: sc.track.officialChannel,
          source: sc.track.featureSource,
        },
      },
      rawScore: sc.rawScore,
      penaltyTotal: sc.penaltyTotal,
      totalScore: sc.totalScore,
      sequenceScore,
      components: sc.components,
      penalties: sc.penalties,
      explanation,
    };
  });

  return {
    modelVersion: RECOMMENDATION_MODEL_VERSION,
    entryPoint: req.entryPoint,
    ranked,
    cues: ranked.map((r) => r.cue),
    sessionMood,
    effectiveContext,
    filterDiagnostics: filterRes.diagnostics,
    sequenceMetrics: sequenced.metrics,
    emptyCatalogueReason: null,
    coverageSignal: {
      language: hasLangFilter ? reqLang : null,
      mood: hasMoodFilter ? reqMood : null,
      matchingBeforeCooldown: filterRes.matchingBeforeCooldown,
      eligibleAfterCooldown: filterRes.eligible.length,
      needsAdminExpansion: filterRes.matchingBeforeCooldown < 12,
    },
  };
}
