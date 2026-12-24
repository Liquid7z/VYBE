-- =============================================================================
-- VYBE Read-Only Preflight Compatibility & Security Check (v2.2)
-- File: supabase/migrations/000_preflight_checks_readonly.sql
--
-- SAFE: 100% READ-ONLY (SELECT statements only — zero DDL, zero DML).
-- Run manually in Supabase SQL Editor BEFORE applying migrations 002–005.
-- SAVE THE FULL OUTPUT — required for rollback reference.
-- =============================================================================

-- 1. Core table existence & exact column data types
SELECT
  t.table_name,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default
FROM information_schema.tables t
LEFT JOIN information_schema.columns c
  ON c.table_schema = t.table_schema AND c.table_name = t.table_name
WHERE t.table_schema = 'public'
  AND t.table_name IN (
    'profiles', 'categories', 'party_modes', 'songs', 'saved_sets',
    'smart_playlists', 'tune_votes', 'song_requests', 'playback_events',
    'ai_party_sessions', 'app_settings', 'admin_audit_logs',
    'discovered_tracks', 'user_playback_history', 'listening_sessions'
  )
ORDER BY t.table_name, c.ordinal_position;

-- 2. Existing RLS state on all public tables
SELECT schemaname, tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 3. ALL existing permissive and restrictive RLS policies (permissive policies OR together!)
SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 4. Effective table privileges for PUBLIC, anon, authenticated, service_role
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 5. Effective sequence privileges in public schema
SELECT
  object_name AS sequence_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_usage_grants
WHERE object_schema = 'public'
  AND object_type = 'SEQUENCE'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY object_name, grantee
ORDER BY object_name, grantee;

-- 6. Default privileges in schema public (shows auto-grants on future tables/sequences)
SELECT
  pg_get_userbyid(d.defaclrole) AS owner_role,
  n.nspname AS schema_name,
  d.defaclobjtype AS object_type,
  d.defaclacl AS default_acl
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public' OR d.defaclnamespace = 0
ORDER BY owner_role, object_type;

-- 7. Existing foreign keys in public schema
SELECT
  tc.table_name,
  kcu.column_name,
  ccu.table_name AS foreign_table_name,
  ccu.column_name AS foreign_column_name,
  tc.constraint_name
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
ORDER BY tc.table_name, kcu.column_name;

-- 8. Profile ID shape audit (confirms non-UUID IDs such as usr_* exist)
SELECT
  count(*) AS total_profiles,
  count(*) FILTER (
    WHERE id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) AS uuid_shaped_ids,
  count(*) FILTER (
    WHERE id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) AS non_uuid_ids,
  count(*) FILTER (WHERE role = 'admin' AND is_active = TRUE) AS active_admins
FROM public.profiles;

-- 9. Duplicate, orphan & ownership-shape audit
SELECT 'duplicate_profile_emails' AS check_name, count(*) AS issue_count
FROM (SELECT lower(email) FROM public.profiles GROUP BY lower(email) HAVING count(*) > 1) d
UNION ALL
SELECT 'duplicate_playlist_slugs', count(*)
FROM (SELECT slug FROM public.smart_playlists GROUP BY slug HAVING count(*) > 1) p
UNION ALL
SELECT 'legacy_email_created_by_playlists', count(*)
FROM public.smart_playlists WHERE created_by LIKE '%@%'
UNION ALL
SELECT 'orphaned_saved_sets', count(*)
FROM public.saved_sets s LEFT JOIN public.profiles p ON p.id = s.user_id WHERE p.id IS NULL
UNION ALL
SELECT 'active_songs_under_60s', count(*)
FROM public.songs WHERE is_active = TRUE AND duration_sec < 60
UNION ALL
SELECT 'duplicate_primary_youtube_ids_active', count(*)
FROM (
  SELECT youtube_ids->>0 AS yt0
  FROM public.songs
  WHERE is_active = TRUE AND jsonb_array_length(youtube_ids) > 0
  GROUP BY youtube_ids->>0 HAVING count(*) > 1
) y;

-- 10. Backfill eligibility check for app_settings.user_history:*
SELECT
  s.key,
  substring(s.key FROM length('user_history:') + 1) AS target_user_id,
  (p.id IS NOT NULL) AS profile_exists,
  jsonb_typeof(s.value) AS json_type,
  CASE WHEN jsonb_typeof(s.value) = 'array' THEN jsonb_array_length(s.value) ELSE 0 END AS total_items,
  (
    SELECT count(*)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) elem
    WHERE COALESCE(trim(elem->>'song_id'), '') = ''
  ) AS missing_song_id,
  (
    SELECT count(*)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) elem
    WHERE COALESCE(trim(elem->>'id'), '') = ''
  ) AS missing_item_id
FROM public.app_settings s
LEFT JOIN public.profiles p
  ON p.id = substring(s.key FROM length('user_history:') + 1)
WHERE s.key LIKE 'user_history:%'
ORDER BY s.key;

-- 11. Backfill eligibility check for app_settings.discover_staged_tracks
SELECT
  jsonb_typeof(s.value) AS json_type,
  CASE WHEN jsonb_typeof(s.value) = 'array' THEN jsonb_array_length(s.value) ELSE 0 END AS total_items,
  (
    SELECT count(*)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) elem
    WHERE COALESCE(trim(elem->>'id'), '') = ''
  ) AS missing_item_id,
  (
    SELECT count(*)
    FROM (
      SELECT elem->>'youtube_id'
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) elem
      WHERE COALESCE(trim(elem->>'youtube_id'), '') <> ''
      GROUP BY elem->>'youtube_id' HAVING count(*) > 1
    ) dups
  ) AS duplicate_youtube_ids
FROM public.app_settings s
WHERE s.key = 'discover_staged_tracks';
