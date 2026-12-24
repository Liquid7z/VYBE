-- =============================================================================
-- VYBE Post-Migration Verification Script (FINAL REVIEWED v2.2)
-- File: supabase/migrations/006_post_migration_verification.sql
--
-- Run manually in Supabase SQL Editor AFTER executing 002_v2, 003_v2, 004, and 005.
-- Includes active assertions that RAISE EXCEPTION on failure (not just listings!).
-- All role-simulation checks run inside a transaction that ALWAYS rolls back.
-- =============================================================================

-- 1. Core Data Preservation Counts (compare against saved 000 preflight output!)
SELECT 'profiles' AS table_name, count(*)::bigint AS row_count FROM public.profiles
UNION ALL SELECT 'categories', count(*) FROM public.categories
UNION ALL SELECT 'songs_total', count(*) FROM public.songs
UNION ALL SELECT 'songs_active', count(*) FROM public.songs WHERE is_active = TRUE
UNION ALL SELECT 'smart_playlists', count(*) FROM public.smart_playlists
UNION ALL SELECT 'saved_sets', count(*) FROM public.saved_sets
UNION ALL SELECT 'tune_votes', count(*) FROM public.tune_votes
UNION ALL SELECT 'playback_events', count(*) FROM public.playback_events
UNION ALL SELECT 'ai_party_sessions', count(*) FROM public.ai_party_sessions
UNION ALL SELECT 'app_settings', count(*) FROM public.app_settings
UNION ALL SELECT 'admin_audit_logs', count(*) FROM public.admin_audit_logs
UNION ALL SELECT 'user_playback_history', count(*) FROM public.user_playback_history
UNION ALL SELECT 'discovered_tracks', count(*) FROM public.discovered_tracks
UNION ALL SELECT 'migration_backfill_issues', count(*) FROM public.migration_backfill_issues
ORDER BY table_name;

-- 2. Managed-table RLS check (must return ZERO rows!)
SELECT tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles', 'categories', 'party_modes', 'songs', 'saved_sets', 'smart_playlists',
    'tune_votes', 'song_requests', 'playback_events', 'ai_party_sessions', 'app_settings',
    'admin_audit_logs', 'music_source_imports', 'discovered_tracks', 'song_approvals',
    'song_verifications', 'user_playback_history', 'recommendation_events',
    'migration_backfill_issues', 'user_music_profiles', 'user_artist_affinity',
    'user_genre_affinity', 'user_mood_affinity', 'user_language_affinity',
    'listening_sessions', 'recommendation_impressions', 'recommendation_feedback',
    'recommendation_explanations'
  )
  AND rowsecurity = FALSE;

-- 3. Stale Policy Detector (MUST return ZERO rows — catches any leftover legacy policy!)
SELECT tablename, policyname, permissive, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles', 'categories', 'party_modes', 'songs', 'saved_sets', 'smart_playlists',
    'tune_votes', 'song_requests', 'playback_events', 'ai_party_sessions', 'app_settings',
    'admin_audit_logs', 'music_source_imports', 'discovered_tracks', 'song_approvals',
    'song_verifications', 'user_playback_history', 'recommendation_events',
    'migration_backfill_issues', 'user_music_profiles', 'user_artist_affinity',
    'user_genre_affinity', 'user_mood_affinity', 'user_language_affinity',
    'listening_sessions', 'recommendation_impressions', 'recommendation_feedback',
    'recommendation_explanations'
  )
  AND policyname NOT LIKE 'v2_%'
ORDER BY tablename, policyname;

-- 4. Effective Table Privilege Audit (MUST return ZERO rows! Includes PG17 MAINTAIN)
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
  AND (
    privilege_type IN ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
    OR (grantee IN ('PUBLIC', 'anon') AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE'))
    OR (grantee IN ('PUBLIC', 'anon') AND table_name IN (
      'profiles', 'saved_sets', 'song_requests', 'ai_party_sessions', 'playback_events',
      'app_settings', 'admin_audit_logs', 'music_source_imports', 'discovered_tracks',
      'song_approvals', 'song_verifications', 'user_playback_history',
      'migration_backfill_issues', 'user_music_profiles', 'user_artist_affinity',
      'user_genre_affinity', 'user_mood_affinity', 'user_language_affinity',
      'listening_sessions', 'recommendation_impressions', 'recommendation_feedback',
      'recommendation_explanations', 'tune_votes'
    ))
    OR (grantee = 'authenticated' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE') AND table_name <> 'saved_sets')
  )
ORDER BY table_name, grantee, privilege_type;

-- 4b. Verify service_role still holds SELECT/INSERT/UPDATE/DELETE on all managed tables
SELECT table_name, privilege_type
FROM (
  SELECT unnest(ARRAY[
    'profiles', 'categories', 'songs', 'saved_sets', 'smart_playlists', 'tune_votes',
    'song_requests', 'playback_events', 'ai_party_sessions', 'app_settings',
    'admin_audit_logs', 'music_source_imports', 'discovered_tracks', 'song_approvals',
    'song_verifications', 'user_playback_history', 'recommendation_events',
    'migration_backfill_issues', 'user_music_profiles', 'user_artist_affinity',
    'user_genre_affinity', 'user_mood_affinity', 'user_language_affinity',
    'listening_sessions', 'recommendation_impressions', 'recommendation_feedback',
    'recommendation_explanations'
  ]) AS table_name
) t
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS p(privilege_type)
WHERE to_regclass('public.' || t.table_name) IS NOT NULL
  AND NOT has_table_privilege('service_role', 'public.' || t.table_name, p.privilege_type);

-- 5. Sequence Privilege Audit (MUST return ZERO rows!)
SELECT object_name AS sequence_name, grantee, privilege_type
FROM information_schema.role_usage_grants
WHERE object_schema = 'public'
  AND object_type = 'SEQUENCE'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated')
ORDER BY object_name, grantee, privilege_type;

-- 6. Default Privileges Check (flags remaining anon/authenticated auto-grants for postgres & supabase_admin)
SELECT
  pg_get_userbyid(d.defaclrole) AS owner_role,
  CASE d.defaclobjtype
    WHEN 'r' THEN 'tables'
    WHEN 'S' THEN 'sequences'
    WHEN 'f' THEN 'functions'
    ELSE d.defaclobjtype::text
  END AS object_type,
  acl.grantee::regrole::text AS grantee,
  acl.privilege_type
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
CROSS JOIN LATERAL aclexplode(d.defaclacl) AS acl
WHERE n.nspname = 'public'
  AND pg_get_userbyid(d.defaclrole) IN ('postgres', 'supabase_admin')
  AND acl.grantee::regrole::text IN ('anon', 'authenticated')
ORDER BY owner_role, object_type, grantee, privilege_type;

-- 7. Function Execution Privilege Check on public.is_active_admin()
SELECT
  has_function_privilege('anon', 'public.is_active_admin()', 'EXECUTE') AS anon_exec_must_be_false,
  has_function_privilege('authenticated', 'public.is_active_admin()', 'EXECUTE') AS auth_exec_must_be_true,
  has_function_privilege('service_role', 'public.is_active_admin()', 'EXECUTE') AS service_exec_must_be_true;

-- 8. Eligible-vs-Migrated Backfill Parity Check
WITH eligible_hist AS (
  SELECT COALESCE(sum(jsonb_array_length(s.value)), 0)::bigint AS total
  FROM public.app_settings s
  INNER JOIN public.profiles p ON p.id = substring(s.key FROM length('user_history:') + 1)
  WHERE s.key LIKE 'user_history:%' AND jsonb_typeof(s.value) = 'array'
),
eligible_stg AS (
  SELECT COALESCE(sum(jsonb_array_length(s.value)), 0)::bigint AS total
  FROM public.app_settings s
  WHERE s.key = 'discover_staged_tracks' AND jsonb_typeof(s.value) = 'array'
)
SELECT
  (SELECT total FROM eligible_hist) AS eligible_history_items,
  (SELECT count(*) FROM public.user_playback_history) AS migrated_history_rows,
  (SELECT count(*) FROM public.migration_backfill_issues WHERE source_key LIKE 'user_history:%') AS quarantined_history_rows,
  (SELECT total FROM eligible_stg) AS eligible_staged_items,
  (SELECT count(*) FROM public.discovered_tracks) AS migrated_staged_rows,
  (SELECT count(*) FROM public.migration_backfill_issues WHERE source_key = 'discover_staged_tracks') AS quarantined_staged_rows;

-- 9. Active Transactional Access & Denial Assertions (ALWAYS rolled back!)
BEGIN;
  SET LOCAL ROLE anon;

  DO $$
  DECLARE
    v_cnt BIGINT;
    v_denied_tbl TEXT;
    v_private_tables TEXT[] := ARRAY[
      'app_settings', 'admin_audit_logs', 'profiles', 'saved_sets',
      'song_requests', 'ai_party_sessions', 'user_playback_history',
      'discovered_tracks', 'migration_backfill_issues'
    ];
  BEGIN
    -- Anon MUST be able to read active songs WITHOUT triggering is_active_admin permission error!
    SELECT count(*) INTO v_cnt FROM public.songs;
    RAISE NOTICE '[PASS] anon read active songs without function error (count=%)', v_cnt;

    -- Anon MUST be denied on every private/internal table
    FOREACH v_denied_tbl IN ARRAY v_private_tables LOOP
      BEGIN
        EXECUTE format('SELECT count(*) FROM public.%I', v_denied_tbl) INTO v_cnt;
        RAISE EXCEPTION '[FAIL] anon unexpectedly read public.%!', v_denied_tbl;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE '[PASS] anon denied SELECT on public.%', v_denied_tbl;
      END;
    END LOOP;
  END $$;
ROLLBACK;

BEGIN;
  SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated"}', true);

  DO $$
  DECLARE
    v_is_admin BOOLEAN;
    v_cnt BIGINT;
  BEGIN
    SELECT public.is_active_admin() INTO v_is_admin;
    IF v_is_admin IS DISTINCT FROM FALSE THEN
      RAISE EXCEPTION '[FAIL] synthetic non-admin evaluated is_active_admin() = %', v_is_admin;
    END IF;
    RAISE NOTICE '[PASS] synthetic non-admin is_active_admin() = FALSE';

    BEGIN
      EXECUTE 'UPDATE public.profiles SET role = ''admin''';
      RAISE EXCEPTION '[FAIL] authenticated unexpectedly had UPDATE on profiles!';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE '[PASS] authenticated denied UPDATE on public.profiles';
    END;

    SELECT count(*) INTO v_cnt FROM public.app_settings;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION '[FAIL] non-admin read % app_settings rows!', v_cnt;
    END IF;
    RAISE NOTICE '[PASS] non-admin blocked from public.app_settings (0 rows)';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE '[PASS] non-admin denied privilege on public.app_settings';
  END $$;
ROLLBACK;

-- 10. Repeat-execution idempotency check (manual step):
--     Re-run supabase/migrations/005_backfill_and_verification.sql once more.
--     Expected NOTICE: inserted=0 for both user_history and staged_tracks,
--     and unchanged row counts in Step 8.
