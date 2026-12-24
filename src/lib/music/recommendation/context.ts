/**
 * VYBE Unified Recommendation Engine v2 — Session Mood & Context Estimator
 * - Treats inferred mood strictly as an UNCALIBRATED heuristic music-preference estimate.
 * - Requires minimum behavioral evidence before leaving the low-confidence fallback.
 * - Never infers mental health, emotions, or sensitive personal traits.
 */

import type { SongCue } from "@/lib/domain/types";
import { resolveEffectiveContext, type ListeningContext } from "@/lib/music/audio-profile";
import { classifySkipSeverity } from "./events";
import type {
  CanonicalMusicEvent,
  SessionMoodEstimate,
  TimeWindow,
  UserMusicProfile,
} from "./types";

const MIN_BEHAVIOR_EVIDENCE = 3;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function extractSongMoods(song: SongCue): string[] {
  const fromTags = (song.tags ?? [])
    .filter((t) => t.startsWith("mood:"))
    .map((t) => t.slice(5).trim().toLowerCase())
    .filter(Boolean);
  if (fromTags.length > 0) return [...new Set(fromTags)];
  return song.subtype ? [song.subtype.toLowerCase()] : [];
}

export function resolveTimeWindow(
  clientHour?: number | null,
  clientTimezone?: string | null,
): TimeWindow {
  let hour = clientHour;
  if (typeof hour !== "number" || !Number.isFinite(hour) || hour < 0 || hour > 23) {
    let tz = "Asia/Kolkata";
    if (clientTimezone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: clientTimezone });
        tz = clientTimezone;
      } catch {
        tz = "Asia/Kolkata";
      }
    }
    hour =
      Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          hour: "numeric",
          hour12: false,
        }).format(new Date()),
      ) % 24;
  }
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

export function resolveContextMode(
  requested?: ListeningContext | null,
  clientHour?: number | null,
): Exclude<ListeningContext, "auto"> {
  return resolveEffectiveContext(requested, typeof clientHour === "number" ? clientHour : undefined);
}

/**
 * Estimates probable music mood preference for the current session.
 * Always returns `calibrated: false` until evaluated against real explicit user choices.
 */
export function estimateSessionMoodV2(params: {
  explicitMood?: string | null;
  recentEvents?: CanonicalMusicEvent[];
  songsById?: Map<string, SongCue>;
  profile?: UserMusicProfile | null;
  timeWindow?: TimeWindow;
  rotationPreferredMoods?: string[];
}): SessionMoodEstimate {
  const explicit = (params.explicitMood ?? "").trim().toLowerCase();
  if (explicit && explicit !== "all") {
    return {
      mood: explicit,
      confidence: 1.0,
      calibrated: false,
      source: "explicit_user",
      evidenceCount: 1,
      sufficientEvidence: true,
    };
  }

  const votes = new Map<string, number>();
  let positiveTotal = 0;
  let evidenceCount = 0;
  const songsById = params.songsById ?? new Map<string, SongCue>();
  const recent = (params.recentEvents ?? []).slice(-25);

  for (const ev of recent) {
    if (!ev.song_id) continue;
    const song = songsById.get(ev.song_id);
    if (!song) continue;

    let weight = 0;
    if (ev.type === "song_liked" || ev.type === "song_replayed" || ev.type === "playlist_added" || ev.type === "song_saved") {
      weight = 3.0;
    } else if (ev.type === "song_completed") {
      weight = 2.0;
    } else if (ev.type === "search_play_next") {
      weight = 2.4;
    } else if (ev.type === "song_started") {
      weight = 0.7;
    } else if (ev.type === "song_skipped") {
      const sev = classifySkipSeverity({
        listenedSec: ev.skip_position_sec ?? ev.listened_sec,
        durationSec: ev.duration_sec ?? song.duration_sec,
      });
      weight = sev === "early" ? -1.4 : sev === "mid" ? -0.5 : 0;
    } else if (ev.type === "not_interested") {
      weight = -2.2;
    }

    if (weight === 0) continue;
    evidenceCount += 1;
    if (weight > 0) positiveTotal += weight;
    for (const mood of extractSongMoods(song)) {
      votes.set(mood, (votes.get(mood) ?? 0) + weight);
    }
  }

  // Require minimum evidence before committing to behavioral session inference
  if (evidenceCount >= MIN_BEHAVIOR_EVIDENCE && positiveTotal > 0) {
    const sorted = [...votes.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1]);
    if (sorted.length > 0) {
      const [topMood, topScore] = sorted[0];
      const agreement = clamp01(topScore / Math.max(1, positiveTotal));
      const volume = clamp01(evidenceCount / 8);
      const confidence = Number(Math.min(0.85, 0.28 + agreement * 0.35 + volume * 0.22).toFixed(2));
      return {
        mood: topMood,
        confidence,
        calibrated: false,
        source: "session_behavior",
        evidenceCount,
        sufficientEvidence: true,
      };
    }
  }

  // Fall back to user's learned preference for this time window if available
  const tw = params.timeWindow ?? "evening";
  const twMap = params.profile?.longTerm.timeWindowMoods[tw];
  if (twMap && twMap.size > 0) {
    const topLearned = [...twMap.entries()]
      .filter(([, score]) => score > 1.5)
      .sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topLearned) {
      return {
        mood: topLearned,
        confidence: 0.42,
        calibrated: false,
        source: "time_learned",
        evidenceCount,
        sufficientEvidence: false,
      };
    }
  }

  // Low-confidence safe fallback
  return {
    mood: params.rotationPreferredMoods?.[0] ?? "chill",
    confidence: 0.2,
    calibrated: false,
    source: "default",
    evidenceCount,
    sufficientEvidence: false,
  };
}
