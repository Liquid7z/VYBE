import {
  isOfficialYouTubeChannel,
  isUnofficialTrackVersion,
} from "@/lib/domain/track-filter";
import { getDb } from "@/lib/db/repository";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SavedSongEntry, SongCue } from "@/lib/domain/types";
import type { StoredTrackMetadata } from "@/lib/music/audio-profile";

const PROFILES_KEY = "track_audio_profiles";
const SOURCES_KEY = "official_sources";
const IMPORT_STATS_KEY = "catalogue_import_stats";

export interface OfficialSourceRecord {
  id: string;
  label: string;
  queryHint: string;
  languages: string[];
  enabled: boolean;
  priority: number;
  kind: "label" | "artist" | "platform";
}

export interface CatalogueImportRun {
  id: string;
  ran_at: string;
  mode: "import" | "enrich" | "dedupe";
  sources_used: string[];
  spotify_configured: boolean;
  fetched: number;
  imported: number;
  enriched: number;
  skipped_short: number;
  skipped_unofficial: number;
  skipped_low_popularity: number;
  duplicates_found: number;
  errors: number;
}

export interface DuplicateGroup {
  reason: "isrc" | "youtube_id" | "metadata";
  key: string;
  keepSong: { song_id: string; title: string; artist: string; isrc?: string | null; fame: number };
  duplicates: { song_id: string; title: string; artist: string; isrc?: string | null; fame: number }[];
}

export interface EnrichedTrackMetadata extends StoredTrackMetadata {
  isrc?: string | null;
  album?: string | null;
  spotify_id?: string | null;
  spotify_url?: string | null;
  metadata_source?: "spotify" | "deezer" | "itunes" | "youtube" | "inferred";
  youtube_views?: number | null;
  approval_status?: "approved" | "pending" | "rejected";
  moods?: string[];
  listening_purpose?: string[];
}

export const DEFAULT_OFFICIAL_SOURCES: OfficialSourceRecord[] = [
  { id: "t-series", label: "T-Series", queryHint: "T-Series official song", languages: ["hindi", "punjabi"], enabled: true, priority: 100, kind: "label" },
  { id: "sony-music-india", label: "Sony Music India", queryHint: "Sony Music India official", languages: ["hindi", "punjabi", "tamil"], enabled: true, priority: 95, kind: "label" },
  { id: "yrf", label: "YRF", queryHint: "YRF official song", languages: ["hindi"], enabled: true, priority: 95, kind: "label" },
  { id: "zee-music", label: "Zee Music Company", queryHint: "Zee Music Company official", languages: ["hindi"], enabled: true, priority: 90, kind: "label" },
  { id: "saregama", label: "Saregama Music", queryHint: "Saregama Music official", languages: ["hindi", "bengali", "tamil"], enabled: true, priority: 88, kind: "label" },
  { id: "tips-official", label: "Tips Official", queryHint: "Tips Official song", languages: ["hindi", "punjabi"], enabled: true, priority: 84, kind: "label" },
  { id: "coke-studio", label: "Coke Studio India", queryHint: "Coke Studio Bharat official", languages: ["hindi", "punjabi", "assamese"], enabled: true, priority: 88, kind: "label" },
  { id: "speed-records", label: "Speed Records", queryHint: "Speed Records Punjabi official", languages: ["punjabi"], enabled: true, priority: 84, kind: "label" },
  { id: "white-hill", label: "White Hill Music", queryHint: "White Hill Music official", languages: ["punjabi"], enabled: true, priority: 80, kind: "label" },
  { id: "assamese-official", label: "Assamese Official", queryHint: "Assamese official song Zubeen Papon Shankuraj", languages: ["assamese"], enabled: true, priority: 80, kind: "artist" },
  { id: "global-vevo", label: "Global VEVO / Major Labels", queryHint: "official music video VEVO pop hiphop", languages: ["english"], enabled: true, priority: 86, kind: "platform" },
  { id: "desi-hiphop", label: "Desi Hip-Hop Official", queryHint: "Kalamkaar Gully Gang Mass Appeal Def Jam India official", languages: ["hindi", "punjabi", "haryanvi"], enabled: true, priority: 85, kind: "label" },
];

export const ALL_MOOD_TAGS = [
  "pop",
  "hiphop",
  "gangsta",
  "love",
  "chill",
  "party",
  "sad",
  "feel-good",
  "late-night",
  "dark",
  "aggressive",
  "roadtrip",
  "dance",
  "sufi",
] as const;

export type CatalogueMoodTag = (typeof ALL_MOOD_TAGS)[number];

let spotifyTokenCache: { token: string; expiresAt: number } | null = null;

export function isSpotifyConfigured(): boolean {
  return Boolean(
    process.env.SPOTIFY_CLIENT_ID?.trim() &&
      process.env.SPOTIFY_CLIENT_SECRET?.trim(),
  );
}

function norm(s: string): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function versionSignature(title: string): string {
  const t = (title ?? "").toLowerCase();
  if (/\bremix\b/.test(t)) return "remix";
  if (/\blive\b/.test(t)) return "live";
  if (/\bunplugged\b/.test(t)) return "unplugged";
  if (/\bacoustic\b/.test(t)) return "acoustic";
  if (/\breprise\b/.test(t)) return "reprise";
  return "orig";
}

function primaryArtist(artist: string): string {
  return (artist ?? "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)[0]
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, "")
    .replace(/\s+/g, " ") || "";
}

function slugify(s: string): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56);
}

function parseViewsText(raw: string): number | null {
  if (!raw) return null;
  const clean = raw.replace(/,/g, "").toLowerCase();
  const m = clean.match(/([\d.]+)\s*([kmb])?/);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  const mult = m[2] === "b" ? 1e9 : m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1;
  return Math.round(num * mult);
}

function parseDurationSec(raw: string): number {
  if (!raw) return 0;
  const m = raw.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!m) return 0;
  return m[3]
    ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    : Number(m[1]) * 60 + Number(m[2]);
}

async function getSpotifyToken(): Promise<string | null> {
  const id = process.env.SPOTIFY_CLIENT_ID?.trim();
  const secret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!id || !secret) return null;
  if (spotifyTokenCache && Date.now() < spotifyTokenCache.expiresAt - 60_000) {
    return spotifyTokenCache.token;
  }
  try {
    const creds = Buffer.from(`${id}:${secret}`).toString("base64");
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${creds}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;
    spotifyTokenCache = {
      token: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    };
    return json.access_token;
  } catch {
    return null;
  }
}

export interface StandardizedMetadata {
  title: string;
  artist: string;
  album: string | null;
  artwork_url: string | null;
  release_date: string | null;
  duration_sec: number | null;
  isrc: string | null;
  popularity: number | null;
  explicit: boolean | null;
  bpm: number | null;
  energy: number | null;
  danceability: number | null;
  valence: number | null;
  spotify_id: string | null;
  spotify_url: string | null;
  genre_hint: string | null;
  source: "spotify" | "deezer" | "itunes";
}

/**
 * Primary metadata reference: Spotify Web API (when SPOTIFY_CLIENT_ID/SECRET are configured).
 */
export async function lookupSpotifyMetadata(
  title: string,
  artist: string,
): Promise<StandardizedMetadata | null> {
  const token = await getSpotifyToken();
  if (!token) return null;
  try {
    const q = `track:${title} artist:${artist.split(/,|&|ft\.?/i)[0].trim()}`;
    const res = await fetch(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&market=IN&limit=5`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tracks?: {
        items?: {
          id?: string;
          name?: string;
          popularity?: number;
          duration_ms?: number;
          explicit?: boolean;
          external_ids?: { isrc?: string };
          external_urls?: { spotify?: string };
          artists?: { name?: string }[];
          album?: {
            name?: string;
            release_date?: string;
            images?: { url?: string }[];
          };
        }[];
      };
    };
    const items = data.tracks?.items ?? [];
    if (!items.length) return null;
    const tNorm = norm(title);
    const best =
      items.find((x) => norm(x.name || "") === tNorm) ??
      items.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0];
    if (!best?.name || !best.artists?.length) return null;

    let bpm: number | null = null;
    let energy: number | null = null;
    let danceability: number | null = null;
    let valence: number | null = null;
    if (best.id) {
      try {
        const afRes = await fetch(
          `https://api.spotify.com/v1/audio-features/${encodeURIComponent(best.id)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: AbortSignal.timeout(4000),
          },
        );
        if (afRes.ok) {
          const af = (await afRes.json()) as {
            tempo?: number;
            energy?: number;
            danceability?: number;
            valence?: number;
          };
          if (typeof af.tempo === "number" && af.tempo > 50) bpm = Math.round(af.tempo);
          if (typeof af.energy === "number") energy = Number(af.energy.toFixed(3));
          if (typeof af.danceability === "number") danceability = Number(af.danceability.toFixed(3));
          if (typeof af.valence === "number") valence = Number(af.valence.toFixed(3));
        }
      } catch {
        // Spotify audio-features may be restricted for new apps; never invent values
      }
    }

    return {
      title: best.name,
      artist: best.artists.map((a) => a.name).filter(Boolean).join(", "),
      album: best.album?.name ?? null,
      artwork_url: best.album?.images?.[0]?.url ?? null,
      release_date: best.album?.release_date ?? null,
      duration_sec: best.duration_ms ? Math.round(best.duration_ms / 1000) : null,
      isrc: best.external_ids?.isrc ?? null,
      popularity: typeof best.popularity === "number" ? best.popularity : null,
      explicit: Boolean(best.explicit),
      bpm,
      energy,
      danceability,
      valence,
      spotify_id: best.id ?? null,
      spotify_url: best.external_urls?.spotify ?? null,
      genre_hint: null,
      source: "spotify",
    };
  } catch {
    return null;
  }
}

/**
 * Permitted secondary real metadata lookup: Deezer public API (returns real ISRC, BPM, album, rank).
 */
export async function lookupDeezerMetadata(
  title: string,
  artist: string,
): Promise<StandardizedMetadata | null> {
  try {
    const q = `${title} ${artist.split(/,|&|ft\.?/i)[0].trim()}`.trim();
    const res = await fetch(
      `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`,
      { cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        id?: number;
        title?: string;
        title_short?: string;
        duration?: number;
        rank?: number;
        explicit_lyrics?: boolean;
        artist?: { name?: string };
        album?: { title?: string; cover_xl?: string; cover_big?: string };
      }[];
    };
    const items = json.data ?? [];
    if (!items.length) return null;
    const tNorm = norm(title);
    const pArt = primaryArtist(artist);
    const hit = items.find(
      (x) =>
        norm(x.title_short || x.title || "") === tNorm &&
        (!pArt || primaryArtist(x.artist?.name || "").includes(pArt.slice(0, 5))),
    );
    const chosen = hit ?? (items[0] && norm(items[0].title || "").includes(tNorm.split(" ")[0] || "") ? items[0] : null);
    if (!chosen?.id || !chosen.title || !chosen.artist?.name) return null;

    let isrc: string | null = null;
    let bpm: number | null = null;
    let releaseDate: string | null = null;
    try {
      const detail = await fetch(`https://api.deezer.com/track/${chosen.id}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      if (detail.ok) {
        const d = (await detail.json()) as {
          isrc?: string;
          bpm?: number;
          release_date?: string;
        };
        isrc = d.isrc || null;
        bpm = typeof d.bpm === "number" && d.bpm >= 55 && d.bpm <= 200 ? Math.round(d.bpm) : null;
        releaseDate = d.release_date || null;
      }
    } catch {
      // non-fatal
    }

    const pop = chosen.rank
      ? Math.min(100, Math.max(20, Math.round(Math.log10(Math.max(10, chosen.rank)) * 16.5)))
      : null;

    return {
      title: chosen.title_short || chosen.title,
      artist: chosen.artist.name,
      album: chosen.album?.title ?? null,
      artwork_url: chosen.album?.cover_xl || chosen.album?.cover_big || null,
      release_date: releaseDate,
      duration_sec: chosen.duration ? Math.round(chosen.duration) : null,
      isrc,
      popularity: pop,
      explicit: Boolean(chosen.explicit_lyrics),
      bpm,
      energy: null,
      danceability: null,
      valence: null,
      spotify_id: null,
      spotify_url: null,
      genre_hint: null,
      source: "deezer",
    };
  } catch {
    return null;
  }
}

/**
 * Permitted secondary real metadata lookup: iTunes Search API (standardized titles, albums, genres, dates).
 */
export async function lookupItunesMetadata(
  title: string,
  artist: string,
): Promise<StandardizedMetadata | null> {
  try {
    const q = `${title} ${artist.split(/,|&|ft\.?/i)[0].trim()}`.trim();
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=5&country=IN`,
      { cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      results?: {
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        artworkUrl100?: string;
        releaseDate?: string;
        trackTimeMillis?: number;
        primaryGenreName?: string;
        trackExplicitness?: string;
      }[];
    };
    const items = json.results ?? [];
    if (!items.length) return null;
    const tNorm = norm(title);
    const hit =
      items.find((x) => norm(x.trackName || "") === tNorm) ??
      items.find((x) => norm(x.trackName || "").includes(tNorm.split(" ")[0] || ""));
    if (!hit?.trackName || !hit.artistName) return null;

    return {
      title: hit.trackName,
      artist: hit.artistName,
      album: hit.collectionName ?? null,
      artwork_url: hit.artworkUrl100
        ? hit.artworkUrl100.replace("100x100bb", "600x600bb")
        : null,
      release_date: hit.releaseDate ? hit.releaseDate.slice(0, 10) : null,
      duration_sec: hit.trackTimeMillis ? Math.round(hit.trackTimeMillis / 1000) : null,
      isrc: null,
      popularity: null,
      explicit: hit.trackExplicitness === "explicit",
      bpm: null,
      energy: null,
      danceability: null,
      valence: null,
      spotify_id: null,
      spotify_url: null,
      genre_hint: hit.primaryGenreName ?? null,
      source: "itunes",
    };
  } catch {
    return null;
  }
}

/**
 * Fetches standardized metadata prioritizing Spotify -> iTunes (IN) -> Deezer.
 * Never invents missing metadata fields.
 */
export async function resolveBestMetadata(
  title: string,
  artist: string,
): Promise<StandardizedMetadata | null> {
  const sp = await lookupSpotifyMetadata(title, artist);
  if (sp) return sp;
  const it = await lookupItunesMetadata(title, artist);
  if (it) return it;
  return await lookupDeezerMetadata(title, artist);
}

/**
 * Multi-dimensional song research & categorization based on real title, artist, genre, BPM, and energy.
 */
export function classifySongMetadata(input: {
  title: string;
  artist: string;
  language?: string;
  subtype?: string;
  genreHint?: string | null;
  bpm?: number | null;
  energy?: number | null; // 1..10
  tags?: string[];
}): {
  language: string;
  subtype: string;
  moods: CatalogueMoodTag[];
  purpose: ("ctx:riders" | "ctx:room" | "ctx:party")[];
} {
  const hay = `${input.title} ${input.artist} ${input.genreHint ?? ""} ${input.subtype ?? ""} ${(input.tags ?? []).join(" ")}`.toLowerCase();
  const energy = Number(input.energy) || 6;
  const bpm = Number(input.bpm) || 0;

  let language = (input.language || "").toLowerCase();
  if (!language) {
    if (/assamese|zubeen|papon|shankuraj|neel akash|dikshu|bhaity/.test(hay)) language = "assamese";
    else if (/punjabi|karan aujla|diljit|shubh|sidhu|ap dhillon|gur sidhu|cheema y|bhangra|jatt|sharry mann/.test(hay)) language = "punjabi";
    else if (/haryanvi|dhanda|renuka panwar|sapna|vikram sarkar|bairan|mitta ror/.test(hay)) language = "haryanvi";
    else if (/tamil|anirudh|kuthu|yuvan|harris/.test(hay)) language = "tamil";
    else if (/telugu|dsp|thaman|allu/.test(hay)) language = "telugu";
    else if (/marathi|ajay-atul|zingaat/.test(hay)) language = "marathi";
    else if (/bengali|svf|arijit.*bengali/.test(hay)) language = "bengali";
    else if (/bollywood|hindi|arijit|pritam|shreya|sonu|jubin|anuv jain|honey singh|badshah|raftaar|kr\$na|krsna|mc stan|divine|t-series|yrf/.test(hay)) language = "hindi";
    else language = "english";
  }

  const moods = new Set<CatalogueMoodTag>();

  // Gangsta / Hard Desi Hip-Hop / Dark / Aggressive
  if (
    /\b(gangsta|gangster|mafia|bandana|russian bandana|badmash|badmashi|no cap|still rollin|cheques|winning speech|shoot|gun|hood|boss|flex|brown munde|295|so high|goat|elevated|wavy|kali|block|drill|trap|808|carti|krsna|kr\$na|dhanda|nyoliwala|sidhu|moosewala|divine|seedhe maut|mc stan|raftaar|emiway|bantai|smack|dark)\b/.test(
      hay,
    )
  ) {
    moods.add("gangsta");
    moods.add("hiphop");
    if (energy >= 8 || /\b(drill|trap|aggressive|no cap|russian bandana|badmash|295|krsna|seedhe maut)\b/.test(hay)) {
      moods.add("aggressive");
    }
    if (/\b(dark|timeless|starboy|the weeknd|travis|carti|gangsta|295|still rollin|drill|phonk)\b/.test(hay)) {
      moods.add("dark");
    }
  }

  // Hip-Hop / Rap
  if (/\b(hip[\s-]?hop|rap|dhh|cypher|freestyle|bars|badshah|honey singh|yo yo|drake|kendrick|eminem|travis|future|kanye|weeknd|playboi)\b/.test(hay)) {
    moods.add("hiphop");
  }

  // Sad / Heartbreak
  if (/\b(sad|heartbreak|bewafa|judai|channa mereya|agar tum saath|tujhe bhula|tadap|rona|duriya|dhokha|broken|glimpse of us|alone|tears|dard|khamoshi)\b/.test(hay)) {
    moods.add("sad");
  }

  // Love / Romantic
  if (/\b(romantic|love|ishq|pyaar|mohabbat|dil|sanam|tum|tere|kesariya|apna bana le|raabta|shayad|lae dooba|thoda thoda|channa ve|die with a smile|hawayein|nazm|tum se hi|jo tum mere|arz kiya|sahiba)\b/.test(hay)) {
    moods.add("love");
  }

  // Sufi
  if (/\b(sufi|qawwali|kun faya kun|khwaja|noor|maula|allah|ghazal)\b/.test(hay)) {
    moods.add("sufi");
  }

  // Chill & Late Night
  if (
    energy <= 5 ||
    /\b(chill|acoustic|unplugged|indie|lofi|lo-fi|baarishein|husn|kasoor|cold\/mess|gehraiyaan|khat|finding her|akhiyaan|choo lo|from the start|like i need u|sanctuary|mitraz|anuv jain|prateek|laufey|keshi|joji)\b/.test(
      hay,
    )
  ) {
    moods.add("chill");
    moods.add("late-night");
  }

  // Party & Dance
  if (
    energy >= 8 ||
    (bpm >= 116 && energy >= 7) ||
    /\b(party|dance|club|banger|dj|tauba|kala chashma|gallan goodiyaan|aaj ki raat|aayi nai|badtameez|nashe si|kar gayi|shararat|apt|espresso|sports car|chammak|london thumakda|morni|dilbar|saturday|hookah|blue eyes|sheesha|dhol|kuthu|mass|edm|house|techno)\b/.test(
      hay,
    )
  ) {
    moods.add("party");
    if (/\b(dance|chashma|gallan|aaj ki raat|aayi nai|badtameez|nashe|kar gayi|shararat|thumakda|dilbar|chammak|morni|dhol|kuthu)\b/.test(hay)) {
      moods.add("dance");
    }
  }

  // Roadtrip / Feel-Good
  if (
    /\b(roadtrip|road|trip|highway|safar|ilahi|khaabon|sooraj dooba|o maahi|dooron|sahiba|california love|wavy|still rollin|winning speech|feel[\s-]?good|sunny|summer|friends|patola|kabira|subah)\b/.test(
      hay,
    )
  ) {
    moods.add("roadtrip");
    moods.add("feel-good");
  }
  if (energy >= 6 && energy <= 8 && !moods.has("sad") && !moods.has("dark")) {
    moods.add("feel-good");
  }
  if (moods.size === 0) {
    if (energy >= 8) moods.add("party");
    else if (energy <= 4) moods.add("chill");
    else moods.add("feel-good");
  }

  // Canonical subtype
  let subtype = (input.subtype || "").toLowerCase();
  if (!subtype || subtype === "film" || subtype === "single") {
    if (moods.has("hiphop") || moods.has("gangsta")) subtype = "hiphop";
    else if (moods.has("sad")) subtype = "sad";
    else if (moods.has("dance")) subtype = "dance";
    else if (moods.has("party")) subtype = "party";
    else if (moods.has("roadtrip")) subtype = "roadtrip";
    else if (moods.has("love")) subtype = "romantic";
    else if (moods.has("sufi")) subtype = "sufi";
    else if (moods.has("chill")) subtype = "chill";
    else subtype = "pop";
  }

  // Listening purposes
  const purpose = new Set<"ctx:riders" | "ctx:room" | "ctx:party">();
  if (moods.has("roadtrip") || (moods.has("love") && energy >= 4 && energy <= 7) || moods.has("gangsta") && energy <= 8) {
    purpose.add("ctx:riders");
  }
  if (moods.has("chill") || moods.has("late-night") || moods.has("sufi") || moods.has("sad") || (moods.has("love") && energy <= 5)) {
    purpose.add("ctx:room");
  }
  if (moods.has("party") || moods.has("dance") || (moods.has("hiphop") && energy >= 8) || moods.has("aggressive")) {
    purpose.add("ctx:party");
  }

  return {
    language,
    subtype,
    moods: [...moods],
    purpose: [...purpose],
  };
}

/**
 * Safe Duplicate Detection (ISRC first, then YouTube ID, then normalized title + primary artist + version).
 * Preserves legitimate official Remix / Live / Unplugged versions as distinct entries.
 */
export function findCatalogueDuplicates(
  songs: SongCue[],
  profiles: Record<string, EnrichedTrackMetadata>,
): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  const usedIds = new Set<string>();

  const rankKeep = (s: SongCue) => {
    const p = profiles[s.song_id];
    return (
      (p?.spotify_id ? 100 : 0) +
      (p?.isrc ? 50 : 0) +
      (s.artwork_url ? 20 : 0) +
      (Number(s.fame) || 3) * 5 +
      (p?.popularity ?? 0) * 0.2
    );
  };

  const pushGroup = (reason: DuplicateGroup["reason"], key: string, list: SongCue[]) => {
    const uniq = list.filter((s) => !usedIds.has(s.song_id));
    if (uniq.length < 2) return;
    uniq.sort((a, b) => rankKeep(b) - rankKeep(a));
    const [keep, ...dups] = uniq;
    uniq.forEach((s) => usedIds.add(s.song_id));
    groups.push({
      reason,
      key,
      keepSong: {
        song_id: keep.song_id,
        title: keep.title,
        artist: keep.artist,
        isrc: profiles[keep.song_id]?.isrc ?? null,
        fame: keep.fame ?? 3,
      },
      duplicates: dups.map((d) => ({
        song_id: d.song_id,
        title: d.title,
        artist: d.artist,
        isrc: profiles[d.song_id]?.isrc ?? null,
        fame: d.fame ?? 3,
      })),
    });
  };

  // 1. Exact ISRC match
  const byIsrc = new Map<string, SongCue[]>();
  for (const s of songs) {
    const isrc = profiles[s.song_id]?.isrc?.trim().toUpperCase();
    if (!isrc) continue;
    byIsrc.set(isrc, [...(byIsrc.get(isrc) ?? []), s]);
  }
  for (const [isrc, list] of byIsrc) pushGroup("isrc", isrc, list);

  // 2. Exact YouTube video ID match
  const byYt = new Map<string, SongCue[]>();
  for (const s of songs) {
    const yt = s.youtube_ids?.[0]?.trim();
    if (!yt) continue;
    byYt.set(yt, [...(byYt.get(yt) ?? []), s]);
  }
  for (const [yt, list] of byYt) pushGroup("youtube_id", yt, list);

  // 3. Normalized title + primary artist + version signature (preserves remixes/live!)
  const byMeta = new Map<string, SongCue[]>();
  for (const s of songs) {
    const sig = `${norm(s.title)}|${primaryArtist(s.artist)}|${versionSignature(s.title)}`;
    if (sig.startsWith("|")) continue;
    byMeta.set(sig, [...(byMeta.get(sig) ?? []), s]);
  }
  for (const [sig, list] of byMeta) pushGroup("metadata", sig, list);

  return groups;
}

/**
 * Safely merges duplicate song_id into canonical keep_song_id while preserving
 * all smart_playlists, saved_sets (including user Liked Songs), and history references.
 */
export async function mergeDuplicatePreservingData(
  keepSongId: string,
  duplicateSongId: string,
): Promise<{ playlistsUpdated: number; setsUpdated: number }> {
  let playlistsUpdated = 0;
  let setsUpdated = 0;
  if (!isSupabaseConfigured() || keepSongId === duplicateSongId) {
    return { playlistsUpdated, setsUpdated };
  }
  const sb = createSupabaseAdminClient();
  if (!sb) return { playlistsUpdated, setsUpdated };

  // Remap smart_playlists.pinned_song_ids
  const { data: pls } = await sb.from("smart_playlists").select("id,pinned_song_ids");
  for (const pl of pls ?? []) {
    const ids = (pl.pinned_song_ids as string[]) ?? [];
    if (!ids.includes(duplicateSongId)) continue;
    const next = [...new Set(ids.map((id) => (id === duplicateSongId ? keepSongId : id)))];
    await sb.from("smart_playlists").update({ pinned_song_ids: next }).eq("id", pl.id);
    playlistsUpdated++;
  }

  // Remap saved_sets.songs (includes user Liked Songs!)
  const { data: sets } = await sb.from("saved_sets").select("id,songs");
  for (const st of sets ?? []) {
    const list = (st.songs as SavedSongEntry[]) ?? [];
    if (!list.some((x) => x?.song_id === duplicateSongId)) continue;
    const seen = new Set<string>();
    const next: SavedSongEntry[] = [];
    for (const item of list) {
      const mappedId = item.song_id === duplicateSongId ? keepSongId : item.song_id;
      if (seen.has(mappedId)) continue;
      seen.add(mappedId);
      next.push({ ...item, song_id: mappedId });
    }
    await sb.from("saved_sets").update({ songs: next }).eq("id", st.id);
    setsUpdated++;
  }

  // Soft-deactivate duplicate (keeps playback_events intact!)
  await sb.from("songs").update({ is_active: false }).eq("song_id", duplicateSongId);
  return { playlistsUpdated, setsUpdated };
}

export async function readOfficialSources(): Promise<OfficialSourceRecord[]> {
  if (!isSupabaseConfigured()) return DEFAULT_OFFICIAL_SOURCES;
  const sb = createSupabaseAdminClient();
  if (!sb) return DEFAULT_OFFICIAL_SOURCES;
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", SOURCES_KEY)
    .maybeSingle();
  if (Array.isArray(data?.value) && data.value.length > 0) {
    return data.value as OfficialSourceRecord[];
  }
  return DEFAULT_OFFICIAL_SOURCES;
}

export async function saveOfficialSources(sources: OfficialSourceRecord[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert({ key: SOURCES_KEY, value: sources });
}

export async function readEnrichedProfiles(): Promise<Record<string, EnrichedTrackMetadata>> {
  if (!isSupabaseConfigured()) return {};
  const sb = createSupabaseAdminClient();
  if (!sb) return {};
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", PROFILES_KEY)
    .maybeSingle();
  return data?.value && typeof data.value === "object"
    ? (data.value as Record<string, EnrichedTrackMetadata>)
    : {};
}

export async function saveEnrichedProfiles(
  profiles: Record<string, EnrichedTrackMetadata>,
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert({ key: PROFILES_KEY, value: profiles });
}

export async function readImportHistory(): Promise<CatalogueImportRun[]> {
  if (!isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", IMPORT_STATS_KEY)
    .maybeSingle();
  return Array.isArray(data?.value) ? (data.value as CatalogueImportRun[]) : [];
}

async function appendImportRun(run: CatalogueImportRun): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  const prev = await readImportHistory();
  await sb.from("app_settings").upsert({
    key: IMPORT_STATS_KEY,
    value: [run, ...prev].slice(0, 25),
  });
}

/**
 * Searches YouTube official sources and returns ONLY popular, verified single uploads (>=60s)
 * with extracted real view counts.
 */
async function searchPopularOfficialYouTube(
  query: string,
  minViews = 250_000,
  limit = 6,
): Promise<
  { ytId: string; title: string; channel: string; durationSec: number; views: number | null; artwork: string }[]
> {
  try {
    const html = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=CAMSAhAB`, // Sort by view count (videos)
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-IN,en;q=0.9",
        },
        signal: AbortSignal.timeout(8000),
      },
    ).then((r) => r.text());

    const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) return [];
    const data = JSON.parse(m[1]);
    const secs =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
    const out: {
      ytId: string;
      title: string;
      channel: string;
      durationSec: number;
      views: number | null;
      artwork: string;
    }[] = [];

    for (const sec of secs) {
      for (const it of sec?.itemSectionRenderer?.contents ?? []) {
        const v = it?.videoRenderer;
        if (!v?.videoId) continue;
        const title = (v.title?.runs ?? []).map((r: { text?: string }) => r.text || "").join("");
        const channel = (v.ownerText?.runs ?? []).map((r: { text?: string }) => r.text || "").join("");
        const dur = parseDurationSec(v.lengthText?.simpleText || "");
        const views = parseViewsText(v.viewCountText?.simpleText || "");
        if (dur < 60 || dur > 480) continue;
        if (isUnofficialTrackVersion(title, channel)) continue;
        if (!isOfficialYouTubeChannel(channel, title)) continue;
        if (views !== null && views < minViews) continue;
        out.push({
          ytId: v.videoId,
          title,
          channel,
          durationSec: dur,
          views,
          artwork: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

function cleanYtTitleToSongArtist(rawTitle: string, channel: string): { title: string; artist: string } {
  const cleaned = rawTitle
    .replace(/\([^)]*(?:official|video|audio|lyric|full song|4k|hd|from\s+")[^)]*\)/gi, "")
    .replace(/\[[^\]]*(?:official|video|audio|lyric|full song|4k|hd)[^\]]*\]/gi, "")
    .replace(/\|.*$/, "")
    .trim();
  const parts = cleaned.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return { title: parts[0].trim().slice(0, 80), artist: parts[1].trim().slice(0, 80) };
  }
  return { title: cleaned.slice(0, 80), artist: channel.replace(/\s*-\s*Topic$/i, "").trim().slice(0, 80) };
}

/**
 * Full automated import run using enabled official sources + Spotify/Deezer/iTunes metadata.
 * New tracks enter as `pending` approval when `requireApproval` is true, or `approved` otherwise.
 */
export async function runPopularOfficialImport(opts?: {
  sourceIds?: string[];
  maxNewImports?: number;
  minViews?: number;
  requireApproval?: boolean;
}): Promise<{ run: CatalogueImportRun; importedSongs: { song_id: string; title: string; artist: string; source: string; views: number | null; status: string }[] }> {
  const db = await getDb();
  const allSources = await readOfficialSources();
  const activeSources = allSources
    .filter((s) => s.enabled && (!opts?.sourceIds?.length || opts.sourceIds.includes(s.id)))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 6);

  const existing = await db.listSongs({ includeInactive: true });
  const profiles = await readEnrichedProfiles();
  const seenYt = new Set<string>();
  const seenIsrc = new Set<string>();
  const seenMeta = new Set<string>();
  for (const s of existing) {
    if (s.is_active !== false) {
      for (const id of s.youtube_ids ?? []) seenYt.add(id);
      const isrc = profiles[s.song_id]?.isrc;
      if (isrc) seenIsrc.add(isrc.toUpperCase());
      seenMeta.add(`${norm(s.title)}|${primaryArtist(s.artist)}|${versionSignature(s.title)}`);
    }
  }

  const maxNew = Math.max(2, Math.min(30, opts?.maxNewImports ?? 10));
  const minViews = opts?.minViews ?? 500_000;
  let fetched = 0;
  let imported = 0;
  let skippedShort = 0;
  let skippedUnofficial = 0;
  let skippedLowPop = 0;
  let duplicatesFound = 0;
  let errors = 0;
  const importedSongs: { song_id: string; title: string; artist: string; source: string; views: number | null; status: string }[] = [];

  for (const src of activeSources) {
    if (imported >= maxNew) break;
    const hits = await searchPopularOfficialYouTube(src.queryHint, minViews, 6);
    fetched += hits.length;
    for (const h of hits) {
      if (imported >= maxNew) break;
      if (seenYt.has(h.ytId)) {
        duplicatesFound++;
        continue;
      }
      const parsed = cleanYtTitleToSongArtist(h.title, h.channel);
      if (isUnofficialTrackVersion(parsed.title, h.channel)) {
        skippedUnofficial++;
        continue;
      }
      if (h.durationSec < 60) {
        skippedShort++;
        continue;
      }

      const meta = await resolveBestMetadata(parsed.title, parsed.artist);
      const finalTitle = meta?.title || parsed.title;
      const finalArtist = meta?.artist || parsed.artist;
      const isrcKey = meta?.isrc?.toUpperCase();
      const metaKey = `${norm(finalTitle)}|${primaryArtist(finalArtist)}|${versionSignature(finalTitle)}`;
      if ((isrcKey && seenIsrc.has(isrcKey)) || seenMeta.has(metaKey)) {
        duplicatesFound++;
        continue;
      }
      if (meta?.popularity !== null && meta?.popularity !== undefined && meta.popularity < 35 && (h.views ?? 0) < 1_000_000) {
        skippedLowPop++;
        continue;
      }

      const cls = classifySongMetadata({
        title: finalTitle,
        artist: finalArtist,
        language: src.languages[0],
        genreHint: meta?.genre_hint,
        bpm: meta?.bpm,
        energy: meta?.popularity ? Math.min(9, Math.max(4, Math.round(meta.popularity / 12))) : 6,
      });

      const songId = `${slugify(finalTitle)}-${slugify(primaryArtist(finalArtist)).slice(0, 14)}`;
      const status = opts?.requireApproval ? "pending" : "approved";
      try {
        await db.upsertSong({
          song_id: songId,
          title: finalTitle,
          artist: finalArtist,
          youtube_ids: [h.ytId],
          artwork_url: meta?.artwork_url || h.artwork,
          duration_sec: meta?.duration_sec && meta.duration_sec >= 60 ? meta.duration_sec : h.durationSec,
          entry_sec: 0,
          exit_sec: null,
          play_full: true,
          era: meta?.release_date && meta.release_date >= "2020" ? "post2020" : "2010s",
          language: cls.language,
          subtype: cls.subtype,
          energy: cls.moods.includes("party") ? 9 : cls.moods.includes("chill") ? 4 : 6,
          tags: [
            ...cls.moods.map((m) => `mood:${m}`),
            ...cls.purpose,
            "official-verified",
            ...(meta?.source === "spotify" ? ["spotify-verified"] : []),
          ],
          style: cls.language === "hindi" ? "film" : "single",
          unsure: false,
          fame: meta?.popularity ? Math.min(5, Math.max(3, Math.round(meta.popularity / 20))) : 4,
          is_active: status === "approved",
        });
        profiles[songId] = {
          song_id: songId,
          isrc: meta?.isrc ?? null,
          album: meta?.album ?? null,
          release_date: meta?.release_date ?? null,
          bpm: meta?.bpm ?? null,
          energy: meta?.energy ?? null,
          danceability: meta?.danceability ?? null,
          valence: meta?.valence ?? null,
          popularity: meta?.popularity ?? (h.views ? Math.min(99, Math.round(Math.log10(h.views) * 12)) : null),
          spotify_id: meta?.spotify_id ?? null,
          spotify_url: meta?.spotify_url ?? null,
          youtube_views: h.views,
          official_channel: h.channel,
          official_verified: true,
          metadata_source: meta?.source ?? "youtube",
          feature_source:
            meta?.source === "itunes" ? "apple" : (meta?.source ?? "youtube"),
          approval_status: status,
          moods: cls.moods,
          listening_purpose: cls.purpose,
          updated_at: new Date().toISOString(),
        };
        seenYt.add(h.ytId);
        if (isrcKey) seenIsrc.add(isrcKey);
        seenMeta.add(metaKey);
        imported++;
        importedSongs.push({
          song_id: songId,
          title: finalTitle,
          artist: finalArtist,
          source: h.channel,
          views: h.views,
          status,
        });
      } catch {
        errors++;
      }
    }
  }

  await saveEnrichedProfiles(profiles);
  const run: CatalogueImportRun = {
    id: `imp-${Date.now()}`,
    ran_at: new Date().toISOString(),
    mode: "import",
    sources_used: activeSources.map((s) => s.label),
    spotify_configured: isSpotifyConfigured(),
    fetched,
    imported,
    enriched: imported,
    skipped_short: skippedShort,
    skipped_unofficial: skippedUnofficial,
    skipped_low_popularity: skippedLowPop,
    duplicates_found: duplicatesFound,
    errors,
  };
  await appendImportRun(run);
  return { run, importedSongs };
}

/**
 * Standardizes & enriches a batch of existing catalog songs using Spotify (primary) -> Deezer -> iTunes.
 */
export async function enrichExistingCatalogueBatch(limit = 25): Promise<CatalogueImportRun> {
  const db = await getDb();
  const songs = await db.listSongs({ includeInactive: false });
  const profiles = await readEnrichedProfiles();

  const needsEnrich = songs
    .filter((s) => !profiles[s.song_id]?.isrc && !profiles[s.song_id]?.metadata_source)
    .slice(0, limit);

  let enriched = 0;
  let errors = 0;
  for (const s of needsEnrich) {
    try {
      const meta = await resolveBestMetadata(s.title, s.artist);
      const cls = classifySongMetadata({
        title: meta?.title || s.title,
        artist: meta?.artist || s.artist,
        language: s.language,
        subtype: s.subtype,
        genreHint: meta?.genre_hint,
        bpm: meta?.bpm,
        energy: s.energy,
        tags: s.tags,
      });

      const mergedTags = [
        ...new Set([
          ...(s.tags ?? []).filter((t) => !t.startsWith("mood:")),
          ...cls.moods.map((m) => `mood:${m}`),
          ...cls.purpose,
        ]),
      ];

      await db.upsertSong({
        ...s,
        title: meta?.title || s.title,
        artist: meta?.artist || s.artist,
        artwork_url: meta?.artwork_url || s.artwork_url,
        language: cls.language,
        subtype: cls.subtype,
        tags: mergedTags,
      });

      profiles[s.song_id] = {
        ...(profiles[s.song_id] ?? { song_id: s.song_id }),
        isrc: meta?.isrc ?? profiles[s.song_id]?.isrc ?? null,
        album: meta?.album ?? profiles[s.song_id]?.album ?? null,
        release_date: meta?.release_date ?? profiles[s.song_id]?.release_date ?? null,
        bpm: meta?.bpm ?? profiles[s.song_id]?.bpm ?? null,
        energy: meta?.energy ?? profiles[s.song_id]?.energy ?? null,
        danceability: meta?.danceability ?? profiles[s.song_id]?.danceability ?? null,
        valence: meta?.valence ?? profiles[s.song_id]?.valence ?? null,
        popularity: meta?.popularity ?? profiles[s.song_id]?.popularity ?? null,
        spotify_id: meta?.spotify_id ?? profiles[s.song_id]?.spotify_id ?? null,
        spotify_url: meta?.spotify_url ?? profiles[s.song_id]?.spotify_url ?? null,
        metadata_source: meta?.source ?? "inferred",
        feature_source:
          meta?.source === "itunes"
            ? "apple"
            : (meta?.source ?? profiles[s.song_id]?.feature_source ?? "inferred"),
        approval_status: profiles[s.song_id]?.approval_status ?? "approved",
        moods: cls.moods,
        listening_purpose: cls.purpose,
        updated_at: new Date().toISOString(),
      };
      enriched++;
    } catch {
      errors++;
    }
  }

  await saveEnrichedProfiles(profiles);
  const run: CatalogueImportRun = {
    id: `enr-${Date.now()}`,
    ran_at: new Date().toISOString(),
    mode: "enrich",
    sources_used: [isSpotifyConfigured() ? "Spotify" : "Deezer", "iTunes"],
    spotify_configured: isSpotifyConfigured(),
    fetched: needsEnrich.length,
    imported: 0,
    enriched,
    skipped_short: 0,
    skipped_unofficial: 0,
    skipped_low_popularity: 0,
    duplicates_found: 0,
    errors,
  };
  await appendImportRun(run);
  return run;
}
