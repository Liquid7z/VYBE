import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { isUnofficialTrackVersion } from "@/lib/domain/track-filter";
import type { SmartPlaylist, SongCue } from "@/lib/domain/types";
import type { StoredTrackMetadata } from "@/lib/music/audio-profile";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export type ArtistRole = "male" | "female" | "band";

export interface FeaturedArtistEntry {
  id: string;
  name: string;
  role: ArtistRole;
  slug: string; // virtual playlist slug: artist-<id>
  tagline: string;
  accent: string;
  artwork_url: string | null;
  track_count: number;
  top_tracks: SongCue[];
}

export interface DailyArtistRotationState {
  date: string; // YYYY-MM-DD in Asia/Kolkata
  next_rotation_iso: string;
  artists: { id: string; name: string; role: ArtistRole }[];
  history: { date: string; ids: string[] }[];
  admin_override?: Partial<Record<ArtistRole, string | null>>;
  updated_at: string;
}

export interface ArtistRosterCandidate {
  id: string;
  name: string;
  role: ArtistRole;
  tagline: string;
  accent: string;
  matchTerms: string[];
}

export interface RegionInfo {
  code: string; // "northeast" | "north" | "south" | "west" | "east" | "global"
  label: string;
  city?: string | null;
  source: "vercel-geo" | "cloudflare" | "user-select" | "default";
}

const DAILY_ARTIST_KEY = "daily_artist_bangers";

export const ARTIST_ROSTER: ArtistRosterCandidate[] = [
  // Male Artists
  { id: "arijit-singh", name: "Arijit Singh", role: "male", tagline: "Soulful anthems & timeless vocals", accent: "#c4b5fd", matchTerms: ["arijit singh"] },
  { id: "zubeen-garg", name: "Zubeen Garg", role: "male", tagline: "Assamese icon & Bollywood classics", accent: "#a78bfa", matchTerms: ["zubeen garg"] },
  { id: "papon", name: "Papon", role: "male", tagline: "Warm folk-pop from Assam to Mumbai", accent: "#818cf8", matchTerms: ["papon"] },
  { id: "karan-aujla", name: "Karan Aujla", role: "male", tagline: "Chart-topping Punjabi trap & pop", accent: "#f59e0b", matchTerms: ["karan aujla"] },
  { id: "diljit-dosanjh", name: "Diljit Dosanjh", role: "male", tagline: "Global Punjabi powerhouse hits", accent: "#38bdf8", matchTerms: ["diljit dosanjh"] },
  { id: "shubh", name: "Shubh", role: "male", tagline: "Crisp basslines & late-night trap", accent: "#a855f7", matchTerms: ["shubh"] },
  { id: "yo-yo-honey-singh", name: "Yo Yo Honey Singh", role: "male", tagline: "Desi rap & high-energy party hooks", accent: "#fb923c", matchTerms: ["honey singh"] },
  { id: "the-weeknd", name: "The Weeknd", role: "male", tagline: "Midnight synth-pop & dark R&B", accent: "#f43f5e", matchTerms: ["the weeknd"] },
  { id: "dhanda-nyoliwala", name: "Dhanda Nyoliwala", role: "male", tagline: "Raw Haryanvi drill & heavy bass", accent: "#10b981", matchTerms: ["dhanda nyoliwala"] },
  { id: "badshah", name: "Badshah", role: "male", tagline: "Non-stop Bollywood club bangers", accent: "#ec4899", matchTerms: ["badshah"] },
  { id: "krsna", name: "KR$NA", role: "male", tagline: "Sharp lyrical Desi hip-hop bars", accent: "#ef4444", matchTerms: ["kr$na", "krsna"] },

  // Female Artists
  { id: "shreya-ghoshal", name: "Shreya Ghoshal", role: "female", tagline: "Melodic classics & grand cinema hits", accent: "#f472b6", matchTerms: ["shreya ghoshal"] },
  { id: "sunidhi-chauhan", name: "Sunidhi Chauhan", role: "female", tagline: "Electrifying dancefloor power vocals", accent: "#fb7185", matchTerms: ["sunidhi chauhan"] },
  { id: "dua-lipa", name: "Dua Lipa", role: "female", tagline: "Glossy disco-pop & club anthems", accent: "#c084fc", matchTerms: ["dua lipa"] },
  { id: "taylor-swift", name: "Taylor Swift", role: "female", tagline: "Global pop storytelling & singalongs", accent: "#f9a8d4", matchTerms: ["taylor swift"] },
  { id: "billie-eilish", name: "Billie Eilish", role: "female", tagline: "Dreamy bass & moody alt-pop", accent: "#34d399", matchTerms: ["billie eilish"] },

  // Bands
  { id: "coldplay", name: "Coldplay", role: "band", tagline: "Stadium anthems & atmospheric rock", accent: "#60a5fa", matchTerms: ["coldplay"] },
  { id: "the-local-train", name: "The Local Train", role: "band", tagline: "Hindi indie-rock favorites", accent: "#fbbf24", matchTerms: ["the local train"] },
  { id: "imagine-dragons", name: "Imagine Dragons", role: "band", tagline: "High-voltage rock-pop percussion", accent: "#f97316", matchTerms: ["imagine dragons"] },
  { id: "sanam", name: "Sanam", role: "band", tagline: "Modern pop takes on retro gold", accent: "#a78bfa", matchTerms: ["sanam"] },
  { id: "cigarettes-after-sex", name: "Cigarettes After Sex", role: "band", tagline: "Late-night ambient dream-pop", accent: "#94a3b8", matchTerms: ["cigarettes after sex"] },
];

export const HINDI_SECTION_SLUGS = [
  "hindi-chill",
  "hindi-pop",
  "hindi-romantic",
  "hindi-party-hits",
];

export const ENGLISH_SECTION_SLUGS = [
  "english-pop",
  "english-chill",
  "international-hits",
];

export const REGIONAL_SECTION_SLUGS = [
  "assamese-pop",
  "assamese-hits",
  "assamese-classics",
  "northeast-india-hits",
  "trending-near-you",
];

let memoryRotationState: DailyArtistRotationState | null = null;

function withHeat(song: SongCue): SongCue {
  if (song.heat?.length) return song;
  return { ...song, heat: deterministicHeat(`${song.song_id}:${song.title}`, song.energy) };
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getIstDateKey(now = new Date()): { date: string; nextRotationIso: string } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const date = fmt.format(now); // YYYY-MM-DD
  // Next midnight IST = UTC+5:30
  const [y, m, d] = date.split("-").map(Number);
  const nextMidnightUtcMs = Date.UTC(y, m - 1, d + 1, 0, 0, 0) - (5 * 60 + 30) * 60 * 1000;
  return { date, nextRotationIso: new Date(nextMidnightUtcMs).toISOString() };
}

function scoreSongPopularity(
  song: SongCue,
  playCounts: Map<string, number>,
  profiles: Record<string, StoredTrackMetadata>,
): number {
  const plays = playCounts.get(song.song_id) ?? 0;
  const apiPop = profiles[song.song_id]?.popularity ?? 0;
  const rankBonus = profiles[song.song_id]?.chart_rank
    ? Math.max(0, 30 - profiles[song.song_id]!.chart_rank!)
    : 0;
  const fameScore = (song.fame ?? 3) * 14;
  return plays * 8 + apiPop * 0.9 + rankBonus + fameScore;
}

export function getTracksForArtist(
  allSongs: SongCue[],
  candidate: ArtistRosterCandidate,
  playCounts: Map<string, number>,
  profiles: Record<string, StoredTrackMetadata>,
  maxTracks = 15,
): SongCue[] {
  const seen = new Set<string>();
  const matched = allSongs
    .filter((s) => {
      if (s.is_active === false || !s.youtube_ids?.length) return false;
      if ((Number(s.duration_sec) || 0) < 60) return false;
      if (isUnofficialTrackVersion(s.title, s.artist)) return false;
      const artistLow = (s.artist ?? "").toLowerCase();
      return candidate.matchTerms.some((term) => artistLow.includes(term));
    })
    .sort(
      (a, b) =>
        scoreSongPopularity(b, playCounts, profiles) -
        scoreSongPopularity(a, playCounts, profiles),
    );

  const out: SongCue[] = [];
  for (const s of matched) {
    const nt = normTitle(s.title);
    if (!nt || seen.has(nt)) continue;
    seen.add(nt);
    out.push({
      ...withHeat(s),
      play_full: true,
      entry_sec: 0,
      exit_sec: null,
      dj_note: `${candidate.name} · Top Bangers`,
    });
    if (out.length >= maxTracks) break;
  }
  return out;
}

function getEligibleRosterByRole(
  allSongs: SongCue[],
  playCounts: Map<string, number>,
  profiles: Record<string, StoredTrackMetadata>,
): Record<ArtistRole, ArtistRosterCandidate[]> {
  const grouped: Record<ArtistRole, ArtistRosterCandidate[]> = {
    male: [],
    female: [],
    band: [],
  };
  for (const cand of ARTIST_ROSTER) {
    const tracks = getTracksForArtist(allSongs, cand, playCounts, profiles, 12);
    if (tracks.length >= 2) {
      grouped[cand.role].push(cand);
    }
  }
  return grouped;
}

function pickNextForRole(
  candidates: ArtistRosterCandidate[],
  recentIds: Set<string>,
  seedNum: number,
): ArtistRosterCandidate | null {
  if (!candidates.length) return null;
  const fresh = candidates.filter((c) => !recentIds.has(c.id));
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.abs(seedNum) % pool.length];
}

function dateSeed(dateStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    h ^= dateStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export async function readDailyArtistState(): Promise<DailyArtistRotationState | null> {
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data, error } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", DAILY_ARTIST_KEY)
        .maybeSingle();
      if (!error && data?.value && typeof data.value === "object") {
        memoryRotationState = data.value as DailyArtistRotationState;
        return memoryRotationState;
      }
    }
  }
  return memoryRotationState;
}

export async function writeDailyArtistState(state: DailyArtistRotationState): Promise<void> {
  memoryRotationState = state;
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      await sb.from("app_settings").upsert(
        { key: DAILY_ARTIST_KEY, value: state, updated_at: state.updated_at },
        { onConflict: "key" },
      );
    }
  }
}

export async function ensureDailyArtistRotation(
  allSongs: SongCue[],
  playCounts: Map<string, number>,
  profiles: Record<string, StoredTrackMetadata>,
  options?: { forceRotate?: boolean; adminOverride?: Partial<Record<ArtistRole, string | null>> },
): Promise<{ state: DailyArtistRotationState; featured: FeaturedArtistEntry[] }> {
  const { date, nextRotationIso } = getIstDateKey();
  const eligible = getEligibleRosterByRole(allSongs, playCounts, profiles);
  const existing = await readDailyArtistState();

  const override =
    options?.adminOverride !== undefined
      ? options.adminOverride
      : existing?.admin_override ?? {};

  const shouldRotate =
    options?.forceRotate ||
    !existing ||
    existing.date !== date ||
    !existing.artists?.length ||
    options?.adminOverride !== undefined;

  let state: DailyArtistRotationState;
  if (!shouldRotate && existing) {
    state = { ...existing, next_rotation_iso: nextRotationIso };
  } else {
    const prevIds = new Set<string>();
    const history = (existing?.history ?? []).filter((h) => h.date !== date).slice(0, 10);
    // Avoid artists featured in the last 3 rotations
    for (const h of history.slice(0, 3)) {
      for (const id of h.ids) prevIds.add(id);
    }
    if (options?.forceRotate && existing?.artists) {
      for (const a of existing.artists) prevIds.add(a.id);
    }

    const baseSeed = dateSeed(`${date}:${options?.forceRotate ? Date.now() : "daily"}`);
    const chosen: { id: string; name: string; role: ArtistRole }[] = [];

    const roles: ArtistRole[] = ["male", "female", "band"];
    roles.forEach((role, idx) => {
      const pool = eligible[role];
      const pinnedId = override?.[role];
      const pinned = pinnedId ? ARTIST_ROSTER.find((c) => c.id === pinnedId) : null;
      const picked =
        pinned && pool.some((p) => p.id === pinned.id)
          ? pinned
          : pickNextForRole(pool, prevIds, baseSeed + idx * 17);
      if (picked) {
        chosen.push({ id: picked.id, name: picked.name, role: picked.role });
      }
    });

    const nextHistory = [{ date, ids: chosen.map((c) => c.id) }, ...history].slice(0, 14);
    state = {
      date,
      next_rotation_iso: nextRotationIso,
      artists: chosen,
      history: nextHistory,
      admin_override: override,
      updated_at: new Date().toISOString(),
    };
    await writeDailyArtistState(state);
  }

  const featured: FeaturedArtistEntry[] = state.artists
    .map((a) => {
      const cand = ARTIST_ROSTER.find((c) => c.id === a.id);
      if (!cand) return null;
      const topTracks = getTracksForArtist(allSongs, cand, playCounts, profiles, 15);
      if (!topTracks.length) return null;
      return {
        id: cand.id,
        name: cand.name,
        role: cand.role,
        slug: `artist-${cand.id}`,
        tagline: cand.tagline,
        accent: cand.accent,
        artwork_url: topTracks.find((t) => t.artwork_url)?.artwork_url ?? null,
        track_count: topTracks.length,
        top_tracks: topTracks,
      };
    })
    .filter((x): x is FeaturedArtistEntry => Boolean(x));

  return { state, featured };
}

export function resolveUserRegion(
  headers: Headers,
  overrideParam?: string | null,
): RegionInfo {
  const ov = (overrideParam ?? "").trim().toLowerCase();
  if (ov && ["northeast", "north", "south", "west", "east", "global"].includes(ov)) {
    const labels: Record<string, string> = {
      northeast: "Assam & Northeast",
      north: "North India",
      south: "South India",
      west: "West India",
      east: "East India",
      global: "Global Hits",
    };
    return { code: ov, label: labels[ov], source: "user-select" };
  }

  const city = headers.get("x-vercel-ip-city") || headers.get("cf-ipcity") || null;
  const regRaw = (
    headers.get("x-vercel-ip-country-region") ||
    headers.get("cf-region-code") ||
    ""
  )
    .trim()
    .toUpperCase();
  const country = (
    headers.get("x-vercel-ip-country") ||
    headers.get("cf-ipcountry") ||
    ""
  )
    .trim()
    .toUpperCase();
  const hasVercel = Boolean(headers.get("x-vercel-ip-country") || headers.get("x-vercel-ip-country-region"));
  const hasCf = Boolean(headers.get("cf-ipcountry"));
  const source = hasVercel ? "vercel-geo" : hasCf ? "cloudflare" : "default";

  if (country === "IN" || !country) {
    if (["AS", "AR", "MN", "ML", "MZ", "NL", "SK", "TR"].includes(regRaw)) {
      return {
        code: "northeast",
        label: city ? `${decodeURIComponent(city)} · Northeast` : "Assam & Northeast",
        city,
        source,
      };
    }
    if (["PB", "HR", "DL", "UP", "RJ", "HP", "UK", "JK", "CH"].includes(regRaw)) {
      return {
        code: "north",
        label: city ? `${decodeURIComponent(city)} · North India` : "North India",
        city,
        source,
      };
    }
    if (["TN", "KL", "KA", "AP", "TS", "PY"].includes(regRaw)) {
      return {
        code: "south",
        label: city ? `${decodeURIComponent(city)} · South India` : "South India",
        city,
        source,
      };
    }
    if (["MH", "GJ", "GA", "MP"].includes(regRaw)) {
      return {
        code: "west",
        label: city ? `${decodeURIComponent(city)} · West India` : "West India",
        city,
        source,
      };
    }
    if (["WB", "OR", "BR", "JH"].includes(regRaw)) {
      return {
        code: "east",
        label: city ? `${decodeURIComponent(city)} · East India` : "East India",
        city,
        source,
      };
    }
    // Default in India / local preview: prioritize Assam & Northeast + India viral hits
    return {
      code: "northeast",
      label: "Assam & Northeast",
      city: null,
      source: "default",
    };
  }

  return {
    code: "global",
    label: city ? `${decodeURIComponent(city)} · Global` : "Global Hits",
    city,
    source,
  };
}

export function buildTrendingNearYouTracks(
  allSongs: SongCue[],
  region: RegionInfo,
  playCounts: Map<string, number>,
  profiles: Record<string, StoredTrackMetadata>,
  maxTracks = 18,
): SongCue[] {
  const regionLangBoost: Record<string, string[]> = {
    northeast: ["assamese", "hindi", "bengali", "english"],
    north: ["punjabi", "haryanvi", "hindi", "rajasthani"],
    south: ["tamil", "telugu", "kannada", "malayalam", "hindi"],
    west: ["marathi", "gujarati", "hindi", "english"],
    east: ["bengali", "bhojpuri", "assamese", "hindi"],
    global: ["english", "punjabi", "hindi"],
  };
  const preferredLangs = regionLangBoost[region.code] ?? ["assamese", "hindi", "english"];

  const seen = new Set<string>();
  const scored = allSongs
    .filter((s) => {
      if (s.is_active === false || !s.youtube_ids?.length) return false;
      if ((Number(s.duration_sec) || 0) < 60) return false;
      return !isUnofficialTrackVersion(s.title, s.artist);
    })
    .map((s) => {
      const basePop = scoreSongPopularity(s, playCounts, profiles);
      const langIdx = preferredLangs.indexOf(s.language);
      const regionalBoost =
        langIdx === 0 ? 150 : langIdx === 1 ? 80 : langIdx === 2 ? 32 : 0;
      const neTagBoost =
        region.code === "northeast" && (s.tags ?? []).includes("northeast") ? 65 : 0;
      const trendBoost = profiles[s.song_id]?.chart_rank ? 20 : 0;
      return {
        song: s,
        score: basePop + regionalBoost + neTagBoost + trendBoost,
      };
    })
    .sort((a, b) => b.score - a.score);

  const out: SongCue[] = [];
  for (const item of scored) {
    const nt = normTitle(item.song.title);
    if (!nt || seen.has(nt)) continue;
    seen.add(nt);
    out.push({
      ...withHeat(item.song),
      play_full: true,
      entry_sec: 0,
      exit_sec: null,
      dj_note: `Trending · ${region.label}`,
    });
    if (out.length >= maxTracks) break;
  }
  return out;
}

export function buildVirtualArtistPlaylist(entry: FeaturedArtistEntry): SmartPlaylist {
  const now = new Date().toISOString();
  return {
    id: `virtual_artist_${entry.id}`,
    slug: entry.slug,
    title: `${entry.name} · Top Bangers`,
    subtitle: `${entry.role.toUpperCase()} SPOTLIGHT · ${entry.tagline}`,
    description: `Today's verified most popular official songs by ${entry.name}. Rotates every 24 hours.`,
    mode: "curated",
    accent: entry.accent,
    rules: {},
    pinned_song_ids: entry.top_tracks.map((t) => t.song_id),
    is_featured: true,
    is_new: true,
    created_by: "VYBE Daily Rotation",
    created_at: now,
    updated_at: now,
    song_count: entry.track_count,
  };
}

export function buildVirtualRegionalPlaylist(region: RegionInfo, tracks: SongCue[]): SmartPlaylist {
  const now = new Date().toISOString();
  return {
    id: "trending-near-you",
    slug: "trending-near-you",
    title: "Trending Near You",
    subtitle: `Prioritized for ${region.label}`,
    description: `Location-aware trending hits combining regional favorites, live chart data, and real VYBE listener plays.`,
    mode: "smart",
    accent: "#a78bfa",
    rules: {},
    pinned_song_ids: tracks.map((t) => t.song_id),
    is_featured: true,
    is_new: true,
    created_by: "VYBE Regional Engine",
    created_at: now,
    updated_at: now,
    song_count: tracks.length,
  };
}

export { readTrackAudioProfiles };
