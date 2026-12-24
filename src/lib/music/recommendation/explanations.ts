/**
 * VYBE Unified Recommendation Engine v2 — Explanations & Diagnostic Labels
 * Builds honest, grounded user-facing reasons and real music-type badges.
 */

import { MOOD_SELECTOR_OPTIONS, type MoodCluster } from "@/lib/music/audio-profile";
import type {
  EligibleTrack,
  EntryPoint,
  RecommendationExplanation,
  ScoreComponents,
  ScorePenalties,
} from "./types";

const MOOD_LABELS: Record<MoodCluster, string> = {
  chill: "Chill",
  acoustic: "Acoustic",
  sufi: "Sufi",
  romantic: "Romantic",
  indie: "Indie",
  pop: "Pop",
  roadtrip: "Road Trip",
  dance: "Dance",
  party: "Party",
  hiphop: "Hip-Hop",
  trap: "Trap",
  edm: "EDM",
  mass: "Mass",
};

const KNOWN_LABEL_RE =
  /\b(t-series|sony music|yrf|zee music|saregama|tips|venus|speed records|times music|svf|coke studio|think music|aditya music|universal|warner|atlantic|republic|columbia|interscope)\b/i;

export function buildTrackBadge(
  track: EligibleTrack,
  explicitMood?: string | null,
): string {
  const song = track.song;
  const primaryArtist = (song.artist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
    ?.trim()
    .slice(0, 22);
  const rawCh = track.officialChannel
    ? track.officialChannel.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim().slice(0, 22)
    : "";
  const left = rawCh && KNOWN_LABEL_RE.test(rawCh) ? rawCh : primaryArtist || rawCh || "Official";

  const subtypeLow = (song.subtype ?? "").toLowerCase();
  const realType =
    explicitMood && explicitMood !== "all"
      ? MOOD_SELECTOR_OPTIONS.find((m) => m.id === explicitMood)?.label ?? explicitMood
      : subtypeLow === "sad" || track.moodTags.includes("sad")
        ? "Sad"
        : subtypeLow === "rock" || /rock/i.test(song.style ?? "")
          ? "Rock"
          : subtypeLow === "bihu" || (song.tags ?? []).some((t) => t.toLowerCase() === "bihu")
            ? "Bihu"
            : subtypeLow === "sufi"
              ? "Sufi"
              : subtypeLow === "folk"
                ? "Folk"
                : MOOD_LABELS[track.moodCluster] ?? "Pop";

  return `${left} · ${realType} · ${track.bpm} BPM`;
}

export function buildExplanation(input: {
  track: EligibleTrack;
  entryPoint: EntryPoint;
  seedTitle?: string | null;
  explicitMood?: string | null;
  explicitLanguage?: string | null;
  isLiked: boolean;
  replays: number;
  isExploreSlot: boolean;
  components: ScoreComponents;
  penalties: ScorePenalties;
}): RecommendationExplanation {
  const { track, entryPoint, seedTitle, explicitMood, explicitLanguage, isLiked, replays, isExploreSlot, components, penalties } = input;
  const signals: string[] = [];

  if (isLiked) signals.push("liked_in_library");
  if (replays > 0) signals.push(`replayed_${replays}x`);
  if (components.artistGenreAffinity >= 0.68) signals.push("high_artist_genre_affinity");
  if (components.sessionPreference >= 0.72) signals.push("session_mood_match");
  if (components.discoveryFreshness >= 0.78) signals.push("fresh_discovery");
  if (components.regionalTrend >= 0.65) signals.push("regional_or_trending");
  if (penalties.earlySkip > 0) signals.push(`early_skip_penalty:${penalties.earlySkip.toFixed(2)}`);
  if (penalties.recentCooldown > 0) signals.push(`cooldown_penalty:${penalties.recentCooldown.toFixed(2)}`);
  if (isExploreSlot) signals.push("exploration_slot");

  let headline: string;
  if (entryPoint === "autoplay" && seedTitle) {
    headline = `Similar to ${seedTitle.slice(0, 26)}`;
  } else if (isLiked) {
    headline = "Liked in your library";
  } else if (replays > 0) {
    headline = "Replayed favorite";
  } else if (isExploreSlot) {
    headline = `Fresh ${track.song.language} discovery`;
  } else if (components.artistGenreAffinity >= 0.7) {
    const artist = (track.song.artist || "").split(/[,&]/)[0].trim();
    headline = `Because you play ${artist}`;
  } else if (explicitMood && explicitMood !== "all") {
    const label = MOOD_SELECTOR_OPTIONS.find((m) => m.id === explicitMood)?.label ?? explicitMood;
    headline = explicitLanguage && explicitLanguage !== "all"
      ? `${label} · ${track.song.language}`
      : `Matches ${label}`;
  } else if (track.isTrending) {
    headline = `Trending · ${track.song.language}`;
  } else {
    headline = `Smooth ${track.song.subtype} flow`;
  }

  return {
    headline,
    badge: buildTrackBadge(track, explicitMood),
    signals,
    isExploreSlot,
  };
}
