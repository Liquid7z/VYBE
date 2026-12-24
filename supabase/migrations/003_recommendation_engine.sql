-- =============================================================================
-- VYBE Migration 003: Instagram-Inspired Multi-Stage Recommendation Engine
-- Safe, idempotent migration (run in Supabase SQL Editor).
-- Preserves all existing songs, playlists, likes, and playback history.
-- =============================================================================

-- 1. Long-term per-user music profile
CREATE TABLE IF NOT EXISTS public.user_music_profiles (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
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
  discovery_ratio NUMERIC(4,3) NOT NULL DEFAULT 0.25,
  time_window_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Granular affinity tables (time-decayed scores updated from real events)
CREATE TABLE IF NOT EXISTS public.user_artist_affinity (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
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
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  genre_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, genre_key)
);

CREATE TABLE IF NOT EXISTS public.user_mood_affinity (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mood_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  completions INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  time_window TEXT CHECK (time_window IN ('all', 'morning', 'afternoon', 'evening', 'night')) DEFAULT 'all',
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, mood_key, time_window)
);

CREATE TABLE IF NOT EXISTS public.user_language_affinity (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  language_key TEXT NOT NULL,
  score NUMERIC(8,3) NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  completions INTEGER NOT NULL DEFAULT 0,
  skips INTEGER NOT NULL DEFAULT 0,
  time_window TEXT CHECK (time_window IN ('all', 'morning', 'afternoon', 'evening', 'night')) DEFAULT 'all',
  last_interacted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, language_key, time_window)
);

-- 3. Short-term listening sessions (explicit filters + inferred session mood)
CREATE TABLE IF NOT EXISTS public.listening_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL,
  explicit_language TEXT,
  explicit_mood TEXT,
  inferred_mood TEXT,
  inferred_confidence NUMERIC(4,3),
  inferred_source TEXT CHECK (inferred_source IN ('explicit_user', 'session_behavior', 'time_learned', 'default')),
  recent_song_ids TEXT[] NOT NULL DEFAULT '{}',
  region_code TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listening_sessions_user ON public.listening_sessions(user_id, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_listening_sessions_key ON public.listening_sessions(session_key);

-- 4. Safe idempotent additions to existing playback_events table
ALTER TABLE public.playback_events
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS listened_sec NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS duration_sec INTEGER,
  ADD COLUMN IF NOT EXISTS completion_pct NUMERIC(5,2);

CREATE UNIQUE INDEX IF NOT EXISTS idx_playback_events_idempotency
  ON public.playback_events(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_playback_events_user_time
  ON public.playback_events(user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

-- 5. Recommendation impressions (tracks exposure for acceptance & ignored-fatigue decay)
CREATE TABLE IF NOT EXISTS public.recommendation_impressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  session_id TEXT,
  song_id TEXT NOT NULL,
  position INTEGER,
  language_filter TEXT,
  mood_filter TEXT,
  accepted BOOLEAN,
  liked BOOLEAN NOT NULL DEFAULT false,
  skipped_early BOOLEAN NOT NULL DEFAULT false,
  served_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rec_impressions_user_song
  ON public.recommendation_impressions(user_id, song_id, served_at DESC);

-- 6. Explicit recommendation feedback (not_interested, like, save, share)
CREATE TABLE IF NOT EXISTS public.recommendation_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  song_id TEXT NOT NULL,
  feedback_type TEXT NOT NULL CHECK (feedback_type IN ('like', 'unlike', 'save', 'share', 'playlist_added', 'playlist_removed', 'not_interested')),
  context_mood TEXT,
  context_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rec_feedback_user_song
  ON public.recommendation_feedback(user_id, song_id, created_at DESC);

-- 7. Recommendation explanations (debuggable per-component scores)
CREATE TABLE IF NOT EXISTS public.recommendation_explanations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  impression_id UUID REFERENCES public.recommendation_impressions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  song_id TEXT NOT NULL,
  total_score NUMERIC(6,4) NOT NULL,
  components JSONB NOT NULL DEFAULT '{}'::jsonb,
  penalties JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- Row Level Security (RLS) — strict user-level isolation
-- =============================================================================
ALTER TABLE public.user_music_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_artist_affinity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_genre_affinity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_mood_affinity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_language_affinity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listening_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_impressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_explanations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS own_music_profile ON public.user_music_profiles;
CREATE POLICY own_music_profile ON public.user_music_profiles FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_artist_affinity ON public.user_artist_affinity;
CREATE POLICY own_artist_affinity ON public.user_artist_affinity FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_genre_affinity ON public.user_genre_affinity;
CREATE POLICY own_genre_affinity ON public.user_genre_affinity FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_mood_affinity ON public.user_mood_affinity;
CREATE POLICY own_mood_affinity ON public.user_mood_affinity FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_language_affinity ON public.user_language_affinity;
CREATE POLICY own_language_affinity ON public.user_language_affinity FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_listening_sessions ON public.listening_sessions;
CREATE POLICY own_listening_sessions ON public.listening_sessions FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_rec_impressions ON public.recommendation_impressions;
CREATE POLICY own_rec_impressions ON public.recommendation_impressions
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

DROP POLICY IF EXISTS own_rec_feedback ON public.recommendation_feedback;
CREATE POLICY own_rec_feedback ON public.recommendation_feedback FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS own_rec_explanations ON public.recommendation_explanations;
CREATE POLICY own_rec_explanations ON public.recommendation_explanations
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );

