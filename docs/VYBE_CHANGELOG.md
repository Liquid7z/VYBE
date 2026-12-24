# VYBE — Changelog (V2 Refinement & Consolidation)

**Model Version:** `vybe-rec-v2.0.0`  
**Status:** Implemented locally — **not committed or pushed to Git**.

---

## Added
- Modular unified recommendation engine under `src/lib/music/recommendation/`:
  - `types.ts`, `events.ts`, `profile.ts`, `context.ts`, `filters.ts`, `scoring.ts`, `sequence.ts`, `explanations.ts`, `service.ts`, `server-loader.ts`, `evaluation.ts`.
- Pure `src/lib/music/approval-guards.ts` (zero `next/headers` / Supabase imports) so approval and duplicate-version guards work in both runtime routes and pure Node tests.
- `tests/ts-loader.mjs` (Node v24 `module.registerHooks` loader resolving `@/*` and extensionless TS imports cleanly).
- Admin analytics diagnostics in `src/app/api/admin/analytics/route.ts`: `modelVersion`, live `migrationStatus` probes (`001`/`002`/`003`), `impressionsVsPlays`, `brokenSources`, and `catalogueCoverage` by `genre` and `source`.
- Canonical client telemetry fields (`idempotency_key`, `playback_source`, `mood_context`, `language_context`) in `src/lib/client/telemetry.ts`.
- Documentation deliverables: `docs/VYBE_COMPLETE_ARCHITECTURE_V2.md`, `docs/VYBE_RECOMMENDATION_ENGINE_V2.md`, `docs/VYBE_CHANGELOG.md`.

## Changed
- `src/app/api/discover/route.ts` and `src/app/api/autoplay/route.ts` now both execute the exact same `loadRecommendationContext()` + `runUnifiedRecommendationService()` pipeline.
- `src/app/api/events/route.ts` now normalizes all events through `toCanonicalEvent()` + `deduplicateCanonicalEvents()`, always derives `user_id` from server auth session, and reports `ingestion_failures`.
- `src/lib/music/user-history.ts` upgraded to store canonical fields (`idempotency_key`, `session_id`, `mood_context`, `language_context`), support `song_impression` / `source_unavailable` / `not_interested` / `search_play_next`, tighten retry dedup to `3s` (preserving replays), and return write failure status.
- `src/components/party/LiquidChromePartyApp.tsx` consolidated 3 duplicate live Discover refresh callbacks into a single `refreshDiscoverQueue()` helper, emitted `mood_selected` / `language_selected` / `song_impression` events, passed `language` and local clock context to `/api/autoplay`, and surfaced empty-catalogue filter messages.
- `src/lib/music/recommendation-engine.ts` refactored into a clean backwards-compatible barrel re-exporting `./recommendation/*`.
- `src/lib/music/discover-approval.ts` updated to re-export pure guards from `./approval-guards.ts`.
- `tests/recommendation-engine.test.ts` rewritten for all v2 acceptance scenarios (13 test suites covering cold start, isolation, strict language/mood, empty catalogue, skip severities, repeated skip decay, liked recovery, remix preservation, retry idempotency, Discover/Autoplay parity, diversity, mood confidence, and Recall@K/NDCG@K).
- `package.json` `test:rec` script updated to run with `--import ./tests/ts-loader.mjs`.

## Removed
- Removed unverified live YouTube metadata stamping from `src/app/api/discover/route.ts` (previously labeled live search results with user-selected `language`, `mood`, and `"official-verified"`).
- Removed 3 duplicated Discover fetch handlers inside `src/components/party/LiquidChromePartyApp.tsx`.
- Removed duplicate server history query logic inside `src/app/api/autoplay/route.ts`.
- Removed duplicate scoring/pipeline implementation previously inside `src/lib/music/recommendation-engine.ts`.

## Retained
- `src/lib/music/audio-profile.ts` (shared mood/language options, audio feature inference, similarity helpers, context envelopes).
- `src/lib/music/rotation.ts`, `src/lib/music/trending-sync.ts`, `src/lib/music/catalogue-pipeline.ts`, `src/lib/music/discover-approval.ts`.
- `src/lib/db/party-engine.ts` (still used by `/api/set` and `/api/playlists` — retained to avoid regressions).
- AI Party Architect, Playlists Hub, Search, Auth, Saved Sets, Hook Tuning, and all 16 Admin panel tabs.
- Safe `app_settings` fallback persistence until migrations `002` and `003` are applied and verified.

## Bugs Fixed
1. **Fragmented recommendation engines:** Discover, Autoplay, and tests now run the same unified pipeline.
2. **Fabricated live metadata:** Unverified YouTube search results can no longer bypass strict language/mood filters or receive fake `"official-verified"` tags.
3. **Aggressive/permanent skip suppression:** Single skips no longer permanently blacklist songs or penalize whole artists; accidental `<= 2s` skips have zero negative weight.
4. **Over-broad deduplication:** Tightened retry dedup from `5–10s` to `3s` + `idempotency_key` so legitimate replays are preserved.
5. **Autoplay missing user/language context:** `/api/autoplay` now receives and strictly enforces `language`, `mood`, `profile`, `rotation`, and `regionalBoosts`.
6. **Silent empty-filter UI:** Switching to a language/mood combination with `0` approved tracks now surfaces the reason instead of failing silently.
7. **Coupled server import in filters:** Extracting `approval-guards.ts` fixed Node test execution by removing transitive `next/headers` imports.

## Migration Status
- `001_initial_schema.sql`: Applied (except `party_modes`, backed by `app_settings.party_modes`).
- `002_discover_approval_and_history.sql`: **Not applied** in live Supabase — requires manual SQL Editor execution & backfill verification.
- `003_recommendation_engine.sql`: **Not applied** in live Supabase — requires manual SQL Editor execution & backfill verification.

## Verification Results
- `npm run test:rec`: **13 / 13 passed** (`TEST_EXIT=0`, `50.3ms`).
- `npm run typecheck`: **Passed** (`TSC_EXIT=0`).
- `npm run build`: **Passed** (`BUILD_EXIT=0`, compiled in `1.8s`, `31/31` static pages).
- `npm run lint`: **Failed (`LINT_EXIT=1`)** — repository currently has no ESLint configuration file (`next lint` prompted interactively).

## Remaining Manual / Future Work
- Review and run `002_discover_approval_and_history.sql` and `003_recommendation_engine.sql` in Supabase SQL Editor, backfill `app_settings` JSON records into relational tables, verify row counts & RLS, and only then retire fallback storage.
- Migrate `/api/set` and `/api/playlists` smart-rule resolution onto the shared recommendation service where appropriate.
- Add an ESLint flat config (`eslint.config.mjs`) so `npm run lint` runs non-interactively in CI.
- Optionally configure `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` for ISRC & audio-feature enrichment.
- Calibrate `estimateSessionMoodV2` confidence scores once impression/explicit-selection telemetry accumulates.
