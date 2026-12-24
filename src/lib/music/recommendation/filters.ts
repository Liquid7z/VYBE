/**
 * VYBE Unified Recommendation Engine v2 — Stage A Retrieval & Stage B Hard Eligibility Filters
 * Enforces strictly BEFORE scoring:
 * - Publicly approved tracks only (blocks pending / rejected / needs_review / unverified)
 * - Valid playable YouTube source & not flagged unavailable
 * - Duration >= 60s hard floor
 * - Strict explicit language & strict explicit mood (NEVER silently switches!)
 * - Duplicate recording detection (preserving legitimate remixes / live / acoustic versions)
 * - Adaptive track cooldowns & temporary repeated-skip suppression (NOT permanent bans)
 */

import { isOfficialPlayableTrack } from "@/lib/domain/track-filter";
import type { SongCue } from "@/lib/domain/types";
import {
  buildTrackAudioProfile,
  matchesContextStrict,
  type ListeningContext,
  type StoredTrackMetadata,
} from "@/lib/music/audio-profile";
import { detectAltVersion, isTrackApprovedForPublic, normMeta } from "@/lib/music/approval-guards";
import type {
  AdaptiveSuppressionConfig,
  EligibleTrack,
  HardFilterDiagnostics,
  UserMusicProfile,
} from "./types";
import { DEFAULT_SUPPRESSION_CONFIG } from "./types";

function extractMoodTags(song: SongCue, fallbackMood: string): string[] {
  const fromTags = (song.tags ?? [])
    .filter((t) => t.startsWith("mood:"))
    .map((t) => t.slice(5).trim().toLowerCase())
    .filter(Boolean);
  if (fromTags.length > 0) return [...new Set(fromTags)];
  const sub = (song.subtype ?? "").toLowerCase();
  if (sub) return [sub];
  return fallbackMood ? [fallbackMood] : [];
}

function inferReleaseYear(song: SongCue, meta?: StoredTrackMetadata): number | null {
  if (meta?.release_date) {
    const y = Number(String(meta.release_date).slice(0, 4));
    if (Number.isFinite(y) && y >= 1950 && y <= 2030) return y;
  }
  if (song.era === "post2020") return 2023;
  if (song.era === "2010s" || song.era === "pre2020") return 2016;
  if (song.era === "2000s") return 2005;
  if (song.era === "90s") return 1995;
  return null;
}

const HARD_OR_PARTY_SUBTYPES = new Set([
  "hiphop", "rap", "trap", "drill", "party", "dance", "edm", "mass", "wedding", "gym",
]);
const HARD_OR_PARTY_MOODS = new Set(["hiphop", "gangsta", "aggressive", "party", "dance"]);
const HARD_ARTIST_RE =
  /\b(krsna|kr\$na|raftaar|divine|sidhu|moosewala|dhanda|vikram sarkar|honey singh|badshah|mc stan|seedhe maut|emiway|travis scott|playboi carti)\b/i;

function isHardOrPartyTrack(track: EligibleTrack): boolean {
  const s = track.song;
  if (["hiphop", "trap", "mass", "edm", "party", "dance"].includes(track.moodCluster)) return true;
  if (HARD_OR_PARTY_SUBTYPES.has((s.subtype ?? "").toLowerCase())) return true;
  if (track.moodTags.some((m) => HARD_OR_PARTY_MOODS.has(m))) return true;
  return HARD_ARTIST_RE.test(`${s.artist} ${s.subtype} ${s.style}`);
}

export function matchesStrictMood(track: EligibleTrack, reqMood: string): boolean {
  const s = track.song;
  const sub = (s.subtype ?? "").toLowerCase();
  const sty = (s.style ?? "").toLowerCase();
  const moods = track.moodTags;
  const hard = isHardOrPartyTrack(track);
  const curatorTagged = (s.tags ?? []).some((t) => t.toLowerCase() === "curator-tagged");

  // Explicit admin/curator tag assignment is authoritative — guarantees songs appear
  // in every selected mood and disappear immediately when removed from a mood tag.
  if (curatorTagged) return moods.includes(reqMood);

  switch (reqMood) {
    case "pop":
      return moods.includes("pop") || track.moodCluster === "pop" || sub === "pop" || (s.tags ?? []).some((t) => t.toLowerCase() === "pop");
    case "sad":
      return !hard && track.energy <= 0.54 && track.bpm <= 108 && (moods.includes("sad") || sub === "sad");
    case "love":
      return !hard && track.energy <= 0.62 && track.bpm <= 114 && (moods.includes("love") || track.moodCluster === "romantic" || sub === "romantic");
    case "romantic":
      return !hard && track.energy <= 0.60 && track.bpm <= 112 && sub !== "sad" && (moods.includes("romantic") || track.moodCluster === "romantic" || sub === "romantic" || moods.includes("love"));
    case "focus":
      return !hard && track.energy <= 0.50 && track.bpm <= 105 && !moods.includes("sad") && (sty === "instrumental" || (moods.includes("focus") && track.energy <= 0.48));
    case "chill":
    case "late-night":
      return !hard && track.energy <= 0.58 && track.bpm <= 110 && (moods.includes(reqMood) || ["chill", "acoustic", "sufi", "romantic", "indie"].includes(track.moodCluster));
    case "hiphop":
      return sub !== "sad" && !["acoustic", "sufi"].includes(track.moodCluster) && (moods.includes("hiphop") || track.moodCluster === "hiphop" || track.moodCluster === "trap" || ["hiphop", "rap", "trap", "drill"].includes(sub));
    case "gangsta":
      return !["acoustic", "sufi", "romantic"].includes(track.moodCluster) && moods.includes("gangsta");
    case "dark":
      return !["romantic", "feel-good", "party", "dance"].includes(sub) && moods.includes("dark");
    case "aggressive":
      return !["acoustic", "sufi", "romantic", "chill"].includes(track.moodCluster) && (moods.includes("aggressive") || (hard && track.energy >= 0.85));
    case "party":
    case "dance":
      return !["acoustic", "sufi", "chill"].includes(track.moodCluster) && track.energy >= 0.64 && track.bpm >= 102 && (moods.includes(reqMood) || track.moodCluster === "party" || track.moodCluster === "dance");
    case "feel-good":
      return !moods.includes("sad") && !moods.includes("dark") && !moods.includes("aggressive") && (moods.includes("feel-good") || (["roadtrip", "pop", "indie"].includes(track.moodCluster) && track.valence >= 0.55));
    case "roadtrip":
      return moods.includes("roadtrip") || track.moodCluster === "roadtrip" || sub === "roadtrip";
    default:
      return moods.includes(reqMood) || track.moodCluster === reqMood;
  }
}

export function buildEligibleTrack(
  song: SongCue,
  storedMetadata: Record<string, StoredTrackMetadata>,
  trendingSongIds?: Set<string>,
  nostalgicSongIds?: Set<string>,
): EligibleTrack {
  const meta = storedMetadata[song.song_id] as (StoredTrackMetadata & { approval_status?: string | null }) | undefined;
  const ap = buildTrackAudioProfile(song, meta);
  const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
  const alt = detectAltVersion(song.title);
  const confidence =
    meta?.feature_source === "spotify"
      ? 0.96
      : meta?.official_verified === true && (tagsLow.includes("official-verified") || tagsLow.includes("admin-approved"))
        ? 0.88
        : song.source === "curated" || song.source === "admin"
          ? 0.8
          : 0.65;

  return {
    song,
    bpm: ap.bpm,
    energy: ap.energy,
    danceability: ap.danceability,
    valence: ap.valence,
    moodCluster: ap.mood,
    genreCluster: ap.genreCluster,
    moodTags: extractMoodTags(song, ap.mood),
    popularity: ap.popularity,
    chartRank: ap.chartRank,
    officialChannel: ap.officialChannel,
    officialVerified: ap.officialVerified,
    approvalStatus: (meta?.approval_status ?? "approved").toLowerCase(),
    featureSource: ap.featureSource,
    metadataConfidence: confidence,
    releaseYear: inferReleaseYear(song, meta),
    isTrending: Boolean(trendingSongIds?.has(song.song_id) || tagsLow.includes("trending-2026") || tagsLow.includes("trending")),
    isNostalgic: Boolean(nostalgicSongIds?.has(song.song_id) || ["90s", "2000s", "classic"].includes(song.era)),
    isAltVersion: alt.isAlt,
    altVersionNote: alt.note,
  };
}

export interface HardFilterResult {
  eligible: EligibleTrack[];
  rediscoveryPool: EligibleTrack[]; // Eligible tracks filtered only by cooldown (used for graceful rediscovery when NO strict filter is empty!)
  matchingBeforeCooldown: number;
  diagnostics: HardFilterDiagnostics;
}

export function retrieveAndFilterTracks(input: {
  catalogue: SongCue[];
  storedMetadata: Record<string, StoredTrackMetadata>;
  profile: UserMusicProfile;
  explicitLanguage?: string | null;
  explicitMood?: string | null;
  explicitContext?: Exclude<ListeningContext, "auto"> | null;
  effectiveContext: Exclude<ListeningContext, "auto">;
  vibeQuery?: string | null;
  excludeIds?: Set<string>;
  unavailableSongIds?: Set<string>;
  trendingSongIds?: Set<string>;
  nostalgicSongIds?: Set<string>;
  nowMs?: number;
  config?: Partial<AdaptiveSuppressionConfig>;
}): HardFilterResult {
  const cfg: AdaptiveSuppressionConfig = { ...DEFAULT_SUPPRESSION_CONFIG, ...input.config };
  const nowMs = input.nowMs ?? Date.now();
  const reqLang = (input.explicitLanguage ?? "").trim().toLowerCase();
  const hasLangFilter = Boolean(reqLang && reqLang !== "all");
  const reqMood = (input.explicitMood ?? "").trim().toLowerCase();
  const hasMoodFilter = Boolean(reqMood && reqMood !== "all");
  const vibe = (input.vibeQuery ?? "").trim().toLowerCase();
  const excludeIds = input.excludeIds ?? new Set<string>();
  const unavailable = input.unavailableSongIds ?? new Set<string>();

  const diag: HardFilterDiagnostics = {
    totalInput: input.catalogue.length,
    eligibleCount: 0,
    blockedUnapproved: 0,
    blockedUnofficial: 0,
    blockedShort: 0,
    blockedDuplicate: 0,
    blockedLanguageMismatch: 0,
    blockedMoodMismatch: 0,
    blockedContextMismatch: 0,
    blockedUnavailable: 0,
    blockedCooldown: 0,
    blockedExcluded: 0,
    blockedSuppressed: 0,
  };

  const seenYt = new Set<string>();
  const seenRecordingKey = new Set<string>();
  const preCooldown: EligibleTrack[] = [];
  const eligible: EligibleTrack[] = [];
  const rediscoveryPool: EligibleTrack[] = [];

  for (const song of input.catalogue) {
    if (song.is_active === false) {
      diag.blockedUnapproved += 1;
      continue;
    }
    if (unavailable.has(song.song_id)) {
      diag.blockedUnavailable += 1;
      continue;
    }
    const dur = Number(song.duration_sec) || 0;
    if (dur < cfg.minDurationSec) {
      diag.blockedShort += 1;
      continue;
    }
    if (
      !isTrackApprovedForPublic(
        song.song_id,
        input.storedMetadata as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
      )
    ) {
      diag.blockedUnapproved += 1;
      continue;
    }
    if (!isOfficialPlayableTrack(song, cfg.minDurationSec)) {
      diag.blockedUnofficial += 1;
      continue;
    }

    // Build enriched representation
    const track = buildEligibleTrack(song, input.storedMetadata, input.trendingSongIds, input.nostalgicSongIds);

    // Optional text vibe narrowing (never breaks language/mood)
    if (vibe.length >= 2) {
      const hay = `${song.title} ${song.artist} ${song.language} ${song.subtype} ${song.style} ${(song.tags ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(vibe)) continue;
    }

    // Strict explicit language filter (NEVER silently switches!)
    if (hasLangFilter && song.language.toLowerCase() !== reqLang) {
      diag.blockedLanguageMismatch += 1;
      continue;
    }

    // Strict explicit mood filter (NEVER silently switches!)
    if (hasMoodFilter && !matchesStrictMood(track, reqMood)) {
      diag.blockedMoodMismatch += 1;
      continue;
    }

    // Explicit context filter only when user actively picked Riders / Room / Party
    if (input.explicitContext && !hasMoodFilter) {
      const ap = buildTrackAudioProfile(song, input.storedMetadata[song.song_id]);
      if (!matchesContextStrict(song, ap, input.explicitContext)) {
        diag.blockedContextMismatch += 1;
        continue;
      }
    }

    // Duplicate recording detection — preserves legitimate remixes/live/acoustic versions as distinct!
    const yt0 = song.youtube_ids?.[0];
    if (yt0 && seenYt.has(yt0)) {
      diag.blockedDuplicate += 1;
      continue;
    }
    const primaryArtist = normMeta((song.artist || "").split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0] || "");
    const recKey = `${normMeta(song.title)}|${primaryArtist}|${track.isAltVersion ? track.altVersionNote || "alt" : "orig"}`;
    if (recKey !== "||orig" && seenRecordingKey.has(recKey)) {
      diag.blockedDuplicate += 1;
      continue;
    }
    if (yt0) seenYt.add(yt0);
    seenRecordingKey.add(recKey);

    preCooldown.push(track);

    // Explicit caller exclusion (e.g., current seed or songs already in the active queue)
    if (excludeIds.has(song.song_id)) {
      diag.blockedExcluded += 1;
      continue;
    }

    // Temporary suppression for repeatedly early-skipped tracks (NOT permanent bans)
    if (input.profile.suppressedSongIds.has(song.song_id)) {
      diag.blockedSuppressed += 1;
      continue;
    }

    // Adaptive cooldown: shorter for liked favorites; temporary cooldown after an early skip
    const st = input.profile.trackStats.get(song.song_id);
    const isLiked = input.profile.likedSongIds.has(song.song_id);
    const playCooldownMs = (isLiked ? cfg.likedCooldownHours : cfg.trackCooldownHours) * 3_600_000;
    const skipCooldownMs =
      st && st.earlySkips >= 2
        ? cfg.repeatedSkipCooldownHours * 3_600_000
        : cfg.skipCooldownHours * 3_600_000;

    if (st?.lastPlayedAt && nowMs - st.lastPlayedAt < playCooldownMs) {
      diag.blockedCooldown += 1;
      rediscoveryPool.push(track);
      continue;
    }
    if (!isLiked && st?.lastSkippedAt && st.earlySkips > 0 && nowMs - st.lastSkippedAt < skipCooldownMs) {
      diag.blockedCooldown += 1;
      rediscoveryPool.push(track);
      continue;
    }

    eligible.push(track);
  }

  diag.eligibleCount = eligible.length;

  return {
    eligible,
    rediscoveryPool: rediscoveryPool.sort((a, b) => {
      const aAt = input.profile.trackStats.get(a.song.song_id)?.lastPlayedAt ?? 0;
      const bAt = input.profile.trackStats.get(b.song.song_id)?.lastPlayedAt ?? 0;
      return aAt - bAt;
    }),
    matchingBeforeCooldown: preCooldown.length,
    diagnostics: diag,
  };
}
