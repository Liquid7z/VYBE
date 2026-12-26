/**
 * VYBE Autonomous Trending Music Discovery & Playlist Engine — Canonical Types
 */

export type TrendSourceKind =
  | "instagram"
  | "youtube"
  | "spotify"
  | "apple_music"
  | "deezer"
  | "itunes"
  | "regional";

export type TrendSignalType =
  | "direct_trend"   // Official platform trending chart (e.g., YouTube mostPopular, Apple Catalog Charts)
  | "social_api"     // Official social audio API (e.g., Meta /ig_audio)
  | "indirect_chart" // Public proxy chart / RSS feed (e.g., Apple Marketing Tools Most Played RSS)
  | "metadata_only"; // Enrichment/verification source (e.g., Deezer ISRC/BPM)

export type SyncTier = "light" | "daily" | "weekly";

export type TrackVersionClass =
  | "original"
  | "remix"
  | "live"
  | "acoustic"
  | "sped_up"
  | "slowed"
  | "mashup"
  | "unofficial";

export interface TrendSourceDefinition {
  id: string;
  label: string;
  kind: TrendSourceKind;
  signal_type: TrendSignalType;
  region: string;
  enabled: boolean;
  excluded: boolean;
  sync_tier: SyncTier;
  reliability_weight: number; // 0..1
  requires_env: string[];
  configured: boolean;
  honest_note: string;
  last_status: "idle" | "ok" | "error" | "not_configured" | "skipped_excluded";
  last_error: string | null;
  last_synced_at: string | null;
  next_sync_at: string | null;
  total_discovered: number;
  total_imported: number;
}

export interface RawTrendCandidate {
  source_id: string;
  source_label: string;
  source_kind: TrendSourceKind;
  signal_type: TrendSignalType;
  reliability_weight: number;
  region: string;
  language_hint: string | null;
  tag_hint?: string | null; // Explicit mood/occasion tag when discovered by mood_occasion_youtube
  title: string;
  artist: string;
  external_id: string | null;
  external_url: string | null;
  youtube_id?: string | null;
  official_channel?: string | null;
  artwork_url?: string | null;
  preview_url?: string | null;
  isrc?: string | null;
  album?: string | null;
  release_date?: string | null;
  duration_sec?: number | null;
  chart_rank?: number | null;      // 1 = top
  raw_popularity?: number | null;  // 0..100 when genuinely supplied by API
  raw_views?: number | null;
  raw_likes?: number | null;
  raw_usage_count?: number | null; // Official social audio usage count (Meta only)
  bpm?: number | null;
  genre_hint?: string | null;
  explicit?: boolean | null;
  observed_at: string;
}

export interface TrendObservationRecord {
  id: string;
  run_id: string | null;
  source_id: string;
  canonical_key: string;
  song_id: string | null;
  raw_title: string;
  raw_artist: string;
  external_id: string | null;
  external_url: string | null;
  isrc: string | null;
  region: string;
  language_hint: string | null;
  chart_rank: number | null;
  raw_popularity: number | null;
  raw_views: number | null;
  raw_likes: number | null;
  raw_usage_count: number | null;
  normalized_score: number;
  growth_delta: number;
  observed_at: string;
}

export interface TrendScoreBreakdown {
  song_id: string;
  title?: string;
  artist?: string;
  language?: string;
  artwork_url?: string | null;
  total_score: number;          // 0..100
  popularity_score: number;     // 0..100 (or null-redistributed -> 0 if unavailable)
  growth_score: number;         // 0..100
  social_score: number;         // 0..100
  cross_platform_score: number; // 0..100
  recency_score: number;        // 0..100
  regional_score: number;       // 0..100
  language_score: number;       // 0..100
  reliability_score: number;    // 0..100
  source_count: number;
  sources: string[];
  has_direct_social_signal: boolean;
  reasons: string[];
  observed_at: string;
  updated_at: string;
}

export interface TrendReviewItem {
  id: string;
  source_id: string;
  canonical_key: string;
  raw_title: string;
  raw_artist: string;
  external_id: string | null;
  external_url: string | null;
  matched_song_id: string | null;
  candidate: Partial<RawTrendCandidate> & {
    version_class?: TrackVersionClass;
    verified_youtube_id?: string | null;
    verified_channel?: string | null;
    duration_sec?: number | null;
  };
  reason: string;
  confidence: number;
  status: "pending" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface TrendSourceRunStat {
  source_id: string;
  label: string;
  signal_type: TrendSignalType;
  status: "ok" | "error" | "not_configured" | "skipped_disabled" | "skipped_excluded";
  discovered: number;
  imported: number;
  updated: number;
  duplicates: number;
  duration_rejected: number;
  failed_matches: number;
  review_queued: number;
  duration_ms: number;
  error?: string | null;
}

export interface TrendSyncRunRecord {
  id: string;
  tier: SyncTier;
  triggered_by: string;
  status: "running" | "succeeded" | "partial" | "failed";
  sources_attempted: string[];
  source_stats: Record<string, TrendSourceRunStat>;
  discovered_count: number;
  imported_count: number;
  updated_count: number;
  duplicates_rejected: number;
  duration_rejected: number;
  failed_matches: number;
  awaiting_review: number;
  playlists_updated: number;
  error_log: string[];
  started_at: string;
  finished_at: string | null;
}

export interface TrendEngineConfig {
  light_interval_hours: number;
  daily_interval_hours: number;
  weekly_interval_days: number;
  max_duration_sec: number;     // Strict default: 360 (6 min)
  min_duration_sec: number;     // Strict default: 60 (1 min)
  decay_days: number;           // Default: 21
  max_new_imports_per_run: number;
  excluded_source_ids: string[];
  auto_import_confidence: number; // Default: 0.72
  review_confidence: number;      // Default: 0.45
}

export const DEFAULT_TREND_CONFIG: TrendEngineConfig = {
  light_interval_hours: 4,
  daily_interval_hours: 24,
  weekly_interval_days: 7,
  max_duration_sec: 360,
  min_duration_sec: 60,
  decay_days: 21,
  max_new_imports_per_run: 18,
  excluded_source_ids: [],
  auto_import_confidence: 0.72,
  review_confidence: 0.45,
};

export interface AutoPlaylistSpec {
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  accent: string;
  max_tracks: number;
  category: "social" | "viral" | "language" | "platform" | "fresh";
}

export const AUTO_TRENDING_PLAYLISTS: AutoPlaylistSpec[] = [
  {
    slug: "instagram-reels-trending",
    title: "Instagram Reels Trending",
    subtitle: "Reels audio & viral short-form trends",
    description: "Tracks powered by Meta /ig_audio when configured, supplemented by verified high-velocity social chart signals.",
    accent: "#f472b6",
    max_tracks: 25,
    category: "social",
  },
  {
    slug: "viral-right-now",
    title: "Viral Right Now",
    subtitle: "Fastest-rising tracks across platforms",
    description: "Ranked strictly by real popularity velocity, growth delta, and cross-platform surge.",
    accent: "#c4b5fd",
    max_tracks: 25,
    category: "viral",
  },
  {
    slug: "rising-hits",
    title: "Rising Hits",
    subtitle: "New climbers gaining rapid momentum",
    description: "Fresh chart entrants and songs jumping ranks over recent sync snapshots.",
    accent: "#a78bfa",
    max_tracks: 25,
    category: "viral",
  },
  {
    slug: "global-top-tracks",
    title: "Global Top Tracks",
    subtitle: "Cross-platform trending leaderboard",
    description: "Overall top-scoring verified songs across global and Indian official music charts.",
    accent: "#60a5fa",
    max_tracks: 30,
    category: "viral",
  },
  {
    slug: "hindi-trending",
    title: "Hindi Trending",
    subtitle: "Bollywood & Hindi Pop rising now",
    description: "Automatically maintained official Hindi releases ranked by current trend score.",
    accent: "#f59e0b",
    max_tracks: 25,
    category: "language",
  },
  {
    slug: "assamese-trending",
    title: "Assamese Trending",
    subtitle: "Assam & Northeast verified hits",
    description: "Automatically refreshed official Assamese releases ordered by trend score and recency.",
    accent: "#34d399",
    max_tracks: 20,
    category: "language",
  },
  {
    slug: "bengali-trending",
    title: "Bengali Trending",
    subtitle: "Bengali pop & cinema rising now",
    description: "Verified Bengali releases ranked by current trend score and popularity.",
    accent: "#fb7185",
    max_tracks: 20,
    category: "language",
  },
  {
    slug: "english-trending",
    title: "English Trending",
    subtitle: "Global English chart leaders",
    description: "Verified English singles trending across official music platforms.",
    accent: "#38bdf8",
    max_tracks: 25,
    category: "language",
  },
  {
    slug: "youtube-trending",
    title: "YouTube Trending",
    subtitle: "YouTube Music mostPopular charts",
    description: "Tracks verified from YouTube Data API v3 India & US Music charts.",
    accent: "#ef4444",
    max_tracks: 25,
    category: "platform",
  },
  {
    slug: "spotify-trending",
    title: "Spotify Trending",
    subtitle: "Spotify chart & popularity signals",
    description: "Tracks enriched or discovered through the Spotify Web API when authorized.",
    accent: "#10b981",
    max_tracks: 25,
    category: "platform",
  },
  {
    slug: "apple-music-trending",
    title: "Apple Music Trending",
    subtitle: "Apple Music Most Played charts",
    description: "Verified tracks from Apple Music Catalog API / Most Played RSS charts.",
    accent: "#fb923c",
    max_tracks: 25,
    category: "platform",
  },
  {
    slug: "weekly-discoveries",
    title: "Weekly Discoveries",
    subtitle: "Fresh verified drops added recently",
    description: "Recently discovered and verified additions entering VYBE over the last 14 days.",
    accent: "#818cf8",
    max_tracks: 25,
    category: "fresh",
  },
  {
    slug: "new-and-rising",
    title: "New & Rising",
    subtitle: "Recent releases accelerating fast",
    description: "Newer releases (last 180 days) showing strong recency and trend velocity.",
    accent: "#facc15",
    max_tracks: 25,
    category: "fresh",
  },
];

export const AUTO_PLAYLIST_SLUGS = new Set(AUTO_TRENDING_PLAYLISTS.map((p) => p.slug));
