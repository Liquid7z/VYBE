-- =============================================================================
-- VYBE Migration 002: Discover Approval Workflow, Verification & User History
-- Safe, idempotent migration (run in Supabase SQL Editor).
-- Preserves all existing tables, playlists, likes, and playback history.
-- =============================================================================

-- 1. Music Source Imports (tracks batch imports, RD* mix seed reports, API runs)
CREATE TABLE IF NOT EXISTS public.music_source_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_url TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('youtube_playlist', 'youtube_rd_mix_seed', 'youtube_watch', 'spotify', 'itunes', 'manual')),
  source_label TEXT,
  accessible BOOLEAN NOT NULL DEFAULT true,
  limitation_note TEXT,
  tracks_discovered INTEGER NOT NULL DEFAULT 0,
  tracks_staged INTEGER NOT NULL DEFAULT 0,
  tracks_duplicates INTEGER NOT NULL DEFAULT 0,
  imported_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Discovered Tracks (staging table — NEVER exposed to public users until approved!)
CREATE TABLE IF NOT EXISTS public.discovered_tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id UUID REFERENCES public.music_source_imports(id) ON DELETE SET NULL,
  song_id TEXT, -- populated once promoted to public.songs
  youtube_id TEXT,
  source_url TEXT NOT NULL,
  source_label TEXT,
  release_url TEXT,
  isrc TEXT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  featured_artists TEXT[] NOT NULL DEFAULT '{}',
  album TEXT,
  release_year INTEGER,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  language TEXT NOT NULL DEFAULT 'hindi',
  genre TEXT,
  moods TEXT[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  energy SMALLINT CHECK (energy BETWEEN 1 AND 10),
  bpm INTEGER,
  official_channel TEXT,
  artwork_url TEXT,
  artwork_verified BOOLEAN NOT NULL DEFAULT false,
  is_duplicate BOOLEAN NOT NULL DEFAULT false,
  duplicate_of_song_id TEXT,
  duplicate_reason TEXT,
  validation_errors TEXT[] NOT NULL DEFAULT '{}',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'needs_review')),
  metadata_source TEXT NOT NULL DEFAULT 'youtube_oembed+itunes',
  is_alt_version BOOLEAN NOT NULL DEFAULT false, -- preserves legitimate remixes/live versions
  version_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_discovered_tracks_status ON public.discovered_tracks(approval_status);
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_lang ON public.discovered_tracks(language);
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_yt ON public.discovered_tracks(youtube_id);
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_isrc ON public.discovered_tracks(isrc);

-- 3. Song Approval Workflow Log (full audit trail for every status transition)
CREATE TABLE IF NOT EXISTS public.song_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discovered_track_id UUID REFERENCES public.discovered_tracks(id) ON DELETE CASCADE,
  song_id TEXT,
  previous_status TEXT,
  new_status TEXT NOT NULL CHECK (new_status IN ('pending', 'approved', 'rejected', 'needs_review')),
  reason TEXT,
  reviewer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Song Verification & Artwork Matching Records
CREATE TABLE IF NOT EXISTS public.song_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id TEXT NOT NULL,
  youtube_id TEXT,
  isrc TEXT,
  official_channel TEXT,
  channel_verified BOOLEAN NOT NULL DEFAULT false,
  artwork_url TEXT,
  artwork_source TEXT,
  artwork_verified BOOLEAN NOT NULL DEFAULT false,
  metadata_source TEXT,
  notes TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_song_verifications_song_id ON public.song_verifications(song_id);

-- 5. Per-User Persistent Listening History (strictly isolated per user_id)
CREATE TABLE IF NOT EXISTS public.user_playback_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  song_id TEXT NOT NULL,
  artist TEXT,
  event_type TEXT NOT NULL CHECK (event_type IN ('play', 'complete', 'skip', 'like', 'unlike', 'playlist_add', 'replay', 'playfull', 'cut')),
  listened_sec NUMERIC(8,2),
  duration_sec INTEGER,
  completion_pct SMALLINT CHECK (completion_pct BETWEEN 0 AND 100),
  skip_pos_sec NUMERIC(8,2),
  source TEXT DEFAULT 'discover',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_playback_history_user_time ON public.user_playback_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_playback_history_song ON public.user_playback_history(song_id);

-- 6. Recommendation Events (tracks what the DJ served & how users reacted)
CREATE TABLE IF NOT EXISTS public.recommendation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  session_id TEXT,
  song_id TEXT NOT NULL,
  language_filter TEXT,
  mood_filter TEXT,
  region_code TEXT,
  time_window TEXT,
  score NUMERIC(8,2),
  action TEXT CHECK (action IN ('served', 'played', 'completed', 'skipped', 'liked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rec_events_user_time ON public.recommendation_events(user_id, created_at DESC);

-- 7. Admin Audit Logs (idempotent create if not already present)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =============================================================================
-- Row Level Security (RLS) — strict protection against public leaks
-- =============================================================================
ALTER TABLE public.music_source_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovered_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_playback_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Admin-only policies for staging, imports, approvals, verification, audits
DROP POLICY IF EXISTS admin_all_imports ON public.music_source_imports;
CREATE POLICY admin_all_imports ON public.music_source_imports
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS admin_all_discovered ON public.discovered_tracks;
CREATE POLICY admin_all_discovered ON public.discovered_tracks
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS admin_all_approvals ON public.song_approvals;
CREATE POLICY admin_all_approvals ON public.song_approvals
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS admin_all_verifications ON public.song_verifications;
CREATE POLICY admin_all_verifications ON public.song_verifications
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS admin_all_audits ON public.admin_audit_logs;
CREATE POLICY admin_all_audits ON public.admin_audit_logs
  FOR ALL USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

-- User-isolated policies for personal listening history & recommendation logs
DROP POLICY IF EXISTS user_own_history ON public.user_playback_history;
CREATE POLICY user_own_history ON public.user_playback_history
  FOR ALL USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_own_rec_events ON public.recommendation_events;
CREATE POLICY user_own_rec_events ON public.recommendation_events
  FOR SELECT USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
  );
