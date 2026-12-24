/**
 * VYBE Unified Recommendation Engine v2 — Canonical Event Normalization & Validation
 * - Never drops legitimate replays or repeated listens occurring later or with distinct keys.
 * - Distinguishes impressions (displayed) from actual plays (started/heard/completed).
 * - Classifies skip severity accurately by listened position & completion percentage.
 */

import type {
  CanonicalEventType,
  CanonicalMusicEvent,
  PlaybackSource,
  SkipSeverity,
} from "./types";

const VALID_CANONICAL_EVENTS = new Set<CanonicalEventType>([
  "song_impression",
  "song_started",
  "song_progress",
  "song_completed",
  "song_skipped",
  "song_liked",
  "song_unliked",
  "song_replayed",
  "song_saved",
  "song_shared",
  "playlist_added",
  "playlist_removed",
  "search_play_next",
  "mood_selected",
  "language_selected",
  "not_interested",
  "source_unavailable",
]);

const LEGACY_EVENT_MAP: Record<string, CanonicalEventType> = {
  impression: "song_impression",
  shown: "song_impression",
  queued: "song_impression",
  live: "song_started",
  play: "song_started",
  played: "song_started",
  start_track: "song_started",
  progress: "song_progress",
  complete: "song_completed",
  completed: "song_completed",
  playfull: "song_completed",
  skip: "song_skipped",
  skipped: "song_skipped",
  like: "song_liked",
  liked: "song_liked",
  unlike: "song_unliked",
  unliked: "song_unliked",
  replay: "song_replayed",
  replayed: "song_replayed",
  save: "song_saved",
  share: "song_shared",
  playlist_add: "playlist_added",
  playlist_remove: "playlist_removed",
  play_next: "search_play_next",
  search_play: "search_play_next",
  unavailable: "source_unavailable",
};

const VALID_SOURCES = new Set<PlaybackSource>([
  "discover",
  "autoplay",
  "playlist",
  "search",
  "play_next",
  "ai_party",
  "liked",
  "set",
  "unknown",
]);

export function normalizeEventType(raw: string | null | undefined): CanonicalEventType | null {
  const k = (raw ?? "").trim().toLowerCase();
  if (!k) return null;
  if (VALID_CANONICAL_EVENTS.has(k as CanonicalEventType)) {
    return k as CanonicalEventType;
  }
  return LEGACY_EVENT_MAP[k] ?? null;
}

export function normalizePlaybackSource(raw: string | null | undefined): PlaybackSource {
  const k = (raw ?? "").trim().toLowerCase();
  if (VALID_SOURCES.has(k as PlaybackSource)) return k as PlaybackSource;
  if (k.includes("discover")) return "discover";
  if (k.includes("auto")) return "autoplay";
  if (k.includes("playlist")) return "playlist";
  if (k.includes("play_next") || k.includes("next")) return "play_next";
  if (k.includes("search")) return "search";
  if (k.includes("ai")) return "ai_party";
  if (k.includes("like")) return "liked";
  if (k.includes("set")) return "set";
  return "unknown";
}

export function computeCompletionPct(
  listenedSec: number | null | undefined,
  durationSec: number | null | undefined,
): number {
  const dur = Math.max(1, Number(durationSec) || 210);
  const lis = Math.max(0, Number(listenedSec) || 0);
  return Math.max(0, Math.min(1, Number((lis / dur).toFixed(4))));
}

export function classifySkipSeverity(input: {
  listenedSec: number | null | undefined;
  durationSec: number | null | undefined;
  accidentalSkipSec?: number;
  earlySkipSec?: number;
  nearEndCompletionPct?: number;
}): SkipSeverity {
  const accidentalSec = input.accidentalSkipSec ?? 2;
  const earlySec = input.earlySkipSec ?? 15;
  const nearEndPct = input.nearEndCompletionPct ?? 0.8;

  if (input.listenedSec === null || input.listenedSec === undefined || !Number.isFinite(input.listenedSec)) {
    return "mid";
  }
  const lis = Math.max(0, input.listenedSec);
  if (lis <= accidentalSec) return "accidental";

  const comp = computeCompletionPct(lis, input.durationSec);
  if (comp >= nearEndPct) return "near_end";
  if (lis <= earlySec || comp <= 0.15) return "early";
  return "mid";
}

export function buildIdempotencyKey(input: {
  ownerKey: string;
  eventType: CanonicalEventType;
  songId: string | null;
  occurredAtIso: string;
  clientKey?: string | null;
}): string {
  if (input.clientKey && input.clientKey.trim().length >= 8) {
    return input.clientKey.trim().slice(0, 128);
  }
  // 2-second bucket only protects exact network retries; legitimate later replays stay intact.
  const ts = Date.parse(input.occurredAtIso) || Date.now();
  const bucket2s = Math.floor(ts / 2000);
  return `${input.ownerKey}|${input.eventType}|${input.songId ?? "ctx"}|${bucket2s}`;
}

export function timeDecayFactor(
  occurredAtIso: string,
  nowMs: number,
  halfLifeHours: number,
): number {
  const ts = Date.parse(occurredAtIso);
  if (!Number.isFinite(ts)) return 1;
  const ageHours = Math.max(0, (nowMs - ts) / 3_600_000);
  return Math.pow(0.5, ageHours / Math.max(1, halfLifeHours));
}

/**
 * Retry-safe canonical event deduplication.
 * Rules:
 * - Always drops exact duplicate `idempotency_key`s.
 * - For high-frequency retries without a client key, drops identical
 *   `(owner, session, song_id, type)` events only within a tight 3-second window
 *   so legitimate replays or back-to-back listens are NEVER discarded.
 * - Never merges `song_replayed` or `song_impression` with `song_started`.
 */
export function deduplicateCanonicalEvents(
  events: CanonicalMusicEvent[],
): CanonicalMusicEvent[] {
  const seenKeys = new Set<string>();
  const lastRetryTs = new Map<string, number>();
  const out: CanonicalMusicEvent[] = [];

  for (const ev of events) {
    if (ev.idempotency_key) {
      if (seenKeys.has(ev.idempotency_key)) continue;
      seenKeys.add(ev.idempotency_key);
    }

    if (ev.type === "song_progress") {
      out.push(ev);
      continue;
    }

    const owner = ev.user_id ? `u:${ev.user_id}` : `s:${ev.session_id}`;
    const retryKey = `${owner}|${ev.type}|${ev.song_id ?? ""}|${Math.round((ev.skip_position_sec ?? ev.listened_sec ?? 0) / 5)}`;
    const ts = Date.parse(ev.occurred_at) || 0;
    const prev = lastRetryTs.get(retryKey);
    if (prev !== undefined && Math.abs(ts - prev) <= 3000) {
      continue;
    }
    lastRetryTs.set(retryKey, ts);
    out.push(ev);
  }

  return out;
}

/**
 * Converts a raw/legacy event record into a strictly typed CanonicalMusicEvent.
 * User identity (`verifiedUserId`) must ALWAYS come from the server session.
 */
export function toCanonicalEvent(input: {
  id?: string;
  idempotency_key?: string | null;
  verifiedUserId: string | null;
  session_id: string;
  song_id?: string | null;
  type: string;
  occurred_at?: string;
  listened_sec?: number | null;
  duration_sec?: number | null;
  completion_pct?: number | null;
  skip_position_sec?: number | null;
  playback_source?: string | null;
  mood_context?: string | null;
  language_context?: string | null;
  title?: string | null;
  artist?: string | null;
  video_id?: string | null;
}): CanonicalMusicEvent | null {
  const type = normalizeEventType(input.type);
  if (!type) return null;
  const occurredAt = input.occurred_at || new Date().toISOString();
  const ownerKey = input.verifiedUserId ? `u:${input.verifiedUserId}` : `s:${input.session_id}`;
  const duration =
    typeof input.duration_sec === "number" && input.duration_sec > 0
      ? Math.round(input.duration_sec)
      : null;
  const listened =
    typeof input.listened_sec === "number" && Number.isFinite(input.listened_sec) && input.listened_sec >= 0
      ? Math.round(input.listened_sec * 10) / 10
      : null;
  const comp =
    typeof input.completion_pct === "number" && Number.isFinite(input.completion_pct)
      ? Math.max(0, Math.min(1, input.completion_pct > 1 ? input.completion_pct / 100 : input.completion_pct))
      : duration !== null && listened !== null
        ? computeCompletionPct(listened, duration)
        : type === "song_completed"
          ? 1
          : null;

  return {
    event_id: input.id || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    idempotency_key: buildIdempotencyKey({
      ownerKey,
      eventType: type,
      songId: input.song_id ?? null,
      occurredAtIso: occurredAt,
      clientKey: input.idempotency_key,
    }),
    user_id: input.verifiedUserId,
    session_id: input.session_id || "anon",
    song_id: input.song_id && !input.song_id.includes("|") ? input.song_id : null,
    type,
    occurred_at: occurredAt,
    listened_sec: listened,
    duration_sec: duration,
    completion_pct: comp,
    skip_position_sec:
      type === "song_skipped" && typeof input.skip_position_sec === "number" && input.skip_position_sec >= 0
        ? Math.round(input.skip_position_sec * 10) / 10
        : null,
    playback_source: normalizePlaybackSource(input.playback_source),
    mood_context: input.mood_context ? input.mood_context.trim().toLowerCase() : null,
    language_context: input.language_context ? input.language_context.trim().toLowerCase() : null,
    title: input.title ?? null,
    artist: input.artist ?? null,
    video_id: input.video_id ?? null,
  };
}
