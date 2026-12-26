import { deterministicHeat } from "@/lib/domain/catalog-meta";
import {
  isOfficialYouTubeChannel,
  isUnofficialTrackVersion,
} from "@/lib/domain/track-filter";
import { getDb } from "@/lib/db/repository";
import { searchYouTubeLive, verifyYouTubeVideo } from "@/lib/music/search-provider";
import type { StoredTrackMetadata } from "@/lib/music/audio-profile";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

const PROFILES_KEY = "track_audio_profiles";
const SYNC_STATE_KEY = "trending_sync_state";
const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // Auto-sync at most once every 6 hours

// Official Hindi-first YouTube label queries (Spotify + Verified Official YouTube ONLY)
const OFFICIAL_YT_DISCOVERY_QUERIES = [
  { q: "latest hindi songs T-Series official", lang: "hindi", source: "T-Series" },
  { q: "new hindi songs YRF official", lang: "hindi", source: "YRF" },
  { q: "latest hindi songs Sony Music India official", lang: "hindi", source: "Sony Music India" },
  { q: "new hindi songs Zee Music Company official", lang: "hindi", source: "Zee Music Company" },
  { q: "hindi hits Tips Official Saregama Music", lang: "hindi", source: "Tips / Saregama" },
  { q: "latest punjabi songs T-Series Apna Punjab official", lang: "punjabi", source: "T-Series Apna Punjab" },
];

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
  featureSource: "spotify" | "youtube";
  chartRank: number;
  popularity: number; // 0..100
  durationSec?: number | null;
  artworkUrl?: string | null;
  previewUrl?: string | null;
  youtubeId?: string | null;
  officialChannel?: string | null;
  languageHint?: string;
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

function inferLanguage(text: string, hint = ""): string {
  if (hint) return hint;
  const t = text.toLowerCase();
  if (/punjabi|aujla|diljit|sidhu|ap dhillon|shubh|jatt|dosanjh|bhangra/.test(t)) return "punjabi";
  if (/tamil|anirudh|kuthu|kollywood/.test(t)) return "tamil";
  if (/telugu|tollywood|thaman|dsp/.test(t)) return "telugu";
  if (/haryanvi|dhanda|renuka|sapna/.test(t)) return "haryanvi";
  if (/assamese|zubeen|papon|shankuraj|neel akash/.test(t)) return "assamese";
  if (/bollywood|hindi|indian|desi|arijit|pritam|shreya|badshah|honey singh|t-series|yrf|zee music|sony music india|saregama|tips/.test(t)) {
    return "hindi";
  }
  return "english";
}

function inferSubtypeAndEnergy(
  title: string,
  lang: string,
): { subtype: string; energy: number; style: string } {
  const hay = title.toLowerCase();
  if (/hip-hop|rap|trap|drill/.test(hay)) {
    return { subtype: "hiphop", energy: 8, style: "hiphop" };
  }
  if (/electronic|dance|edm|club|party|naach|banger/.test(hay)) {
    return { subtype: lang === "hindi" ? "dance" : "party", energy: 8, style: "dance" };
  }
  if (/acoustic|unplugged|chill|lofi|sufi|raat|khamoshi|yaad/.test(hay)) {
    return { subtype: "chill", energy: 4, style: "chill" };
  }
  if (/ishq|pyaar|dil|love|mohabbat|tere|tum|sanam|romantic/.test(hay)) {
    return { subtype: "romantic", energy: 5, style: "romantic" };
  }
  return {
    subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop",
    energy: 7,
    style: "pop",
  };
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
        "User-Agent": "VYBE-OfficialDiscoverSync/2.0",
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

  // Prioritize Hindi India + Global Spotify tracks
  const queries = [
    { q: "genre:bollywood year:2025-2026", market: "IN", label: "Spotify Hindi", lang: "hindi" },
    { q: "hindi hits year:2025-2026", market: "IN", label: "Spotify IN", lang: "hindi" },
    { q: "year:2025-2026 tag:new", market: "IN", label: "Spotify Viral IN", lang: "" },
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
        languageHint: spec.lang || undefined,
        releaseDate: t.album?.release_date ?? null,
        explicit: Boolean(t.explicit),
      };
      out.push(track);
      if (t.id) trackIdsForFeatures.push({ id: t.id, track });
    });
  }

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

async function fetchYouTubeOfficialLabelTrending(): Promise<RawTrendingTrack[]> {
  const out: RawTrendingTrack[] = [];
  for (const spec of OFFICIAL_YT_DISCOVERY_QUERIES) {
    const hits = await searchYouTubeLive(spec.q, 6, { officialOnly: true });
    hits.forEach((h, idx) => {
      const ytId = h.youtube_ids?.[0];
      if (!ytId) return;
      const channel = h.platform_label || spec.source;
      if (!isOfficialYouTubeChannel(channel, `${h.title} ${h.artist}`)) return;
      out.push({
        title: h.title,
        artist: h.artist,
        sourceLabel: channel,
        featureSource: "youtube",
        chartRank: idx + 1,
        popularity: Math.max(58, 95 - idx * 5),
        durationSec: h.duration_sec,
        artworkUrl: h.artwork_url,
        youtubeId: ytId,
        officialChannel: channel,
        languageHint: spec.lang,
      });
    });
  }
  return out;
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
    // Strictly Spotify API + Verified Official YouTube Label Channels (T-Series, YRF, Sony, Zee, Tips, Saregama)
    const [spotifyTracks, ytOfficialTracks] = await Promise.all([
      spotifyConfigured ? fetchSpotifyTrending() : Promise.resolve([]),
      fetchYouTubeOfficialLabelTrending(),
    ]);

    if (spotifyTracks.length) sourcesUsed.add("Spotify");
    if (ytOfficialTracks.length) sourcesUsed.add("YouTube Official Labels");

    const mergedMap = new Map<string, RawTrendingTrack>();
    for (const raw of [...spotifyTracks, ...ytOfficialTracks]) {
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
          youtubeId: existing.youtubeId ?? raw.youtubeId,
          officialChannel: existing.officialChannel ?? raw.officialChannel,
          bpm: existing.bpm ?? raw.bpm,
          energy: existing.energy ?? raw.energy,
          danceability: existing.danceability ?? raw.danceability,
          valence: existing.valence ?? raw.valence,
          languageHint: existing.languageHint || raw.languageHint,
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
          official_channel: cand.officialChannel ?? profiles[matched.song_id]?.official_channel ?? null,
          official_verified: profiles[matched.song_id]?.official_verified ?? Boolean(cand.officialChannel),
          release_date: cand.releaseDate ?? profiles[matched.song_id]?.release_date ?? null,
          explicit: cand.explicit ?? null,
          feature_source: cand.featureSource,
          updated_at: nowIso,
        };
        updatedCount += 1;
        continue;
      }

      if (importedCount >= maxNewImports) continue;

      let verifiedYtId = cand.youtubeId ?? null;
      let verifiedChannel = cand.officialChannel ?? null;
      let verifiedDur = cand.durationSec ?? 210;
      let verifiedThumb = cand.artworkUrl ?? null;

      if (!verifiedYtId) {
        const ytMatches = await searchYouTubeLive(
          `${cand.title} ${cand.artist.split(/,|&/)[0]}`,
          4,
          { officialOnly: true },
        );
        const bestYt = ytMatches.find(
          (m) =>
            m.youtube_ids?.length &&
            m.duration_sec >= 60 &&
            !isUnofficialTrackVersion(m.title, m.artist) &&
            isOfficialYouTubeChannel(m.platform_label ?? "", `${m.title} ${cand.artist}`),
        );
        if (!bestYt?.youtube_ids[0]) {
          skippedUnofficial += 1;
          continue;
        }
        verifiedYtId = bestYt.youtube_ids[0];
        verifiedChannel = bestYt.platform_label ?? null;
        verifiedDur = Math.max(60, cand.durationSec ?? bestYt.duration_sec ?? 210);
        verifiedThumb = cand.artworkUrl ?? bestYt.artwork_url ?? null;
      }

      // Final oEmbed authenticity check to guarantee the YouTube upload is really from an official channel
      const oe = await verifyYouTubeVideo(verifiedYtId);
      if (
        !oe.ok ||
        !oe.author_name ||
        isUnofficialTrackVersion(oe.title ?? cand.title, oe.author_name) ||
        !isOfficialYouTubeChannel(oe.author_name, `${cand.title} ${cand.artist}`)
      ) {
        skippedUnofficial += 1;
        continue;
      }
      verifiedChannel = oe.author_name;

      const lang = inferLanguage(`${cand.title} ${cand.artist} ${verifiedChannel}`, cand.languageHint);
      const meta = inferSubtypeAndEnergy(cand.title, lang);
      const energyVal =
        cand.energy !== undefined && cand.energy !== null
          ? Math.max(1, Math.min(10, Math.round(cand.energy * 10)))
          : meta.energy;
      const songId = `${slugify(`${cand.title}-${cand.artist.split(/,|&/)[0]}`)}-${verifiedYtId.slice(0, 6)}`.slice(0, 64);
      const fame = cand.chartRank <= 3 ? 5 : cand.chartRank <= 8 ? 4 : 3;

      try {
        const saved = await db.upsertSong({
          song_id: songId,
          title: cand.title.trim().slice(0, 120),
          artist: cand.artist.trim().slice(0, 160),
          youtube_ids: [verifiedYtId],
          preview_url: cand.previewUrl ?? null,
          artwork_url: verifiedThumb ?? oe.thumbnail_url ?? `https://i.ytimg.com/vi/${verifiedYtId}/hqdefault.jpg`,
          duration_sec: Math.max(60, verifiedDur),
          entry_sec: 0,
          exit_sec: null,
          play_full: true,
          era: "post2020",
          language: lang,
          subtype: meta.subtype,
          energy: energyVal,
          tags: ["trending", "official-verified", cand.featureSource],
          style: meta.style,
          unsure: false,
          fame,
          heat: deterministicHeat(songId, energyVal),
          source: "official-sync",
          is_active: true,
        });

        profiles[saved.song_id] = {
          song_id: saved.song_id,
          bpm: cand.bpm ?? null,
          energy: cand.energy ?? null,
          danceability: cand.danceability ?? null,
          valence: cand.valence ?? null,
          popularity: cand.popularity,
          chart_rank: cand.chartRank,
          trending_source: verifiedChannel,
          official_channel: verifiedChannel,
          official_verified: true,
          release_date: cand.releaseDate ?? null,
          explicit: cand.explicit ?? null,
          feature_source: cand.featureSource,
          updated_at: nowIso,
        };
        existingByTitle.set(norm(saved.title), saved);
        importedCount += 1;
      } catch {
        // Ignore single-track upsert errors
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

export function triggerBackgroundTrendingSyncIfStale(): void {
  if (activeSyncPromise) return;
  void readTrendingSyncState()
    .then((state) => {
      const last = state.last_synced_at ? Date.parse(state.last_synced_at) : 0;
      if (!last || Date.now() - last >= SYNC_INTERVAL_MS) {
        void import("./trending/engine")
          .then((m) => m.runAutonomousTrendingSync({ tier: "light", triggeredBy: "auto-stale", force: false }))
          .catch(() => {});
      }
    })
    .catch(() => {});
}
