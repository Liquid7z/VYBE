# VYBE — Unified Recommendation Engine (V2)

**Model Version:** `vybe-rec-v2.0.0`  
**Implementation:** `src/lib/music/recommendation/*` (re-exported via `src/lib/music/recommendation-engine.ts`)  
**Entry Points:** `POST/GET /api/discover` (`entryPoint: "discover"`) and `POST /api/autoplay` (`entryPoint: "autoplay"`)

---

## 1. Multi-Stage Pipeline

```mermaid
flowchart LR
    A["Stage A: Candidate Retrieval"] --> B["Stage B: Hard Eligibility Filters"]
    B --> C["Stage C: Normalized 9-Component Scoring"]
    C --> D["Stage D: AI DJ Sequence Optimizer"]
    D --> E["Queue + Explanations + Diagnostics"]
```

- **Stage A & B (`filters.ts` + `approval-guards.ts`):** Executed strictly *before* scoring.
  - Active & publicly approved tracks only (`isTrackApprovedForPublic` blocks `pending`, `rejected`, `needs_review`, `official_verified: false`).
  - Valid YouTube ID and not flagged unavailable (`>= 2` recent `source_unavailable` reports).
  - Hard duration floor: `>= 60s`.
  - Strict explicit `language` filter — never silently switches languages.
  - Strict explicit `mood` filter — never silently switches moods.
  - Duplicate recording detection using YouTube ID + `(normalized_title, primary_artist, alt_version_tag)` so legitimate remixes, acoustic, and live versions remain distinct tracks.
  - Adaptive cooldowns (`18h` default after play, `8h` for liked favorites, `24h` after 1 early skip, `96h` after repeated early skips).
- If no matching tracks exist, the engine returns `emptyCatalogueReason` and a `coverageSignal` (`needsAdminExpansion`) for the admin team rather than fabricating metadata or switching filters.

---

## 2. Canonical Events & Retry-Safe Ingestion (`events.ts`)

17 canonical event types are supported (`song_impression`, `song_started`, `song_progress`, `song_completed`, `song_skipped`, `song_liked`, `song_unliked`, `song_replayed`, `song_saved`, `song_shared`, `playlist_added`, `playlist_removed`, `search_play_next`, `mood_selected`, `language_selected`, `not_interested`, `source_unavailable`) with legacy alias normalization (`live`, `play`, `complete`, `skip`, `like`, `unavailable`, etc.).

- **Impressions vs Plays:** `song_impression` (displayed in queue) is strictly separated from `song_started` (playback actually began).
- **Idempotency:** Exact `idempotency_key` duplicates are always dropped; keyless retries deduplicate only within a tight **`3s` window** so legitimate replays are never lost.
- **Identity:** Server session (`getActiveSessionIdentity()`) supplies `user_id`; client-supplied user IDs are never trusted.

---

## 3. Account-Isolated Taste Profile (`profile.ts`)

Two separate decayed interest profiles are built per actor:
1. **Long-Term Taste:** 21-day half-life (`504h`).
2. **Short-Term Session Interest:** 4-hour half-life within the last 6 hours.

Tracked dimensions:
- Artist affinity
- Genre/subgenre affinity
- Mood affinity
- Language affinity
- Era affinity
- Energy preference (`0..1` weighted mean)
- BPM preference (weighted mean)
- Time-of-day mood & language matrices (`morning`, `afternoon`, `evening`, `night`)
- Discovery vs familiarity ratio (inferred from replay ratio vs unique tracks played)

Cold-start users (`< 3` meaningful actions) receive neutral `0.5` taste baselines and rely cleanly on popularity, regional priors, and time-of-day starting moods.

---

## 4. Stage C — Normalized Scoring Formula (`scoring.ts`)

All 9 components are normalized to `[0, 1]` and sum strictly to **`1.00`**:

| Component | Weight | Signal Source |
| --- | ---: | --- |
| `longTermTaste` | `0.22` | Decayed mood, language, genre affinity |
| `sessionPreference` | `0.18` | Explicit/inferred session mood + short-term affinity + co-occurrence (`autoplay`) |
| `artistGenreAffinity` | `0.14` | Primary/featured artist & genre affinity |
| `completionReplay` | `0.12` | Completions, replays, average completion ratio |
| `explicitFeedback` | `0.12` | Likes, saves, playlist additions, search/play-next, `not_interested` |
| `discoveryFreshness` | `0.09` | Unplayed boost, rediscovery eligibility (`> 10d`), recent releases |
| `energyBpmEraFit` | `0.05` | Energy/BPM target proximity (with half/double-time tolerance) & era fit |
| `timeOfDayPreference` | `0.04` | Learned window habits blended with rotation priors |
| `regionalTrend` | `0.04` | Regional language boost, verified trend flag, popularity tier |

### Adaptive Non-Permanent Penalties
- **Accidental skip (`<= 2s`):** `0.0` signal (negligible interruption).
- **Early skip (`<= 15s` or `<= 15%`):** up to `0.24` (`0.10` per early skip).
- **Repeated early skip (`>= 2`):** up to `0.22` additional + temporary `96h` suppression (capped `< 10` weekly appearances).
- **Mid-track skip (`15%–80%`):** up to `0.12` (`0.04` each).
- **Near-end skip (`>= 80%`):** up to `0.03` (`0.01` each).
- **Ignored exposure (`4+` impressions, `0` completions/likes):** up to `0.14`.
- **Recent cooldown decay:** up to `0.10` decaying linearly over `7d`.
- **Artist fatigue:** requires **`3+`** recent skips across tracks (a single skip never suppresses an entire artist).
- **Like dampening:** liked tracks receive `35%` penalty scaling and are excluded from temporary suppression so favorites stay recoverable.

---

## 5. Session Mood Estimator (`context.ts`)

- Treats behavioral inference as an **uncalibrated heuristic estimate** (`calibrated: false`).
- Requires **`>= 3` behavioral events** (`sufficientEvidence: true`) before overriding defaults.
- Strictly models music listening preferences only — never emotions or mental health.
- Explicit user mood selection always returns `source: "explicit_user"`, `confidence: 1.0`.

---

## 6. Stage D — AI DJ Sequence Optimizer (`sequence.ts`)

Selects each next track using:
- Energy continuity bonus (`+0.12` max; whiplash penalty beyond `0.30` energy delta).
- BPM compatibility bonus (`+0.09` max, accounting for half/double time).
- Mood & genre bridging (`+0.09` / `+0.05`).
- Shared mood tag bonus (`+0.04`).
- Strong artist rotation (`-0.55` back-to-back, `-0.18` inside `artistMinGap`, `-0.08` per repeat in queue).
- Exploration slots every 4th track starting at index 3 (`+0.12 * discoveryFreshness`).

---

## 7. Evaluation Methodology (`evaluation.ts`)

Offline evaluation helpers compute real, non-fabricated metrics:
- `recallAtK(recommendedIds, relevantIds, k)`
- `ndcgAtK(recommendedIds, relevantIds, k)`
- `evaluateQueueQuality(response, { expectedLanguage, expectedMood, seenSongIds })` → checks language/mood/short-track violation counts, artist diversity ratio, novelty ratio, `avgBpmStep`, and `avgEnergyStep`.

Online metrics surfaced in `GET /api/admin/analytics`:
- Impressions vs actual plays & play-through rate
- Completion rate, skip rate, early skip rate, average skip position
- Like conversion rate & repeat plays
- Broken/unavailable source failures
- Catalogue coverage by language, mood, genre, and source

No fabricated benchmark numbers are recorded; run holdout evaluation once migrations `002`/`003` accumulate impression-level rows.
