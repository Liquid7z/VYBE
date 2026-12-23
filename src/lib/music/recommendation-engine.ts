/**
 * VYBE Multi-Stage Personalized Music Recommendation Engine
 * Inspired by publicly documented principles of modern feed/explore ranking:
 *   Stage A: Candidate Retrieval
 *   Stage B: Hard Filtering (approved-only, >=60s, strict language & mood, dedup, cooldowns)
 *   Stage C: Personalized Multi-Component Scoring (configurable normalized weights + time decay)
 *   Stage D: Sequence-Aware AI DJ Queue Optimization (smooth mood/energy/BPM + artist diversity)
 *
 * Pure & deterministic (no next/headers or server-only imports) so it runs in API routes and tests.
 */

export type CanonicalEventType =
  | "song_started"
  | "song_progress"
  | "song_completed"
  | "song_skipped"
  | "song_liked"
  | "song_unliked"
  | "song_replayed"
  | "song_saved"
  | "song_shared"
  | "playlist_added"
  | "playlist_removed"
  | "mood_selected"
  | "language_selected"
  | "not_interested";

export type TimeWindow = "morning" | "afternoon" | "evening" | "night";

export interface RecSong {
  song_id: string;
  title: string;
  artist: string;
  language: string;
  subtype: string;
  energy: number; // 1..10
  bpm?: number;
  duration_sec: number;
  tags: string[];
  youtube_ids: string[];
  fame?: number;
  is_active?: boolean;
  approval_status?: string | null;
  official_verified?: boolean | null;
  release_year?: number | null;
  is_trending?: boolean;
}

export interface RecBehaviorEvent {
  event_id?: string;
  idempotency_key?: string;
  user_id: string;
  session_id: string;
  song_id?: string | null;
  type: CanonicalEventType | string;
  listened_sec?: number | null;
  duration_sec?: number | null;
  mood?: string | null;
  language?: string | null;
  created_at: string; // ISO
}

export interface RankingWeights {
  longTermTaste: number;       // 0.25
  sessionPreference: number;   // 0.20
  artistGenreAffinity: number; // 0.15
  completionReplay: number;    // 0.12
  explicitFeedback: number;    // 0.10
  discoveryFreshness: number;  // 0.08
  timeOfDayPreference: number; // 0.05
  regionalTrend: number;       // 0.05
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  longTermTaste: 0.25,
  sessionPreference: 0.20,
  artistGenreAffinity: 0.15,
  completionReplay: 0.12,
  explicitFeedback: 0.10,
  discoveryFreshness: 0.08,
  timeOfDayPreference: 0.05,
  regionalTrend: 0.05,
};

export interface ScoreComponents {
  longTermTaste: number;
  sessionPreference: number;
  artistGenreAffinity: number;
  completionReplay: number;
  explicitFeedback: number;
  discoveryFreshness: number;
  timeOfDayPreference: number;
  regionalTrend: number;
}

export interface ScorePenalties {
  earlySkip: number;
  repeatedSkip: number;
  ignoredExposure: number;
  recentCooldown: number;
  notInterested: number;
}

export interface RankedRecommendation {
  song: RecSong;
  totalScore: number;
  rawScore: number;
  components: ScoreComponents;
  penalties: ScorePenalties;
  reason: string;
}

export interface SessionMoodEstimate {
  mood: string;
  confidence: number; // 0..1 calibrated strictly from actual evidence
  source: "explicit_user" | "session_behavior" | "time_learned" | "default";
  evidenceCount: number;
}

export interface PipelineOptions {
  userId: string;
  explicitLanguage?: string | null; // STRICT hard filter
  explicitMood?: string | null;     // STRICT hard filter
  timeWindow?: TimeWindow;
  regionBoosts?: Record<string, number>;
  limit?: number;
  nowMs?: number;
  cooldownHours?: number;           // Default 12h soft-hard cooldown
  weights?: RankingWeights;
  events: RecBehaviorEvent[];
  sessionSongIds?: string[];
  likedSongIds?: Set<string>;
  savedSongIds?: Set<string>;
  notInterestedSongIds?: Set<string>;
  impressionCounts?: Map<string, number>;
  halfLifeDays?: number;
}

export interface PipelineResult {
  queue: RankedRecommendation[];
  sessionMood: SessionMoodEstimate;
  hardFilteredCount: number;
  candidatesCount: number;
  emptyCatalogueReason: string | null;
}

const LEGACY_MAP: Record<string, CanonicalEventType> = {
  live: "song_started",
  play: "song_started",
  played: "song_started",
  complete: "song_completed",
  playfull: "song_completed",
  skip: "song_skipped",
  like: "song_liked",
  unlike: "song_unliked",
  replay: "song_replayed",
  playlist_add: "playlist_added",
  playlist_remove: "playlist_removed",
};

export function normalizeEventType(raw: string): CanonicalEventType | null {
  const k = (raw || "").trim().toLowerCase();
  const valid: Set<string> = new Set([
    "song_started", "song_progress", "song_completed", "song_skipped",
    "song_liked", "song_unliked", "song_replayed", "song_saved",
    "song_shared", "playlist_added", "playlist_removed",
    "mood_selected", "language_selected", "not_interested",
  ]);
  if (valid.has(k)) return k as CanonicalEventType;
  return LEGACY_MAP[k] ?? null;
}

export function computeCompletion(listenedSec: number | null | undefined, durationSec: number | null | undefined): number {
  const dur = Math.max(1, Number(durationSec) || 210);
  const lis = Math.max(0, Number(listenedSec) || 0);
  return Math.max(0, Math.min(1, lis / dur));
}

export function timeDecayWeight(eventIso: string, nowMs: number, halfLifeDays = 21): number {
  const ts = Date.parse(eventIso);
  if (!Number.isFinite(ts)) return 1;
  const ageDays = Math.max(0, (nowMs - ts) / (24 * 60 * 60 * 1000));
  return Math.pow(0.5, ageDays / Math.max(1, halfLifeDays));
}

export function splitArtistNames(raw: string): string[] {
  return (raw || "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

function normTitle(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isAltVersion(title: string): boolean {
  return /\b(remix|rework|acoustic|unplugged|live|vip)\b/i.test(title || "");
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function songMoods(song: RecSong): string[] {
  const fromTags = (song.tags ?? [])
    .filter((t) => t.startsWith("mood:"))
    .map((t) => t.slice(5).toLowerCase());
  if (fromTags.length) return [...new Set(fromTags)];
  return song.subtype ? [song.subtype.toLowerCase()] : [];
}

function estimateBpm(song: RecSong): number {
  if (typeof song.bpm === "number" && song.bpm >= 55 && song.bpm <= 200) return song.bpm;
  return Math.round(72 + clamp01((song.energy - 1) / 9) * 62);
}

/**
 * Idempotent event deduplication: filters repeated idempotency_keys and duplicate
 * (user, song, type) events occurring within a 10-second window.
 */
export function deduplicateEvents(events: RecBehaviorEvent[]): RecBehaviorEvent[] {
  const seenKeys = new Set<string>();
  const seenWindow = new Map<string, number>();
  const out: RecBehaviorEvent[] = [];

  for (const ev of events) {
    if (ev.idempotency_key) {
      if (seenKeys.has(ev.idempotency_key)) continue;
      seenKeys.add(ev.idempotency_key);
    }
    const normType = normalizeEventType(ev.type);
    if (!normType) continue;
    // Ignore high-frequency progress pings for deduplication windows of other events
    const ts = Date.parse(ev.created_at) || 0;
    const wk = `${ev.user_id}:${ev.song_id ?? ""}:${normType}`;
    const last = seenWindow.get(wk);
    if (normType !== "song_progress" && last !== undefined && Math.abs(ts - last) <= 10_000) {
      continue;
    }
    seenWindow.set(wk, ts);
    out.push({ ...ev, type: normType });
  }
  return out;
}

/**
 * Calibrated Session Mood Estimator (music preferences only — zero emotional/health inference).
 * Confidence is derived directly from sample size and agreement ratio.
 */
export function estimateSessionMood(params: {
  explicitMood?: string | null;
  sessionSongs: RecSong[];
  recentEvents: RecBehaviorEvent[];
  learnedTimeMood?: string | null;
}): SessionMoodEstimate {
  const exp = (params.explicitMood ?? "").trim().toLowerCase();
  if (exp && exp !== "all") {
    return { mood: exp, confidence: 1.0, source: "explicit_user", evidenceCount: 1 };
  }

  const votes = new Map<string, number>();
  let totalWeight = 0;
  let evidenceCount = 0;
  const songById = new Map(params.sessionSongs.map((s) => [s.song_id, s]));

  for (const ev of params.recentEvents.slice(-20)) {
    const t = normalizeEventType(ev.type);
    const s = ev.song_id ? songById.get(ev.song_id) : undefined;
    if (!s) continue;
    let w = 0;
    if (t === "song_liked" || t === "song_replayed" || t === "playlist_added") w = 3.0;
    else if (t === "song_completed") w = 2.0;
    else if (t === "song_started") w = 0.8;
    else if (t === "song_skipped") {
      const c = computeCompletion(ev.listened_sec, ev.duration_sec ?? s.duration_sec);
      w = c <= 0.15 ? -1.5 : 0;
    }
    if (w === 0) continue;
    evidenceCount += 1;
    for (const m of songMoods(s)) {
      votes.set(m, (votes.get(m) ?? 0) + w);
    }
    totalWeight += Math.max(0, w);
  }

  if (votes.size > 0 && totalWeight > 0) {
    const sorted = [...votes.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    if (sorted.length > 0) {
      const [topMood, topScore] = sorted[0];
      const agreement = clamp01(topScore / Math.max(1, totalWeight));
      const volumeFactor = clamp01(evidenceCount / 5);
      const confidence = Number((0.35 + agreement * 0.45 * volumeFactor + 0.18 * volumeFactor).toFixed(2));
      return {
        mood: topMood,
        confidence: Math.min(0.95, confidence),
        source: "session_behavior",
        evidenceCount,
      };
    }
  }

  if (params.learnedTimeMood) {
    return { mood: params.learnedTimeMood, confidence: 0.48, source: "time_learned", evidenceCount: 0 };
  }

  return { mood: "chill", confidence: 0.25, source: "default", evidenceCount: 0 };
}

/**
 * Multi-stage Instagram-inspired recommendation pipeline (Stages A → B → C → D).
 * Strictly enforces user isolation (only uses events matching options.userId).
 */
export function runRecommendationPipeline(
  catalogue: RecSong[],
  options: PipelineOptions,
): PipelineResult {
  const {
    userId,
    explicitLanguage,
    explicitMood,
    timeWindow = "evening",
    regionBoosts = {},
    limit = 15,
    nowMs = Date.now(),
    cooldownHours = 12,
    weights = DEFAULT_RANKING_WEIGHTS,
    likedSongIds = new Set<string>(),
    savedSongIds = new Set<string>(),
    notInterestedSongIds = new Set<string>(),
    impressionCounts = new Map<string, number>(),
    halfLifeDays = 21,
  } = options;

  // Enforce strict per-user isolation on behavioral events
  const userEvents = deduplicateEvents(
    options.events.filter((e) => e.user_id === userId),
  );

  // Build long-term decayed taste profile from user's real events ONLY
  const artistAff = new Map<string, number>();
  const genreAff = new Map<string, number>();
  const moodAff = new Map<string, number>();
  const langAff = new Map<string, number>();
  const twMoodAff = new Map<string, number>();
  const songReplays = new Map<string, number>();
  const songCompletes = new Map<string, number>();
  const songEarlySkips = new Map<string, number>();
  const songSkips = new Map<string, number>();
  const songLastPlayedAt = new Map<string, number>();
  const catById = new Map(catalogue.map((s) => [s.song_id, s]));

  const add = (map: Map<string, number>, key: string, delta: number) => {
    const k = key.toLowerCase().trim();
    if (k) map.set(k, (map.get(k) ?? 0) + delta);
  };

  for (const ev of userEvents) {
    const decay = timeDecayWeight(ev.created_at, nowMs, halfLifeDays);
    const ts = Date.parse(ev.created_at) || 0;
    const t = normalizeEventType(ev.type);
    const song = ev.song_id ? catById.get(ev.song_id) : undefined;
    if (!song || !t) continue;

    if (t === "song_started" || t === "song_completed" || t === "song_replayed") {
      if (ts > (songLastPlayedAt.get(song.song_id) ?? 0)) {
        songLastPlayedAt.set(song.song_id, ts);
      }
    }

    let sig = 0;
    if (t === "song_liked" || t === "song_saved" || t === "playlist_added" || t === "song_shared") sig = 3.2;
    else if (t === "song_replayed") {
      sig = 2.8;
      songReplays.set(song.song_id, (songReplays.get(song.song_id) ?? 0) + 1);
    } else if (t === "song_completed") {
      sig = 1.6;
      songCompletes.set(song.song_id, (songCompletes.get(song.song_id) ?? 0) + 1);
    } else if (t === "song_started") sig = 0.4;
    else if (t === "song_unliked" || t === "playlist_removed") sig = -1.2;
    else if (t === "not_interested") sig = -4.0;
    else if (t === "song_skipped") {
      songSkips.set(song.song_id, (songSkips.get(song.song_id) ?? 0) + 1);
      const comp = computeCompletion(ev.listened_sec, ev.duration_sec ?? song.duration_sec);
      if ((ev.listened_sec ?? 99) <= 2) sig = 0; // accidental interruption
      else if (comp <= 0.15 || (ev.listened_sec ?? 99) <= 15) {
        sig = -2.6; // strong early intentional skip
        songEarlySkips.set(song.song_id, (songEarlySkips.get(song.song_id) ?? 0) + 1);
      } else if (comp >= 0.8) {
        sig = -0.1; // near-end skip
      } else {
        sig = -0.9; // mid skip
      }
    }

    if (sig === 0) continue;
    const weighted = sig * decay;
    for (const a of splitArtistNames(song.artist)) add(artistAff, a, weighted);
    add(genreAff, song.subtype, weighted);
    add(langAff, song.language, weighted);
    for (const m of songMoods(song)) {
      add(moodAff, m, weighted);
      const evHour = new Date(ts || nowMs).getUTCHours();
      const evTw: TimeWindow =
        evHour >= 5 && evHour < 12 ? "morning" : evHour >= 12 && evHour < 17 ? "afternoon" : evHour >= 17 && evHour < 21 ? "evening" : "night";
      if (evTw === timeWindow && weighted > 0) add(twMoodAff, m, weighted);
    }
  }

  // Session mood estimate
  const sessionSongs = (options.sessionSongIds ?? [])
    .map((id) => catById.get(id))
    .filter((s): s is RecSong => Boolean(s));
  const topLearnedTwMood = [...twMoodAff.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const sessionMood = estimateSessionMood({
    explicitMood,
    sessionSongs,
    recentEvents: userEvents.slice(-25),
    learnedTimeMood: topLearnedTwMood,
  });

  // =========================================================================
  // STAGE A & B — Candidate Retrieval + HARD FILTERING (strictly BEFORE scoring)
  // =========================================================================
  const reqLang = (explicitLanguage ?? "").trim().toLowerCase();
  const reqMood = (explicitMood ?? "").trim().toLowerCase();
  const cooldownMs = cooldownHours * 60 * 60 * 1000;
  const seenYt = new Set<string>();
  const seenTitleKey = new Set<string>();

  let hardFilteredCount = 0;
  const filtered: RecSong[] = [];

  for (const song of catalogue) {
    // Approved & active & >=60s only
    if (song.is_active === false || song.official_verified === false) { hardFilteredCount++; continue; }
    const st = (song.approval_status ?? "approved").toLowerCase();
    if (st === "pending" || st === "rejected" || st === "needs_review") { hardFilteredCount++; continue; }
    if ((Number(song.duration_sec) || 0) < 60) { hardFilteredCount++; continue; }

    // Strict explicit language filter (NEVER silently switch!)
    if (reqLang && reqLang !== "all" && song.language.toLowerCase() !== reqLang) {
      hardFilteredCount++;
      continue;
    }

    // Strict explicit mood filter (takes priority over inferred mood!)
    if (reqMood && reqMood !== "all" && !songMoods(song).includes(reqMood)) {
      hardFilteredCount++;
      continue;
    }

    // Deduplicate by YT ID or normalized title (preserving distinct remixes/live versions!)
    const yt0 = song.youtube_ids?.[0];
    if (yt0 && seenYt.has(yt0)) { hardFilteredCount++; continue; }
    const tk = `${normTitle(song.title)}|${isAltVersion(song.title) ? "alt" : "orig"}`;
    if (seenTitleKey.has(tk)) { hardFilteredCount++; continue; }

    // Cooldown check (skip cooldown for liked songs if pool would become empty later)
    const lastAt = songLastPlayedAt.get(song.song_id);
    if (lastAt && nowMs - lastAt < cooldownMs) {
      hardFilteredCount++;
      continue;
    }

    if (yt0) seenYt.add(yt0);
    seenTitleKey.add(tk);
    filtered.push(song);
  }

  if (filtered.length === 0) {
    const scope = [
      reqLang && reqLang !== "all" ? reqLang : null,
      reqMood && reqMood !== "all" ? reqMood : null,
    ].filter(Boolean).join(" + ");
    return {
      queue: [],
      sessionMood,
      hardFilteredCount,
      candidatesCount: 0,
      emptyCatalogueReason: scope
        ? `No unplayed approved tracks match ${scope}. Filters stay locked (never silently switching).`
        : "No approved playable tracks available after cooldown filtering.",
    };
  }

  // =========================================================================
  // STAGE C — Personalized Multi-Component Scoring (normalized [0..1])
  // =========================================================================
  const maxArtistAff = Math.max(1, ...[...artistAff.values()].map(Math.abs));
  const maxGenreAff = Math.max(1, ...[...genreAff.values()].map(Math.abs));
  const maxMoodAff = Math.max(1, ...[...moodAff.values()].map(Math.abs));
  const maxLangAff = Math.max(1, ...[...langAff.values()].map(Math.abs));
  const maxTwAff = Math.max(1, ...[...twMoodAff.values()].map(Math.abs));

  const sessionAvgEnergy = sessionSongs.length
    ? sessionSongs.reduce((acc, s) => acc + s.energy, 0) / sessionSongs.length
    : null;
  const sessionAvgBpm = sessionSongs.length
    ? sessionSongs.reduce((acc, s) => acc + estimateBpm(s), 0) / sessionSongs.length
    : null;

  const scored: RankedRecommendation[] = filtered.map((song) => {
    const moods = songMoods(song);
    const artists = splitArtistNames(song.artist);
    const bestArtist = artists.reduce((mx, a) => Math.max(mx, artistAff.get(a) ?? 0), 0);
    const genreScore = genreAff.get(song.subtype.toLowerCase()) ?? 0;
    const moodScore = moods.reduce((mx, m) => Math.max(mx, moodAff.get(m) ?? 0), 0);
    const langScore = langAff.get(song.language.toLowerCase()) ?? 0;

    // 25% Long-term taste
    const longTermTaste = clamp01(
      0.5 + 0.2 * (moodScore / maxMoodAff) + 0.15 * (langScore / maxLangAff) + 0.15 * (genreScore / maxGenreAff),
    );
    // 20% Current session preference
    let sessionPreference = moods.includes(sessionMood.mood) ? 0.85 : 0.35;
    if (sessionAvgEnergy !== null) {
      sessionPreference = clamp01(0.55 * sessionPreference + 0.45 * (1 - Math.abs(sessionAvgEnergy - song.energy) / 9));
    }
    // 15% Artist & genre affinity
    const artistGenreAffinity = clamp01(0.5 + 0.3 * (bestArtist / maxArtistAff) + 0.2 * (genreScore / maxGenreAff));
    // 12% Completion & replay signals
    const replays = songReplays.get(song.song_id) ?? 0;
    const completes = songCompletes.get(song.song_id) ?? 0;
    const completionReplay = clamp01(0.2 + Math.min(0.45, replays * 0.22) + Math.min(0.35, completes * 0.16));
    // 10% Explicit positive & negative feedback
    const isLiked = likedSongIds.has(song.song_id);
    const isSaved = savedSongIds.has(song.song_id);
    const isNI = notInterestedSongIds.has(song.song_id);
    const explicitFeedback = isNI ? 0 : clamp01(0.4 + (isLiked ? 0.45 : 0) + (isSaved ? 0.25 : 0));
    // 8% Discovery & freshness
    const lastAt = songLastPlayedAt.get(song.song_id);
    const neverPlayed = !lastAt;
    const recentRelease = (song.release_year ?? 2020) >= 2024;
    const discoveryFreshness = clamp01((neverPlayed ? 0.72 : 0.3) + (recentRelease ? 0.28 : 0.1));
    // 5% Learned time-of-day preference
    const twHit = moods.reduce((mx, m) => Math.max(mx, twMoodAff.get(m) ?? 0), 0);
    const timeOfDayPreference = clamp01(twHit > 0 ? 0.45 + 0.55 * (twHit / maxTwAff) : 0.5);
    // 5% Regional & trend relevance
    const reg = (regionBoosts[song.language.toLowerCase()] ?? 0) / 30;
    const regionalTrend = clamp01(0.3 + reg * 0.4 + (song.is_trending ? 0.3 : 0) + clamp01(((song.fame ?? 3) - 1) / 4) * 0.2);

    const components: ScoreComponents = {
      longTermTaste: Number(longTermTaste.toFixed(4)),
      sessionPreference: Number(sessionPreference.toFixed(4)),
      artistGenreAffinity: Number(artistGenreAffinity.toFixed(4)),
      completionReplay: Number(completionReplay.toFixed(4)),
      explicitFeedback: Number(explicitFeedback.toFixed(4)),
      discoveryFreshness: Number(discoveryFreshness.toFixed(4)),
      timeOfDayPreference: Number(timeOfDayPreference.toFixed(4)),
      regionalTrend: Number(regionalTrend.toFixed(4)),
    };

    const rawScore =
      components.longTermTaste * weights.longTermTaste +
      components.sessionPreference * weights.sessionPreference +
      components.artistGenreAffinity * weights.artistGenreAffinity +
      components.completionReplay * weights.completionReplay +
      components.explicitFeedback * weights.explicitFeedback +
      components.discoveryFreshness * weights.discoveryFreshness +
      components.timeOfDayPreference * weights.timeOfDayPreference +
      components.regionalTrend * weights.regionalTrend;

    // Penalties (NOTE: one skip NEVER permanently blacklists; liked songs are softened!)
    const earlySkips = songEarlySkips.get(song.song_id) ?? 0;
    const totalSkips = songSkips.get(song.song_id) ?? 0;
    const imps = impressionCounts.get(song.song_id) ?? 0;
    const likeDampen = isLiked ? 0.35 : 1.0;

    const penalties: ScorePenalties = {
      earlySkip: Number((Math.min(0.28, earlySkips * 0.14) * likeDampen).toFixed(4)),
      repeatedSkip: Number((totalSkips >= 2 ? Math.min(0.25, (totalSkips - 1) * 0.12) * likeDampen : 0).toFixed(4)),
      ignoredExposure: Number((imps >= 3 && completes === 0 && !isLiked ? Math.min(0.18, (imps - 2) * 0.05) : 0).toFixed(4)),
      recentCooldown: Number((lastAt ? Math.max(0, 0.12 * (1 - (nowMs - lastAt) / (7 * 24 * 60 * 60 * 1000))) : 0).toFixed(4)),
      notInterested: isNI ? 0.55 : 0,
    };

    const totalPenalty =
      penalties.earlySkip +
      penalties.repeatedSkip +
      penalties.ignoredExposure +
      penalties.recentCooldown +
      penalties.notInterested;

    const totalScore = Number(Math.max(0, rawScore - totalPenalty).toFixed(4));
    const reason = isLiked
      ? "Liked in your library"
      : replays > 0
        ? "Replayed favorite"
        : bestArtist > 1.5
          ? `Because you play ${song.artist.split(/[,&]/)[0].trim()}`
          : reqMood && reqMood !== "all"
            ? `Matches ${reqMood} · ${song.language}`
            : song.is_trending
              ? `Trending · ${song.language}`
              : sessionAvgBpm !== null
                ? `Smooth flow · ${song.subtype}`
                : `Fresh ${song.language} discovery`;

    return { song, totalScore, rawScore: Number(rawScore.toFixed(4)), components, penalties, reason };
  });

  // =========================================================================
  // STAGE D — Sequence-Aware AI DJ Optimizer (smooth transitions + artist diversity)
  // =========================================================================
  const pool = [...scored].sort((a, b) => b.totalScore - a.totalScore);
  const queue: RankedRecommendation[] = [];
  const usedArtists: string[][] = [];

  if (pool.length > 0) {
    const first = pool.shift()!;
    queue.push(first);
    usedArtists.push(splitArtistNames(first.song.artist));
  }

  while (queue.length < limit && pool.length > 0) {
    const prev = queue[queue.length - 1].song;
    const prevBpm = estimateBpm(prev);
    const prevArtists = usedArtists[usedArtists.length - 1] ?? [];
    const recentArtists = new Set(usedArtists.slice(-3).flat());

    let bestIdx = 0;
    let bestSeqScore = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const arts = splitArtistNames(cand.song.artist);
      const energyStep = Math.abs(prev.energy - cand.song.energy);
      const bpmStep = Math.abs(prevBpm - estimateBpm(cand.song));
      const sameMood = songMoods(prev).some((m) => songMoods(cand.song).includes(m));

      // Smoothness bonuses & diversity penalties
      const smoothEnergy = clamp01(1 - energyStep / 5) * 0.14;
      const smoothBpm = clamp01(1 - bpmStep / 45) * 0.10;
      const moodCont = sameMood ? 0.08 : 0;
      const backToBackArtistPen = arts.some((a) => prevArtists.includes(a)) ? 0.45 : 0;
      const recentArtistPen = arts.some((a) => recentArtists.has(a)) ? 0.14 : 0;

      const seqScore = cand.totalScore + smoothEnergy + smoothBpm + moodCont - backToBackArtistPen - recentArtistPen;
      if (seqScore > bestSeqScore) {
        bestSeqScore = seqScore;
        bestIdx = i;
      }
    }

    const [picked] = pool.splice(bestIdx, 1);
    queue.push(picked);
    usedArtists.push(splitArtistNames(picked.song.artist));
  }

  return {
    queue,
    sessionMood,
    hardFilteredCount,
    candidatesCount: filtered.length,
    emptyCatalogueReason: null,
  };
}
