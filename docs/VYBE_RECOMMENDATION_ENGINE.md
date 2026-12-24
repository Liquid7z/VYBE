# VYBE Recommendation Engine

An original, explainable, multi-stage music recommendation engine inspired by publicly documented feed/explore ranking principles (**candidate retrieval → hard filtering → personalized scoring → sequence optimization → feedback loop**). Does **not** copy any proprietary platform weights or code.

## Architecture & Flowchart

```mermaid
flowchart TD
    U["User Activity<br/>(play, progress, complete, skip, like, replay, save, share, playlist, not_interested)"] --> E["Event Ingestion<br/>(/api/events · Idempotency Key + 10s Dedup)"]
    E --> P["Per-User Listening Profile<br/>(Supabase · Time-Decayed Long-Term + Session + Time-of-Day + Region)"]
    P --> A["Stage A: Candidate Retrieval<br/>(Approved Catalogue · Preferred Artists/Genres/Moods · Trends · Fresh Picks)"]
    A --> B["Stage B: Hard Filters<br/>(approved-only · >=60s · STRICT Language · STRICT Mood · Dedup · Cooldowns)"]
    B -->|"No matching tracks"| EMP["Honest Catalogue Notice<br/>(Never silently switches language/mood)"]
    B --> C["Stage C: Personalized Scoring<br/>(Normalized [0..1] Weights + Penalties + Explanations)"]
    C --> D["Stage D: Sequence-Aware AI DJ<br/>(Mood/Energy/BPM Continuity + Artist Diversity)"]
    D --> Q["Next-Song Queue"]
    Q --> PL["Playback<br/>(Dual-Deck Audio · Hook IN/OUT)"]
    PL --> FB["Feedback Loop<br/>(Updates Profile & Re-Ranks Next Song Without Disrupting Live Track)"]
    FB -.-> E

    style B fill:#261f3d,stroke:#c4b5fd,color:#ede9fe
    style EMP fill:#3f2a1d,stroke:#fb923c,color:#fed7aa
    style C fill:#1d3528,stroke:#34d399,color:#a7f3d0
```

## Canonical Behavioral Signals
Implemented in `src/lib/music/recommendation-engine.ts` and accepted by `POST /api/events` (alongside legacy aliases `live`, `play`, `complete`, `playfull`, `skip`, `like`, `unlike`, `replay`, `playlist_add`):
- `song_started`, `song_progress`, `song_completed`, `song_skipped`
- `song_liked`, `song_unliked`, `song_replayed`, `song_saved`, `song_shared`
- `playlist_added`, `playlist_removed`, `mood_selected`, `language_selected`, `not_interested`

Completion ratio: `completion = clamp(listened_seconds / song_duration_seconds, 0, 1)`.
- Accidental skip (`≤ 2s`): zero penalty.
- Early intentional skip (`≤ 15s` or `≤ 15%`): strong negative signal (`-2.6`).
- Late / near-end skip (`≥ 80%`): minimal penalty (`-0.1`).
- Single skip **never** permanently blacklists a song; liked songs receive dampened skip penalties (`0.35×`).

## Configurable Ranking Weights (Initial Engineering Defaults)
Defined in `DEFAULT_RANKING_WEIGHTS` (sum = `1.00`):
- **25%** `longTermTaste` (time-decayed mood, language & genre affinity; 21-day half-life)
- **20%** `sessionPreference` (active session mood + energy envelope)
- **15%** `artistGenreAffinity` (preferred artists & subgenres)
- **12%** `completionReplay` (completed plays & replays)
- **10%** `explicitFeedback` (likes, saves, shares, playlist adds vs `not_interested`)
- **8%** `discoveryFreshness` (unplayed tracks & recent releases)
- **5%** `timeOfDayPreference` (learned habits per `morning`/`afternoon`/`evening`/`night`)
- **5%** `regionalTrend` (regional language boosts + verified trending signals)

Penalties subtracted after weighted sum: `earlySkip`, `repeatedSkip`, `ignoredExposure`, `recentCooldown`, `notInterested`. Every recommendation includes a debuggable `components`, `penalties`, and human-readable `reason`.

## Calibrated Session Mood Inference
`estimateSessionMood()` estimates probable music preference **only** (never emotions or mental health):
- `explicit_user` (`confidence: 1.0`) when user taps a Mood pill.
- `session_behavior` (calibrated from vote agreement × sample volume, capped at `0.95`).
- `time_learned` (`confidence: 0.48`) from the user's own historical time-window plays.
- `default` (`confidence: 0.25`) when cold-start.

## Sequence-Aware AI DJ
Stage D chooses each next track using `totalScore + smoothEnergy + smoothBpm + moodContinuity - backToBackArtistPenalty - recentArtistPenalty`, producing smooth transitions without repeating artists back-to-back.

## Database Migrations & RLS
- `supabase/migrations/001_initial_schema.sql` — core tables.
- `supabase/migrations/002_discover_approval_and_history.sql` — Discover approval workflow & verification.
- `supabase/migrations/003_recommendation_engine.sql` — `user_music_profiles`, `user_artist_affinity`, `user_genre_affinity`, `user_mood_affinity`, `user_language_affinity`, `listening_sessions`, `recommendation_impressions`, `recommendation_feedback`, `recommendation_explanations`, plus safe columns on `playback_events`. Strict RLS enforces `auth.uid() = user_id`.

## Key API Endpoints
- `POST /api/events` — idempotent behavioral event ingestion + per-user Supabase persistence.
- `POST /api/discover` — strict language/mood filtered queue + `mix_meta.session_mood` + approval guard.
- `POST /api/autoplay` — sequence-aware similar-track continuation.
- `GET /api/history` — strictly user-isolated personal listening history (`401` unauthenticated).
- `GET /api/admin/analytics` — protected aggregated analytics (plays, replays, skips, completion %, early skip rate, acceptance rate, like conversion %, catalogue coverage by language & mood).
- `GET/POST /api/admin/discover/queue` & `POST /api/admin/discover/ai-assist` — protected Admin approval studio.

## Running Automated Tests
```bash
npm run test:rec
npm run typecheck
npm run build
```

## Known Limitations
- Running SQL migrations `002` and `003` in the Supabase SQL Editor activates the normalized affinity tables; until applied, VYBE persists per-user history and staged Discover state safely in `app_settings` (`user_history:<uid>`, `discover_staged_tracks`).
- Without `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET`, audio features (`energy`, `bpm`) fall back to verified metadata & deterministic inference rather than Spotify Audio Features.

