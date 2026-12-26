/**
 * VYBE Autonomous Trending Engine — Official Source Adapters
 *
 * Strictly zero scraping, zero fabricated metrics, zero private-API bypasses.
 * Every source honestly reports its signal type & credential status:
 * - social_api: Official Meta /ig_audio (requires IG_USER_ID + IG_ACCESS_TOKEN)
 * - direct_trend: YouTube Data API v3 mostPopular (1 quota unit!), Apple Music Catalog API (ES256 JWT)
 * - indirect_chart: Apple Marketing Tools Most Played RSS (public, zero key), Spotify Web API (when configured), iTunes Regional Search
 * - metadata_only: Deezer track/ISRC/BPM lookup (never invents missing charts)
 */

import { createSign } from "node:crypto";
import { isOfficialYouTubeChannel } from "@/lib/domain/track-filter";
import { fetchMoodOccasionCandidates } from "./mood-discovery";
import { classifyTrackVersion, inferLanguageFromTrack, parseArtistAndTitle } from "./quality";
import type { RawTrendCandidate, SyncTier, TrendSourceDefinition, TrendSourceKind, TrendSignalType } from "./types";

export interface SourceFetchResult {
  source_id: string;
  status: "ok" | "error" | "not_configured";
  candidates: RawTrendCandidate[];
  error?: string | null;
  duration_ms: number;
}

export interface StaticSourceDescriptor {
  id: string;
  label: string;
  kind: TrendSourceKind;
  signal_type: TrendSignalType;
  region: string;
  sync_tier: SyncTier;
  reliability_weight: number;
  requires_env: string[];
  honest_note: string;
  default_enabled: boolean;
}

export const SOURCE_CATALOG: StaticSourceDescriptor[] = [
  {
    id: "instagram_reels_graph",
    label: "Instagram Reels Audio (Meta Graph API)",
    kind: "instagram",
    signal_type: "social_api",
    region: "GLOBAL",
    sync_tier: "light",
    reliability_weight: 0.96,
    requires_env: ["IG_USER_ID", "IG_ACCESS_TOKEN"],
    honest_note: "Official Meta /ig_audio endpoint (omitting search returns trending Reels music & original sounds). Requires IG Business/Creator account + Facebook Login + instagram_basic & instagram_content_publish.",
    default_enabled: true,
  },
  {
    id: "youtube_trending_in",
    label: "YouTube Music Trending (India)",
    kind: "youtube",
    signal_type: "direct_trend",
    region: "IN",
    sync_tier: "light",
    reliability_weight: 0.94,
    requires_env: ["YOUTUBE_API_KEY"],
    honest_note: "Official YouTube Data API v3 videos.list(chart=mostPopular, videoCategoryId=10, regionCode=IN). Costs only 1 quota unit per call & returns real views, likes & duration.",
    default_enabled: true,
  },
  {
    id: "youtube_trending_us",
    label: "YouTube Music Trending (Global / US)",
    kind: "youtube",
    signal_type: "direct_trend",
    region: "US",
    sync_tier: "light",
    reliability_weight: 0.9,
    requires_env: ["YOUTUBE_API_KEY"],
    honest_note: "Official YouTube Data API v3 videos.list(chart=mostPopular, videoCategoryId=10, regionCode=US). Costs 1 quota unit per call.",
    default_enabled: true,
  },
  {
    id: "mood_occasion_youtube",
    label: "Mood & Occasion Auto-Discovery (Dance, Chill, Trip...)",
    kind: "youtube",
    signal_type: "indirect_chart",
    region: "IN",
    sync_tier: "daily",
    reliability_weight: 0.85,
    requires_env: ["YOUTUBE_API_KEY"],
    honest_note: "Actively finds official songs per mood tag & real-life occasion (Dance → weddings/festivals, Chill → friends hangout, Road Trip → long drives). Rotates 2 mood buckets/run to protect YouTube quota.",
    default_enabled: true,
  },
  {
    id: "apple_rss_in",
    label: "Apple Music Most Played (India RSS)",
    kind: "apple_music",
    signal_type: "indirect_chart",
    region: "IN",
    sync_tier: "light",
    reliability_weight: 0.9,
    requires_env: [],
    honest_note: "Public Apple Marketing Tools official Most Played chart feed (IN storefront). Zero API key required; indirect daily chart rank (no stream counts).",
    default_enabled: true,
  },
  {
    id: "apple_rss_global",
    label: "Apple Music Most Played (US / Global RSS)",
    kind: "apple_music",
    signal_type: "indirect_chart",
    region: "US",
    sync_tier: "light",
    reliability_weight: 0.88,
    requires_env: [],
    honest_note: "Public Apple Marketing Tools official Most Played chart feed (US storefront). Zero API key required.",
    default_enabled: true,
  },
  {
    id: "apple_music_api",
    label: "Apple Music Catalog API (Charts JWT)",
    kind: "apple_music",
    signal_type: "direct_trend",
    region: "IN",
    sync_tier: "daily",
    reliability_weight: 0.95,
    requires_env: ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"],
    honest_note: "Official Apple Music Catalog API (/v1/catalog/{storefront}/charts) signed with ES256 developer JWT. Optional upgrade over public RSS.",
    default_enabled: true,
  },
  {
    id: "spotify_api",
    label: "Spotify Web API (Tracks & Popularity)",
    kind: "spotify",
    signal_type: "indirect_chart",
    region: "IN",
    sync_tier: "daily",
    reliability_weight: 0.86,
    requires_env: ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"],
    honest_note: "Official Spotify Web API. Subject to 2026 Personal/Business tier limits (audio-features & public chart/playlist endpoints may return 403 and are handled gracefully).",
    default_enabled: true,
  },
  {
    id: "regional_itunes_in",
    label: "Regional India Fresh Releases (iTunes Search)",
    kind: "regional",
    signal_type: "indirect_chart",
    region: "NE",
    sync_tier: "daily",
    reliability_weight: 0.78,
    requires_env: [],
    honest_note: "Public Apple iTunes Search API (country=IN) targeting fresh Assamese, Bengali & Hindi official singles (metadata discovery signal, not stream counts).",
    default_enabled: true,
  },
  {
    id: "deezer_metadata",
    label: "Deezer Track / ISRC / BPM Enrichment",
    kind: "deezer",
    signal_type: "metadata_only",
    region: "GLOBAL",
    sync_tier: "daily",
    reliability_weight: 0.8,
    requires_env: [],
    honest_note: "Public Deezer metadata lookup used to enrich ISRC, BPM, album art & canonical artist/title. Global chart endpoint is empty in some regions (e.g. India), so used strictly as enrichment/fallback.",
    default_enabled: true,
  },
];

export function isSourceConfigured(desc: StaticSourceDescriptor): boolean {
  return desc.requires_env.every((key) => Boolean(process.env[key]?.trim()));
}

export function buildDefaultSourceDefinitions(): TrendSourceDefinition[] {
  return SOURCE_CATALOG.map((d) => {
    const configured = isSourceConfigured(d);
    return {
      id: d.id,
      label: d.label,
      kind: d.kind,
      signal_type: d.signal_type,
      region: d.region,
      enabled: d.default_enabled,
      excluded: false,
      sync_tier: d.sync_tier,
      reliability_weight: d.reliability_weight,
      requires_env: d.requires_env,
      configured,
      honest_note: d.honest_note,
      last_status: configured ? "idle" : "not_configured",
      last_error: null,
      last_synced_at: null,
      next_sync_at: null,
      total_discovered: 0,
      total_imported: 0,
    };
  });
}

/**
 * Resilient HTTP JSON fetch with exponential backoff on 429 / 5xx & explicit timeout.
 */
export async function fetchJsonWithRetry<T>(
  url: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number; retries?: number },
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const maxRetries = opts?.retries ?? 2;
  const timeoutMs = opts?.timeoutMs ?? 7000;
  let lastStatus = 0;
  let lastErr = "request_failed";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": "VYBE-TrendingEngine/2.0",
          ...(opts?.headers ?? {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      lastStatus = res.status;
      if (res.ok) {
        return { ok: true, status: res.status, data: (await res.json()) as T };
      }
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get("retry-after") || "0");
        const delayMs = ra > 0 ? Math.min(5000, ra * 1000) : Math.min(4000, 400 * Math.pow(2, attempt));
        lastErr = `HTTP ${res.status}`;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
      }
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}` };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : "network_error";
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
        continue;
      }
    }
  }
  return { ok: false, status: lastStatus, data: null, error: lastErr };
}

function parseIsoDurationSec(iso: string | undefined): number {
  if (!iso) return 0;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

// -----------------------------------------------------------------------------
// 1. Official Meta Instagram Reels Audio API (`/ig_audio`)
// -----------------------------------------------------------------------------
async function fetchInstagramReelsAudio(desc: StaticSourceDescriptor): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const userId = process.env.IG_USER_ID?.trim();
  const token = process.env.IG_ACCESS_TOKEN?.trim();
  if (!userId || !token) {
    return { source_id: desc.id, status: "not_configured", candidates: [], duration_ms: Date.now() - t0 };
  }

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  const apiVersion = process.env.IG_GRAPH_VERSION?.trim() || "v21.0";

  for (const audioType of ["music", "original_sound"] as const) {
    const url = `https://graph.facebook.com/${apiVersion}/ig_audio?audio_type=${audioType}&user_id=${encodeURIComponent(userId)}&access_token=${encodeURIComponent(token)}`;
    const res = await fetchJsonWithRetry<{
      data?: {
        id?: string;
        title?: string;
        artist?: string;
        display_artist?: string;
        duration_in_ms?: number;
        ig_audio_url?: string;
        cover_artwork_uri?: string;
        uses_count?: number;
        usage_count?: number;
      }[];
      error?: { message?: string };
    }>(url, { retries: 1 });

    if (!res.ok) {
      return {
        source_id: desc.id,
        status: "error",
        candidates: [],
        error: res.data?.error?.message || res.error || "Meta /ig_audio failed",
        duration_ms: Date.now() - t0,
      };
    }

    (res.data?.data ?? []).forEach((item, idx) => {
      const title = (item.title || "").trim();
      const artist = (item.display_artist || item.artist || "").trim();
      if (!title || !artist) return;
      candidates.push({
        source_id: desc.id,
        source_label: "Instagram Reels",
        source_kind: "instagram",
        signal_type: "social_api",
        reliability_weight: desc.reliability_weight,
        region: "GLOBAL",
        language_hint: inferLanguageFromTrack({ title, artist }),
        title,
        artist,
        external_id: item.id ?? null,
        external_url: item.ig_audio_url ?? null,
        artwork_url: item.cover_artwork_uri ?? null,
        duration_sec: item.duration_in_ms ? Math.round(item.duration_in_ms / 1000) : null,
        chart_rank: idx + 1,
        raw_usage_count: typeof item.uses_count === "number" ? item.uses_count : typeof item.usage_count === "number" ? item.usage_count : null,
        observed_at: nowIso,
      });
    });
  }

  return { source_id: desc.id, status: "ok", candidates, duration_ms: Date.now() - t0 };
}

// -----------------------------------------------------------------------------
// 2. Official YouTube Data API v3 — mostPopular Music Chart (ONLY 1 quota unit!)
// -----------------------------------------------------------------------------
async function fetchYouTubeMostPopular(
  desc: StaticSourceDescriptor,
  regionCode: "IN" | "US",
): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) {
    return { source_id: desc.id, status: "not_configured", candidates: [], duration_ms: Date.now() - t0 };
  }

  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics,status&chart=mostPopular&regionCode=${regionCode}&videoCategoryId=10&maxResults=25&key=${encodeURIComponent(key)}`;
  const res = await fetchJsonWithRetry<{
    items?: {
      id: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        publishedAt?: string;
        thumbnails?: { maxres?: { url?: string }; high?: { url?: string }; medium?: { url?: string } };
      };
      contentDetails?: { duration?: string };
      statistics?: { viewCount?: string; likeCount?: string };
      status?: { embeddable?: boolean; privacyStatus?: string };
    }[];
  }>(url, { retries: 2 });

  if (!res.ok) {
    return {
      source_id: desc.id,
      status: "error",
      candidates: [],
      error: res.error || `YouTube mostPopular ${regionCode} failed`,
      duration_ms: Date.now() - t0,
    };
  }

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  (res.data?.items ?? []).forEach((v, idx) => {
    if (v.status?.embeddable === false || v.status?.privacyStatus === "private") return;
    const rawTitle = v.snippet?.title || "";
    const channel = v.snippet?.channelTitle || "";
    if (!rawTitle) return;
    const parsed = parseArtistAndTitle(rawTitle, channel);
    const dur = parseIsoDurationSec(v.contentDetails?.duration);
    const views = v.statistics?.viewCount ? Number(v.statistics.viewCount) : null;
    const likes = v.statistics?.likeCount ? Number(v.statistics.likeCount) : null;
    const thumb = v.snippet?.thumbnails?.maxres?.url || v.snippet?.thumbnails?.high?.url || v.snippet?.thumbnails?.medium?.url || null;
    const lang = inferLanguageFromTrack({
      title: rawTitle,
      artist: parsed.artist,
      channel,
      languageHint: regionCode === "US" ? "english" : undefined,
    });
    const isVerifiedChannel = isOfficialYouTubeChannel(channel, `${rawTitle} ${parsed.artist}`);

    candidates.push({
      source_id: desc.id,
      source_label: `YouTube Trending ${regionCode}`,
      source_kind: "youtube",
      signal_type: "direct_trend",
      reliability_weight: isVerifiedChannel ? desc.reliability_weight : desc.reliability_weight * 0.72,
      region: regionCode,
      language_hint: lang,
      title: parsed.title,
      artist: parsed.artist,
      external_id: v.id,
      external_url: `https://www.youtube.com/watch?v=${v.id}`,
      youtube_id: v.id,
      official_channel: channel,
      artwork_url: thumb,
      release_date: v.snippet?.publishedAt ? v.snippet.publishedAt.slice(0, 10) : null,
      duration_sec: dur > 0 ? dur : null,
      chart_rank: idx + 1,
      raw_views: Number.isFinite(views) ? views : null,
      raw_likes: Number.isFinite(likes) ? likes : null,
      observed_at: nowIso,
    });
  });

  return { source_id: desc.id, status: "ok", candidates, duration_ms: Date.now() - t0 };
}

// -----------------------------------------------------------------------------
// 3. Official Apple Marketing Tools Most Played RSS (Zero Key, Live!)
// -----------------------------------------------------------------------------
async function fetchAppleMusicRss(
  desc: StaticSourceDescriptor,
  storefront: "in" | "us",
): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const url = `https://rss.marketingtools.apple.com/api/v2/${storefront}/music/most-played/25/songs.json`;
  const res = await fetchJsonWithRetry<{
    feed?: {
      results?: {
        id?: string;
        name?: string;
        artistName?: string;
        releaseDate?: string;
        artworkUrl100?: string;
        url?: string;
        genres?: { name?: string }[];
        contentAdvisoryRating?: string;
      }[];
    };
  }>(url, { retries: 2 });

  if (!res.ok) {
    return {
      source_id: desc.id,
      status: "error",
      candidates: [],
      error: res.error || `Apple RSS ${storefront} failed`,
      duration_ms: Date.now() - t0,
    };
  }

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  (res.data?.feed?.results ?? []).forEach((item, idx) => {
    if (!item.name || !item.artistName) return;
    const genreHint = (item.genres ?? []).map((g) => g.name).filter(Boolean).join(", ");
    const lang = inferLanguageFromTrack({
      title: item.name,
      artist: item.artistName,
      genreHint,
      languageHint: storefront === "us" ? "english" : undefined,
    });
    candidates.push({
      source_id: desc.id,
      source_label: `Apple Music ${storefront.toUpperCase()}`,
      source_kind: "apple_music",
      signal_type: "indirect_chart",
      reliability_weight: desc.reliability_weight,
      region: storefront.toUpperCase(),
      language_hint: lang,
      title: item.name,
      artist: item.artistName,
      external_id: item.id ?? null,
      external_url: item.url ?? null,
      artwork_url: item.artworkUrl100 ? item.artworkUrl100.replace(/\d+x\d+bb/, "600x600bb") : null,
      release_date: item.releaseDate ?? null,
      chart_rank: idx + 1,
      genre_hint: genreHint || null,
      explicit: item.contentAdvisoryRating === "Explicit",
      observed_at: nowIso,
    });
  });

  return { source_id: desc.id, status: "ok", candidates, duration_ms: Date.now() - t0 };
}

// -----------------------------------------------------------------------------
// 4. Official Apple Music Catalog API (ES256 JWT Developer Token)
// -----------------------------------------------------------------------------
function createAppleDeveloperJwt(): string | null {
  const teamId = process.env.APPLE_TEAM_ID?.trim();
  const keyId = process.env.APPLE_KEY_ID?.trim();
  const rawKey = process.env.APPLE_PRIVATE_KEY?.trim();
  if (!teamId || !keyId || !rawKey) return null;
  try {
    const privateKey = rawKey.replace(/\\n/g, "\n");
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 3600;
    const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: keyId })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ iss: teamId, iat, exp })).toString("base64url");
    const unsigned = `${header}.${payload}`;
    const sig = createSign("SHA256")
      .update(unsigned)
      .sign({ key: privateKey, dsaEncoding: "ieee-p1363" })
      .toString("base64url");
    return `${unsigned}.${sig}`;
  } catch {
    return null;
  }
}

async function fetchAppleMusicCatalogApi(desc: StaticSourceDescriptor): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const jwt = createAppleDeveloperJwt();
  if (!jwt) {
    return { source_id: desc.id, status: "not_configured", candidates: [], duration_ms: Date.now() - t0 };
  }

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  for (const storefront of ["in", "us"] as const) {
    const url = `https://api.music.apple.com/v1/catalog/${storefront}/charts?types=songs&limit=25`;
    const res = await fetchJsonWithRetry<{
      results?: {
        songs?: {
          data?: {
            id?: string;
            attributes?: {
              name?: string;
              artistName?: string;
              albumName?: string;
              releaseDate?: string;
              durationInMillis?: number;
              isrc?: string;
              url?: string;
              genreNames?: string[];
              contentRating?: string;
              artwork?: { url?: string };
              previews?: { url?: string }[];
            };
          }[];
        }[];
      };
    }>(url, { headers: { Authorization: `Bearer ${jwt}` }, retries: 1 });

    if (!res.ok) {
      if (candidates.length === 0) {
        return {
          source_id: desc.id,
          status: "error",
          candidates: [],
          error: res.error || "Apple Music Catalog API failed",
          duration_ms: Date.now() - t0,
        };
      }
      continue;
    }

    const chartData = res.data?.results?.songs?.[0]?.data ?? [];
    chartData.forEach((item, idx) => {
      const attr = item.attributes;
      if (!attr?.name || !attr.artistName) return;
      const genreHint = (attr.genreNames ?? []).join(", ");
      const art = attr.artwork?.url?.replace("{w}", "600").replace("{h}", "600") ?? null;
      candidates.push({
        source_id: desc.id,
        source_label: `Apple Music API ${storefront.toUpperCase()}`,
        source_kind: "apple_music",
        signal_type: "direct_trend",
        reliability_weight: desc.reliability_weight,
        region: storefront.toUpperCase(),
        language_hint: inferLanguageFromTrack({
          title: attr.name,
          artist: attr.artistName,
          genreHint,
          languageHint: storefront === "us" ? "english" : undefined,
        }),
        title: attr.name,
        artist: attr.artistName,
        external_id: item.id ?? null,
        external_url: attr.url ?? null,
        artwork_url: art,
        preview_url: attr.previews?.[0]?.url ?? null,
        isrc: attr.isrc ?? null,
        album: attr.albumName ?? null,
        release_date: attr.releaseDate ?? null,
        duration_sec: attr.durationInMillis ? Math.round(attr.durationInMillis / 1000) : null,
        chart_rank: idx + 1,
        genre_hint: genreHint || null,
        explicit: attr.contentRating === "explicit",
        observed_at: nowIso,
      });
    });
  }

  return { source_id: desc.id, status: "ok", candidates, duration_ms: Date.now() - t0 };
}

// -----------------------------------------------------------------------------
// 5. Official Spotify Web API (handles 2026 Personal/Business restrictions safely)
// -----------------------------------------------------------------------------
let spotifyTokenCache: { token: string; expiresAt: number } | null = null;

export async function getSpotifyClientToken(): Promise<string | null> {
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
      signal: AbortSignal.timeout(5500),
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

async function fetchSpotifyTrendingSource(desc: StaticSourceDescriptor): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const token = await getSpotifyClientToken();
  if (!token) {
    return { source_id: desc.id, status: "not_configured", candidates: [], duration_ms: Date.now() - t0 };
  }

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  const queries = [
    { q: "year:2026 tag:new", market: "IN", lang: null as string | null },
    { q: "hindi year:2026", market: "IN", lang: "hindi" },
    { q: "assamese year:2025-2026", market: "IN", lang: "assamese" },
    { q: "bengali year:2025-2026", market: "IN", lang: "bengali" },
  ];

  let anyOk = false;
  let lastErr: string | null = null;
  for (const spec of queries) {
    const url = `https://api.spotify.com/v1/search?q=${encodeURIComponent(spec.q)}&type=track&market=${spec.market}&limit=10`;
    const res = await fetchJsonWithRetry<{
      tracks?: {
        items?: {
          id?: string;
          name?: string;
          popularity?: number;
          duration_ms?: number;
          explicit?: boolean;
          preview_url?: string | null;
          external_ids?: { isrc?: string };
          external_urls?: { spotify?: string };
          artists?: { name?: string }[];
          album?: { name?: string; release_date?: string; images?: { url?: string }[] };
        }[];
      };
    }>(url, { headers: { Authorization: `Bearer ${token}` }, retries: 1 });

    if (!res.ok) {
      lastErr = res.error || "Spotify API restricted";
      if (res.status === 429) break;
      continue;
    }
    anyOk = true;
    const sorted = [...(res.data?.tracks?.items ?? [])].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    sorted.forEach((t, idx) => {
      if (!t.name || !t.artists?.length) return;
      const artist = t.artists.map((a) => a.name).filter(Boolean).join(", ");
      candidates.push({
        source_id: desc.id,
        source_label: "Spotify",
        source_kind: "spotify",
        signal_type: "indirect_chart",
        reliability_weight: desc.reliability_weight,
        region: "IN",
        language_hint: spec.lang ?? inferLanguageFromTrack({ title: t.name, artist }),
        title: t.name,
        artist,
        external_id: t.id ?? null,
        external_url: t.external_urls?.spotify ?? null,
        artwork_url: t.album?.images?.[0]?.url ?? null,
        preview_url: t.preview_url ?? null,
        isrc: t.external_ids?.isrc ?? null,
        album: t.album?.name ?? null,
        release_date: t.album?.release_date ?? null,
        duration_sec: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
        chart_rank: idx + 1,
        raw_popularity: typeof t.popularity === "number" ? t.popularity : null,
        explicit: Boolean(t.explicit),
        observed_at: nowIso,
      });
    });
  }

  return {
    source_id: desc.id,
    status: anyOk ? "ok" : "error",
    candidates,
    error: anyOk ? null : lastErr,
    duration_ms: Date.now() - t0,
  };
}

// -----------------------------------------------------------------------------
// 6. Regional India Fresh Releases (Public iTunes Search API — Assam/Bengal/Hindi)
// -----------------------------------------------------------------------------
async function fetchRegionalItunesIndia(desc: StaticSourceDescriptor): Promise<SourceFetchResult> {
  const t0 = Date.now();
  const nowIso = new Date().toISOString();
  const specs = [
    { term: "assamese song 2026", lang: "assamese" },
    { term: "bengali song 2026", lang: "bengali" },
    { term: "new hindi song 2026", lang: "hindi" },
  ];

  const candidates: RawTrendCandidate[] = [];
  let anyOk = false;
  let lastErr: string | null = null;
  for (const spec of specs) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(spec.term)}&entity=song&country=IN&limit=8`;
    const res = await fetchJsonWithRetry<{
      results?: {
        trackId?: number;
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        artworkUrl100?: string;
        trackViewUrl?: string;
        previewUrl?: string;
        releaseDate?: string;
        trackTimeMillis?: number;
        primaryGenreName?: string;
      }[];
    }>(url, { retries: 1 });
    if (!res.ok) {
      lastErr = res.error || "iTunes regional search failed";
      continue;
    }
    anyOk = true;
    // Prefer recent releases strictly (sort newest first)
    const items = [...(res.data?.results ?? [])].sort((a, b) =>
      String(b.releaseDate || "").localeCompare(String(a.releaseDate || "")),
    );
    items.forEach((it, idx) => {
      if (!it.trackName || !it.artistName) return;
      if (classifyTrackVersion(it.trackName, it.artistName) === "mashup") return;
      candidates.push({
        source_id: desc.id,
        source_label: `Regional ${spec.lang[0].toUpperCase() + spec.lang.slice(1)}`,
        source_kind: "regional",
        signal_type: "indirect_chart",
        reliability_weight: desc.reliability_weight,
        region: spec.lang === "assamese" ? "NE" : "IN",
        language_hint: inferLanguageFromTrack({
          title: it.trackName,
          artist: it.artistName,
          genreHint: it.primaryGenreName,
          languageHint: spec.lang,
        }),
        title: it.trackName,
        artist: it.artistName,
        external_id: it.trackId ? String(it.trackId) : null,
        external_url: it.trackViewUrl ?? null,
        artwork_url: it.artworkUrl100 ? it.artworkUrl100.replace("100x100bb", "600x600bb") : null,
        preview_url: it.previewUrl ?? null,
        album: it.collectionName ?? null,
        release_date: it.releaseDate ? it.releaseDate.slice(0, 10) : null,
        duration_sec: it.trackTimeMillis ? Math.round(it.trackTimeMillis / 1000) : null,
        chart_rank: idx + 1,
        genre_hint: it.primaryGenreName ?? null,
        observed_at: nowIso,
      });
    });
  }

  return {
    source_id: desc.id,
    status: anyOk ? "ok" : "error",
    candidates,
    error: anyOk ? null : lastErr,
    duration_ms: Date.now() - t0,
  };
}

// -----------------------------------------------------------------------------
// Adapter dispatcher
// -----------------------------------------------------------------------------
export async function fetchSourceCandidates(
  sourceId: string,
  opts?: { targetMoods?: string[] },
): Promise<SourceFetchResult> {
  const desc = SOURCE_CATALOG.find((s) => s.id === sourceId);
  if (!desc) {
    return { source_id: sourceId, status: "error", candidates: [], error: "Unknown source", duration_ms: 0 };
  }
  switch (desc.id) {
    case "instagram_reels_graph":
      return fetchInstagramReelsAudio(desc);
    case "youtube_trending_in":
      return fetchYouTubeMostPopular(desc, "IN");
    case "youtube_trending_us":
      return fetchYouTubeMostPopular(desc, "US");
    case "mood_occasion_youtube": {
      const t0 = Date.now();
      if (!process.env.YOUTUBE_API_KEY?.trim()) {
        return { source_id: desc.id, status: "not_configured", candidates: [], duration_ms: 0 };
      }
      const res = await fetchMoodOccasionCandidates({ targetMoods: opts?.targetMoods });
      return {
        source_id: desc.id,
        status: res.ok ? "ok" : "error",
        candidates: res.candidates,
        error: res.error ?? null,
        duration_ms: Date.now() - t0,
      };
    }
    case "apple_rss_in":
      return fetchAppleMusicRss(desc, "in");
    case "apple_rss_global":
      return fetchAppleMusicRss(desc, "us");
    case "apple_music_api":
      return fetchAppleMusicCatalogApi(desc);
    case "spotify_api":
      return fetchSpotifyTrendingSource(desc);
    case "regional_itunes_in":
      return fetchRegionalItunesIndia(desc);
    case "deezer_metadata":
      // Metadata-only enrichment source; invoked by matcher rather than chart polling
      return { source_id: desc.id, status: "ok", candidates: [], duration_ms: 0 };
    default:
      return { source_id: desc.id, status: "error", candidates: [], error: "Unhandled adapter", duration_ms: 0 };
  }
}
