import type { SongCue } from "@/lib/domain/types";

export type MoodCluster =
  | "chill"
  | "acoustic"
  | "romantic"
  | "sufi"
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
  release_date?: string | null;
  explicit?: boolean | null;
  feature_source?: "spotify" | "deezer" | "apple" | "inferred";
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
  featureSource: "spotify" | "deezer" | "apple" | "inferred";
}

export interface CooldownEntry {
  song_id: string;
  lastPlayedAt: number;
  playCount: number;
}

export interface MixDiagnostics {
  anchor_mood: MoodCluster | null;
  anchor_song: string | null;
  avg_bpm_step: number;
  avg_energy_step: number;
  cooldown_filtered: number;
  short_filtered: number;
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
    source: string;
  };
}

const MOOD_LIST: MoodCluster[] = [
  "chill",
  "acoustic",
  "sufi",
  "romantic",
  "indie",
  "roadtrip",
  "pop",
  "dance",
  "party",
  "hiphop",
  "trap",
  "edm",
  "mass",
];

// Symmetric-friendly similarity graph between moods (1 = exact, 0.72 = very smooth, 0.45 = bridgeable, 0.1 = abrupt)
const MOOD_COORDS: Record<MoodCluster, [number, number]> = {
  // [energyAxis, warmth/grooveAxis]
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
  // Prioritize authoritative subtype & style fields before tags/title to prevent
  // false matches like "In Da Club" -> edm or "Indie India" -> indie.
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

  // Secondary pass over tags (still avoiding ambiguous title words like "club")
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
  if (["marathi", "haryanvi", "bhojpuri", "gujarati", "rajasthani", "bengali"].includes(lang)) {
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

  // Use real BPM from Spotify/Deezer whenever stored; otherwise derive a deterministic
  // metadata-based BPM estimate using mood, energy, era, language, and track duration pacing.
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

  // Danceability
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

  // Valence (brightness/positivity)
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

  // Popularity: prefer real stored API popularity (Spotify 0..100 / Apple rank / Deezer rank), fallback to catalog fame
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
    featureSource:
      stored?.feature_source === "spotify" || stored?.feature_source === "deezer" || stored?.feature_source === "apple"
        ? stored.feature_source
        : "inferred",
  };
}

export function moodSimilarity(a: MoodCluster, b: MoodCluster): number {
  if (a === b) return 1.0;
  const [ax, ay] = MOOD_COORDS[a];
  const [bx, by] = MOOD_COORDS[b];
  const dist = Math.hypot(ax - bx, ay - by);
  return clamp01(1 - dist / 1.15);
}

export function genreSimilarity(a: GenreCluster, b: GenreCluster): number {
  if (a === b) return 1.0;
  if (GENRE_BRIDGE[a]?.includes(b)) return 0.68;
  return 0.22;
}

export function bpmSimilarity(bpmA: number, bpmB: number): number {
  const direct = Math.abs(bpmA - bpmB);
  // Half-time / double-time beat-match proximity (e.g. 74 BPM ↔ 148 BPM)
  const half = Math.abs(bpmA * 2 - bpmB);
  const dbl = Math.abs(bpmA - bpmB * 2);
  const effective = Math.min(direct, half + 8, dbl + 8);
  return clamp01(1 - effective / 55);
}

function phaseEnergyTarget(anchorEnergy: number, stepIndex: number, total: number): number {
  const p = total <= 1 ? 0 : stepIndex / (total - 1);
  // Hold steady near anchor vibe for first 3 tracks, then gently glide
  if (stepIndex <= 2) return anchorEnergy;
  if (anchorEnergy < 0.5) {
    // Chill/romantic opener → gentle warm rise toward mid-high groove
    return clamp01(anchorEnergy + Math.sin(p * Math.PI * 0.72) * 0.26);
  }
  if (anchorEnergy > 0.78) {
    // High-energy opener → hold strong, slight breather curve then lift
    return clamp01(anchorEnergy - Math.sin(p * Math.PI) * 0.14);
  }
  // Balanced opener → subtle wave around anchor
  return clamp01(anchorEnergy + Math.sin(p * Math.PI) * 0.16);
}

function describeTransition(
  prev: TrackAudioProfile | null,
  curr: TrackAudioProfile,
  currSong: SongCue,
  stepIdx: number,
): string {
  if (curr.chartRank && curr.chartRank <= 25 && curr.trendingSource) {
    return `Trending #${curr.chartRank} · ${curr.trendingSource}`;
  }
  if (!prev || stepIdx === 0) {
    const label = curr.mood.charAt(0).toUpperCase() + curr.mood.slice(1);
    return `${label} · ${curr.bpm} BPM`;
  }
  const eDelta = curr.energy - prev.energy;
  if (prev.mood !== curr.mood && moodSimilarity(prev.mood, curr.mood) >= 0.45) {
    const fromL = prev.mood.charAt(0).toUpperCase() + prev.mood.slice(1);
    const toL = curr.mood.charAt(0).toUpperCase() + curr.mood.slice(1);
    return `${fromL} → ${toL} · ${curr.bpm} BPM`;
  }
  if (eDelta >= 0.12) return `Rising · ${curr.bpm} BPM`;
  if (eDelta <= -0.12) return `Easing · ${curr.bpm} BPM`;
  return `Smooth · ${curr.bpm} BPM`;
}

export interface SequenceMixOptions {
  limit: number;
  storedMetadata: Record<string, StoredTrackMetadata>;
  seedSong?: SongCue | null;
  cooldownMap: Map<string, CooldownEntry>;
  artistCooldownMap: Map<string, number>;
  globalPlayCounts?: Map<string, number>;
  refreshSeed?: number;
  skipPenaltyFn: (song: SongCue) => number;
  excludeIds: Set<string>;
  excludeTitles: Set<string>;
  excludeYtIds: Set<string>;
  shortFilteredCount?: number;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || (Date.now() >>> 0) || 1337;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pickWeightedTopK(scoredIndices: { idx: number; score: number }[], k: number, rng: () => number): number {
  if (!scoredIndices.length) return 0;
  scoredIndices.sort((a, b) => b.score - a.score);
  const top = scoredIndices.slice(0, Math.max(1, Math.min(k, scoredIndices.length)));
  if (top.length === 1) return top[0].idx;
  const minScore = top[top.length - 1].score;
  const weights = top.map((x) => Math.max(0.15, (x.score - minScore) + 4));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].idx;
  }
  return top[0].idx;
}

export function sequenceDiscoverMix(
  candidates: SongCue[],
  options: SequenceMixOptions,
): { cues: SequencedCue[]; diagnostics: MixDiagnostics } {
  const {
    limit,
    storedMetadata,
    seedSong,
    cooldownMap,
    artistCooldownMap,
    globalPlayCounts,
    refreshSeed,
    skipPenaltyFn,
    excludeIds,
    excludeTitles,
    excludeYtIds,
    shortFilteredCount = 0,
  } = options;

  const rng = makeRng(
    refreshSeed !== undefined
      ? refreshSeed
      : (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
  );

  const now = Date.now();
  const HARD_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24h
  const STRONG_COOLDOWN_MS = 72 * 60 * 60 * 1000; // 3d
  const SOFT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7d

  // Deduplicate candidates and build audio profiles
  const pool: { song: SongCue; profile: TrackAudioProfile; normTitle: string; cooldownTier: number }[] = [];
  const seenYt = new Set<string>(excludeYtIds);
  const seenTitles = new Set<string>(excludeTitles);
  let cooldownFiltered = 0;

  for (const song of candidates) {
    if (excludeIds.has(song.song_id)) {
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
    pool.push({ song, profile, normTitle: nt, cooldownTier });
    seenTitles.add(nt);
    song.youtube_ids.forEach((id) => seenYt.add(id));
  }

  // Fallback if hard cooldown eliminated almost everything: keep pool usable with recency ordering
  if (pool.length < Math.min(limit, 4) && candidates.length > pool.length) {
    const fallbackCandidates = candidates
      .filter((s) => !pool.some((p) => p.song.song_id === s.song_id))
      .sort((a, b) => (cooldownMap.get(a.song_id)?.lastPlayedAt ?? 0) - (cooldownMap.get(b.song_id)?.lastPlayedAt ?? 0));
    for (const song of fallbackCandidates) {
      const nt = normalizeTitle(song.title);
      if (!nt || seenTitles.has(nt)) continue;
      const profile = buildTrackAudioProfile(song, storedMetadata[song.song_id]);
      pool.push({ song, profile, normTitle: nt, cooldownTier: 3 });
      seenTitles.add(nt);
      if (pool.length >= Math.max(limit, 12)) break;
    }
  }

  if (!pool.length) {
    return {
      cues: [],
      diagnostics: {
        anchor_mood: null,
        anchor_song: null,
        avg_bpm_step: 0,
        avg_energy_step: 0,
        cooldown_filtered: cooldownFiltered,
        short_filtered: shortFilteredCount,
        mood_flow: [],
        genre_flow: [],
      },
    };
  }

  const seedProfile = seedSong
    ? buildTrackAudioProfile(seedSong, storedMetadata[seedSong.song_id])
    : null;

  // Step 1: Select a fresh anchor track (weighted top-K so every refresh shuffles cleanly!)
  const remaining = [...pool];
  const anchorScores: { idx: number; score: number }[] = [];

  for (let i = 0; i < remaining.length; i++) {
    const cand = remaining[i];
    const p = cand.profile;
    const skipPen = skipPenaltyFn(cand.song);
    const cdPen = cand.cooldownTier === 3 ? 60 : cand.cooldownTier === 2 ? 32 : cand.cooldownTier === 1 ? 14 : 0;
    const userPlayPen = Math.min(50, (cooldownMap.get(cand.song.song_id)?.playCount ?? 0) * 16);
    const globalPlayPen = Math.min(42, (globalPlayCounts?.get(cand.song.song_id) ?? 0) * 4.5);
    const trendBonus = p.chartRank ? Math.max(4, 24 - p.chartRank * 0.7) : 0;
    const freshBonus = cand.cooldownTier === 0 ? 18 : 0;

    let score =
      (p.popularity / 100) * 24 +
      trendBonus +
      freshBonus -
      skipPen * 0.6 -
      cdPen -
      userPlayPen -
      globalPlayPen +
      rng() * 14;
    if (seedProfile) {
      const mSim = moodSimilarity(seedProfile.mood, p.mood);
      const gSim = genreSimilarity(seedProfile.genreCluster, p.genreCluster);
      const bSim = bpmSimilarity(seedProfile.bpm, p.bpm);
      const eSim = clamp01(1 - Math.abs(seedProfile.energy - p.energy) / 0.65);
      const sameArtistPen =
        seedSong &&
        splitArtists(seedSong.artist).some((a) => splitArtists(cand.song.artist).includes(a))
          ? 24
          : 0;
      score += mSim * 30 + gSim * 20 + bSim * 16 + eSim * 20 - sameArtistPen;
    } else if (p.mood === "pop" || p.mood === "roadtrip" || p.mood === "dance" || p.mood === "chill") {
      score += 8;
    }

    anchorScores.push({ idx: i, score });
  }
  const anchorIdx = pickWeightedTopK(anchorScores, 10, rng);

  const picked: { song: SongCue; profile: TrackAudioProfile }[] = [];
  const usedArtistsOrder: string[][] = [];
  const artistCounts = new Map<string, number>();

  const takeItem = (idx: number) => {
    const [item] = remaining.splice(idx, 1);
    picked.push({ song: item.song, profile: item.profile });
    const arts = splitArtists(item.song.artist);
    usedArtistsOrder.push(arts);
    for (const a of arts) {
      artistCounts.set(a, (artistCounts.get(a) ?? 0) + 1);
    }
    return item;
  };

  const anchor = takeItem(anchorIdx);
  const anchorEnergy = seedProfile ? seedProfile.energy : anchor.profile.energy;

  // Step 2: Chain continuous DJ-mix transitions greedily from the immediately preceding track
  let bpmSteps = 0;
  let energySteps = 0;

  while (picked.length < limit && remaining.length > 0) {
    const prev = picked[picked.length - 1];
    const stepIdx = picked.length;
    const vibeLock = stepIdx <= 3; // Hold tight mood/energy coherence for the opening wave
    const targetEnergy = phaseEnergyTarget(anchorEnergy, stepIdx, limit);
    const prevArtists = usedArtistsOrder[usedArtistsOrder.length - 1] ?? [];
    const recentArtists = new Set(usedArtistsOrder.slice(-4).flat());

    const stepScores: { idx: number; score: number }[] = [];

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const p = cand.profile;
      const arts = splitArtists(cand.song.artist);

      // Core transition smoothness metrics from previous track
      const eDiff = Math.abs(prev.profile.energy - p.energy);
      const targetEDiff = Math.abs(targetEnergy - p.energy);
      const mSim = moodSimilarity(prev.profile.mood, p.mood);
      const gSim = genreSimilarity(prev.profile.genreCluster, p.genreCluster);
      const bSim = bpmSimilarity(prev.profile.bpm, p.bpm);
      const dSim = clamp01(1 - Math.abs(prev.profile.danceability - p.danceability));
      const vSim = clamp01(1 - Math.abs(prev.profile.valence - p.valence));
      const sameLangBonus = prev.song.language === cand.song.language ? (vibeLock ? 10 : 4) : 0;

      // Penalize abrupt energy/tempo whiplash
      const whiplashPen = (eDiff > 0.25 ? (eDiff - 0.25) * 90 : 0) + (Math.abs(prev.profile.bpm - p.bpm) > 28 && bSim < 0.55 ? 18 : 0);

      // Artist variety & cooldown
      const isBackToBackArtist = arts.some((a) => prevArtists.includes(a));
      const isRecentArtist = arts.some((a) => recentArtists.has(a));
      const batchArtistRepeats = Math.max(0, ...arts.map((a) => artistCounts.get(a) ?? 0));
      const recentServerArtistPen = arts.reduce((mx, a) => Math.max(mx, artistCooldownMap.get(a) ?? 0), 0);
      const artistPen =
        (isBackToBackArtist ? 85 : 0) +
        (isRecentArtist ? 26 : 0) +
        batchArtistRepeats * 14 +
        Math.min(18, recentServerArtistPen * 4);

      // Gentle diversity nudge after track 3 so mix smoothly arcs across related moods/genres
      const recentMoods = picked.slice(-3).map((x) => x.profile.mood);
      const moodStreak = recentMoods.filter((m) => m === p.mood).length;
      const streakPen = stepIdx >= 3 && moodStreak >= 3 ? 22 : stepIdx >= 4 && moodStreak >= 2 ? 9 : 0;
      const explorationBonus =
        !vibeLock && stepIdx >= 3 && prev.profile.mood !== p.mood && mSim >= 0.45 && mSim <= 0.88
          ? 14
          : 0;
      const genreDriftBonus =
        !vibeLock && stepIdx >= 5 && prev.profile.genreCluster !== p.genreCluster && gSim >= 0.6
          ? 11
          : 0;

      // Freshness, popularity, global history penalty & skip avoidance
      const cdPen = cand.cooldownTier === 3 ? 65 : cand.cooldownTier === 2 ? 34 : cand.cooldownTier === 1 ? 14 : 0;
      const userPlayPen = Math.min(55, (cooldownMap.get(cand.song.song_id)?.playCount ?? 0) * 18);
      const globalPlayPen = Math.min(44, (globalPlayCounts?.get(cand.song.song_id) ?? 0) * 4.5);
      const trendBonus = p.chartRank ? Math.max(2, 14 - p.chartRank * 0.45) : 0;
      const skipPen = skipPenaltyFn(cand.song) * 0.7;

      const score =
        mSim * (vibeLock ? 38 : 24) +
        gSim * (vibeLock ? 22 : 16) +
        bSim * 20 +
        clamp01(1 - eDiff / 0.55) * 26 +
        clamp01(1 - targetEDiff / 0.55) * 14 +
        dSim * 9 +
        vSim * 8 +
        sameLangBonus +
        explorationBonus +
        genreDriftBonus +
        (p.popularity / 100) * 14 +
        trendBonus -
        streakPen -
        whiplashPen -
        artistPen -
        cdPen -
        userPlayPen -
        globalPlayPen -
        skipPen +
        rng() * 11;

      stepScores.push({ idx: i, score });
    }

    const bestIdx = pickWeightedTopK(stepScores, 4, rng);
    const chosen = takeItem(bestIdx);
    bpmSteps += Math.abs(chosen.profile.bpm - prev.profile.bpm);
    energySteps += Math.abs(chosen.profile.energy - prev.profile.energy);
  }

  const transitionCount = Math.max(1, picked.length - 1);
  const cues: SequencedCue[] = picked.map((entry, idx) => {
    const prev = idx > 0 ? picked[idx - 1].profile : seedProfile;
    const p = entry.profile;
    return {
      ...entry.song,
      entry_sec: 0,
      exit_sec: null,
      play_full: true,
      dj_note: describeTransition(prev, p, entry.song, idx),
      audio_profile: {
        bpm: p.bpm,
        energy: p.energy,
        danceability: p.danceability,
        valence: p.valence,
        mood: p.mood,
        genre: p.genreCluster,
        popularity: p.popularity,
        source: p.featureSource,
      },
    };
  });

  // Compact ordered flow without adjacent duplicates
  const moodFlow: string[] = [];
  const genreFlow: string[] = [];
  for (const entry of picked) {
    if (moodFlow[moodFlow.length - 1] !== entry.profile.mood) moodFlow.push(entry.profile.mood);
    if (genreFlow[genreFlow.length - 1] !== entry.profile.genreCluster) genreFlow.push(entry.profile.genreCluster);
  }

  return {
    cues,
    diagnostics: {
      anchor_mood: picked[0]?.profile.mood ?? null,
      anchor_song: picked[0]?.song.title ?? null,
      avg_bpm_step: Number((bpmSteps / transitionCount).toFixed(1)),
      avg_energy_step: Number((energySteps / transitionCount).toFixed(3)),
      cooldown_filtered: cooldownFiltered,
      short_filtered: shortFilteredCount,
      mood_flow: moodFlow,
      genre_flow: genreFlow,
    },
  };
}
