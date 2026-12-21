-- LIQUID CHROME — Complete Supabase PostgreSQL Schema & Row Level Security
-- Run via Supabase SQL Editor or `supabase db push`.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. User profiles (linked to auth.users or standalone)
CREATE TABLE IF NOT EXISTS public.profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  use_case TEXT,
  traffic_source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1b. Dynamic categories & subtypes managed from Admin Panel
CREATE TABLE IF NOT EXISTS public.categories (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  accent TEXT NOT NULL DEFAULT '#c4b5fd',
  subtypes JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_new BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1c. Dynamic party modes (AI Architect, Christmas, Shaadi, Smart Lists, Custom)
CREATE TABLE IF NOT EXISTS public.party_modes (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'preset' CHECK (kind IN ('ai', 'preset', 'occasion', 'link')),
  description TEXT NOT NULL DEFAULT '',
  accent TEXT NOT NULL DEFAULT '#c4b5fd',
  href TEXT,
  ai_presets JSONB NOT NULL DEFAULT '[]'::jsonb,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_new BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Master song library with hook cue metadata & energy heatmaps
CREATE TABLE IF NOT EXISTS public.songs (
  song_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  youtube_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  preview_url TEXT,
  artwork_url TEXT,
  duration_sec INTEGER NOT NULL CHECK (duration_sec > 0),
  entry_sec INTEGER NOT NULL DEFAULT 0 CHECK (entry_sec >= 0),
  exit_sec INTEGER,
  play_full BOOLEAN NOT NULL DEFAULT FALSE,
  era TEXT NOT NULL DEFAULT 'post2020',
  language TEXT NOT NULL,
  subtype TEXT NOT NULL,
  energy INTEGER NOT NULL DEFAULT 7 CHECK (energy >= 1 AND energy <= 10),
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  style TEXT NOT NULL DEFAULT 'film',
  unsure BOOLEAN NOT NULL DEFAULT FALSE,
  fame INTEGER NOT NULL DEFAULT 3 CHECK (fame >= 1 AND fame <= 5),
  heat JSONB NOT NULL DEFAULT '[]'::jsonb,
  source TEXT NOT NULL DEFAULT 'curated',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_songs_language_subtype ON public.songs (language, subtype) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_songs_unsure ON public.songs (unsure) WHERE unsure = TRUE AND is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_songs_energy ON public.songs (energy);

-- 3. Saved party sets per user
CREATE TABLE IF NOT EXISTS public.saved_sets (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  songs JSONB NOT NULL DEFAULT '[]'::jsonb,
  city TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saved_sets_user ON public.saved_sets (user_id, created_at DESC);

-- 4. Intelligent / Smart playlists
CREATE TABLE IF NOT EXISTS public.smart_playlists (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'smart' CHECK (mode IN ('curated', 'smart', 'ai')),
  accent TEXT NOT NULL DEFAULT '#00f0ff',
  rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  pinned_song_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_featured BOOLEAN NOT NULL DEFAULT TRUE,
  is_new BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Crowd-sourced hook tuning votes
CREATE TABLE IF NOT EXISTS public.tune_votes (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  song_id TEXT NOT NULL REFERENCES public.songs(song_id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  vote_type TEXT NOT NULL CHECK (vote_type IN ('start', 'end', 'seek')),
  proposed_sec INTEGER NOT NULL CHECK (proposed_sec >= 0),
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tune_votes_song ON public.tune_votes (song_id, status);

-- 6. User song requests
CREATE TABLE IF NOT EXISTS public.song_requests (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  text TEXT NOT NULL,
  session_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'fulfilled', 'archived')),
  fulfilled_song_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_song_requests_status ON public.song_requests (status, created_at DESC);

-- 7. Telemetry / playback events
CREATE TABLE IF NOT EXISTS public.playback_events (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  session_id TEXT NOT NULL,
  type TEXT NOT NULL,
  song_id TEXT,
  video_id TEXT,
  at_sec DOUBLE PRECISION,
  from_sec DOUBLE PRECISION,
  to_sec DOUBLE PRECISION,
  lang TEXT,
  traffic_source TEXT,
  pass_token TEXT,
  ago_sec INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_playback_events_type ON public.playback_events (type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_playback_events_song ON public.playback_events (song_id);
CREATE INDEX IF NOT EXISTS idx_playback_events_session ON public.playback_events (session_id, created_at DESC);

-- 8. AI party generation sessions
CREATE TABLE IF NOT EXISTS public.ai_party_sessions (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  user_id TEXT,
  session_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  parsed_intent JSONB NOT NULL DEFAULT '{}'::jsonb,
  arc_summary TEXT NOT NULL,
  cue_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  provider TEXT NOT NULL DEFAULT 'liquid-chrome-architect',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. System settings
CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Admin audit log
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(12), 'hex'),
  admin_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.party_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tune_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playback_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_party_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Public read access for active songs & playlists
CREATE POLICY "Public read active categories" ON public.categories FOR SELECT USING (is_active = TRUE);
CREATE POLICY "Public read active party modes" ON public.party_modes FOR SELECT USING (is_active = TRUE);
CREATE POLICY "Public read active songs" ON public.songs FOR SELECT USING (is_active = TRUE);
CREATE POLICY "Public read smart playlists" ON public.smart_playlists FOR SELECT USING (TRUE);

-- Users can read/write their own profiles and saved sets
CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT USING (auth.uid()::text = id);
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE USING (auth.uid()::text = id);
CREATE POLICY "Users manage own saved sets" ON public.saved_sets FOR ALL USING (auth.uid()::text = user_id);

-- Public insert for telemetry, requests, tune votes, AI sessions (service role handles admin)
CREATE POLICY "Public insert tune votes" ON public.tune_votes FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "Public insert song requests" ON public.song_requests FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "Public insert playback events" ON public.playback_events FOR INSERT WITH CHECK (TRUE);
CREATE POLICY "Public insert ai sessions" ON public.ai_party_sessions FOR INSERT WITH CHECK (TRUE);
