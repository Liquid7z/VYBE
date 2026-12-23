import { isHindiMajorLabel } from "@/lib/domain/track-filter";
import type { SongCue } from "@/lib/domain/types";
import { scoreUserTasteAffinity, type TimeWindow, type UserTasteProfile } from "@/lib/music/user-taste";

export type ListeningContext = "auto" | "riders" | "room" | "party";

export const MOOD_SELECTOR_OPTIONS = [
  { id: "all", label: "All Moods", emoji: "✦" },
  { id: "chill", label: "Chill", emoji: "🌙" },
  { id: "love", label: "Love", emoji: "❤️" },
  { id: "romantic", label: "Romantic", emoji: "💫" },
  { id: "sad", label: "Sad", emoji: "🌧" },
  { id: "focus", label: "Focus", emoji: "🎧" },
  { id: "hiphop", label: "Hip-Hop", emoji: "🎤" },
  { id: "gangsta", label: "Gangsta", emoji: "🕶" },
  { id: "party", label: "Party", emoji: "🎉" },
  { id: "dance", label: "Dance", emoji: "💃" },
  { id: "feel-good", label: "Feel-Good", emoji: "☀️" },
  { id: "late-night", label: "Late Night", emoji: "🌌" },
  { id: "dark", label: "Dark", emoji: "🖤" },
  { id: "aggressive", label: "Aggressive", emoji: "⚡" },
  { id: "roadtrip", label: "Road Trip", emoji: "🛣" },
] as const;

export const LANGUAGE_SELECTOR_OPTIONS = [
  { id: "all", label: "All", emoji: "🌐" },
  { id: "hindi", label: "Hindi", emoji: "🇮🇳" },
  { id: "assamese", label: "Assamese", emoji: "🎵" },
  { id: "bengali", label: "Bengali", emoji: "🎶" },
  { id: "punjabi", label: "Punjabi", emoji: "🔥" },
  { id: "english", label: "English", emoji: "🌍" },
  { id: "tamil", label: "Tamil", emoji: "✨" },
  { id: "telugu", label: "Telugu", emoji: "💫" },
  { id: "haryanvi", label: "Haryanvi", emoji: "💥" },
  { id: "marathi", label: "Marathi", emoji: "🥁" },
  { id: "malayalam", label: "Malayalam", emoji: "🌴" },
  { id: "kannada", label: "Kannada", emoji: "⭐" },
  { id: "bhojpuri", label: "Bhojpuri", emoji: "🎤" },
  { id: "gujarati", label: "Gujarati", emoji: "🎉" },
  { id: "rajasthani", label: "Rajasthani", emoji: "🏜" },
] as const;

export type MoodSelectorId = (typeof MOOD_SELECTOR_OPTIONS)[number]["id"];

export type MoodCluster =
  | "chill"
  | "acoustic"
  | "sufi"
  | "romantic"
  | "indie"
  | "pop"
  | "roadtrip"
  | "dance"
  | "party"
  | "hiphop"
  | "trap"
  | "edm"
  | "mass";

export type GenreCluster =
  | "bollywood"
  | "punjabi"
  | "global_pop"
  | "hiphop_desi"
  | "electronic"
  | "south_mass"
  | "regional_folk"
  | "chill_lofi";

export interface StoredTrackMetadata {
  song_id: string;
  bpm?: number | null;
  energy?: number | null; // 0..1 when API-sourced
  danceability?: number | null; // 0..1
  valence?: number | null; // 0..1
  popularity?: number | null; // 0..100
  chart_rank?: number | null;
  trending_source?: string | null;
  official_channel?: string | null;
  official_verified?: boolean | null;
  release_date?: string | null;
  explicit?: boolean | null;
  feature_source?: "spotify" | "youtube" | "deezer" | "apple" | "inferred";
  updated_at?: string;
}

export interface TrackAudioProfile {
  song_id: string;
  bpm: number;
  energy: number; // 0..1
  danceability: number; // 0..1
  valence: number; // 0..1
  mood: MoodCluster;
  genreCluster: GenreCluster;
  popularity: number; // 0..100
  chartRank: number | null;
  trendingSource: string | null;
  officialChannel: string | null;
  officialVerified: boolean;
  featureSource: "spotify" | "youtube" | "deezer" | "apple" | "inferred";
}

export interface CooldownEntry {
  song_id: string;
  lastPlayedAt: number;
  playCount: number;
}

export interface MixDiagnostics {
  context: Exclude<ListeningContext, "auto">;
  context_label: string;
  anchor_mood: MoodCluster | null;
  anchor_song: string | null;
  hindi_ratio: number;
  avg_bpm_step: number;
  avg_energy_step: number;
  cooldown_filtered: number;
  short_filtered: number;
  unofficial_filtered: number;
  mood_flow: string[];
  genre_flow: string[];
}

export interface SequencedCue extends SongCue {
  audio_profile?: {
    bpm: number;
    energy: number;
    danceability: number;
    valence: number;
    mood: MoodCluster;
    genre: GenreCluster;
    popularity: number;
    official_channel?: string | null;
    source: string;
  };
}

interface ContextEnvelope {
  label: string;
  energyMin: number;
  energyMax: number;
  energyTarget: number;
  bpmMin: number;
  bpmMax: number;
  danceMin: number;
  preferredMoods: MoodCluster[];
  avoidMoods: MoodCluster[];
  hindiWeight: number;
}

const RIDERS_TRAINED_ARTISTS = new Set([
  "arijit singh",
  "ankit tiwari",
  "amit trivedi",
  "atif aslam",
  "mithoon",
  "yasser desai",
  "stebin ben",
  "jubin nautiyal",
  "darshan raval",
  "arko",
  "sachet tandon",
  "akhil sachdeva",
  "benny dayal",
  "apeksha dandekar",
  "sunidhi chauhan",
  "priya saraiya",
  "sachin-jigar",
  "pritam",
  "lucky ali",
  "mohit chauhan",
  "a.r. rahman",
]);

export const CONTEXT_ENVELOPES: Record<Exclude<ListeningContext, "auto">, ContextEnvelope> = {
  riders: {
    label: "Riders",
    energyMin: 0.36,
    energyMax: 0.76,
    energyTarget: 0.54,
    bpmMin: 76,
    bpmMax: 122,
    danceMin: 0.44,
    preferredMoods: ["roadtrip", "romantic", "chill", "indie", "sufi", "pop"],
    avoidMoods: ["mass", "edm", "trap"],
    hindiWeight: 38,
  },
  room: {
    label: "Chilling in Room",
    energyMin: 0.16,
    energyMax: 0.64,
    energyTarget: 0.42,
    bpmMin: 66,
    bpmMax: 112,
    danceMin: 0.32,
    preferredMoods: ["chill", "acoustic", "sufi", "romantic", "indie", "roadtrip"],
    avoidMoods: ["mass", "edm", "trap"],
    hindiWeight: 34,
  },
  party: {
    label: "Party",
    energyMin: 0.70,
    energyMax: 1.0,
    energyTarget: 0.86,
    bpmMin: 110,
    bpmMax: 148,
    danceMin: 0.72,
    preferredMoods: ["party", "dance", "edm", "hiphop", "mass", "pop"],
    avoidMoods: ["acoustic", "sufi", "chill"],
    hindiWeight: 30,
  },
};

export function resolveEffectiveContext(
  requested?: ListeningContext | string | null,
  hourIst?: number,
): Exclude<ListeningContext, "auto"> {
  const r = (requested ?? "").toLowerCase().trim();
  if (r === "riders" || r === "room" || r === "party") return r;

  // Time-aware default (Spotify context signal) using Asia/Kolkata hour
  const h =
    hourIst !== undefined
      ? hourIst
      : Number(
          new Intl.DateTimeFormat("en-US", {
            timeZone: "Asia/Kolkata",
            hour: "numeric",
            hour12: false,
          }).format(new Date()),
        );
  if (h >= 21 || h < 5) return "room";
  if (h >= 18 && h < 21) return "party";
  return "riders";
}

// Mood similarity coordinates: [energyAxis, warmth/grooveAxis]
const MOOD_COORDS: Record<MoodCluster, [number, number]> = {
  chill: [0.2, 0.2],
  acoustic: [0.25, 0.15],
  sufi: [0.3, 0.05],
  romantic: [0.35, 0.3],
  indie: [0.42, 0.35],
  roadtrip: [0.58, 0.55],
  pop: [0.64, 0.65],
  dance: [0.78, 0.75],
  party: [0.85, 0.8],
  hiphop: [0.68, 0.9],
  trap: [0.76, 0.95],
  edm: [0.92, 0.68],
  mass: [0.95, 0.88],
};

const GENRE_BRIDGE: Record<GenreCluster, GenreCluster[]> = {
  bollywood: ["punjabi", "chill_lofi", "regional_folk", "hiphop_desi"],
  punjabi: ["bollywood", "hiphop_desi", "global_pop", "regional_folk"],
  global_pop: ["electronic", "chill_lofi", "punjabi", "hiphop_desi"],
  hiphop_desi: ["punjabi", "bollywood", "electronic", "global_pop"],
  electronic: ["global_pop", "hiphop_desi", "south_mass"],
  south_mass: ["bollywood", "electronic", "regional_folk"],
  regional_folk: ["bollywood", "punjabi", "south_mass"],
  chill_lofi: ["bollywood", "global_pop", "punjabi"],
};

const BASE_BPM_BY_MOOD: Record<MoodCluster, number> = {
  chill: 84,
  acoustic: 88,
  sufi: 86,
  romantic: 92,
  indie: 98,
  roadtrip: 108,
  pop: 112,
  dance: 120,
  party: 124,
  hiphop: 96,
  trap: 132,
  edm: 128,
  mass: 136,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function splitArtists(rawArtist: string): string[] {
  return rawArtist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);
}

function normalizeTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function inferMoodCluster(song: SongCue): MoodCluster {
  const sub = (song.subtype ?? "").toLowerCase();
  const sty = (song.style ?? "").toLowerCase();
  const tags = (song.tags ?? []).join(" ").toLowerCase();
  const title = (song.title ?? "").toLowerCase();
  const primary = `${sub} ${sty}`;

  if (/\b(sufi|qawwali|ghazal|devotional)\b/.test(primary)) return "sufi";
  if (/\b(lofi|lo-fi|ambient|chill|sunset)\b/.test(primary)) return "chill";
  if (/\b(acoustic|unplugged|ballad|sad|heartbreak)\b/.test(primary)) return "acoustic";
  if (/\b(romantic|love|r&b|rnb|velvet)\b/.test(primary)) return "romantic";
  if (/\b(kuthu|mass|dhol|baraat|bhangra|item)\b/.test(primary)) return "mass";
  if (/\b(edm|house|techno|hard[\s-]?bass|bass|phonk|synth|rave)\b/.test(primary)) return "edm";
  if (/\b(trap|drill|808|swag)\b/.test(primary)) return "trap";
  if (/\b(hip[\s-]?hop|rap|dhh|cypher|freestyle)\b/.test(primary)) return "hiphop";
  if (/\b(roadtrip|road|drive|friends|summer)\b/.test(primary)) return "roadtrip";
  if (/\b(dance|disco|funk|garba|navratri|wedding|sangeet)\b/.test(primary)) return "dance";
  if (/\b(party|banger|workout|gym|beast)\b/.test(primary)) return "party";
  if (/\b(indie|alt|alternative|folk|retro|classic)\b/.test(primary)) return "indie";

  if (/\b(sufi|qawwali)\b/.test(tags)) return "sufi";
  if (/\b(lofi|lo-fi|chill|ambient|sunset)\b/.test(tags)) return "chill";
  if (/\b(acoustic|sad|heartbreak|ballad)\b/.test(tags)) return "acoustic";
  if (/\b(romantic|love|r&b|rnb)\b/.test(tags)) return "romantic";
  if (/\b(kuthu|mass|dhol|baraat|bhangra)\b/.test(tags)) return "mass";
  if (/\b(edm|house|techno|hard[\s-]?bass|phonk|synth)\b/.test(tags)) return "edm";
  if (/\b(trap|drill|808)\b/.test(tags)) return "trap";
  if (/\b(hip[\s-]?hop|rap|dhh)\b/.test(tags)) return "hiphop";
  if (/\b(roadtrip|friends|travel)\b/.test(tags)) return "roadtrip";
  if (/\b(dance|garba|sangeet|wedding)\b/.test(tags)) return "dance";
  if (/\b(party|workout|beast)\b/.test(tags)) return "party";
  if (/\b(indie|retro|90s|2000s)\b/.test(tags) && !/\b(hip[\s-]?hop|rap|trap|drill|dance|party)\b/.test(title)) {
    return "indie";
  }

  if (song.energy >= 9) return "party";
  if (song.energy <= 4) return "chill";
  if (song.energy <= 5) return "romantic";
  return "pop";
}

export function inferGenreCluster(song: SongCue, mood: MoodCluster): GenreCluster {
  const lang = (song.language ?? "").toLowerCase();
  const hay = `${song.subtype} ${song.style} ${(song.tags ?? []).join(" ")}`.toLowerCase();
  if (mood === "chill" || mood === "acoustic" || /\blofi|lo-fi|ambient\b/.test(hay)) {
    return "chill_lofi";
  }
  if (/\bedm|house|techno|phonk|hard[\s-]?bass|bass|synth\b/.test(hay)) {
    return "electronic";
  }
  if ((lang === "hindi" || lang === "haryanvi" || lang === "punjabi") && (mood === "hiphop" || mood === "trap")) {
    return "hiphop_desi";
  }
  if (lang === "punjabi") return "punjabi";
  if (lang === "hindi") return "bollywood";
  if (["tamil", "telugu", "kannada", "malayalam"].includes(lang)) return "south_mass";
  if (["marathi", "haryanvi", "bhojpuri", "gujarati", "rajasthani", "bengali", "assamese"].includes(lang)) {
    return "regional_folk";
  }
  return "global_pop";
}

export function buildTrackAudioProfile(
  song: SongCue,
  stored?: StoredTrackMetadata | null,
): TrackAudioProfile {
  const mood = inferMoodCluster(song);
  const genreCluster = inferGenreCluster(song, mood);

  const rawEnergy = clamp01(
    stored?.energy !== undefined && stored.energy !== null && Number.isFinite(stored.energy)
      ? stored.energy
      : (Math.max(1, Math.min(10, Number(song.energy) || 6)) - 0.5) / 10,
  );

  const hasRealBpm = Boolean(stored?.bpm && stored.bpm >= 55 && stored.bpm <= 200);
  const durFactor = ((Math.min(360, Math.max(90, Number(song.duration_sec) || 210)) - 210) / 150) * -6;
  const langOffset =
    song.language === "punjabi" || song.language === "haryanvi"
      ? 2
      : song.language === "tamil" || song.language === "telugu"
        ? 4
        : song.language === "english"
          ? -1
          : 0;
  const inferredBpm = Math.round(
    BASE_BPM_BY_MOOD[mood] +
      (rawEnergy - 0.6) * 28 +
      durFactor +
      langOffset +
      (song.era === "90s" || song.era === "2000s" ? -4 : 0),
  );
  const bpm = hasRealBpm ? Math.round(stored!.bpm!) : Math.max(66, Math.min(176, inferredBpm));

  const moodDanceBase: Record<MoodCluster, number> = {
    chill: 0.44,
    acoustic: 0.42,
    sufi: 0.45,
    romantic: 0.52,
    indie: 0.58,
    roadtrip: 0.68,
    pop: 0.72,
    dance: 0.84,
    party: 0.86,
    hiphop: 0.78,
    trap: 0.76,
    edm: 0.82,
    mass: 0.88,
  };
  const danceability = clamp01(
    stored?.danceability !== undefined && stored.danceability !== null
      ? stored.danceability
      : moodDanceBase[mood] * 0.75 + rawEnergy * 0.25,
  );

  const moodValenceBase: Record<MoodCluster, number> = {
    chill: 0.42,
    acoustic: 0.34,
    sufi: 0.38,
    romantic: 0.52,
    indie: 0.5,
    roadtrip: 0.72,
    pop: 0.68,
    dance: 0.78,
    party: 0.82,
    hiphop: 0.56,
    trap: 0.48,
    edm: 0.66,
    mass: 0.84,
  };
  const valence = clamp01(
    stored?.valence !== undefined && stored.valence !== null
      ? stored.valence
      : moodValenceBase[mood],
  );

  let popularity = Math.min(100, Math.max(15, (song.fame ?? 3) * 16));
  if (stored?.popularity !== undefined && stored.popularity !== null && stored.popularity > 0) {
    popularity = Math.min(100, Math.max(1, Math.round(stored.popularity)));
  }

  return {
    song_id: song.song_id,
    bpm,
    energy: Number(rawEnergy.toFixed(3)),
    danceability: Number(danceability.toFixed(3)),
    valence: Number(valence.toFixed(3)),
    mood,
    genreCluster,
    popularity,
    chartRank: stored?.chart_rank ?? null,
    trendingSource: stored?.trending_source ?? null,
    officialChannel: stored?.official_channel ?? null,
    officialVerified: stored?.official_verified !== false,
    featureSource:
      stored?.feature_source === "spotify" ||
      stored?.feature_source === "youtube" ||
      stored?.feature_source === "deezer" ||
      stored?.feature_source === "apple"
        ? stored.feature_source
        : "inferred",
  };
}

export function moodSimilarity(a: MoodCluster, b: MoodCluster): number {
  if (a === b) return 1.0;
  const [ax, ay] = MOOD_COORDS[a];
  const [bx, by] = MOOD_COORDS[b];
  return clamp01(1 - Math.hypot(ax - bx, ay - by) / 1.15);
}

export function genreSimilarity(a: GenreCluster, b: GenreCluster): number {
  if (a === b) return 1.0;
  if (GENRE_BRIDGE[a]?.includes(b)) return 0.68;
  return 0.22;
}

export function bpmSimilarity(bpmA: number, bpmB: number): number {
  const direct = Math.abs(bpmA - bpmB);
  const half = Math.abs(bpmA * 2 - bpmB);
  const dbl = Math.abs(bpmA - bpmB * 2);
  const effective = Math.min(direct, half + 8, dbl + 8);
  return clamp01(1 - effective / 55);
}

interface SessionEmbedding {
  energy: number;
  bpm: number;
  danceability: number;
  valence: number;
  moods: MoodCluster[];
  genres: GenreCluster[];
}

/**
 * CoSeRNN-style recency-weighted session embedding over the last 3–5 unskipped tracks.
 */
function buildSessionEmbedding(profiles: TrackAudioProfile[]): SessionEmbedding | null {
  const window = profiles.slice(-5);
  if (!window.length) return null;
  let wSum = 0;
  let eSum = 0;
  let bSum = 0;
  let dSum = 0;
  let vSum = 0;
  window.forEach((p, idx) => {
    const w = Math.pow(1.45, idx); // More recent tracks carry stronger session signal
    wSum += w;
    eSum += p.energy * w;
    bSum += p.bpm * w;
    dSum += p.danceability * w;
    vSum += p.valence * w;
  });
  return {
    energy: eSum / wSum,
    bpm: bSum / wSum,
    danceability: dSum / wSum,
    valence: vSum / wSum,
    moods: window.map((p) => p.mood),
    genres: window.map((p) => p.genreCluster),
  };
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || (Date.now() >>> 0) || 1337;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pickWeightedTopK(
  scoredIndices: { idx: number; score: number }[],
  k: number,
  rng: () => number,
): number {
  if (!scoredIndices.length) return 0;
  scoredIndices.sort((a, b) => b.score - a.score);
  const top = scoredIndices.slice(0, Math.max(1, Math.min(k, scoredIndices.length)));
  if (top.length === 1) return top[0].idx;
  const minScore = top[top.length - 1].score;
  const weights = top.map((x) => Math.max(0.15, x.score - minScore + 4));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].idx;
  }
  return top[0].idx;
}

const MOOD_PRETTY: Record<MoodCluster, string> = {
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

function describeOfficialNote(
  song: SongCue,
  curr: TrackAudioProfile,
  _context: Exclude<ListeningContext, "auto">,
  _explicitContext: boolean,
  activeMood: string | null,
  _isExplore: boolean,
): string {
  // Always show the song's REAL analyzed music type (Romantic, Chill, Rock, Dance, Sad, etc.)
  // instead of blindly overwriting the badge with the toggle name "Riders"!
  const primaryArtist = (song.artist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
    ?.trim()
    .slice(0, 22);
  const rawCh = curr.officialChannel
    ? curr.officialChannel.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim().slice(0, 22)
    : "";
  const isKnownLabel = rawCh
    ? /\b(t-series|sony music|yrf|zee music|saregama|tips|venus|speed records|times music|svf|coke studio|think music|aditya music|universal|warner|atlantic|republic|columbia|interscope)\b/i.test(
        rawCh,
      )
    : false;
  const badgeLeft = isKnownLabel ? rawCh : primaryArtist || rawCh || "Official";

  const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
  const subtypeLow = (song.subtype ?? "").toLowerCase();
  const realType =
    activeMood && activeMood !== "all"
      ? MOOD_SELECTOR_OPTIONS.find((m) => m.id === activeMood)?.label ?? activeMood
      : subtypeLow === "sad" || tagsLow.includes("mood:sad")
        ? "Sad"
        : subtypeLow === "rock" || /rock|fossils/i.test(song.style ?? "")
          ? "Rock"
          : subtypeLow === "bihu" || tagsLow.includes("bihu")
            ? "Bihu"
            : subtypeLow === "sufi"
              ? "Sufi"
              : subtypeLow === "folk"
                ? "Folk"
                : MOOD_PRETTY[curr.mood] ?? "Pop";

  return `${badgeLeft} · ${realType} · ${curr.bpm} BPM`;
}

export interface SequenceMixOptions {
  limit: number;
  context?: ListeningContext;
  moodFilter?: string | null;
  storedMetadata: Record<string, StoredTrackMetadata>;
  seedSong?: SongCue | null;
  recentSessionSongs?: SongCue[];
  coOccurrenceMap?: Map<string, Map<string, number>>;
  cooldownMap: Map<string, CooldownEntry>;
  artistCooldownMap: Map<string, number>;
  globalPlayCounts?: Map<string, number>;
  likedSongIds?: Set<string>;
  likedArtists?: Set<string>;
  skipRateMap?: Map<string, number>; // 0..1 skip rate over last 7 days
  userTaste?: UserTasteProfile | null;
  trendingSongIds?: Set<string>;
  nostalgicSongIds?: Set<string>;
  rotationPreferredMoods?: string[];
  timeWindow?: TimeWindow | null;
  regionalBoosts?: Record<string, number> | null;
  preferredLanguage?: string | null;
  dailySeed?: number;
  refreshSeed?: number;
  skipPenaltyFn: (song: SongCue) => number;
  excludeIds: Set<string>;
  excludeTitles: Set<string>;
  excludeYtIds: Set<string>;
  shortFilteredCount?: number;
  unofficialFilteredCount?: number;
}

export function matchesContextStrict(
  song: SongCue,
  profile: TrackAudioProfile,
  ctx: Exclude<ListeningContext, "auto">,
): boolean {
  const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
  const env = CONTEXT_ENVELOPES[ctx];

  // ALWAYS enforce real music type, BPM, and energy bounds — never let a 130 BPM party song
  // sneak into "Chilling in Room" even if it carries a context tag!
  if (ctx === "room") {
    if (["party", "dance", "edm", "trap", "mass"].includes(profile.mood)) return false;
    if (["dance", "party"].includes((song.subtype ?? "").toLowerCase())) return false;
    if (profile.energy > 0.62) return false;
    if (profile.bpm > 114) return false;
    if (tagsLow.includes("ctx:room")) return true;
    return ["chill", "acoustic", "sufi", "romantic", "indie"].includes(profile.mood);
  }

  if (ctx === "riders") {
    if (["mass", "edm", "trap"].includes(profile.mood)) return false;
    if (song.era === "classic") return false;
    if (profile.energy < 0.32 || profile.energy > 0.80) return false;
    if (profile.bpm < 70 || profile.bpm > 128) return false;
    if (tagsLow.includes("ctx:riders") || tagsLow.includes("user-trained-riders") || tagsLow.includes("roadtrip")) {
      return true;
    }
    return ["roadtrip", "indie", "romantic", "pop", "chill"].includes(profile.mood);
  }

  // party
  if (["acoustic", "sufi", "chill"].includes(profile.mood)) return false;
  if (profile.energy < 0.66 || profile.bpm < 104) return false;
  if (tagsLow.includes("ctx:party")) return true;
  if (env.avoidMoods.includes(profile.mood)) return false;
  return (
    ["party", "dance", "edm", "hiphop", "mass", "trap"].includes(profile.mood) &&
    profile.danceability >= 0.66
  );
}

export function sequenceDiscoverMix(
  candidates: SongCue[],
  options: SequenceMixOptions,
): { cues: SequencedCue[]; diagnostics: MixDiagnostics } {
  const {
    limit,
    storedMetadata,
    seedSong,
    recentSessionSongs = [],
    coOccurrenceMap,
    cooldownMap,
    artistCooldownMap,
    globalPlayCounts,
    likedSongIds,
    likedArtists,
    skipRateMap,
    userTaste,
    trendingSongIds,
    nostalgicSongIds,
    rotationPreferredMoods,
    timeWindow = null,
    regionalBoosts = null,
    preferredLanguage = null,
    dailySeed = 0,
    refreshSeed,
    skipPenaltyFn,
    excludeIds,
    excludeTitles,
    excludeYtIds,
    shortFilteredCount = 0,
    unofficialFilteredCount = 0,
  } = options;

  const explicitContext =
    options.context === "riders" || options.context === "room" || options.context === "party"
      ? options.context
      : null;
  const effCtx = resolveEffectiveContext(options.context);
  const env = CONTEXT_ENVELOPES[effCtx];
  const rng = makeRng(
    refreshSeed !== undefined
      ? ((refreshSeed ^ dailySeed) >>> 0)
      : ((Date.now() ^ dailySeed ^ Math.floor(Math.random() * 0xffffffff)) >>> 0),
  );

  const now = Date.now();
  const HARD_COOLDOWN_MS = 24 * 60 * 60 * 1000;
  const STRONG_COOLDOWN_MS = 72 * 60 * 60 * 1000;
  const SOFT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

  // Deduplicate & build audio profiles
  const rawPool: {
    song: SongCue;
    profile: TrackAudioProfile;
    normTitle: string;
    cooldownTier: number;
    strictContextMatch: boolean;
    explicitContextTag: boolean;
  }[] = [];
  const seenYt = new Set<string>(excludeYtIds);
  const seenTitles = new Set<string>(excludeTitles);
  let cooldownFiltered = 0;

  for (const song of candidates) {
    if (excludeIds.has(song.song_id)) {
      cooldownFiltered += 1;
      continue;
    }
    // Hard weekly cap (<10/week) for strongly disliked / repeatedly early-skipped tracks
    if (userTaste?.suppressedSongIds?.has(song.song_id)) {
      cooldownFiltered += 1;
      continue;
    }
    const cd = cooldownMap.get(song.song_id);
    if (cd && now - cd.lastPlayedAt < HARD_COOLDOWN_MS) {
      cooldownFiltered += 1;
      continue;
    }
    const nt = normalizeTitle(song.title);
    if (!nt || seenTitles.has(nt)) continue;
    if (song.youtube_ids.some((id) => seenYt.has(id))) continue;

    let cooldownTier = 0;
    if (cd) {
      const age = now - cd.lastPlayedAt;
      if (age < STRONG_COOLDOWN_MS) cooldownTier = 2;
      else if (age < SOFT_COOLDOWN_MS) cooldownTier = 1;
    }

    const profile = buildTrackAudioProfile(song, storedMetadata[song.song_id]);
    const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
    const strictContextMatch = matchesContextStrict(song, profile, effCtx);
    const explicitContextTag =
      tagsLow.includes(`ctx:${effCtx}`) ||
      (effCtx === "riders" && tagsLow.includes("user-trained-riders"));
    rawPool.push({ song, profile, normTitle: nt, cooldownTier, strictContextMatch, explicitContextTag });
    seenTitles.add(nt);
    song.youtube_ids.forEach((id) => seenYt.add(id));
  }

  // When user selects a specific Mood or Mode, strictly filter with HARD exclusions
  // so hip-hop/rap/party songs NEVER sneak into Sad, Love, Chill, or Late Night!
  let pool = rawPool;
  const reqMood = (options.moodFilter ?? "").toLowerCase().trim();
  const isHardOrParty = (song: SongCue, p: TrackAudioProfile, tagsLow: string[]) =>
    ["hiphop", "trap", "mass", "edm", "party", "dance"].includes(p.mood) ||
    ["hiphop", "rap", "trap", "drill", "party", "dance", "edm", "mass", "wedding", "gym"].includes(
      (song.subtype ?? "").toLowerCase(),
    ) ||
    tagsLow.some((t) =>
      ["mood:hiphop", "mood:gangsta", "mood:aggressive", "mood:party", "mood:dance"].includes(t),
    ) ||
    /\b(rap|hip[\s-]?hop|drill|trap|gangsta|krsna|kr\$na|raftaar|divine|sidhu|moosewala|dhanda|vikram sarkar|honey singh|badshah|mc stan|seedhe maut|emiway|travis scott|playboi carti)\b/i.test(
      `${song.artist} ${song.subtype} ${song.style}`,
    );

  if (reqMood && reqMood !== "all") {
    const moodMatches = rawPool.filter((item) => {
      const { song, profile: p } = item;
      const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
      const hay = `${song.subtype} ${song.style} ${song.title} ${song.artist} ${tagsLow.join(" ")}`.toLowerCase();

      if (reqMood === "sad") {
        if (isHardOrParty(song, p, tagsLow)) return false;
        if (p.energy > 0.52 || p.bpm > 108) return false;
        return (
          tagsLow.includes("mood:sad") ||
          (song.subtype ?? "").toLowerCase() === "sad" ||
          /\b(sad|heartbreak|bewafa|judai|dard|channa mereya|agar tum saath|hamari adhuri|bekhayali|pachtaoge|qismat|glimpse of us|someone like you|let her go|someone you loved)\b/.test(hay)
        );
      }
      if (reqMood === "love") {
        if (isHardOrParty(song, p, tagsLow)) return false;
        if (p.energy > 0.62 || p.bpm > 114) return false;
        return (
          tagsLow.includes("mood:love") ||
          p.mood === "romantic" ||
          (song.subtype ?? "").toLowerCase() === "romantic"
        );
      }
      if (reqMood === "romantic") {
        if (isHardOrParty(song, p, tagsLow)) return false;
        if (p.energy > 0.60 || p.bpm > 112) return false;
        if ((song.subtype ?? "").toLowerCase() === "sad") return false;
        return (
          tagsLow.includes("mood:romantic") ||
          p.mood === "romantic" ||
          (song.subtype ?? "").toLowerCase() === "romantic" ||
          tagsLow.includes("mood:love")
        );
      }
      if (reqMood === "focus") {
        if (isHardOrParty(song, p, tagsLow)) return false;
        if (p.energy > 0.50 || p.bpm > 105) return false;
        if (tagsLow.includes("mood:sad")) return false;
        return (
          (song.style ?? "").toLowerCase() === "instrumental" ||
          (tagsLow.includes("mood:focus") && p.energy <= 0.45)
        );
      }
      if (reqMood === "chill" || reqMood === "late-night") {
        if (isHardOrParty(song, p, tagsLow)) return false;
        if (p.energy > 0.58 || p.bpm > 110) return false;
        return (
          tagsLow.includes(`mood:${reqMood}`) ||
          ["chill", "acoustic", "sufi", "romantic", "indie"].includes(p.mood)
        );
      }
      if (reqMood === "hiphop") {
        if (["sad", "acoustic", "sufi"].includes(p.mood) || (song.subtype ?? "").toLowerCase() === "sad") return false;
        return (
          tagsLow.includes("mood:hiphop") ||
          p.mood === "hiphop" ||
          p.mood === "trap" ||
          ["hiphop", "rap", "trap", "drill"].includes((song.subtype ?? "").toLowerCase())
        );
      }
      if (reqMood === "gangsta") {
        if (["sad", "acoustic", "sufi", "romantic"].includes(p.mood)) return false;
        if (/\b(one love|no love|california love|romantic|love|arijit|anuv)\b/.test(hay)) return false;
        return tagsLow.includes("mood:gangsta");
      }
      if (reqMood === "dark") {
        if (["romantic", "feel-good", "party", "dance"].includes((song.subtype ?? "").toLowerCase())) return false;
        return tagsLow.includes("mood:dark");
      }
      if (reqMood === "aggressive") {
        if (["sad", "acoustic", "sufi", "romantic", "chill"].includes(p.mood)) return false;
        return tagsLow.includes("mood:aggressive") || (isHardOrParty(song, p, tagsLow) && p.energy >= 0.85);
      }
      if (reqMood === "party" || reqMood === "dance") {
        if (["sad", "acoustic", "sufi", "chill"].includes(p.mood) || p.energy < 0.66 || p.bpm < 104) return false;
        return tagsLow.includes(`mood:${reqMood}`) || p.mood === "party" || p.mood === "dance";
      }
      if (reqMood === "feel-good") {
        if (["sad", "dark", "aggressive"].some((x) => tagsLow.includes(`mood:${x}`))) return false;
        return tagsLow.includes("mood:feel-good") || (["roadtrip", "pop", "indie"].includes(p.mood) && p.valence >= 0.55);
      }
      if (reqMood === "roadtrip") {
        return tagsLow.includes("mood:roadtrip") || p.mood === "roadtrip" || (song.subtype ?? "").toLowerCase() === "roadtrip";
      }
      return tagsLow.includes(`mood:${reqMood}`) || p.mood === reqMood;
    });

    if (moodMatches.length > 0) {
      if (explicitContext) {
        const bothMatches = moodMatches.filter((item) => item.strictContextMatch);
        pool = bothMatches.length >= Math.min(limit, 5) ? bothMatches : moodMatches;
      } else {
        pool = moodMatches;
      }
      // Smart nearest-mood fallback when exact mood has limited unplayed tracks (NEVER crosses mood walls!)
      if (pool.length < Math.min(limit, 6)) {
        const MOOD_NEIGHBORS: Record<string, string[]> = {
          love: ["romantic", "chill", "feel-good"],
          romantic: ["love", "chill", "late-night"],
          sad: ["late-night", "chill"],
          chill: ["late-night", "romantic", "focus"],
          "late-night": ["chill", "romantic", "sad"],
          focus: ["chill", "late-night"],
          hiphop: ["gangsta", "aggressive", "dark"],
          gangsta: ["hiphop", "aggressive", "dark"],
          aggressive: ["gangsta", "hiphop", "dark"],
          dark: ["hiphop", "gangsta", "late-night"],
          party: ["dance", "feel-good", "hiphop"],
          dance: ["party", "feel-good", "roadtrip"],
          "feel-good": ["roadtrip", "dance", "romantic"],
          roadtrip: ["feel-good", "chill", "romantic"],
        };
        const neighbors = MOOD_NEIGHBORS[reqMood] ?? [];
        const pickedIds = new Set(pool.map((x) => x.song.song_id));
        const softOnly = ["sad", "love", "romantic", "focus", "chill", "late-night"].includes(reqMood);
        for (const nb of neighbors) {
          if (pool.length >= Math.min(limit, 10)) break;
          for (const item of rawPool) {
            if (pickedIds.has(item.song.song_id)) continue;
            if (softOnly && isHardOrParty(item.song, item.profile, (item.song.tags ?? []).map((t) => t.toLowerCase()))) continue;
            const tagsLow = (item.song.tags ?? []).map((t) => t.toLowerCase());
            if (tagsLow.includes(`mood:${nb}`) || item.profile.mood === nb) {
              pool.push(item);
              pickedIds.add(item.song.song_id);
              if (pool.length >= Math.min(limit, 10)) break;
            }
          }
        }
      }
    } else {
      pool = [];
    }
  } else if (explicitContext) {
    const strictMatches = rawPool.filter((item) => item.strictContextMatch);
    if (strictMatches.length >= Math.min(limit, 6)) {
      pool = strictMatches;
    }
  } else {
    // Even in "auto" time-aware mode, prevent extreme BPM/energy mismatches (e.g. 130 BPM in Room)
    const cleanMatches = rawPool.filter((item) => item.strictContextMatch);
    if (cleanMatches.length >= Math.min(limit, 10)) {
      pool = cleanMatches;
    }
  }

  // Only recycle oldest non-skipped tracks when user isn't filtering a strict mood AND nothing unplayed remains
  if (pool.length === 0 && !reqMood && candidates.length > 0) {
    const nonExcluded = candidates.filter((s) => !excludeIds.has(s.song_id));
    const fallbackCandidates = nonExcluded
      .sort(
        (a, b) =>
          (cooldownMap.get(a.song_id)?.lastPlayedAt ?? 0) -
          (cooldownMap.get(b.song_id)?.lastPlayedAt ?? 0),
      );
    for (const song of fallbackCandidates) {
      const nt = normalizeTitle(song.title);
      if (!nt || seenTitles.has(nt)) continue;
      const profile = buildTrackAudioProfile(song, storedMetadata[song.song_id]);
      if (explicitContext && !matchesContextStrict(song, profile, effCtx)) continue;
      pool.push({
        song,
        profile,
        normTitle: nt,
        cooldownTier: 3,
        strictContextMatch: matchesContextStrict(song, profile, effCtx),
        explicitContextTag: (song.tags ?? []).some((t) => t.toLowerCase() === `ctx:${effCtx}`),
      });
      seenTitles.add(nt);
      if (pool.length >= Math.max(limit, 12)) break;
    }
  }

  if (!pool.length) {
    return {
      cues: [],
      diagnostics: {
        context: effCtx,
        context_label: env.label,
        anchor_mood: null,
        anchor_song: null,
        hindi_ratio: 0,
        avg_bpm_step: 0,
        avg_energy_step: 0,
        cooldown_filtered: cooldownFiltered,
        short_filtered: shortFilteredCount,
        unofficial_filtered: unofficialFilteredCount,
        mood_flow: [],
        genre_flow: [],
      },
    };
  }

  const seedHistoryProfiles = recentSessionSongs.map((s) =>
    buildTrackAudioProfile(s, storedMetadata[s.song_id]),
  );
  if (seedSong && !recentSessionSongs.some((s) => s.song_id === seedSong.song_id)) {
    seedHistoryProfiles.push(buildTrackAudioProfile(seedSong, storedMetadata[seedSong.song_id]));
  }
  const initialSessionEmb = buildSessionEmbedding(seedHistoryProfiles);

  const scoreContextFit = (song: SongCue, p: TrackAudioProfile): number => {
    let s = 0;
    const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
    if (tagsLow.includes(`ctx:${effCtx}`)) s += 46;
    if (tagsLow.includes("trending-2026")) s += 16;

    // Energy envelope fit
    if (p.energy >= env.energyMin && p.energy <= env.energyMax) {
      s += 24 - Math.abs(p.energy - env.energyTarget) * 18;
    } else {
      const dist = p.energy < env.energyMin ? env.energyMin - p.energy : p.energy - env.energyMax;
      s -= dist * 75;
    }
    // BPM envelope fit
    if (p.bpm >= env.bpmMin && p.bpm <= env.bpmMax) {
      s += 14;
    } else {
      const bDist = p.bpm < env.bpmMin ? env.bpmMin - p.bpm : p.bpm - env.bpmMax;
      s -= Math.min(28, bDist * 0.7);
    }
    // Danceability for party / riders
    if (effCtx === "party" && p.danceability < env.danceMin) s -= 24;
    if (effCtx === "riders") {
      // Trained from user's YouTube riding references (Zee Music Road Trip, Galliyan, Peekaboo/Coke Studio)
      const tagsLow = (song.tags ?? []).map((t) => t.toLowerCase());
      if (tagsLow.includes("user-trained-riders")) s += 32;
      else if (tagsLow.includes("riders") || tagsLow.includes("roadtrip")) s += 20;
      if (tagsLow.includes("coke-studio")) s += 14;
      if (song.subtype === "dance" && p.energy >= 0.78) s -= 28; // Avoid loud club/party cuts on rides
      const artistMatches = splitArtists(song.artist).some((a) => RIDERS_TRAINED_ARTISTS.has(a));
      if (artistMatches) s += 18;
    }

    // Preferred vs avoided mood clusters
    if (env.preferredMoods.includes(p.mood)) s += 20;
    if (env.avoidMoods.includes(p.mood)) s -= 34;

    // Prefer modern official releases over old 90s / classic era tracks
    if (song.era === "classic" || song.era === "90s") s -= 38;
    else if (song.era === "post2020") s += 8;

    // Balanced language priority: respect regionalBoosts (e.g. Assam -> Assamese/Bengali + Hindi/English)
    // instead of unconditionally burying regional music under env.hindiWeight.
    if (!regionalBoosts) {
      if (song.language === "hindi") {
        s += env.hindiWeight;
        if (p.officialChannel && isHindiMajorLabel(p.officialChannel)) s += 12;
      } else if (song.language === "punjabi") {
        s += 10;
      }
    } else if (song.language === "hindi" && p.officialChannel && isHindiMajorLabel(p.officialChannel)) {
      s += 6;
    }
    return s;
  };

  // Step 1: Select Anchor Track using Spotify Context + Session + Hindi-first + Freshness
  const remaining = [...pool];
  const anchorScores: { idx: number; score: number }[] = [];
  for (let i = 0; i < remaining.length; i++) {
    const cand = remaining[i];
    const p = cand.profile;
    const ctxScore = scoreContextFit(cand.song, p);
    const skipPen = skipPenaltyFn(cand.song);
    const cdPen =
      cand.cooldownTier === 3 ? 65 : cand.cooldownTier === 2 ? 32 : cand.cooldownTier === 1 ? 14 : 0;
    const userPlayPen = Math.min(55, (cooldownMap.get(cand.song.song_id)?.playCount ?? 0) * 18);
    const globalPlayPen = Math.min(40, (globalPlayCounts?.get(cand.song.song_id) ?? 0) * 4);
    const trendBonus = p.chartRank ? Math.max(4, 20 - p.chartRank * 0.6) : 0;
    const freshBonus = cand.cooldownTier === 0 ? 16 : 0;

    let sessionBonus = 0;
    if (initialSessionEmb) {
      sessionBonus =
        bpmSimilarity(initialSessionEmb.bpm, p.bpm) * 16 +
        clamp01(1 - Math.abs(initialSessionEmb.energy - p.energy) / 0.55) * 18;
    }

    // BaRT-style liked boost & global 7-day high skip-rate reduction
    const isLiked = likedSongIds?.has(cand.song.song_id) ?? false;
    const isLikedArtist = likedArtists
      ? splitArtists(cand.song.artist).some((a) => likedArtists.has(a))
      : false;
    const likeBoost = (isLiked ? 22 : 0) + (isLikedArtist ? 14 : 0);
    const tasteScore = scoreUserTasteAffinity(cand.song, userTaste, timeWindow);
    const regionalLangBoost = regionalBoosts?.[cand.song.language.toLowerCase()] ?? 0;
    const reqLang = (preferredLanguage ?? "").toLowerCase().trim();
    const chosenLangScore =
      reqLang && reqLang !== "all"
        ? cand.song.language.toLowerCase() === reqLang
          ? 120
          : -80
        : 0;
    const trendDbBoost = trendingSongIds?.has(cand.song.song_id) ? 14 : 0;
    const nostalgicBoost = nostalgicSongIds?.has(cand.song.song_id) ? 9 : 0;
    const rotationMoodBoost =
      rotationPreferredMoods &&
      (cand.song.tags ?? []).some((t) => t.startsWith("mood:") && rotationPreferredMoods.includes(t.slice(5)))
        ? 10
        : 0;
    const globalSkipRate = skipRateMap?.get(cand.song.song_id) ?? 0;
    const skipRatePen = globalSkipRate >= 0.45 ? Math.round(globalSkipRate * 48) : 0;

    const score =
      ctxScore +
      sessionBonus +
      likeBoost +
      tasteScore +
      regionalLangBoost +
      chosenLangScore +
      trendDbBoost +
      nostalgicBoost +
      rotationMoodBoost +
      (p.popularity / 100) * 24 +
      trendBonus +
      freshBonus -
      skipPen * 0.6 -
      skipRatePen -
      cdPen -
      userPlayPen -
      globalPlayPen +
      rng() * 3.5;
    anchorScores.push({ idx: i, score });
  }

  const anchorIdx = pickWeightedTopK(anchorScores, 8, rng);
  const picked: { song: SongCue; profile: TrackAudioProfile; isExplore: boolean }[] = [];
  const usedArtistsOrder: string[][] = [];
  const artistCounts = new Map<string, number>();

  const takeItem = (idx: number, isExplore: boolean) => {
    const [item] = remaining.splice(idx, 1);
    picked.push({ song: item.song, profile: item.profile, isExplore });
    const arts = splitArtists(item.song.artist);
    usedArtistsOrder.push(arts);
    for (const a of arts) artistCounts.set(a, (artistCounts.get(a) ?? 0) + 1);
    return item;
  };

  takeItem(anchorIdx, false);

  // Step 2: Spotify Autoplay Loop — CoSeRNN session vector + Collaborative Co-Occurrence + BaRT Exploit/Explore
  let bpmSteps = 0;
  let energySteps = 0;

  while (picked.length < limit && remaining.length > 0) {
    const stepIdx = picked.length;
    const prev = picked[stepIdx - 1];
    const isExploreSlot = stepIdx >= 3 && stepIdx % 4 === 3; // ~25-30% BaRT exploration slot

    const runningSessionEmb = buildSessionEmbedding([
      ...seedHistoryProfiles.slice(-2),
      ...picked.map((x) => x.profile),
    ])!;

    const prevArtists = usedArtistsOrder[usedArtistsOrder.length - 1] ?? [];
    const recentArtists = new Set(usedArtistsOrder.slice(-4).flat());
    const prevCoMap = coOccurrenceMap?.get(prev.song.song_id);

    const stepScores: { idx: number; score: number }[] = [];
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const p = cand.profile;
      const arts = splitArtists(cand.song.artist);

      // Context fit (Riders / Chilling in Room / Party) + Hindi-first major label boost
      const ctxScore = scoreContextFit(cand.song, p);

      // Balanced regional + Hindi/English diversity (ensures Assam hears Assamese & Bengali alongside Hindi/English!)
      const regionalLangBoost = regionalBoosts?.[cand.song.language.toLowerCase()] ?? 0;
      const topRegionalLangs = regionalBoosts
        ? Object.entries(regionalBoosts)
            .filter(([k, v]) => k !== "hindi" && k !== "english" && v >= 16)
            .map(([k]) => k)
        : [];
      const recentWindowLangs = picked.slice(-3).map((x) => x.song.language.toLowerCase());
      const regionalCadenceBoost =
        topRegionalLangs.length > 0 &&
        topRegionalLangs.includes(cand.song.language.toLowerCase()) &&
        !recentWindowLangs.some((l) => topRegionalLangs.includes(l))
          ? 28
          : 0;
      const hindiSoFar = picked.filter((x) => x.song.language === "hindi").length / picked.length;
      const targetHindiMin = topRegionalLangs.length > 0 ? 0.30 : 0.55;
      const hindiBalanceAdj =
        (cand.song.language === "hindi" && hindiSoFar < targetHindiMin ? 14 : 0) +
        regionalCadenceBoost;

      // Collaborative filtering co-occurrence (real Supabase playlists & sessions)
      const coHits = prevCoMap?.get(cand.song.song_id) ?? 0;
      const collabScore = Math.min(28, coHits * 9);

      // Audio feature continuity vs immediately previous track & rolling session embedding
      const eDiff = Math.abs(prev.profile.energy - p.energy);
      const sessEDiff = Math.abs(runningSessionEmb.energy - p.energy);
      const mSim = moodSimilarity(prev.profile.mood, p.mood);
      const gSim = genreSimilarity(prev.profile.genreCluster, p.genreCluster);
      const bSim = bpmSimilarity(prev.profile.bpm, p.bpm);
      const dSim = clamp01(1 - Math.abs(runningSessionEmb.danceability - p.danceability));
      const vSim = clamp01(1 - Math.abs(runningSessionEmb.valence - p.valence));
      const whiplashPen =
        (eDiff > 0.28 ? (eDiff - 0.28) * 90 : 0) +
        (Math.abs(prev.profile.bpm - p.bpm) > 30 && bSim < 0.55 ? 18 : 0);

      // Artist variety
      const isBackToBackArtist = arts.some((a) => prevArtists.includes(a));
      const isRecentArtist = arts.some((a) => recentArtists.has(a));
      const batchArtistRepeats = Math.max(0, ...arts.map((a) => artistCounts.get(a) ?? 0));
      const serverArtistPen = arts.reduce((mx, a) => Math.max(mx, artistCooldownMap.get(a) ?? 0), 0);
      const artistPen =
        (isBackToBackArtist ? 90 : 0) +
        (isRecentArtist ? 28 : 0) +
        batchArtistRepeats * 15 +
        Math.min(18, serverArtistPen * 4);

      // BaRT Exploit vs Explore adjustment
      const exploreBonus = isExploreSlot
        ? (cand.cooldownTier === 0 ? 18 : 0) + (mSim >= 0.4 && mSim <= 0.85 ? 14 : 0) - coHits * 2
        : collabScore * 0.4;

      // Personalization: boost liked songs & liked artists; reduce high skip-rate tracks for 7 days
      const isLiked = likedSongIds?.has(cand.song.song_id) ?? false;
      const isLikedArtist = likedArtists
        ? splitArtists(cand.song.artist).some((a) => likedArtists.has(a))
        : false;
      const likeBoost = (isLiked ? 24 : 0) + (isLikedArtist ? 14 : 0);
      const tasteScore = scoreUserTasteAffinity(cand.song, userTaste, timeWindow);
      const globalSkipRate = skipRateMap?.get(cand.song.song_id) ?? 0;
      const skipRatePen = globalSkipRate >= 0.45 ? Math.round(globalSkipRate * 50) : 0;

      // Cooldown, history & skip avoidance
      const cdPen =
        cand.cooldownTier === 3 ? 65 : cand.cooldownTier === 2 ? 34 : cand.cooldownTier === 1 ? 14 : 0;
      const userPlayPen = Math.min(55, (cooldownMap.get(cand.song.song_id)?.playCount ?? 0) * 18);
      const globalPlayPen = Math.min(44, (globalPlayCounts?.get(cand.song.song_id) ?? 0) * 4.5);
      const skipPen = skipPenaltyFn(cand.song) * 0.75;

      const score =
        ctxScore +
        hindiBalanceAdj +
        regionalLangBoost +
        (preferredLanguage && preferredLanguage !== "all"
          ? cand.song.language.toLowerCase() === preferredLanguage.toLowerCase()
            ? 120
            : -80
          : 0) +
        collabScore +
        exploreBonus +
        likeBoost +
        tasteScore +
        mSim * (isExploreSlot ? 20 : 28) +
        gSim * 14 +
        bSim * 22 +
        clamp01(1 - eDiff / 0.55) * 22 +
        clamp01(1 - sessEDiff / 0.55) * 16 +
        dSim * 9 +
        vSim * 8 +
        (p.popularity / 100) * 18 -
        whiplashPen -
        artistPen -
        cdPen -
        userPlayPen -
        globalPlayPen -
        skipPen -
        skipRatePen +
        rng() * (isExploreSlot ? 5 : 3);

      stepScores.push({ idx: i, score });
    }

    const bestIdx = pickWeightedTopK(stepScores, isExploreSlot ? 6 : 4, rng);
    const chosen = takeItem(bestIdx, isExploreSlot);
    bpmSteps += Math.abs(chosen.profile.bpm - prev.profile.bpm);
    energySteps += Math.abs(chosen.profile.energy - prev.profile.energy);
  }

  const transitionCount = Math.max(1, picked.length - 1);
  const hindiCount = picked.filter((x) => x.song.language === "hindi").length;

  const cues: SequencedCue[] = picked.map((entry) => {
    const p = entry.profile;
    const dur = Math.max(60, Number(entry.song.duration_sec) || 210);
    const hasHook =
      (Number(entry.song.entry_sec) || 0) > 0 &&
      Number(entry.song.exit_sec) > Number(entry.song.entry_sec) + 20;
    const fallbackEntry = Math.round(Math.max(10, Math.min(dur * 0.34, dur * 0.20)));
    const fallbackExit = Math.min(dur - 10, fallbackEntry + 68);
    const entrySec = hasHook ? Number(entry.song.entry_sec) : fallbackEntry;
    const exitSec = hasHook ? Number(entry.song.exit_sec) : fallbackExit;
    return {
      ...entry.song,
      // Single-track hook playback (never merged/overlapped; user can toggle PLAY FULL anytime)
      entry_sec: entrySec,
      exit_sec: exitSec,
      play_full: false,
      dj_note: describeOfficialNote(
        entry.song,
        p,
        effCtx,
        Boolean(explicitContext),
        reqMood && reqMood !== "all" ? reqMood : null,
        entry.isExplore,
      ),
      audio_profile: {
        bpm: p.bpm,
        energy: p.energy,
        danceability: p.danceability,
        valence: p.valence,
        mood: p.mood,
        genre: p.genreCluster,
        popularity: p.popularity,
        official_channel: p.officialChannel,
        source: p.featureSource,
      },
    };
  });

  const moodFlow: string[] = [];
  const genreFlow: string[] = [];
  for (const entry of picked) {
    if (moodFlow[moodFlow.length - 1] !== entry.profile.mood) moodFlow.push(entry.profile.mood);
    if (genreFlow[genreFlow.length - 1] !== entry.profile.genreCluster) {
      genreFlow.push(entry.profile.genreCluster);
    }
  }

  return {
    cues,
    diagnostics: {
      context: effCtx,
      context_label: env.label,
      anchor_mood: picked[0]?.profile.mood ?? null,
      anchor_song: picked[0]?.song.title ?? null,
      hindi_ratio: Number((hindiCount / Math.max(1, picked.length)).toFixed(2)),
      avg_bpm_step: Number((bpmSteps / transitionCount).toFixed(1)),
      avg_energy_step: Number((energySteps / transitionCount).toFixed(3)),
      cooldown_filtered: cooldownFiltered,
      short_filtered: shortFilteredCount,
      unofficial_filtered: unofficialFilteredCount,
      mood_flow: moodFlow,
      genre_flow: genreFlow,
    },
  };
}
