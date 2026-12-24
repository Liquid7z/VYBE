-- =============================================================================
-- VYBE Migration 004 (FINAL REVIEWED v2.2): Complete Policy Reconciliation, RLS & Grants
-- File: supabase/migrations/004_security_rls_and_grants.sql
--
-- MANUAL APPROVAL REQUIRED: DO NOT execute automatically against production.
-- Run AFTER 002_discover_approval_and_history_v2.sql and 003_recommendation_engine_v2.sql.
--
-- CRITICAL FIXES IN v2.2:
-- 1. Separates `TO anon` public catalogue policies from `TO authenticated` policies!
--    Previously `(is_active = TRUE OR public.is_active_admin())` could fail for `anon`
--    with `permission denied for function is_active_admin` because EXECUTE was revoked
--    from `anon`. Now `anon` policies NEVER call `is_active_admin()`.
-- 2. Dynamically DROPS ALL existing permissive AND restrictive policies on every
--    managed table in public before installing clean `v2_*` policies.
-- 3. Explicitly REVOKEs ALL PRIVILEGES (SELECT, INSERT, UPDATE, DELETE, TRUNCATE,
--    REFERENCES, TRIGGER) on managed tables AND ALL sequences in public from
--    PUBLIC, anon, and authenticated; grants ONLY minimal required verbs.
-- 4. Explicitly ensures service_role retains full DML/sequence access on managed tables.
-- 5. Zero direct browser client queries exist in VYBE (all reads/writes route through
--    Next.js server API handlers using service_role + explicit auth/ownership checks).
-- =============================================================================

-- 1. Hardened admin check helper (returns boolean ONLY for caller's own auth.uid())
CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()::text
        AND p.role = 'admin'
        AND p.is_active = TRUE
    ),
    FALSE
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role;

-- 2. Dynamically enable RLS, drop ALL pre-existing policies (permissive & restrictive),
--    revoke ALL privileges from PUBLIC/anon/authenticated, and ensure service_role access.
DO $$
DECLARE
  v_tables TEXT[] := ARRAY[
    'profiles',
    'categories',
    'party_modes',
    'songs',
    'saved_sets',
    'smart_playlists',
    'tune_votes',
    'song_requests',
    'playback_events',
    'ai_party_sessions',
    'app_settings',
    'admin_audit_logs',
    'music_source_imports',
    'discovered_tracks',
    'song_approvals',
    'song_verifications',
    'user_playback_history',
    'recommendation_events',
    'migration_backfill_issues',
    'user_music_profiles',
    'user_artist_affinity',
    'user_genre_affinity',
    'user_mood_affinity',
    'user_language_affinity',
    'listening_sessions',
    'recommendation_impressions',
    'recommendation_feedback',
    'recommendation_explanations'
  ];
  v_tbl TEXT;
  v_pol RECORD;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);

      -- Drop EVERY pre-existing policy on this table (eliminates OR-combined leaks!)
      FOR v_pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = v_tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
      END LOOP;

      -- Revoke ALL table privileges (incl. INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER)
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated',
        v_tbl
      );

      -- Ensure backend server-side service_role keeps full required access
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role',
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- Revoke direct sequence privileges from PUBLIC/anon/authenticated; retain for service_role
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Harden default privileges for FUTURE objects in public schema (based on live Q5 CSV!)
-- Confirmed live Q5 showed BOTH `postgres` and `supabase_admin` auto-grant ALL 8 table
-- privileges (incl. PG17 MAINTAIN), sequence SELECT/UPDATE/USAGE, and function EXECUTE
-- to `anon` and `authenticated`!
--
-- A) For `postgres` (always runs when executing as postgres in Supabase SQL Editor):
DO $$
BEGIN
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
  -- Ensure backend service_role continues to receive default access on future objects
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO service_role;
  RAISE NOTICE '[OK] Hardened default privileges for role postgres in schema public.';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '[MANUAL ACTION] Insufficient privilege to alter default privileges for role postgres.';
END $$;

-- B) For `supabase_admin` (guarded so insufficient_privilege does NOT abort migration 004):
--    In Supabase managed projects, the SQL Editor role `postgres` usually cannot alter
--    `supabase_admin` default ACLs directly. If this logs [MANUAL ACTION], review/update
--    in Supabase Support or dashboard, or ensure every future migration explicitly runs
--    REVOKE ALL FROM PUBLIC, anon, authenticated.
DO $$
BEGIN
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role;
  ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO service_role;
  RAISE NOTICE '[OK] Hardened default privileges for role supabase_admin in schema public.';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '[MANUAL ACTION] Current role cannot alter default privileges for supabase_admin. Keep explicit REVOKE/GRANT in all future migrations.';
END $$;

-- =============================================================================
-- 3. Minimal Explicit Table GRANTs (deny-by-default)
-- =============================================================================

-- Public catalogue read (active rows only enforced by RLS policies below)
GRANT SELECT ON TABLE public.songs TO anon, authenticated;
GRANT SELECT ON TABLE public.categories TO anon, authenticated;
GRANT SELECT ON TABLE public.smart_playlists TO anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.party_modes') IS NOT NULL THEN
    GRANT SELECT ON TABLE public.party_modes TO anon, authenticated;
  END IF;
END $$;

-- Authenticated user-owned reads (writes route through server-side Next.js APIs)
GRANT SELECT ON TABLE
  public.profiles,
  public.saved_sets,
  public.song_requests,
  public.ai_party_sessions,
  public.playback_events,
  public.user_playback_history,
  public.recommendation_events,
  public.user_music_profiles,
  public.user_artist_affinity,
  public.user_genre_affinity,
  public.user_mood_affinity,
  public.user_language_affinity,
  public.listening_sessions,
  public.recommendation_impressions,
  public.recommendation_feedback,
  public.recommendation_explanations
TO authenticated;

-- Owner-scoped direct writes permitted ONLY on saved_sets (no privilege-escalation fields)
GRANT INSERT, UPDATE, DELETE ON TABLE public.saved_sets TO authenticated;

-- Intentionally ZERO grants to anon or authenticated on:
--   app_settings, admin_audit_logs, music_source_imports, discovered_tracks,
--   song_approvals, song_verifications, migration_backfill_issues, tune_votes.
-- Intentionally NO direct UPDATE grant on profiles (prevents role/is_active self-escalation).

-- =============================================================================
-- 4. Clean Authoritative RLS Policies
--    NOTE: `anon` policies NEVER invoke `public.is_active_admin()`.
-- =============================================================================

-- Public catalogue: split `anon` (pure predicate) vs `authenticated` (may include admin read)
CREATE POLICY v2_songs_select_anon ON public.songs
  FOR SELECT TO anon USING (is_active = TRUE);
CREATE POLICY v2_songs_select_auth ON public.songs
  FOR SELECT TO authenticated USING (is_active = TRUE OR public.is_active_admin());

CREATE POLICY v2_categories_select_anon ON public.categories
  FOR SELECT TO anon USING (is_active = TRUE);
CREATE POLICY v2_categories_select_auth ON public.categories
  FOR SELECT TO authenticated USING (is_active = TRUE OR public.is_active_admin());

CREATE POLICY v2_playlists_select_anon ON public.smart_playlists
  FOR SELECT TO anon USING (is_featured = TRUE);
CREATE POLICY v2_playlists_select_auth ON public.smart_playlists
  FOR SELECT TO authenticated USING (
    is_featured = TRUE
    OR created_by = auth.uid()::text
    OR public.is_active_admin()
  );

DO $$
BEGIN
  IF to_regclass('public.party_modes') IS NOT NULL THEN
    CREATE POLICY v2_party_modes_select_anon ON public.party_modes
      FOR SELECT TO anon USING (is_active = TRUE);
    CREATE POLICY v2_party_modes_select_auth ON public.party_modes
      FOR SELECT TO authenticated USING (is_active = TRUE OR public.is_active_admin());
  END IF;
END $$;

-- Profiles (read own only; NO client UPDATE policy — updates strictly server-side)
CREATE POLICY v2_profiles_select ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid()::text OR public.is_active_admin());

-- Saved sets (strict owner isolation)
CREATE POLICY v2_saved_sets_select ON public.saved_sets
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());
CREATE POLICY v2_saved_sets_insert ON public.saved_sets
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid()::text);
CREATE POLICY v2_saved_sets_update ON public.saved_sets
  FOR UPDATE TO authenticated USING (user_id = auth.uid()::text) WITH CHECK (user_id = auth.uid()::text);
CREATE POLICY v2_saved_sets_delete ON public.saved_sets
  FOR DELETE TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

-- Private requests & AI party sessions
CREATE POLICY v2_song_requests_select ON public.song_requests
  FOR SELECT TO authenticated USING (
    session_id = ('user:' || auth.uid()::text)
    OR public.is_active_admin()
  );

CREATE POLICY v2_ai_sessions_select ON public.ai_party_sessions
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()::text
    OR public.is_active_admin()
  );

-- User-isolated telemetry, history, affinity, sessions, impressions, feedback & explanations
CREATE POLICY v2_playback_events_select ON public.playback_events
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_user_history_select ON public.user_playback_history
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_rec_events_select ON public.recommendation_events
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_music_profiles_select ON public.user_music_profiles
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_artist_affinity_select ON public.user_artist_affinity
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_genre_affinity_select ON public.user_genre_affinity
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_mood_affinity_select ON public.user_mood_affinity
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_language_affinity_select ON public.user_language_affinity
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_listening_sessions_select ON public.listening_sessions
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_rec_impressions_select ON public.recommendation_impressions
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_rec_feedback_select ON public.recommendation_feedback
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

CREATE POLICY v2_rec_explanations_select ON public.recommendation_explanations
  FOR SELECT TO authenticated USING (user_id = auth.uid()::text OR public.is_active_admin());

-- Internal / admin tables (no grants to anon or authenticated; RLS double-defense)
CREATE POLICY v2_app_settings_admin ON public.app_settings
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_audit_logs_admin ON public.admin_audit_logs
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_imports_admin ON public.music_source_imports
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_discovered_admin ON public.discovered_tracks
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_approvals_admin ON public.song_approvals
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_verifications_admin ON public.song_verifications
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_backfill_issues_admin ON public.migration_backfill_issues
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY v2_tune_votes_admin ON public.tune_votes
  FOR SELECT TO authenticated USING (public.is_active_admin());
