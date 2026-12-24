# VYBE — Production Security Audit, Remediation & Deployment Guide

> **Safety Notice:** No SQL migrations were executed against production, no secrets were exposed, and **nothing was pushed to GitHub or deployed**.
> A local backup branch `backup/pre-security-upgrade` was created at commit `32e6510`.

---

## 1. Security Audit Findings & Status

### CRITICAL

| # | Finding | Location | Fix Applied |
| --- | --- | --- | --- |
| C1 | Hardcoded session secret fallback (`"liquid-chrome-local-dev-secret-change-in-prod"`) allowed token forgery if env var was missing | `src/lib/auth/session.ts` | Removed hardcoded secret. Fails closed in production when `LIQUID_CHROME_SESSION_SECRET` is missing or `< 24` chars; local dev uses random ephemeral secret per process |
| C2 | Trusted user-editable Supabase `user_metadata.role === "admin"` for admin privileges | `src/lib/auth/session.ts` | Removed `user_metadata` role check. Only server-controlled `app_metadata.role` is inspected, and `requireAdmin()` enforces live DB profile lookup |
| C3 | Admin guard fell back to token role (`profile?.role ?? identity.role`) when DB profile lookup failed or returned `null` | `src/lib/auth/admin-guard.ts` | Fail-closed: denies `403`/`503` if DB profile is missing, inactive, non-admin, or lookup fails |
| C4 | Spoofable `Host: localhost` header bypassed admin authentication to overwrite global song hooks | `src/app/api/cues/route.ts` | Removed `Host` / `localhost` bypass completely; enforces `requireAdmin()` + Zod + body size limit |
| C5 | Public `POST /api/music/search` inserted arbitrary user-supplied JSON directly into active global `public.songs` | `src/app/api/music/search/route.ts` | Blocked catalogue writes from public route. Logs searches to `app_settings.user_searched_songs` and returns temporary non-catalogue track (`temporary: true, approved: false`) so Play Next continues working |
| C6 | Unauthenticated `POST`/`DELETE /api/playlists` allowed anyone to overwrite or delete global curated playlists | `src/app/api/playlists/route.ts` | Requires authentication for all writes, verified DB Admin role for global `curated`/`is_featured` playlists, and owner check (`created_by`) for user playlists |
| C7 | SQL migrations `002` & `003` used `UUID` foreign keys referencing `public.profiles(id)` which is `TEXT` in live `001` schema, and redefined conflicting `admin_audit_logs` | `supabase/migrations/002_*.sql`, `003_*.sql` | Created corrected `002_discover_approval_and_history_v2.sql` and `003_recommendation_engine_v2.sql` using `TEXT` FKs, `ALTER TABLE` reconciliation for `admin_audit_logs`, `NULL` default language, `UNIQUE(session_key)`, and idempotency partial unique indexes |

### HIGH

| # | Finding | Location | Fix Applied |
| --- | --- | --- | --- |
| H1 | `GET /api/requests` publicly leaked all users' song requests | `src/app/api/requests/route.ts` | Requires auth (`401`); admins see all, users see only `session_id = user:<uid>` |
| H2 | `GET /api/ai/party` publicly leaked all users' AI party prompts | `src/app/api/ai/party/route.ts` | Requires auth (`401`); admins see all, users see only `user_id = identity.uid` |
| H3 | Production repository silently fell back to SQLite / ephemeral Memory when Supabase errored or returned 0 songs | `src/lib/db/repository.ts` | Production (`NODE_ENV === "production"`) throws explicit error instead of silently falling back |
| H4 | Production login allowed standalone passwordless fallback if Supabase was unconfigured | `src/app/api/auth/login/route.ts` | Fails closed (`503`) in production when Supabase Auth is unavailable; added rate limiting and body size limit |
| H5 | Live RLS & privilege gaps (no comprehensive least-privilege `REVOKE`s on internal tables for `anon`) | `supabase/migrations/004_security_rls_and_grants.sql` | Added dedicated non-destructive security migration enabling RLS on all 26 tables, `public.is_active_admin()` helper, `auth.uid()::text` ownership policies, and targeted `REVOKE`s |
| H6 | Missing runtime `server-only` guards and conflated auth vs admin DB config | `src/lib/supabase/server.ts`, `src/lib/auth/*`, `src/lib/security/rate-limit.ts` | Added runtime browser-import throws + separated `getSupabaseAuthConfig()` / `isSupabaseAuthConfigured()` from `getSupabaseAdminDbConfig()` / `isSupabaseAdminDbConfigured()` |

### MEDIUM & LOW

| # | Finding | Fix Applied |
| --- | --- | --- |
| M1 | Missing rate limiting, body size limits & Zod validation on public write routes | Added `src/lib/security/rate-limit.ts` and applied to `/api/auth/login`, `/api/music/search`, `/api/playlists`, `/api/requests`, `/api/ai/party`, `/api/cues`, `/api/vote`, `/api/reports`, `/api/events` |
| M2 | `/api/autoplay` trusted client-supplied seed song metadata | Validated seed against authoritative `ctx.songsById` record when present |
| M3 | Missing `scripts/verify-db.ts` (`npm run test:db` target broken) | Created read-only `scripts/verify-db.ts` verifying all 11 core tables, `<60s` tracks, and 12 pending v2 tables |
| M4 | Missing ESLint config (`npm run lint` prompted interactively) | Added `eslint.config.mjs` and fixed the single ESLint error (`prefer-const` in `src/app/tune/page.tsx`) |
| M5 | Missing `.env.example` | Added `.env.example` with safe placeholders only |
| L1 | No session token rotation / invalidation mechanism | Added `sv` (session version) claim driven by `LIQUID_CHROME_SESSION_VERSION` env var |

---

## 2. Database Table Security & RLS Matrix (`004_security_rls_and_grants.sql`)

| Table | RLS | Public (`anon`) | Authenticated User | Admin | Service Role |
| --- | :---: | --- | --- | --- | --- |
| `songs`, `categories` | Enabled | SELECT active only | SELECT active only | ALL | ALL |
| `smart_playlists` | Enabled | SELECT `is_featured = TRUE` | SELECT featured/own; write own non-curated | ALL | ALL |
| `profiles` | Enabled | None | SELECT own (`id = auth.uid()::text`) | ALL | ALL |
| `saved_sets` | Enabled | None (revoked) | ALL own (`user_id = auth.uid()::text`) | ALL | ALL |
| `song_requests` | Enabled | None (revoked) | SELECT own (`user:<uid>`) | ALL | ALL |
| `ai_party_sessions` | Enabled | None (revoked) | SELECT own (`user_id = auth.uid()::text`) | ALL | ALL |
| `playback_events` | Enabled | None | SELECT own | ALL | ALL |
| `user_playback_history`, `user_*_affinity`, `user_music_profiles`, `listening_sessions`, `recommendation_feedback` | Enabled | None (revoked) | ALL own (`user_id = auth.uid()::text`) | ALL | ALL |
| `recommendation_events`, `recommendation_impressions`, `recommendation_explanations` | Enabled | None | SELECT own | ALL | ALL |
| `app_settings`, `admin_audit_logs`, `music_source_imports`, `discovered_tracks`, `song_approvals`, `song_verifications` | Enabled | None (revoked) | None (writes revoked) | ALL | ALL |

---

## 3. Manual Production Deployment Checklist (Requires Approval)

1. **Back up live Supabase database** (`pg_dump` or Supabase Dashboard backup).
2. **Verify required Vercel environment variables:**
   - `LIQUID_CHROME_SESSION_SECRET` (strong random `>= 24` chars — required in prod!)
   - `LIQUID_CHROME_SESSION_VERSION=1` (bump to `2` to invalidate all old cookies)
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `NEXT_PUBLIC_APP_URL` (production domain without trailing slash)
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` (optional bootstrap; keep strong)
3. **Run SQL migrations manually in Supabase SQL Editor in EXACT order:**
   1. `supabase/migrations/002_discover_approval_and_history_v2.sql`
   2. `supabase/migrations/003_recommendation_engine_v2.sql`
   3. `supabase/migrations/004_security_rls_and_grants.sql`
   4. `supabase/migrations/005_backfill_and_verification.sql`
4. **Verify row counts** returned by the verification queries at the end of `005_backfill_and_verification.sql` and re-run `npm run test:db`.
5. **Confirm `app_settings` legacy JSON keys remain intact** until relational reads are verified in staging/production.
6. **Deploy updated Next.js build** after approving Git commit & push.
7. **Smoke-test post-deploy:**
   - Unauthenticated `GET /api/admin/overview`, `GET /api/requests`, `GET /api/ai/party` → `401`
   - Non-admin `POST /api/cues` → `403`
   - Public `POST /api/music/search` → returns `{ temporary: true, approved: false }` (never mutates `songs`)
   - Discover & Autoplay strict Assamese/Bengali/Hindi/English & mood filtering
   - User login, logout, like, skip, and replay persistence

---

## 4. Rollback & Recovery Plan (Honest Non-Reversible Assessment)

> **Important:** DDL migrations (`002_v2`, `003_v2`, `004`, `005`) are **NOT automatically reversible**. Do not assume additive schema/policy/grant changes can be undone without a verified backup or explicit down-migration.

- **Before applying ANY migration (Mandatory Manual Gate):**
  1. Take a full `pg_dump` snapshot or verify Supabase Point-in-Time Recovery (PITR) is active.
  2. Run `supabase/migrations/000_preflight_checks_readonly.sql` and **save its output** (especially existing `pg_policies`, `role_table_grants`, and baseline row counts).
- **Exact manual execution order:**
  1. `000_preflight_checks_readonly.sql` (read-only)
  2. `002_discover_approval_and_history_v2.sql`
  3. `003_recommendation_engine_v2.sql`
  4. `004_security_rls_and_grants.sql`
  5. `005_backfill_and_verification.sql` (run **twice** to confirm `inserted=0` on second run)
  6. `006_post_migration_verification.sql` (verify RLS, zero stale policies, zero excess grants, data parity)
- **Code rollback:** Revert to local backup branch `backup/pre-security-upgrade` (`32e6510`) or redeploy previous Vercel build.
- **Policy/grant rollback:** Re-apply the exact prior `pg_policies` and `role_table_grants` definitions saved from `000_preflight_checks_readonly.sql` **only after assessing risk** (do NOT blindly restore `"Users update own profile"` without a `role` column guard).
- **Data/schema recovery:** All legacy `app_settings` JSON keys remain intact. For full schema rollback, restore the pre-migration `pg_dump`/PITR snapshot into a staging project first and verify row counts before promoting.
- **Emergency session revocation:** Increment `LIQUID_CHROME_SESSION_VERSION` in production env and redeploy — immediately invalidates all previously signed `lc_session` cookies.

---

## 4b. Final Independent Audit Fixes (v2.2)

1. **Critical `anon` RLS Function-Permission Fix (`004`):** Split public-read policies into `TO anon` (pure `is_active = TRUE` / `is_featured = TRUE` — **never** calls `public.is_active_admin()`) vs `TO authenticated` (may call `is_active_admin()`), preventing PostgreSQL `permission denied for function is_active_admin` errors on anonymous reads.
2. **Sequence, Default-ACL & `service_role` Hardening (`004`):** Explicitly revokes `ALL PRIVILEGES` on all sequences in `public` from `PUBLIC, anon, authenticated`, hardens `ALTER DEFAULT PRIVILEGES` for the executing role, and explicitly ensures `service_role` retains `SELECT, INSERT, UPDATE, DELETE` + sequence privileges on all managed tables.
3. **Partial-Table Reconciliation (`002_v2` & `003_v2`):** Drops `NOT NULL` alongside `DROP DEFAULT` on `discovered_tracks.language`, adds missing CHECK constraint & columns idempotently, and guards partial unique index creation against pre-existing duplicates (`listening_sessions.session_key`, `playback_events.idempotency_key`, `recommendation_feedback.idempotency_key`, `user_playback_history.idempotency_key`).
4. **Scoped Deterministic Backfill & Strict Quarantine (`005`):** Scopes `user_history` IDs by `v_uid` (`hist-<md5(uid|raw_id)>`) to eliminate cross-user PK collisions, keys staged tracks deterministically on `(youtube_id, is_alt_version)` when `id` is absent, and strictly quarantines malformed numeric, boolean, timestamp, or required-field entries into `migration_backfill_issues`.
5. **Active Verification Assertions (`000` & `006`):** `000` audits sequence grants and legacy email-based `smart_playlists.created_by`; `006` filters explicitly for stale non-`v2_*` policies, checks `has_function_privilege` and `role_usage_grants`, compares eligible-vs-migrated parity, and runs rolled-back `insufficient_privilege` assertions as both `anon` and synthetic non-admin `authenticated`.
6. **Zero Direct Browser Supabase Queries:** Confirmed via repo-wide scan that zero client components call `createSupabaseBrowserClient()` or `.from(...)` directly — all DB operations route through server-side Next.js API handlers.

---

## 5. Remaining Risks & Unresolved Assumptions

- **Per-instance rate limiter:** `src/lib/security/rate-limit.ts` uses in-memory sliding windows per serverless instance; for strict global DDoS/brute-force protection across multiple Vercel regions, pair with Upstash Redis / Vercel WAF.
- **Compile-time `server-only` package:** Modules enforce runtime browser-import throws today; installing the `server-only` npm package adds compile-time bundler enforcement.
- **`profiles.id` vs `auth.uid()` assumption:** Migration `004` assumes Supabase Auth users match `profiles.id = auth.uid()::text`. Verify any legacy manually-created `usr_*` admin profiles before relying on direct client-side Supabase RLS queries (server-side API routes use `service_role` + `requireAdmin()`).
- **Existing `<img>` & unused-var lint warnings:** ESLint passes with `0` errors (`LINT_EXIT=0`); non-blocking warnings remain in legacy UI components.
- **Cross-request event idempotency:** Enforced in `app_settings.user_history:<uid>` today via `idempotency_key`; full relational uniqueness on `playback_events` and `user_playback_history` activates automatically once migrations `002_v2` and `003_v2` are executed manually.
