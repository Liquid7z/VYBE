-- =============================================================================
-- VYBE Migration 007: Autonomous Trending Music Discovery & Playlist Engine
-- File: supabase/migrations/007_autonomous_trending_engine.sql
--
-- Additive & idempotent. Safe to run after migrations 001..006.
-- Does NOT modify or drop any existing user tables, songs, or personal playlists.
-- All foreign keys use TEXT to match existing public.profiles(id) & public.songs(song_id).
-- Manual execution required in Supabase SQL Editor (never run automatically by app).
-- =============================================================================

-- 1. Configured discovery sources (official APIs & clearly labeled indirect charts)
CREATE TABLE IF NOT EXISTS public.trend_sources (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('instagram', 'youtube', 'spotify', 'apple_music', 'deezer', 'itunes', 'regional')),
  signal_type TEXT NOT NULL CHECK (signal_type IN ('direct_trend', 'social_api', 'indirect_chart', 'metadata_only')),
  region TEXT NOT NULL DEFAULT 'IN',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  excluded BOOLEAN NOT NULL DEFAULT FALSE,
  sync_tier TEXT NOT NULL DEFAULT 'light' CHECK (sync_tier IN ('light', 'daily', 'weekly')),
  reliability_weight DOUBLE PRECISION NOT NULL DEFAULT 0.8 CHECK (reliability_weight >= 0 AND reliability_weight <= 1),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_status TEXT NOT NULL DEFAULT 'idle',
  last_error TEXT,
  last_synced_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ,
  total_discovered INTEGER NOT NULL DEFAULT 0,
  total_imported INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Sync execution history & concurrency lock
CREATE TABLE IF NOT EXISTS public.trend_sync_runs (
  id TEXT PRIMARY KEY,
  tier TEXT NOT NULL CHECK (tier IN ('light', 'daily', 'weekly')),
  triggered_by TEXT NOT NULL DEFAULT 'cron',
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
  sources_attempted JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovered_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  duplicates_rejected INTEGER NOT NULL DEFAULT 0,
  duration_rejected INTEGER NOT NULL DEFAULT 0,
  failed_matches INTEGER NOT NULL DEFAULT 0,
  awaiting_review INTEGER NOT NULL DEFAULT 0,
  playlists_updated INTEGER NOT NULL DEFAULT 0,
  error_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trend_sync_runs_started ON public.trend_sync_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS idx_trend_sync_runs_status ON public.trend_sync_runs (status);

-- 3. Time-series real trend observations (enables real growth velocity calculation)
CREATE TABLE IF NOT EXISTS public.trend_observations (
  id TEXT PRIMARY KEY,
  run_id TEXT REFERENCES public.trend_sync_runs(id) ON DELETE SET NULL,
  source_id TEXT NOT NULL REFERENCES public.trend_sources(id) ON DELETE CASCADE,
  canonical_key TEXT NOT NULL,
  song_id TEXT REFERENCES public.songs(song_id) ON DELETE SET NULL,
  raw_title TEXT NOT NULL,
  raw_artist TEXT NOT NULL,
  external_id TEXT,
  external_url TEXT,
  isrc TEXT,
  region TEXT NOT NULL DEFAULT 'IN',
  language_hint TEXT,
  chart_rank INTEGER,
  raw_popularity DOUBLE PRECISION,
  raw_views BIGINT,
  raw_likes BIGINT,
  raw_usage_count BIGINT,
  normalized_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  growth_delta DOUBLE PRECISION NOT NULL DEFAULT 0,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trend_obs_canonical_time ON public.trend_observations (canonical_key, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_trend_obs_song_time ON public.trend_observations (song_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_trend_obs_source_time ON public.trend_observations (source_id, observed_at DESC);

-- 4. Latest transparent trend score breakdown per catalog song
CREATE TABLE IF NOT EXISTS public.trend_track_scores (
  song_id TEXT PRIMARY KEY REFERENCES public.songs(song_id) ON DELETE CASCADE,
  total_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  popularity_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  growth_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  social_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  cross_platform_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  recency_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  regional_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  language_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  reliability_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  source_count INTEGER NOT NULL DEFAULT 0,
  sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  explanation_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trend_scores_total ON public.trend_track_scores (total_score DESC);

-- 5. Automatic trending playlist membership & rank ordering
CREATE TABLE IF NOT EXISTS public.trend_playlist_memberships (
  id TEXT PRIMARY KEY,
  playlist_slug TEXT NOT NULL,
  song_id TEXT NOT NULL REFERENCES public.songs(song_id) ON DELETE CASCADE,
  trend_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'decayed')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (playlist_slug, song_id)
);

CREATE INDEX IF NOT EXISTS idx_trend_pl_slug_pos ON public.trend_playlist_memberships (playlist_slug, status, position ASC);

-- 6. Tracks awaiting admin review (low-confidence matches / questionable versions)
CREATE TABLE IF NOT EXISTS public.trend_review_queue (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  raw_title TEXT NOT NULL,
  raw_artist TEXT NOT NULL,
  external_id TEXT,
  external_url TEXT,
  matched_song_id TEXT REFERENCES public.songs(song_id) ON DELETE SET NULL,
  candidate_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trend_review_status ON public.trend_review_queue (status, created_at DESC);

-- =============================================================================
-- Least-Privilege RLS & Grants (consistent with Migration 004)
-- Backend Next.js API routes operate via service_role with explicit admin guards.
-- Only trend_track_scores and trend_playlist_memberships expose safe read-only
-- metadata to anon/authenticated; admin/internal tables are strictly locked down.
-- =============================================================================
DO $$
DECLARE
  v_tables TEXT[] := ARRAY[
    'trend_sources',
    'trend_sync_runs',
    'trend_observations',
    'trend_track_scores',
    'trend_playlist_memberships',
    'trend_review_queue'
  ];
  v_tbl TEXT;
  v_pol RECORD;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    FOR v_pol IN
      SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
    END LOOP;
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_tbl);
  END LOOP;
END $$;

GRANT SELECT ON public.trend_track_scores TO anon, authenticated;
GRANT SELECT ON public.trend_playlist_memberships TO anon, authenticated;

CREATE POLICY "v2_anon_read_trend_scores"
  ON public.trend_track_scores FOR SELECT TO anon USING (TRUE);
CREATE POLICY "v2_auth_read_trend_scores"
  ON public.trend_track_scores FOR SELECT TO authenticated USING (TRUE);

CREATE POLICY "v2_anon_read_trend_memberships"
  ON public.trend_playlist_memberships FOR SELECT TO anon USING (status = 'active');
CREATE POLICY "v2_auth_read_trend_memberships"
  ON public.trend_playlist_memberships FOR SELECT TO authenticated USING (status = 'active');

-- Admin-only tables (strictly no anon/auth direct read or write; service_role routes enforce requireAdmin)
-- trend_sources, trend_sync_runs, trend_observations, trend_review_queue remain denied to anon/auth by default.
