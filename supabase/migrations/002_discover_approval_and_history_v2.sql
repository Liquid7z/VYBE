-- =============================================================================
-- VYBE Migration 002 (FINAL REVIEWED v2.2 — Verified against live schema)
-- File: supabase/migrations/002_discover_approval_and_history_v2.sql
--
-- MANUAL APPROVAL REQUIRED: DO NOT execute automatically against production.
-- Run AFTER 000_preflight_checks_readonly.sql.
--
-- Verified against live Supabase schema:
-- - public.profiles.id is TEXT (live DB contains 4 UUID-shaped + 1 non-UUID 'usr_*' ID).
--   ALL foreign keys referencing public.profiles(id) use TEXT.
-- - public.songs.song_id is TEXT.
-- - public.admin_audit_logs already exists (id TEXT, admin_email TEXT, action TEXT,
--   target_type TEXT, target_id TEXT, details JSONB, created_at TIMESTAMPTZ).
--   Reconciled via safe ALTER TABLE ... ADD COLUMN IF NOT EXISTS (zero data loss).
-- - discovered_tracks.language allows NULL and has NO default (never silently 'hindi').
-- - Reconciles partial pre-existing tables safely via ALTER TABLE.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Music Source Imports
CREATE TABLE IF NOT EXISTS public.music_source_imports (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  source_url TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (
    source_type IN ('youtube_playlist', 'youtube_rd_mix_seed', 'youtube_watch', 'spotify', 'itunes', 'manual')
  ),
  source_label TEXT,
  accessible BOOLEAN NOT NULL DEFAULT TRUE,
  limitation_note TEXT,
  tracks_discovered INTEGER NOT NULL DEFAULT 0 CHECK (tracks_discovered >= 0),
  tracks_staged INTEGER NOT NULL DEFAULT 0 CHECK (tracks_staged >= 0),
  tracks_duplicates INTEGER NOT NULL DEFAULT 0 CHECK (tracks_duplicates >= 0),
  imported_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Discovered Tracks (staging queue — NEVER exposed publicly until approved!)
CREATE TABLE IF NOT EXISTS public.discovered_tracks (
  id TEXT PRIMARY KEY,
  import_id TEXT REFERENCES public.music_source_imports(id) ON DELETE SET NULL,
  song_id TEXT REFERENCES public.songs(song_id) ON DELETE SET NULL,
  youtube_id TEXT,
  source_url TEXT NOT NULL,
  source_label TEXT,
  release_url TEXT,
  isrc TEXT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  featured_artists TEXT[] NOT NULL DEFAULT '{}',
  album TEXT,
  release_year INTEGER CHECK (release_year IS NULL OR (release_year >= 1900 AND release_year <= 2100)),
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  -- NULL = unknown/unverified language (NEVER silently default to 'hindi')
  language TEXT,
  genre TEXT,
  moods TEXT[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  energy SMALLINT CHECK (energy IS NULL OR (energy BETWEEN 1 AND 10)),
  bpm INTEGER CHECK (bpm IS NULL OR (bpm BETWEEN 40 AND 240)),
  official_channel TEXT,
  artwork_url TEXT,
  artwork_verified BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_confidence NUMERIC(4,3) CHECK (metadata_confidence IS NULL OR (metadata_confidence BETWEEN 0 AND 1)),
  is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  duplicate_of_song_id TEXT,
  duplicate_reason TEXT,
  validation_errors TEXT[] NOT NULL DEFAULT '{}',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    approval_status IN ('pending', 'approved', 'rejected', 'needs_review')
  ),
  metadata_source TEXT NOT NULL DEFAULT 'unverified',
  is_alt_version BOOLEAN NOT NULL DEFAULT FALSE,
  version_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Reconcile any pre-existing partial discovered_tracks table safely
ALTER TABLE public.discovered_tracks
  ALTER COLUMN language DROP DEFAULT,
  ALTER COLUMN language DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS metadata_confidence NUMERIC(4,3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_discovered_tracks_confidence'
      AND conrelid = 'public.discovered_tracks'::regclass
  ) THEN
    ALTER TABLE public.discovered_tracks
      ADD CONSTRAINT chk_discovered_tracks_confidence
      CHECK (metadata_confidence IS NULL OR (metadata_confidence BETWEEN 0 AND 1));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_discovered_tracks_status ON public.discovered_tracks(approval_status);
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_lang ON public.discovered_tracks(language) WHERE language IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_yt ON public.discovered_tracks(youtube_id) WHERE youtube_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_discovered_tracks_isrc ON public.discovered_tracks(isrc) WHERE isrc IS NOT NULL;

-- 3. Song Approval Workflow Log
CREATE TABLE IF NOT EXISTS public.song_approvals (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  discovered_track_id TEXT REFERENCES public.discovered_tracks(id) ON DELETE CASCADE,
  song_id TEXT,
  previous_status TEXT,
  new_status TEXT NOT NULL CHECK (new_status IN ('pending', 'approved', 'rejected', 'needs_review')),
  reason TEXT,
  reviewer_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_song_approvals_track ON public.song_approvals(discovered_track_id, created_at DESC);

-- 4. Song Verification & Artwork Matching Records
CREATE TABLE IF NOT EXISTS public.song_verifications (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  song_id TEXT NOT NULL,
  youtube_id TEXT,
  isrc TEXT,
  official_channel TEXT,
  channel_verified BOOLEAN NOT NULL DEFAULT FALSE,
  artwork_url TEXT,
  artwork_source TEXT,
  artwork_verified BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_source TEXT,
  notes TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_song_verifications_song_id ON public.song_verifications(song_id);

-- 5. Per-User Persistent Listening History (TEXT user_id matching public.profiles.id)
CREATE TABLE IF NOT EXISTS public.user_playback_history (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id TEXT,
  song_id TEXT NOT NULL,
  artist TEXT,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'song_impression', 'play', 'complete', 'skip', 'like', 'unlike',
      'playlist_add', 'playlist_remove', 'replay', 'playfull', 'cut',
      'save', 'share', 'search_play_next', 'not_interested', 'source_unavailable'
    )
  ),
  listened_sec NUMERIC(8,2) CHECK (listened_sec IS NULL OR listened_sec >= 0),
  duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
  completion_pct SMALLINT CHECK (completion_pct IS NULL OR (completion_pct BETWEEN 0 AND 100)),
  skip_pos_sec NUMERIC(8,2) CHECK (skip_pos_sec IS NULL OR skip_pos_sec >= 0),
  mood_context TEXT,
  language_context TEXT,
  source TEXT DEFAULT 'discover',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Reconcile any pre-existing partial user_playback_history table
ALTER TABLE public.user_playback_history
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS session_id TEXT,
  ADD COLUMN IF NOT EXISTS mood_context TEXT,
  ADD COLUMN IF NOT EXISTS language_context TEXT;

-- Guard partial unique index creation against unexpected pre-existing duplicates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_user_playback_history_idem'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.user_playback_history
      WHERE idempotency_key IS NOT NULL
      GROUP BY idempotency_key HAVING count(*) > 1
    ) THEN
      RAISE EXCEPTION 'Cannot create unique idx_user_playback_history_idem: duplicate idempotency_key rows exist.';
    END IF;
    CREATE UNIQUE INDEX idx_user_playback_history_idem
      ON public.user_playback_history(idempotency_key)
      WHERE idempotency_key IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_playback_history_user_time
  ON public.user_playback_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_playback_history_song
  ON public.user_playback_history(song_id);

-- 6. Recommendation Events (diagnostics & reaction log)
CREATE TABLE IF NOT EXISTS public.recommendation_events (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  session_id TEXT,
  song_id TEXT NOT NULL,
  language_filter TEXT,
  mood_filter TEXT,
  region_code TEXT,
  time_window TEXT,
  score NUMERIC(8,4),
  model_version TEXT,
  action TEXT CHECK (action IN ('served', 'played', 'completed', 'skipped', 'liked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.recommendation_events
  ADD COLUMN IF NOT EXISTS model_version TEXT;

CREATE INDEX IF NOT EXISTS idx_rec_events_user_time ON public.recommendation_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rec_events_song_time ON public.recommendation_events(song_id, created_at DESC);

-- 7. Backfill Issue Quarantine Log (used by 005_backfill_and_verification.sql)
CREATE TABLE IF NOT EXISTS public.migration_backfill_issues (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL,
  item_index INTEGER NOT NULL,
  reason TEXT NOT NULL,
  raw_payload JSONB NOT NULL,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Reconcile EXISTING public.admin_audit_logs safely (never drop/recreate!)
ALTER TABLE public.admin_audit_logs
  ADD COLUMN IF NOT EXISTS admin_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_time
  ON public.admin_audit_logs(created_at DESC);
