# VYBE — Complete Architecture (V2)

This document describes the **actual implemented VYBE architecture** after the V2 recommendation engine consolidation and product refinement pass.

> Verified live database snapshot (read-only): `656` total songs (`614` active, `42` inactive, `0` active under 60s), `32` playlists, `14` language categories, `2,834` playback events, `323` admin audit logs, `5` profiles (`4` users, `1` admin), `24` `app_settings` keys.

---

## 1. System Architecture Diagram

```mermaid
flowchart TD
    U["User (Desktop or Mobile)"] --> UI["Next.js 15 App Router UI (14 Pages)"]
    UI --> NAV["Client Navigation (Preserves Playback & Queue)"]
    UI --> AUTH["Supabase Auth (Google OAuth + Email/Password)"]

    subgraph PublicAPIs["Public & User APIs (29 Routes)"]
        DISC["POST/GET /api/discover"]
        AUTO["POST /api/autoplay"]
        EVT["POST /api/events (Canonical Events)"]
        PLAY["GET /api/playlists & /api/playlists/hub"]
        SRCH["GET /api/music/search"]
        HIST["GET /api/history & /api/likes"]
        AI["POST /api/ai/party"]
    end

    UI --> PublicAPIs

    subgraph UnifiedEngine["Unified Recommendation Engine v2 (src/lib/music/recommendation/*)"]
        LOAD["server-loader.ts (Isolated DB & History Loader)"]
        PROF["profile.ts (Long-Term + Short-Term Profile)"]
        CTX["context.ts (Uncalibrated Session Mood + Time Window)"]
        FILT["filters.ts + approval-guards.ts (Stage A/B Hard Filters)"]
        SCORE["scoring.ts (Stage C Normalized 9-Component Score)"]
        SEQ["sequence.ts (Stage D AI DJ Optimizer)"]
        EXP["explanations.ts (Reasons & Real Music-Type Badges)"]
        SVC["service.ts (Single Authoritative Orchestrator)"]
    end

    DISC --> LOAD
    AUTO --> LOAD
    LOAD --> SVC
    SVC --> CTX
    SVC --> FILT
    SVC --> SCORE
    SVC --> SEQ
    SVC --> EXP
    EVT -->|"events.ts (Canonical Normalization & 3s Retry Dedup)"| DB

    subgraph DB["Supabase PostgreSQL"]
        SONGS["songs (656 total / 614 active)"]
        PL["smart_playlists (32)"]
        CATS["categories (14)"]
        EVTS["playback_events (2,834)"]
        PROFS["profiles (5)"]
        SETS["app_settings (24 keys incl. user_history & staged tracks)"]
        AUDIT["admin_audit_logs (323)"]
    end

    LOAD --> DB
    PLAY --> DB
    AUTH --> PROFS

    SVC --> DECK["Dual-Deck Player Stage (Deck A / Deck B + Hook Waveform)"]
    DECK --> AUDIO["Hidden YouTube Audio Engine (Single Track, Hook IN/OUT)"]
    AUDIO -->|"live / complete / skip / unavailable + idempotency_key"| EVT

    ADMIN["Admin Panel (/admin — 16 Tabs)"] --> ADMINAPI["Protected Admin APIs (25 Routes + requireAdmin)"]
    ADMINAPI --> DB
    ADMINAPI --> AUDIT
```

---

## 2. Recommendation Consolidation (Before vs After)

| Area | Before (V1) | After (V2) |
| --- | --- | --- |
| **Ranking engines** | Split across `recommendation-engine.ts` (tests only), `sequenceDiscoverMix` (`audio-profile.ts`), `buildUserTasteProfile` (`user-taste.ts`), and `party-engine.ts` skip penalty | **Single authoritative pipeline** in `src/lib/music/recommendation/*` shared by `/api/discover`, `/api/autoplay`, and `tests/` |
| **Live YouTube fallback** | `/api/discover` stamped user-selected `language`, `mood`, and `"official-verified"` onto unverified live search results | **Removed.** Strict filters never fabricate metadata or inject unverified tracks into public queues |
| **Skip handling** | Single skip triggered `-220` penalty + 7-day hard exclude | **Adaptive non-permanent suppression** (accidental `0`, early > mid > near-end, single skip never bans track or artist) |
| **Event deduplication** | `/api/events` & `user-history.ts` used `5s`/`10s` loose buckets | **Retry-safe `idempotency_key` + tight `3s` retry window**; legitimate replays are preserved |
| **Autoplay parity** | `/api/autoplay` lacked user history, language filter, rotation, and regional boosts | `/api/autoplay` calls the **exact same** `loadRecommendationContext` + `runUnifiedRecommendationService` as `/api/discover` |
| **Approval guards** | Coupled to `discover-approval.ts` (which imported `next/headers`) | Extracted pure `src/lib/music/approval-guards.ts` so recommendation core is 100% pure and testable |

---

## 3. Module Map (`src/lib/music/recommendation/`)

| File | Responsibility |
| --- | --- |
| `types.ts` | Canonical event types, `UserMusicProfile`, `RankingWeights`, `AdaptiveSuppressionConfig`, diagnostics, `RECOMMENDATION_MODEL_VERSION` (`vybe-rec-v2.0.0`) |
| `events.ts` | Event normalization, `classifySkipSeverity`, `computeCompletionPct`, `buildIdempotencyKey`, `deduplicateCanonicalEvents`, `toCanonicalEvent` |
| `profile.ts` | Strictly isolated `buildUserMusicProfile` separating long-term (21-day half-life) vs short-term session taste (4-hour half-life) across 9 preference dimensions |
| `context.ts` | `resolveTimeWindow`, `resolveContextMode`, and `estimateSessionMoodV2` (explicitly marked `calibrated: false` with minimum evidence threshold) |
| `filters.ts` | Stage A retrieval & Stage B hard eligibility gates (`>= 60s`, approved only, strict language & mood, duplicate recording detection preserving remixes/live, unavailable filtering, adaptive cooldowns) |
| `scoring.ts` | Stage C normalized 9-component scoring (`sum = 1.00`, zero double-counting) + adaptive non-permanent penalties |
| `sequence.ts` | Stage D AI DJ sequence optimizer (energy/BPM continuity with half/double-time tolerance, mood & genre bridging, artist rotation, exploration slots) |
| `explanations.ts` | Grounded recommendation headlines & real music-type/label/BPM badges |
| `service.ts` | Pure `runUnifiedRecommendationService` orchestrator |
| `server-loader.ts` | Shared server-side Supabase/repository loader (`loadRecommendationContext`) |
| `evaluation.ts` | Offline metrics (`recallAtK`, `ndcgAtK`, `evaluateQueueQuality`) |

`src/lib/music/recommendation-engine.ts` acts as a thin backwards-compatible re-export barrel.

---

## 4. Database Schema & Live Migration Status

| Migration | Status in Live Supabase | Notes |
| --- | --- | --- |
| `supabase/migrations/001_initial_schema.sql` | **Applied** (except `party_modes`, served via `app_settings.party_modes`) | Core tables: `profiles`, `categories`, `songs`, `saved_sets`, `smart_playlists`, `tune_votes`, `song_requests`, `playback_events`, `ai_party_sessions`, `app_settings`, `admin_audit_logs` |
| `supabase/migrations/002_discover_approval_and_history.sql` | **Not applied** (`404` on `discovered_tracks`) | App safely uses `app_settings.discover_staged_tracks`, `discover_imports`, and `user_history:<uid>` until SQL Editor migration is approved and executed |
| `supabase/migrations/003_recommendation_engine.sql` | **Not applied** (`404` on `user_music_profiles`) | App builds profiles live from isolated `user_history:<uid>` & `saved_sets` until migration is applied |

Admin diagnostics (`/api/admin/analytics`) now live-probes `discovered_tracks` and `user_music_profiles` and returns real `migrationStatus`.

---

## 5. Playback & Event Data Flow

1. User taps Discover, changes Mood/Language/Context, or picks a Play Next track.
2. `LiquidChromePartyApp.tsx` calls the single consolidated `refreshDiscoverQueue()` helper (replacing 3 duplicated fetch blocks) or `/api/autoplay`.
3. Returned queues trigger a lightweight `song_impression` event (distinct from `song_started`).
4. `PlayerEngine` plays a single verified YouTube audio source (no video displayed, no overlapping merge) using hook `IN`/`OUT` windows (`PLAY FULL` toggleable).
5. `telemetry.ts` attaches a unique `idempotency_key`, `playback_source`, `mood_context`, and `language_context` to every event before batching to `POST /api/events`.
6. `/api/events` derives `user_id` strictly from the verified server session cookie (never trusting client `user_id`), deduplicates retries within `3s`, writes global telemetry to `playback_events`, and persists isolated per-user records to `user_history:<uid>`.
7. `loadRecommendationContext` feeds the updated profile into the next Discover / Autoplay queue without interrupting the currently playing song.

---

## 6. Security & User Isolation

- Authenticated user identity comes strictly from `getActiveSessionIdentity()` (HTTP-only signed cookie or verified Supabase Auth session).
- `buildUserMusicProfile` enforces: authenticated users read ONLY `ev.user_id === userId`; anonymous users read ONLY `!ev.user_id && ev.session_id === sessionId`.
- Global popularity and skip-rate calculations aggregate across `playback_events` without exposing individual user identities.
- Public song delivery strictly runs `isTrackApprovedForPublic()` (blocks `pending`, `rejected`, `needs_review`, `official_verified: false`).
- All 25 `/api/admin/*` endpoints require `requireAdmin()` and write to `admin_audit_logs`.
- `SUPABASE_SERVICE_ROLE_KEY` remains strictly server-side.

---

## 7. Current Limitations

- **Unapplied migrations `002` & `003`:** Relational staging/affinity tables require manual approval & execution in Supabase SQL Editor; live fallback persistence remains active until verified.
- **Spotify & LLM keys unset:** `SPOTIFY_CLIENT_ID`/`SECRET` and `GEMINI`/`OPENAI`/`GROQ` keys are not configured; metadata enrichment uses YouTube API + verified stored profiles.
- **Legacy `audio-profile.ts` / `user-taste.ts` / `party-engine.ts`:** Pure metadata/audio helpers (`buildTrackAudioProfile`, `MOOD_SELECTOR_OPTIONS`, `bpmSimilarity`, etc.) are retained for shared use; `party-engine.ts` still powers `/api/set` and `/api/playlists` until those routes migrate to the shared service.
- **Playback provider limits:** Hidden YouTube IFrame playback respects YouTube player API terms (no audio extraction, ripping, DRM bypass, or cross-track overlapping merges where unsupported).
- **ESLint config missing:** `npm run lint` prompts interactively because no ESLint config file exists in the repository yet.
