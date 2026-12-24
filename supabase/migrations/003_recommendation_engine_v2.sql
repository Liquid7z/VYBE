-- =============================================================================
-- VYBE Migration 003 (FINAL REVIEWED v2.2 — Verified against live schema)
-- File: supabase/migrations/003_recommendation_engine_v2.sql
--
-- MANUAL APPROVAL REQUIRED: DO NOT execute automatically against production.
-- Run AFTER 002_discover_approval_and_history_v2.sql.
--
-- Verified live public.playback_events columns preserved untouched:
--   id TEXT, session_id TEXT, type TEXT, song_id TEXT, video_id TEXT,
--   at_sec DOUBLE PRECISION, from_sec DOUBLE PRECISION, to_sec DOUBLE PRECISION,
--   lang TEXT, traffic_source TEXT, pass_token TEXT, ago_sec INTEGER, created_at TIMESTAMPTZ
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Long-term per-user music profile (TEXT user_id matching public.profiles.id)
CREATE TABLE IF NOT EXISTS public.user_music_profiles (
  user_id TEXT PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  avg_energy NUMERIC(4,3),
  avg_bpm NUMERIC(5,1),
  avg_completion_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  avg_listen_sec NUMERIC(7,2) NOT NULL DEFAULT 0,
  total_plays INTEGER NOT NULL DEFAULT 0,
  total_completions INTEGER NOT NULL DEFAULT 0,
  total_skips INTEGER NOT NULL DEFAULT 0,
  total_early_skips INTEGER NOT NULL DEFAULT 0,
  total_replays INTEGER NOT NULL DEFAULT 0,
  total_likes INTEGER NOT NULL DEFAULT 0,
  discovery_ratio NUMERIC(4,3) NOT NULL DEFAULT 0.50,
  time_window_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_music_profiles
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0';

-- 2. Granular affinity tables
CREATE TABLE IF NOT EXISTS public.user_artist_affinity (
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  artist_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  completions INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, artist_key)
);

CREATE TABLE IF NOT EXISTS public.user_genre_affinity (
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  genre_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, genre_key)
);

CREATE TABLE IF NOT EXISTS public.user_mood_affinity (
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mood_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  completions INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  time_window TEXT NOT NULL CHECK (time_window IN ('all', 'morning', 'afternoon', 'evening', 'night')) DEFAULT 'all',
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, mood_key, time_window)
);

CREATE TABLE IF NOT EXISTS public.user_language_affinity (
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  language_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  completions INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  time_window TEXT NOT NULL CHECK (time_window IN ('all', 'morning', 'afternoon', 'evening', 'night')) DEFAULT 'all',
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, language_key, time_window)
);

-- 3. Short-term listening sessions (reconciled safely for partial pre-existing tables)
CREATE TABLE IF NOT EXISTS public.listening_sessions (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_id TEXT REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL,
  explicit_language TEXT,
  explicit_mood TEXT,
  inferred_mood TEXT,
  inferred_confidence NUMERIC(4,3),
  inferred_calibrated BOOLEAN NOT NULL DEFAULT FALSE,
  inferred_source TEXT CHECK (inferred_source IN ('explicit_user', 'session_behavior', 'time_learned', 'default')),
  recent_song_ids TEXT[] NOT NULL DEFAULT '{}',
  region_code TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.listening_sessions
  ADD COLUMN IF NOT EXISTS inferred_calibrated BOOLEAN NOT NULL DEFAULT FALSE;

-- Guard unique session_key index against unexpected duplicates on partial existing tables
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_listening_sessions_key_unique'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.listening_sessions
      GROUP BY session_key HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Cannot create unique idx_listening_sessions_key_unique: duplicate session_key rows exist.';
    END IF;
    CREATE UNIQUE INDEX idx_listening_sessions_key_unique
      ON public.listening_sessions(session_key);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_listening_sessions_user
  ON public.listening_sessions(user_id, last_active_at DESC);

-- 4. Safe additive columns on EXISTING public.playback_events (preserves all 2,834+ rows!)
ALTER TABLE public.playback_events
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS listened_sec NUMERIC(8,2) CHECK (listened_sec IS NULL OR listened_sec >= 0),
  ADD COLUMN IF NOT EXISTS duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
  ADD COLUMN IF NOT EXISTS completion_pct NUMERIC(5,2) CHECK (completion_pct IS NULL OR (completion_pct BETWEEN 0 AND 100)),
  ADD COLUMN IF NOT EXISTS playback_source TEXT,
  ADD COLUMN IF NOT EXISTS mood_context TEXT,
  ADD COLUMN IF NOT EXISTS language_context TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_playback_events_idempotency'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.playback_events
      WHERE idempotency_key IS NOT NULL
      GROUP BY idempotency_key HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Cannot create unique idx_playback_events_idempotency: duplicate idempotency_key rows exist.';
    END IF;
    CREATE UNIQUE INDEX idx_playback_events_idempotency
      ON public.playback_events(idempotency_key)
      WHERE idempotency_key IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_playback_events_user_time
  ON public.playback_events(user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

-- 5. Recommendation impressions (repeated impressions across time ARE allowed)
CREATE TABLE IF NOT EXISTS public.recommendation_impressions (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  session_id TEXT,
  song_id TEXT NOT NULL,
  position INTEGER,
  language_filter TEXT,
  mood_filter TEXT,
  model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0',
  accepted BOOLEAN,
  liked BOOLEAN NOT NULL DEFAULT FALSE,
  skipped_early BOOLEAN NOT NULL DEFAULT FALSE,
  served_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.recommendation_impressions
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0';

CREATE INDEX IF NOT EXISTS idx_rec_impressions_user_song
  ON public.recommendation_impressions(user_id, song_id, served_at DESC);

-- 6. Explicit recommendation feedback (retry-safe idempotency_key)
CREATE TABLE IF NOT EXISTS public.recommendation_feedback (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  idempotency_key TEXT,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  song_id TEXT NOT NULL,
  feedback_type TEXT NOT NULL CHECK (
    feedback_type IN ('like', 'unlike', 'save', 'share', 'playlist_added', 'playlist_removed', 'not_interested')
  ),
  context_mood TEXT,
  context_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.recommendation_feedback
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_rec_feedback_idempotency'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.recommendation_feedback
      WHERE idempotency_key IS NOT NULL
      GROUP BY idempotency_key HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Cannot create unique idx_rec_feedback_idempotency: duplicate idempotency_key rows exist.';
    END IF;
    CREATE UNIQUE INDEX idx_rec_feedback_idempotency
      ON public.recommendation_feedback(idempotency_key)
      WHERE idempotency_key IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_rec_feedback_user_song
  ON public.recommendation_feedback(user_id, song_id, created_at DESC);

-- 7. Recommendation explanations (per-component diagnostics)
CREATE TABLE IF NOT EXISTS public.recommendation_explanations (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  impression_id TEXT REFERENCES public.recommendation_impressions(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  song_id TEXT NOT NULL,
  model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0',
  total_score NUMERIC(6,4) NOT NULL,
  components JSONB NOT NULL DEFAULT '{}'::jsonb,
  penalties JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.recommendation_explanations
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'vybe-rec-v2.0.0';

CREATE INDEX IF NOT EXISTS idx_rec_explanations_user_time
  ON public.recommendation_explanations(user_id, created_at DESC);
