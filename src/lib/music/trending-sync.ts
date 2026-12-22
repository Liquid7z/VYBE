import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { isUnofficialTrackVersion } from "@/lib/domain/track-filter";
import { getDb } from "@/lib/db/repository";
import { searchYouTubeLive } from "@/lib/music/search-provider";
import type { StoredTrackMetadata } from "@/lib/music/audio-profile";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

const PROFILES_KEY = "track_audio_profiles";
const SYNC_STATE_KEY = "trending_sync_state";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // Auto-sync at most once every 6 hours

export interface TrendingSyncState {
  last_synced_at: string | null;
  sources: string[];
  fetched_count: number;
  imported_count: number;
  updated_count: number;
  skipped_short: number;
  skipped_unofficial: number;
  spotify_configured: boolean;
  last_error?: string | null;
}

interface RawTrendingTrack {
  title: string;
  artist: string;
  sourceLabel: string;
  featureSource: "spotify" | "deezer" | "apple";
  chartRank: number;
  popularity: number; // 0..100
  durationSec?: number | null;
  artworkUrl?: string | null;
  previewUrl?: string | null;
  genreHint?: string;
  releaseDate?: string | null;
  explicit?: boolean | null;
  bpm?: number | null;
  energy?: number | null;
  danceability?: number | null;
  valence?: number | null;
}

let memoryProfiles: Record<string, StoredTrackMetadata> = {};
let memorySyncState: TrendingSyncState = {
  last_synced_at: null,
  sources: [],
  fetched_count: 0,
  imported_count: 0,
  updated_count: 0,
  skipped_short: 0,
  skipped_unofficial: 0,
  spotify_configured: false,
  last_error: null,
};
let activeSyncPromise: Promise<TrendingSyncState> | null = null;
let spotifyTokenCache: { token: string; expiresAt: number } | null = null;

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function inferLanguage(text: string, genreHint = ""): string {
  const t = `${text} ${genreHint}`.toLowerCase();
  if (/punjabi|aujla|diljit|sidhu|ap dhillon|shubh|jatt|moosewala|dosanjh|bhangra/.test(t)) return "punjabi";
  if (/tamil|anirudh|kuthu|kollywood|rahman/.test(t)) return "tamil";
  if (/telugu|tollywood|thaman|dsp/.test(t)) return "telugu";
  if (/marathi|lavani|ajay-atul/.test(t)) return "marathi";
  if (/haryanvi|dhanda|renuka|sapna/.test(t)) return "haryanvi";
  if (/bhojpuri|khesari|pawan singh/.test(t)) return "bhojpuri";
  if (/gujarati|garba|dandiya/.test(t)) return "gujarati";
  if (/bengali|bangla/.test(t)) return "bengali";
  if (/kannada|sandalwood/.test(t)) return "kannada";
  if (/malayalam|mollywood/.test(t)) return "malayalam";
  if (/bollywood|hindi|indian|desi|arijit|pritam|shreya|badshah|honey singh|t-series|vishal|sachin/.test(t)) {
    return "hindi";
  }
  return "english";
}

function inferSubtypeAndEnergy(
  genreHint: string,
  title: string,
  lang: string,
): { subtype: string; energy: number; style: string } {
  const hay = `${genreHint} ${title}`.toLowerCase();
  if (/hip-hop|rap|trap|drill/.test(hay)) {
    return { subtype: lang === "hindi" || lang === "punjabi" || lang === "haryanvi" ? "rap" : "hiphop", energy: 8, style: "hiphop" };
  }
  if (/electronic|dance|edm|house|techno|club/.test(hay)) {
    return { subtype: "edm", energy: 9, style: "edm" };
  }
  if (/r&b|soul|acoustic|folk|singer\/songwriter|ballad|ambient|lo-fi|lofi/.test(hay)) {
    return { subtype: "chill", energy: 4, style: "chill" };
  }
  if (/romance|love|sufi/.test(hay)) {
    return { subtype: "romantic", energy: 5, style: "romantic" };
  }
  if (/soundtrack|filmi|bollywood/.test(hay)) {
    return { subtype: lang === "hindi" ? "dance" : "party", energy: 7, style: "pop" };
  }
  return { subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop", energy: 7, style: "pop" };
}

async function fetchJsonSafe<T>(
  url: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number },
): Promise<{ data: T | null; retryAfterMs?: number; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 5500);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "VYBE-DiscoverSync/1.0",
        ...(opts?.headers ?? {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (res.status === 429) {
      const ra = Number(res.headers.get("retry-after") || "2");
      return { data: null, retryAfterMs: Math.min(10000, ra * 1000), status: 429 };
    }
    if (!res.ok) return { data: null, status: res.status };
    return { data: (await res.json()) as T, status: res.status };
  } catch {
    return { data: null, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export function isSpotifyApiConfigured(): boolean {
  return Boolean(process.env.SPOTIFY_CLIENT_ID?.trim() && process.env.SPOTIFY_CLIENT_SECRET?.trim());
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

async function fetchSpotifyTrending(): Promise<RawTrendingTrack[]> {
  const token = await getSpotifyToken();
  if (!token) return [];
  const authHeader = { Authorization: `Bearer ${token}` };
  const out: RawTrendingTrack[] = [];

  // Search fresh viral/top tracks across India & Global markets respecting rate limits
  const queries = [
    { q: "year:2025-2026 tag:new", market: "IN", label: "Spotify IN" },
    { q: "year:2025-2026 tag:new", market: "US", label: "Spotify Global" },
  ];

  const trackIdsForFeatures: { id: string; track: RawTrendingTrack }[] = [];

  for (const spec of queries) {
    const res = await fetchJsonSafe<{
      tracks?: {
        items?: {
          id?: string;
          name?: string;
          popularity?: number;
          duration_ms?: number;
          explicit?: boolean;
          preview_url?: string | null;
          artists?: { name?: string }[];
          album?: { release_date?: string; images?: { url?: string }[] };
        }[];
      };
    }>(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(spec.q)}&type=track&market=${spec.market}&limit=15`,
      { headers: authHeader },
    );
    if (res.status === 429) break;
    const items = [...(res.data?.tracks?.items ?? [])].sort(
      (a, b) => (b.popularity ?? 0) - (a.popularity ?? 0),
    );
    items.forEach((t, idx) => {
      if (!t.name || !t.artists?.length) return;
      const track: RawTrendingTrack = {
        title: t.name,
        artist: t.artists.map((a) => a.name).filter(Boolean).join(", "),
        sourceLabel: spec.label,
        featureSource: "spotify",
        chartRank: idx + 1,
        popularity: Math.max(10, Math.min(100, t.popularity ?? 60)),
        durationSec: t.duration_ms ? Math.round(t.duration_ms / 1000) : null,
        artworkUrl: t.album?.images?.[0]?.url ?? null,
        previewUrl: t.preview_url ?? null,
        releaseDate: t.album?.release_date ?? null,
        explicit: Boolean(t.explicit),
      };
      out.push(track);
      if (t.id) trackIdsForFeatures.push({ id: t.id, track });
    });
  }

  // Enrich with Spotify audio-features if the app's Spotify tier permits it
  if (trackIdsForFeatures.length > 0) {
    const ids = trackIdsForFeatures.slice(0, 30).map((x) => x.id).join(",");
    const afRes = await fetchJsonSafe<{
      audio_features?: (
        | {
            id?: string;
            tempo?: number;
            energy?: number;
            danceability?: number;
            valence?: number;
          }
        | null
      )[];
    }>(`https://api.spotify.com/v1/audio-features?ids=${encodeURIComponent(ids)}`, {
      headers: authHeader,
    });
    const byId = new Map<string, { tempo?: number; energy?: number; danceability?: number; valence?: number }>();
    for (const f of afRes.data?.audio_features ?? []) {
      if (f?.id) byId.set(f.id, f);
    }
    for (const entry of trackIdsForFeatures) {
      const f = byId.get(entry.id);
      if (!f) continue;
      entry.track.bpm = f.tempo && f.tempo > 50 ? Math.round(f.tempo) : null;
      entry.track.energy = typeof f.energy === "number" ? f.energy : null;
      entry.track.danceability = typeof f.danceability === "number" ? f.danceability : null;
      entry.track.valence = typeof f.valence === "number" ? f.valence : null;
    }
  }

  return out;
}

async function fetchAppleCharts(): Promise<RawTrendingTrack[]> {
  const feeds = [
    { url: "https://rss.applemarketingtools.com/api/v2/in/music/most-played/20/songs.json", label: "Apple IN" },
    { url: "https://rss.applemarketingtools.com/api/v2/us/music/most-played/15/songs.json", label: "Apple Global" },
    { url: "https://rss.applemarketingtools.com/api/v2/gb/music/most-played/12/songs.json", label: "Apple UK" },
  ];

  const responses = await Promise.all(
    feeds.map((f) =>
      fetchJsonSafe<{
        feed?: {
          results?: {
            name?: string;
            artistName?: string;
            artworkUrl100?: string;
            releaseDate?: string;
            contentAdvisoryRating?: string;
            genres?: { name?: string }[];
          }[];
        };
      }>(f.url),
    ),
  );

  const out: RawTrendingTrack[] = [];
  responses.forEach((res, feedIdx) => {
    const label = feeds[feedIdx].label;
    const list = res.data?.feed?.results ?? [];
    list.forEach((r, idx) => {
      if (!r.name || !r.artistName) return;
      const rank = idx + 1;
      const popularity = Math.max(45, Math.min(99, Math.round(100 - (rank - 1) * 2.4)));
      out.push({
        title: r.name,
        artist: r.artistName,
        sourceLabel: label,
        featureSource: "apple",
        chartRank: rank,
        popularity,
        artworkUrl: r.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null,
        genreHint: (r.genres ?? []).map((g) => g.name).filter(Boolean).join(" "),
        releaseDate: r.releaseDate ?? null,
        explicit: r.contentAdvisoryRating === "Explicit",
      });
    });
  });

  return out;
}

async function fetchDeezerGlobalTracks(): Promise<RawTrendingTrack[]> {
  // Use /chart/0/playlists which works even in regions where /chart/0/tracks returns []
  const plRes = await fetchJsonSafe<{
    data?: { id?: number; title?: string }[];
  }>("https://api.deezer.com/chart/0/playlists?limit=2");
  const plId = plRes.data?.data?.[0]?.id;
  if (!plId) return [];

  const tracksRes = await fetchJsonSafe<{
    data?: {
      id?: number;
      title?: string;
      duration?: number;
      rank?: number;
      explicit_lyrics?: boolean;
      preview?: string;
      artist?: { name?: string };
      album?: { cover_big?: string; cover_medium?: string };
    }[];
  }>(`https://api.deezer.com/playlist/${plId}/tracks?limit=15`);

  const out: RawTrendingTrack[] = [];
  const list = tracksRes.data?.data ?? [];
  for (let i = 0; i < Math.min(list.length, 10); i++) {
    const t = list[i];
    if (!t.title || !t.artist?.name) continue;
    let bpm: number | null = null;
    let releaseDate: string | null = null;
    if (t.id) {
      const detail = await fetchJsonSafe<{ bpm?: number; release_date?: string }>(
        `https://api.deezer.com/track/${t.id}`,
        { timeoutMs: 2800 },
      );
      if (detail.data?.bpm && detail.data.bpm > 50) bpm = Math.round(detail.data.bpm);
      releaseDate = detail.data?.release_date ?? null;
    }
    const normPop = t.rank ? Math.min(99, Math.max(40, Math.round(Math.log10(Math.max(1000, t.rank)) * 16.5))) : 75;
    out.push({
      title: t.title,
      artist: t.artist.name,
      sourceLabel: "Deezer Chart",
      featureSource: "deezer",
      chartRank: i + 1,
      popularity: normPop,
      durationSec: t.duration ?? null,
      artworkUrl: t.album?.cover_big ?? t.album?.cover_medium ?? null,
      previewUrl: t.preview ?? null,
      releaseDate,
      explicit: Boolean(t.explicit_lyrics),
      bpm,
    });
  }
  return out;
}

async function enrichWithItunes(track: RawTrendingTrack): Promise<RawTrendingTrack> {
  if (track.durationSec && track.durationSec > 0 && track.artworkUrl && track.previewUrl) {
    return track;
  }
  const q = `${track.title} ${track.artist}`;
  const res = await fetchJsonSafe<{
    results?: {
      trackName?: string;
      artistName?: string;
      trackTimeMillis?: number;
      previewUrl?: string;
      artworkUrl100?: string;
      primaryGenreName?: string;
      releaseDate?: string;
    }[];
  }>(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=2`, {
    timeoutMs: 3200,
  });
  const hit = res.data?.results?.[0];
  if (!hit) return track;
  return {
    ...track,
    durationSec: track.durationSec ?? (hit.trackTimeMillis ? Math.round(hit.trackTimeMillis / 1000) : null),
    previewUrl: track.previewUrl ?? hit.previewUrl ?? null,
    artworkUrl:
      track.artworkUrl ??
      (hit.artworkUrl100 ? hit.artworkUrl100.replace("100x100bb", "600x600bb") : null),
    genreHint: track.genreHint || hit.primaryGenreName || "",
    releaseDate: track.releaseDate ?? hit.releaseDate ?? null,
  };
}

export async function readTrackAudioProfiles(): Promise<Record<string, StoredTrackMetadata>> {
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data, error } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", PROFILES_KEY)
        .maybeSingle();
      if (!error && data?.value && typeof data.value === "object") {
        memoryProfiles = data.value as Record<string, StoredTrackMetadata>;
        return memoryProfiles;
      }
    }
  }
  return memoryProfiles;
}

async function writeTrackAudioProfiles(map: Record<string, StoredTrackMetadata>): Promise<void> {
  memoryProfiles = map;
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      await sb.from("app_settings").upsert(
        { key: PROFILES_KEY, value: map, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    }
  }
}

export async function readTrendingSyncState(): Promise<TrendingSyncState> {
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data, error } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", SYNC_STATE_KEY)
        .maybeSingle();
      if (!error && data?.value && typeof data.value === "object") {
        const val = data.value as TrendingSyncState;
        return { ...val, spotify_configured: isSpotifyApiConfigured() };
      }
    }
  }
  return { ...memorySyncState, spotify_configured: isSpotifyApiConfigured() };
}

async function writeTrendingSyncState(state: TrendingSyncState): Promise<void> {
  memorySyncState = state;
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      await sb.from("app_settings").upsert(
        { key: SYNC_STATE_KEY, value: state, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    }
  }
}

async function runTrendingSync(maxNewImports = 12): Promise<TrendingSyncState> {
  const spotifyConfigured = isSpotifyApiConfigured();
  const sourcesUsed = new Set<string>();
  let skippedShort = 0;
  let skippedUnofficial = 0;
  let importedCount = 0;
  let updatedCount = 0;

  try {
    const [spotifyTracks, appleTracks, deezerTracks] = await Promise.all([
      spotifyConfigured ? fetchSpotifyTrending() : Promise.resolve([]),
      fetchAppleCharts(),
      fetchDeezerGlobalTracks(),
    ]);

    if (spotifyTracks.length) sourcesUsed.add("Spotify");
    if (appleTracks.length) sourcesUsed.add("Apple Charts");
    if (deezerTracks.length) sourcesUsed.add("Deezer Charts");

    // Merge & deduplicate by normalized title+artist, keeping highest popularity & richest metadata
    const mergedMap = new Map<string, RawTrendingTrack>();
    for (const raw of [...spotifyTracks, ...appleTracks, ...deezerTracks]) {
      if (isUnofficialTrackVersion(raw.title, raw.artist)) {
        skippedUnofficial += 1;
        continue;
      }
      if (raw.durationSec !== undefined && raw.durationSec !== null && raw.durationSec < 60) {
        skippedShort += 1;
        continue;
      }
      const key = `${norm(raw.title)}::${norm(raw.artist.split(/,|&|\bfeat/i)[0] ?? raw.artist)}`;
      const existing = mergedMap.get(key);
      if (!existing) {
        mergedMap.set(key, raw);
      } else {
        mergedMap.set(key, {
          ...existing,
          popularity: Math.max(existing.popularity, raw.popularity),
          chartRank: Math.min(existing.chartRank, raw.chartRank),
          durationSec: existing.durationSec ?? raw.durationSec,
          artworkUrl: existing.artworkUrl ?? raw.artworkUrl,
          previewUrl: existing.previewUrl ?? raw.previewUrl,
          bpm: existing.bpm ?? raw.bpm,
          energy: existing.energy ?? raw.energy,
          danceability: existing.danceability ?? raw.danceability,
          valence: existing.valence ?? raw.valence,
          genreHint: existing.genreHint || raw.genreHint,
        });
      }
    }

    const candidates = [...mergedMap.values()].sort((a, b) => b.popularity - a.popularity);
    const db = await getDb();
    const existingSongs = await db.listSongs({ includeInactive: true });
    const profiles = { ...(await readTrackAudioProfiles()) };
    const existingByKey = new Map(
      existingSongs.map((s) => [`${norm(s.title)}::${norm(s.artist.split(/,|&|\bfeat/i)[0] ?? s.artist)}`, s]),
    );
    const existingByTitle = new Map(existingSongs.map((s) => [norm(s.title), s]));
    const nowIso = new Date().toISOString();

    for (const cand of candidates) {
      const key = `${norm(cand.title)}::${norm(cand.artist.split(/,|&|\bfeat/i)[0] ?? cand.artist)}`;
      const matched = existingByKey.get(key) ?? existingByTitle.get(norm(cand.title));

      if (matched) {
        // Update stored popularity/chart/audio metadata without altering admin hook cuts
        profiles[matched.song_id] = {
          ...(profiles[matched.song_id] ?? { song_id: matched.song_id }),
          song_id: matched.song_id,
          bpm: cand.bpm ?? profiles[matched.song_id]?.bpm ?? null,
          energy: cand.energy ?? profiles[matched.song_id]?.energy ?? null,
          danceability: cand.danceability ?? profiles[matched.song_id]?.danceability ?? null,
          valence: cand.valence ?? profiles[matched.song_id]?.valence ?? null,
          popularity: cand.popularity,
          chart_rank: cand.chartRank,
          trending_source: cand.sourceLabel,
          release_date: cand.releaseDate ?? profiles[matched.song_id]?.release_date ?? null,
          explicit: cand.explicit ?? null,
          feature_source: cand.featureSource,
          updated_at: nowIso,
        };
        updatedCount += 1;
        continue;
      }

      if (importedCount >= maxNewImports) continue;

      // Enrich missing duration/artwork/preview from iTunes, then resolve real playable YouTube ID
      const enriched = await enrichWithItunes(cand);
      if (enriched.durationSec && enriched.durationSec < 60) {
        skippedShort += 1;
        continue;
      }

      const ytMatches = await searchYouTubeLive(`${enriched.title} ${enriched.artist}`, 3);
      const bestYt = ytMatches.find(
        (m) => m.youtube_ids?.length && m.duration_sec >= 60 && !isUnofficialTrackVersion(m.title, m.artist),
      );
      if (!bestYt?.youtube_ids[0]) continue;

      const dur = Math.max(60, enriched.durationSec ?? bestYt.duration_sec ?? 210);
      const lang = inferLanguage(`${enriched.title} ${enriched.artist}`, enriched.genreHint);
      const meta = inferSubtypeAndEnergy(enriched.genreHint ?? "", enriched.title, lang);
      const energyVal =
        enriched.energy !== undefined && enriched.energy !== null
          ? Math.max(1, Math.min(10, Math.round(enriched.energy * 10)))
          : meta.energy;
      const songId = `${slugify(`${enriched.title}-${enriched.artist.split(/,|&/)[0]}`)}-${bestYt.youtube_ids[0].slice(0, 6)}`.slice(0, 64);
      const fame = enriched.chartRank <= 5 ? 5 : enriched.chartRank <= 12 ? 4 : 3;

      try {
        const saved = await db.upsertSong({
          song_id: songId,
          title: enriched.title.trim().slice(0, 120),
          artist: enriched.artist.trim().slice(0, 160),
          youtube_ids: [bestYt.youtube_ids[0]],
          preview_url: enriched.previewUrl ?? null,
          artwork_url: enriched.artworkUrl ?? bestYt.artwork_url ?? null,
          duration_sec: dur,
          entry_sec: 0,
          exit_sec: null,
          play_full: true,
          era: "post2020",
          language: lang,
          subtype: meta.subtype,
          energy: energyVal,
          tags: ["trending", "auto-sync", enriched.featureSource],
          style: meta.style,
          unsure: false,
          fame,
          heat: deterministicHeat(songId, energyVal),
          source: "trending-sync",
          is_active: true,
        });

        profiles[saved.song_id] = {
          song_id: saved.song_id,
          bpm: enriched.bpm ?? null,
          energy: enriched.energy ?? null,
          danceability: enriched.danceability ?? null,
          valence: enriched.valence ?? null,
          popularity: enriched.popularity,
          chart_rank: enriched.chartRank,
          trending_source: enriched.sourceLabel,
          release_date: enriched.releaseDate ?? null,
          explicit: enriched.explicit ?? null,
          feature_source: enriched.featureSource,
          updated_at: nowIso,
        };
        existingByTitle.set(norm(saved.title), saved);
        importedCount += 1;
      } catch {
        // Ignore single-track upsert errors so remaining sync completes cleanly
      }
    }

    await writeTrackAudioProfiles(profiles);

    const nextState: TrendingSyncState = {
      last_synced_at: nowIso,
      sources: [...sourcesUsed],
      fetched_count: candidates.length,
      imported_count: importedCount,
      updated_count: updatedCount,
      skipped_short: skippedShort,
      skipped_unofficial: skippedUnofficial,
      spotify_configured: spotifyConfigured,
      last_error: null,
    };
    await writeTrendingSyncState(nextState);
    return nextState;
  } catch (err) {
    const failedState: TrendingSyncState = {
      last_synced_at: new Date().toISOString(),
      sources: [...sourcesUsed],
      fetched_count: 0,
      imported_count: importedCount,
      updated_count: updatedCount,
      skipped_short: skippedShort,
      skipped_unofficial: skippedUnofficial,
      spotify_configured: spotifyConfigured,
      last_error: err instanceof Error ? err.message : "Trending sync error",
    };
    await writeTrendingSyncState(failedState);
    return failedState;
  }
}

export async function syncTrendingTracks(options?: {
  force?: boolean;
  maxNewImports?: number;
}): Promise<TrendingSyncState> {
  if (activeSyncPromise) return activeSyncPromise;
  if (!options?.force) {
    const current = await readTrendingSyncState();
    if (current.last_synced_at) {
      const age = Date.now() - Date.parse(current.last_synced_at);
      if (Number.isFinite(age) && age < SYNC_INTERVAL_MS) {
        return current;
      }
    }
  }
  activeSyncPromise = runTrendingSync(options?.maxNewImports ?? 12).finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

/**
 * Triggers trending sync in the background when the cooldown window has elapsed,
 * never blocking a listener's Discover request.
 */
export function triggerBackgroundTrendingSyncIfStale(): void {
  if (activeSyncPromise) return;
  void readTrendingSyncState()
    .then((state) => {
      const last = state.last_synced_at ? Date.parse(state.last_synced_at) : 0;
      if (!last || Date.now() - last >= SYNC_INTERVAL_MS) {
        void syncTrendingTracks({ force: false, maxNewImports: 10 });
      }
    })
    .catch(() => {});
}
