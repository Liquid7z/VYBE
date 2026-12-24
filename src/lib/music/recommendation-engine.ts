/**
 * Backwards-compatible barrel for the consolidated VYBE Unified Recommendation Engine v2.
 * All production routes (/api/discover, /api/autoplay, /api/events) and tests share
 * the single modular implementation inside `./recommendation/*`.
 */

export {
  DEFAULT_RANKING_WEIGHTS,
  DEFAULT_SUPPRESSION_CONFIG,
  RECOMMENDATION_MODEL_VERSION,
  type AdaptiveSuppressionConfig,
  type CanonicalEventType,
  type CanonicalMusicEvent,
  type EligibleTrack,
  type EntryPoint,
  type HardFilterDiagnostics,
  type PlaybackSource,
  type RankedTrackResult,
  type RankingWeights,
  type RecommendationExplanation,
  type ScoreComponents,
  type ScorePenalties,
  type SequenceQualityMetrics,
  type SessionMoodEstimate,
  type SkipSeverity,
  type TimeWindow,
  type TrackBehaviorStats,
  type UnifiedRecommendationRequest,
  type UnifiedRecommendationResponse,
  type UserMusicProfile,
  type UserTasteDimensions,
} from "./recommendation/types";

export {
  buildIdempotencyKey,
  classifySkipSeverity,
  computeCompletionPct as computeCompletion,
  deduplicateCanonicalEvents,
  normalizeEventType,
  normalizePlaybackSource,
  timeDecayFactor,
  toCanonicalEvent,
} from "./recommendation/events";

export {
  estimateSessionMoodV2 as estimateSessionMood,
  resolveContextMode,
  resolveTimeWindow,
} from "./recommendation/context";

export { buildUserMusicProfile } from "./recommendation/profile";
export { buildEligibleTrack, matchesStrictMood, retrieveAndFilterTracks } from "./recommendation/filters";
export { scoreCandidates } from "./recommendation/scoring";
export { optimizeSequence } from "./recommendation/sequence";
export { buildExplanation, buildTrackBadge } from "./recommendation/explanations";
export { evaluateQueueQuality, ndcgAtK, recallAtK } from "./recommendation/evaluation";
export { runUnifiedRecommendationService } from "./recommendation/service";
