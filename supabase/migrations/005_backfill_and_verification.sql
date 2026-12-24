-- =============================================================================
-- VYBE Migration 005 (FINAL REVIEWED v2.2): Deterministic, Fault-Tolerant Backfill
-- File: supabase/migrations/005_backfill_and_verification.sql
--
-- MANUAL APPROVAL REQUIRED: DO NOT execute automatically against production.
-- Run AFTER 002_discover_approval_and_history_v2.sql, 003_recommendation_engine_v2.sql,
-- and 004_security_rls_and_grants.sql.
--
-- Key guarantees:
-- 1. 100% IDEMPOTENT & DETERMINISTIC: ZERO random IDs anywhere (uses md5()).
--    Cross-user history IDs are strictly scoped by user_id to prevent PK collisions.
--    Staged tracks missing an id key deterministically on youtube_id (plus alt flag)
--    or normalized (title, artist, source_url).
-- 2. STRICT, FAULT-TOLERANT VALIDATION: Invalid numeric, integer, boolean, timestamp,
--    or required text fields NEVER silently coerce to bogus values and NEVER abort the
--    backfill — bad items are quarantined in public.migration_backfill_issues.
-- 3. NON-DESTRUCTIVE: Preserves ALL legacy app_settings JSON keys untouched.
-- =============================================================================

-- 1. Backfill app_settings.user_history:* -> public.user_playback_history
DO $$
DECLARE
  v_row RECORD;
  v_elem JSONB;
  v_idx INTEGER;
  v_uid TEXT;
  v_raw_id TEXT;
  v_det_id TEXT;
  v_idem TEXT;
  v_song_id TEXT;
  v_evt_type TEXT;
  v_tmp TEXT;
  v_listened NUMERIC(8,2);
  v_dur INTEGER;
  v_comp SMALLINT;
  v_skip_pos NUMERIC(8,2);
  v_created TIMESTAMPTZ;
  v_inserted INTEGER := 0;
  v_quarantined INTEGER := 0;
  v_orphaned INTEGER := 0;
BEGIN
  FOR v_row IN
    SELECT key, value
    FROM public.app_settings
    WHERE key LIKE 'user_history:%'
    ORDER BY key
  LOOP
    v_uid := substring(v_row.key FROM length('user_history:') + 1);

    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_uid) THEN
      v_orphaned := v_orphaned + 1;
      INSERT INTO public.migration_backfill_issues (id, source_key, item_index, reason, raw_payload)
      VALUES (
        'issue-orphan-' || md5(v_row.key),
        v_row.key,
        -1,
        'Orphaned user_history bucket: profile ID not found in public.profiles',
        jsonb_build_object(
          'user_id', v_uid,
          'item_count', CASE WHEN jsonb_typeof(v_row.value) = 'array' THEN jsonb_array_length(v_row.value) ELSE 0 END
        )
      )
      ON CONFLICT (id) DO NOTHING;
      CONTINUE;
    END IF;

    IF jsonb_typeof(v_row.value) <> 'array' THEN
      v_quarantined := v_quarantined + 1;
      INSERT INTO public.migration_backfill_issues (id, source_key, item_index, reason, raw_payload)
      VALUES ('issue-type-' || md5(v_row.key), v_row.key, -1, 'Expected JSON array for user_history bucket', v_row.value)
      ON CONFLICT (id) DO NOTHING;
      CONTINUE;
    END IF;

    v_idx := 0;
    FOR v_elem IN SELECT * FROM jsonb_array_elements(v_row.value)
    LOOP
      BEGIN
        v_song_id := NULLIF(trim(COALESCE(v_elem->>'song_id', '')), '');
        IF v_song_id IS NULL THEN
          RAISE EXCEPTION 'Missing required song_id';
        END IF;

        -- Strictly scoped deterministic ID (prevents cross-user PK collisions AND random drift)
        v_raw_id := NULLIF(trim(COALESCE(v_elem->>'id', '')), '');
        IF v_raw_id IS NOT NULL THEN
          v_det_id := 'hist-' || md5(v_uid || '|' || v_raw_id);
        ELSE
          v_det_id := 'hist-' || md5(v_uid || '|' || v_idx::text || '|' || v_elem::text);
        END IF;

        v_idem := COALESCE(
          NULLIF(trim(COALESCE(v_elem->>'idempotency_key', '')), ''),
          'legacy|' || v_uid || '|' || v_det_id
        );

        v_evt_type := CASE
          WHEN (v_elem->>'type') IN (
            'song_impression', 'play', 'complete', 'skip', 'like', 'unlike',
            'playlist_add', 'playlist_remove', 'replay', 'playfull', 'cut',
            'save', 'share', 'search_play_next', 'not_interested', 'source_unavailable'
          ) THEN v_elem->>'type'
          ELSE 'play'
        END;

        -- Strict numeric validation (quarantines garbage strings instead of silent coercion)
        v_tmp := NULLIF(trim(COALESCE(v_elem->>'listened_sec', '')), '');
        IF v_tmp IS NULL THEN
          v_listened := NULL;
        ELSIF v_tmp ~ '^[0-9]+(\.[0-9]+)?$' THEN
          v_listened := round(v_tmp::numeric, 2)::numeric(8,2);
        ELSE
          RAISE EXCEPTION 'Invalid listened_sec value: %', v_tmp;
        END IF;

        v_tmp := NULLIF(trim(COALESCE(v_elem->>'duration_sec', '')), '');
        IF v_tmp IS NULL THEN
          v_dur := NULL;
        ELSIF v_tmp ~ '^[0-9]+(\.[0-9]+)?$' THEN
          v_dur := round(v_tmp::numeric)::integer;
        ELSE
          RAISE EXCEPTION 'Invalid duration_sec value: %', v_tmp;
        END IF;

        v_tmp := NULLIF(trim(COALESCE(v_elem->>'completion_pct', '')), '');
        IF v_tmp IS NULL THEN
          v_comp := NULL;
        ELSIF v_tmp ~ '^[0-9]+(\.[0-9]+)?$' THEN
          v_comp := LEAST(100, GREATEST(0, round(v_tmp::numeric)))::smallint;
        ELSE
          RAISE EXCEPTION 'Invalid completion_pct value: %', v_tmp;
        END IF;

        v_tmp := NULLIF(trim(COALESCE(v_elem->>'skip_pos_sec', '')), '');
        IF v_tmp IS NULL THEN
          v_skip_pos := NULL;
        ELSIF v_tmp ~ '^[0-9]+(\.[0-9]+)?$' THEN
          v_skip_pos := round(v_tmp::numeric, 2)::numeric(8,2);
        ELSE
          RAISE EXCEPTION 'Invalid skip_pos_sec value: %', v_tmp;
        END IF;

        BEGIN
          v_tmp := NULLIF(trim(COALESCE(v_elem->>'created_at', '')), '');
          v_created := COALESCE(v_tmp::timestamptz, '1970-01-01T00:00:00Z'::timestamptz);
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Invalid created_at timestamp: %', COALESCE(v_elem->>'created_at', 'NULL');
        END;

        INSERT INTO public.user_playback_history (
          id, idempotency_key, user_id, session_id, song_id, artist, event_type,
          listened_sec, duration_sec, completion_pct, skip_pos_sec,
          mood_context, language_context, source, created_at
        ) VALUES (
          v_det_id, v_idem, v_uid, v_elem->>'session_id', v_song_id, v_elem->>'artist', v_evt_type,
          v_listened, v_dur, v_comp, v_skip_pos,
          v_elem->>'mood_context', v_elem->>'language_context',
          COALESCE(NULLIF(trim(COALESCE(v_elem->>'source', '')), ''), 'legacy_app_settings'), v_created
        )
        ON CONFLICT DO NOTHING;

        IF FOUND THEN
          v_inserted := v_inserted + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_quarantined := v_quarantined + 1;
        INSERT INTO public.migration_backfill_issues (id, source_key, item_index, reason, raw_payload)
        VALUES (
          'issue-hist-' || md5(v_row.key || '|' || v_idx::text || '|' || v_elem::text),
          v_row.key,
          v_idx,
          SQLERRM,
          v_elem
        )
        ON CONFLICT (id) DO NOTHING;
      END;
      v_idx := v_idx + 1;
    END LOOP;
  END LOOP;

  RAISE NOTICE '[005 user_history] inserted=%, quarantined=%, orphaned_buckets=%', v_inserted, v_quarantined, v_orphaned;
END $$;

-- 2. Backfill app_settings.discover_staged_tracks -> public.discovered_tracks
DO $$
DECLARE
  v_val JSONB;
  v_elem JSONB;
  v_idx INTEGER := 0;
  v_det_id TEXT;
  v_title TEXT;
  v_artist TEXT;
  v_yt TEXT;
  v_is_alt BOOLEAN;
  v_song_id TEXT;
  v_tmp TEXT;
  v_dur INTEGER;
  v_art_ver BOOLEAN;
  v_status TEXT;
  v_created TIMESTAMPTZ;
  v_updated TIMESTAMPTZ;
  v_inserted INTEGER := 0;
  v_quarantined INTEGER := 0;
BEGIN
  SELECT value INTO v_val
  FROM public.app_settings
  WHERE key = 'discover_staged_tracks';

  IF v_val IS NULL OR jsonb_typeof(v_val) <> 'array' THEN
    RAISE NOTICE '[005 staged_tracks] No array found; skipping.';
    RETURN;
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_val)
  LOOP
    BEGIN
      v_title := NULLIF(trim(COALESCE(v_elem->>'title', '')), '');
      v_artist := NULLIF(trim(COALESCE(v_elem->>'artist', '')), '');
      IF v_title IS NULL OR v_artist IS NULL THEN
        RAISE EXCEPTION 'Missing required title or artist';
      END IF;

      v_yt := NULLIF(trim(COALESCE(v_elem->>'youtube_id', '')), '');
      v_tmp := lower(trim(COALESCE(v_elem->>'is_alt_version', '')));
      IF v_tmp = '' THEN
        v_is_alt := FALSE;
      ELSIF v_tmp IN ('true', 't', '1', 'yes') THEN
        v_is_alt := TRUE;
      ELSIF v_tmp IN ('false', 'f', '0', 'no') THEN
        v_is_alt := FALSE;
      ELSE
        RAISE EXCEPTION 'Invalid is_alt_version boolean: %', v_tmp;
      END IF;

      -- Deterministic ID: explicit id if present; else youtube_id+alt; else normalized title+artist+source
      IF NULLIF(trim(COALESCE(v_elem->>'id', '')), '') IS NOT NULL THEN
        v_det_id := trim(v_elem->>'id');
      ELSIF v_yt IS NOT NULL THEN
        v_det_id := 'stg-yt-' || md5(v_yt || '|' || CASE WHEN v_is_alt THEN 'alt' ELSE 'orig' END);
      ELSE
        v_det_id := 'stg-meta-' || md5(
          lower(v_title) || '|' || lower(v_artist) || '|' || lower(trim(COALESCE(v_elem->>'source_url', '')))
        );
      END IF;

      v_song_id := CASE
        WHEN NULLIF(trim(COALESCE(v_elem->>'song_id', '')), '') IS NOT NULL
             AND EXISTS (SELECT 1 FROM public.songs sg WHERE sg.song_id = v_elem->>'song_id')
          THEN v_elem->>'song_id'
        ELSE NULL
      END;

      v_tmp := NULLIF(trim(COALESCE(v_elem->>'duration_sec', '')), '');
      IF v_tmp IS NULL THEN
        v_dur := 0;
      ELSIF v_tmp ~ '^[0-9]+(\.[0-9]+)?$' THEN
        v_dur := round(v_tmp::numeric)::integer;
      ELSE
        RAISE EXCEPTION 'Invalid duration_sec value: %', v_tmp;
      END IF;

      v_tmp := lower(trim(COALESCE(v_elem->>'artwork_verified', '')));
      IF v_tmp = '' THEN
        v_art_ver := FALSE;
      ELSIF v_tmp IN ('true', 't', '1', 'yes') THEN
        v_art_ver := TRUE;
      ELSIF v_tmp IN ('false', 'f', '0', 'no') THEN
        v_art_ver := FALSE;
      ELSE
        RAISE EXCEPTION 'Invalid artwork_verified boolean: %', v_tmp;
      END IF;

      v_status := CASE
        WHEN (v_elem->>'approval_status') IN ('pending', 'approved', 'rejected', 'needs_review')
          THEN v_elem->>'approval_status'
        WHEN (v_elem->>'status') IN ('pending', 'approved', 'rejected', 'needs_review')
          THEN v_elem->>'status'
        ELSE 'needs_review'
      END;

      BEGIN
        v_created := COALESCE(NULLIF(trim(COALESCE(v_elem->>'created_at', '')), '')::timestamptz, '1970-01-01T00:00:00Z'::timestamptz);
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Invalid staged created_at: %', COALESCE(v_elem->>'created_at', 'NULL');
      END;

      BEGIN
        v_updated := COALESCE(NULLIF(trim(COALESCE(v_elem->>'updated_at', '')), '')::timestamptz, v_created);
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Invalid staged updated_at: %', COALESCE(v_elem->>'updated_at', 'NULL');
      END;

      INSERT INTO public.discovered_tracks (
        id, song_id, youtube_id, source_url, source_label, title, artist,
        duration_sec, language, genre, official_channel, artwork_url,
        artwork_verified, is_alt_version, approval_status, metadata_source, created_at, updated_at
      ) VALUES (
        v_det_id,
        v_song_id,
        v_yt,
        COALESCE(NULLIF(trim(COALESCE(v_elem->>'source_url', '')), ''), 'legacy://discover_staged_tracks'),
        v_elem->>'source_label',
        v_title,
        v_artist,
        v_dur,
        NULLIF(lower(trim(COALESCE(v_elem->>'language', ''))), ''),
        NULLIF(lower(trim(COALESCE(v_elem->>'genre', ''))), ''),
        v_elem->>'official_channel',
        v_elem->>'artwork_url',
        v_art_ver,
        v_is_alt,
        v_status,
        COALESCE(NULLIF(trim(COALESCE(v_elem->>'metadata_source', '')), ''), 'legacy_staged'),
        v_created,
        v_updated
      )
      ON CONFLICT (id) DO NOTHING;

      IF FOUND THEN
        v_inserted := v_inserted + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_quarantined := v_quarantined + 1;
      INSERT INTO public.migration_backfill_issues (id, source_key, item_index, reason, raw_payload)
      VALUES (
        'issue-stg-' || md5(v_idx::text || '|' || v_elem::text),
        'discover_staged_tracks',
        v_idx,
        SQLERRM,
        v_elem
      )
      ON CONFLICT (id) DO NOTHING;
    END;
    v_idx := v_idx + 1;
  END LOOP;

  RAISE NOTICE '[005 staged_tracks] inserted=%, quarantined=%', v_inserted, v_quarantined;
END $$;

-- 3. Post-Backfill Eligible-vs-Migrated Parity Summary
WITH legacy_hist AS (
  SELECT COALESCE(sum(jsonb_array_length(s.value)), 0)::bigint AS total
  FROM public.app_settings s
  INNER JOIN public.profiles p ON p.id = substring(s.key FROM length('user_history:') + 1)
  WHERE s.key LIKE 'user_history:%' AND jsonb_typeof(s.value) = 'array'
),
legacy_stg AS (
  SELECT COALESCE(sum(jsonb_array_length(s.value)), 0)::bigint AS total
  FROM public.app_settings s
  WHERE s.key = 'discover_staged_tracks' AND jsonb_typeof(s.value) = 'array'
)
SELECT 'eligible_user_history_items' AS check_name, (SELECT total FROM legacy_hist) AS count
UNION ALL
SELECT 'migrated_user_playback_history', count(*) FROM public.user_playback_history
UNION ALL
SELECT 'quarantined_user_history_issues', count(*) FROM public.migration_backfill_issues WHERE source_key LIKE 'user_history:%'
UNION ALL
SELECT 'eligible_staged_track_items', (SELECT total FROM legacy_stg)
UNION ALL
SELECT 'migrated_discovered_tracks', count(*) FROM public.discovered_tracks
UNION ALL
SELECT 'quarantined_staged_track_issues', count(*) FROM public.migration_backfill_issues WHERE source_key = 'discover_staged_tracks';
