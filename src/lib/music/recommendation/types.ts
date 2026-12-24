/**
 * VYBE Unified Recommendation Engine v2 — Canonical Types & Config
 * Single source of truth shared by /api/discover, /api/autoplay, /api/events,
 * Admin diagnostics, and automated evaluation tests.
 */

import type { SongCue } from "@/lib/domain/types";
import type {
  GenreCluster,
  ListeningContext,
  MoodCluster,
  StoredTrackMetadata,
} from "@/lib/music/audio-profile";

export const RECOMMENDATION_MODEL_VERSION = "vybe-rec-v2.0.0";

export type CanonicalEventType =
  | "song_impression"
  | "song_started"
  | "song_progress"
  | "song_completed"
  | "song_skipped"
  | "song_liked"
  | "song_unliked"
  | "song_replayed"
  | "song_saved"
  | "song_shared"
  | "playlist_added"
  | "playlist_removed"
  | "search_play_next"
  | "mood_selected"
  | "language_selected"
  | "not_interested"
  | "source_unavailable";

export type PlaybackSource =
  | "discover"
  | "autoplay"
  | "playlist"
  | "search"
  | "play_next"
  | "ai_party"
  | "liked"
  | "set"
  | "unknown";

export type TimeWindow = "morning" | "afternoon" | "evening" | "night";

export type EntryPoint = "discover" | "autoplay" | "playlist_continuation";

export type SkipSeverity =
  | "accidental"
  | "early"
  | "mid"
  | "near_end"
  | "none";

export interface CanonicalMusicEvent {
  event_id: string;
  idempotency_key: string;
  user_id: string | null; // Server-verified auth UID (NEVER client-supplied)
  session_id: string;
  song_id: string | null;
  type: CanonicalEventType;
  occurred_at: string; // ISO-8601
  listened_sec: number | null;
  duration_sec: number | null;
  completion_pct: number | null; // 0..1
  skip_position_sec: number | null;
  playback_source: PlaybackSource;
  mood_context: string | null;
  language_context: string | null;
  title?: string | null;
  artist?: string | null;
  video_id?: string | null;
}

export interface EligibleTrack {
  song: SongCue;
  bpm: number;
  energy: number; // 0..1 normalized
  danceability: number; // 0..1
  valence: number; // 0..1
  moodCluster: MoodCluster;
  genreCluster: GenreCluster;
  moodTags: string[]; // normalized lowercase tags without "mood:" prefix
  popularity: number; // 0..100
  chartRank: number | null;
  officialChannel: string | null;
  officialVerified: boolean;
  approvalStatus: string;
  featureSource: "spotify" | "youtube" | "deezer" | "apple" | "inferred";
  metadataConfidence: number; // 0..1
  releaseYear: number | null;
  isTrending: boolean;
  isNostalgic: boolean;
  isAltVersion: boolean;
  altVersionNote: string | null;
}

export interface UserTasteDimensions {
  artistAffinity: Map<string, number>;
  genreAffinity: Map<string, number>;
  moodAffinity: Map<string, number>;
  languageAffinity: Map<string, number>;
  eraAffinity: Map<string, number>;
  energyPreference: number | null; // 0..1 weighted average (null on cold start)
  bpmPreference: number | null; // weighted average (null on cold start)
  discoveryVsFamiliarity: number; // 0 (familiarity) .. 1 (discovery), 0.5 default
  timeWindowMoods: Record<TimeWindow, Map<string, number>>;
  timeWindowLanguages: Record<TimeWindow, Map<string, number>>;
}

export interface TrackBehaviorStats {
  plays: number;
  completions: number;
  replays: number;
  impressions: number;
  totalSkips: number;
  accidentalSkips: number;
  earlySkips: number;
  midSkips: number;
  nearEndSkips: number;
  recentSkips7d: number;
  recentAppearances7d: number;
  lastPlayedAt: number | null;
  lastSkippedAt: number | null;
  lastImpressionAt: number | null;
  avgCompletion: number | null;
  totalListenedSec: number;
}

export interface UserMusicProfile {
  ownerKey: string; // "user:<uid>" or "session:<sid>"
  isAuthenticated: boolean;
  isColdStart: boolean;
  eventCount: number;
  longTerm: UserTasteDimensions;
  shortTermSession: UserTasteDimensions;
  trackStats: Map<string, TrackBehaviorStats>;
  artistRecentSkips: Map<string, number>;
  artistRecentPlays24h: Map<string, number>;
  likedSongIds: Set<string>;
  savedSongIds: Set<string>;
  playlistSongIds: Set<string>;
  notInterestedSongIds: Set<string>;
  searchedSongIds: Set<string>;
  recentSessionSongIds: string[];
  suppressedSongIds: Set<string>; // Adaptive temporary suppression (NOT permanent bans)
  summary: {
    topArtists: string[];
    topGenres: string[];
    topMoods: string[];
    topLanguages: string[];
    likedCount: number;
    completionRate: number;
    earlySkipRate: number;
    replayCount: number;
    totalListenMinutes: number;
    suppressedCount: number;
    discoveryPreference: number;
    analyzedEvents: number;
    isColdStart: boolean;
  };
}

export interface RankingWeights {
  longTermTaste: number; // 0.22
  sessionPreference: number; // 0.18
  artistGenreAffinity: number; // 0.14
  completionReplay: number; // 0.12
  explicitFeedback: number; // 0.12
  discoveryFreshness: number; // 0.09
  energyBpmEraFit: number; // 0.05
  timeOfDayPreference: number; // 0.04
  regionalTrend: number; // 0.04
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  longTermTaste: 0.22,
  sessionPreference: 0.18,
  artistGenreAffinity: 0.14,
  completionReplay: 0.12,
  explicitFeedback: 0.12,
  discoveryFreshness: 0.09,
  energyBpmEraFit: 0.05,
  timeOfDayPreference: 0.04,
  regionalTrend: 0.04,
};

export interface AdaptiveSuppressionConfig {
  minDurationSec: number; // 60s hard floor
  accidentalSkipSec: number; // <= 2s -> negligible signal
  earlySkipSec: number; // <= 15s or <= 15% -> strong negative signal
  nearEndCompletionPct: number; // >= 0.80 -> weak negative signal
  trackCooldownHours: number; // Base cooldown after a play (re-eligible after window)
  likedCooldownHours: number; // Shorter cooldown for liked songs so favorites return naturally
  skipCooldownHours: number; // Temporary cooldown after a single early skip (not permanent!)
  repeatedSkipCooldownHours: number; // Stronger temporary suppression after 2+ early skips
  weeklyDislikedCap: number; // Max appearances per week for repeatedly early-skipped tracks
  longTermHalfLifeDays: number; // 21-day decay for long-term profile
  shortTermHalfLifeHours: number; // 4-hour decay for session direction
  artistMinGap: number; // Avoid repeating same artist inside this track window
}

export const DEFAULT_SUPPRESSION_CONFIG: AdaptiveSuppressionConfig = {
  minDurationSec: 60,
  accidentalSkipSec: 2,
  earlySkipSec: 15,
  nearEndCompletionPct: 0.8,
  trackCooldownHours: 18,
  likedCooldownHours: 8,
  skipCooldownHours: 24,
  repeatedSkipCooldownHours: 96,
  weeklyDislikedCap: 6,
  longTermHalfLifeDays: 21,
  shortTermHalfLifeHours: 4,
  artistMinGap: 3,
};

export interface ScoreComponents {
  longTermTaste: number;
  sessionPreference: number;
  artistGenreAffinity: number;
  completionReplay: number;
  explicitFeedback: number;
  discoveryFreshness: number;
  energyBpmEraFit: number;
  timeOfDayPreference: number;
  regionalTrend: number;
}

export interface ScorePenalties {
  earlySkip: number;
  repeatedSkip: number;
  midSkip: number;
  nearEndSkip: number;
  ignoredExposure: number;
  recentCooldown: number;
  notInterested: number;
  artistFatigue: number;
}

export interface RecommendationExplanation {
  headline: string; // Concise user-facing reason
  badge: string; // Real music type / official label / BPM badge
  signals: string[]; // Explainable internal signals for Admin diagnostics
  isExploreSlot: boolean;
}

export interface RankedTrackResult {
  track: EligibleTrack;
  cue: SongCue & {
    dj_note: string;
    recommendation_reason: string;
    model_version: string;
    audio_profile: {
      bpm: number;
      energy: number;
      danceability: number;
      valence: number;
      mood: MoodCluster;
      genre: GenreCluster;
      popularity: number;
      official_channel?: string | null;
      source: string;
    };
  };
  rawScore: number;
  penaltyTotal: number;
  totalScore: number;
  sequenceScore: number;
  components: ScoreComponents;
  penalties: ScorePenalties;
  explanation: RecommendationExplanation;
}

export interface SessionMoodEstimate {
  mood: string;
  confidence: number; // 0..1 uncalibrated heuristic estimate
  calibrated: false; // Explicitly marks estimate as uncalibrated until offline/online calibration
  source: "explicit_user" | "session_behavior" | "time_learned" | "default";
  evidenceCount: number;
  sufficientEvidence: boolean;
}

export interface HardFilterDiagnostics {
  totalInput: number;
  eligibleCount: number;
  blockedUnapproved: number;
  blockedUnofficial: number;
  blockedShort: number;
  blockedDuplicate: number;
  blockedLanguageMismatch: number;
  blockedMoodMismatch: number;
  blockedContextMismatch: number;
  blockedUnavailable: number;
  blockedCooldown: number;
  blockedExcluded: number;
  blockedSuppressed: number;
}

export interface SequenceQualityMetrics {
  avgBpmStep: number;
  avgEnergyStep: number;
  uniqueArtists: number;
  artistDiversityRatio: number;
  exploreSlotCount: number;
  moodFlow: string[];
  genreFlow: string[];
  languageFlow: string[];
}

export interface UnifiedRecommendationRequest {
  entryPoint: EntryPoint;
  catalogue: SongCue[];
  storedMetadata?: Record<string, StoredTrackMetadata>;
  profile: UserMusicProfile;
  seedSong?: SongCue | null;
  coOccurrenceMap?: Map<string, Map<string, number>>;
  globalPlayCounts?: Map<string, number>;
  globalSkipRates?: Map<string, number>;
  unavailableSongIds?: Set<string>;
  trendingSongIds?: Set<string>;
  nostalgicSongIds?: Set<string>;
  explicitLanguage?: string | null;
  explicitMood?: string | null;
  context?: ListeningContext;
  vibeQuery?: string | null;
  excludeIds?: Set<string>;
  timeWindow?: TimeWindow;
  rotationPreferredMoods?: string[];
  regionalBoosts?: Record<string, number>;
  limit?: number;
  nowMs?: number;
  refreshSeed?: number;
  dailySeed?: number;
  weights?: RankingWeights;
  config?: Partial<AdaptiveSuppressionConfig>;
}

export interface UnifiedRecommendationResponse {
  modelVersion: string;
  entryPoint: EntryPoint;
  ranked: RankedTrackResult[];
  cues: RankedTrackResult["cue"][];
  sessionMood: SessionMoodEstimate;
  effectiveContext: Exclude<ListeningContext, "auto">;
  filterDiagnostics: HardFilterDiagnostics;
  sequenceMetrics: SequenceQualityMetrics;
  emptyCatalogueReason: string | null;
  coverageSignal: {
    language: string | null;
    mood: string | null;
    matchingBeforeCooldown: number;
    eligibleAfterCooldown: number;
    needsAdminExpansion: boolean;
  };
}
