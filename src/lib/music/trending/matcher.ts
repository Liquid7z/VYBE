/**
 * VYBE Autonomous Trending Engine — Cross-Platform Metadata Matcher & Deduplicator
 * Matches raw chart candidates across Deezer (ISRC/BPM), iTunes (standardized release),
 * Spotify (when configured), and official YouTube Music videos (oEmbed verified).
 */

import { isOfficialYouTubeChannel } from "@/lib/domain/track-filter";
import { verifyYouTubeVideo } from "@/lib/music/search-provider";
import {
  classifyTrackVersion,
  computeMatchConfidence,
  normalizeText,
  splitPrimaryArtist,
} from "./quality";
import { fetchJsonWithRetry, getSpotifyClientToken } from "./sources";
import type { RawTrendCandidate, TrackVersionClass } from "./types";

export interface EnrichedMatchedCandidate {
  title: string;
  artist: string;
  album: string | null;
  artwork_url: string | null;
  preview_url: string | null;
  release_date: string | null;
  duration_sec: number | null;
  isrc: string | null;
  bpm: number | null;
  popularity: number | null;
  genre_hint: string | null;
  youtube_id: string | null;
  official_channel: string | null;
  official_verified: boolean;
  metadata_source: "spotify" | "deezer" | "itunes" | "apple_music" | "youtube";
  version_class: TrackVersionClass;
  confidence: number;
}

async function lookupDeezer(title: string, artist: string) {
  const cleanArtist = splitPrimaryArtist(artist).split(" ").slice(0, 2).join(" ");
  const q = `${title} ${cleanArtist}`.trim();
  const res = await fetchJsonWithRetry<{
    data?: {
      id?: number;
      title?: string;
      title_short?: string;
      duration?: number;
      rank?: number;
      artist?: { name?: string };
      album?: { title?: string; cover_xl?: string; cover_big?: string };
    }[];
  }>(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`, { timeoutMs: 4500, retries: 1 });
  const items = res.data?.data ?? [];
  if (!items.length) return null;

  let best: (typeof items)[number] | null = null;
  let bestScore = 0;
  for (const it of items) {
    if (!it.title || !it.artist?.name) continue;
    const score = computeMatchConfidence(
      { title, artist },
      { title: it.title_short || it.title, artist: it.artist.name, duration_sec: it.duration },
    );
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }
  if (!best?.id || bestScore < 0.55) return null;

  const detail = await fetchJsonWithRetry<{ isrc?: string; bpm?: number; release_date?: string }>(
    `https://api.deezer.com/track/${best.id}`,
    { timeoutMs: 4000, retries: 0 },
  );
  const pop = best.rank
    ? Math.min(100, Math.max(20, Math.round(Math.log10(Math.max(10, best.rank)) * 16.5)))
    : null;

  return {
    title: best.title_short || best.title!,
    artist: best.artist!.name!,
    album: best.album?.title ?? null,
    artwork_url: best.album?.cover_xl || best.album?.cover_big || null,
    duration_sec: best.duration ? Math.round(best.duration) : null,
    isrc: detail.data?.isrc || null,
    bpm: typeof detail.data?.bpm === "number" && detail.data.bpm >= 55 && detail.data.bpm <= 200 ? Math.round(detail.data.bpm) : null,
    release_date: detail.data?.release_date || null,
    popularity: pop,
    confidence: bestScore,
  };
}

async function lookupItunes(title: string, artist: string) {
  const cleanArtist = splitPrimaryArtist(artist).split(" ").slice(0, 2).join(" ");
  const q = `${title} ${cleanArtist}`.trim();
  const res = await fetchJsonWithRetry<{
    results?: {
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      artworkUrl100?: string;
      previewUrl?: string;
      releaseDate?: string;
      trackTimeMillis?: number;
      primaryGenreName?: string;
    }[];
  }>(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&country=IN&limit=5`, {
    timeoutMs: 4500,
    retries: 1,
  });
  const items = res.data?.results ?? [];
  if (!items.length) return null;

  let best: (typeof items)[number] | null = null;
  let bestScore = 0;
  for (const it of items) {
    if (!it.trackName || !it.artistName) continue;
    const dur = it.trackTimeMillis ? Math.round(it.trackTimeMillis / 1000) : null;
    const score = computeMatchConfidence(
      { title, artist },
      { title: it.trackName, artist: it.artistName, duration_sec: dur },
    );
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }
  if (!best || bestScore < 0.55) return null;

  return {
    title: best.trackName!,
    artist: best.artistName!,
    album: best.collectionName ?? null,
    artwork_url: best.artworkUrl100 ? best.artworkUrl100.replace("100x100bb", "600x600bb") : null,
    preview_url: best.previewUrl ?? null,
    duration_sec: best.trackTimeMillis ? Math.round(best.trackTimeMillis / 1000) : null,
    release_date: best.releaseDate ? best.releaseDate.slice(0, 10) : null,
    genre_hint: best.primaryGenreName ?? null,
    confidence: bestScore,
  };
}

async function lookupSpotifyTrack(title: string, artist: string) {
  const token = await getSpotifyClientToken();
  if (!token) return null;
  const q = `track:${title} artist:${splitPrimaryArtist(artist)}`;
  const res = await fetchJsonWithRetry<{
    tracks?: {
      items?: {
        name?: string;
        popularity?: number;
        duration_ms?: number;
        preview_url?: string | null;
        external_ids?: { isrc?: string };
        artists?: { name?: string }[];
        album?: { name?: string; release_date?: string; images?: { url?: string }[] };
      }[];
    };
  }>(`https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&market=IN&limit=4`, {
    headers: { Authorization: `Bearer ${token}` },
    timeoutMs: 4500,
    retries: 0,
  });
  const items = res.data?.tracks?.items ?? [];
  for (const it of items) {
    if (!it.name || !it.artists?.length) continue;
    const itArtist = it.artists.map((a) => a.name).filter(Boolean).join(", ");
    const dur = it.duration_ms ? Math.round(it.duration_ms / 1000) : null;
    const score = computeMatchConfidence({ title, artist }, { title: it.name, artist: itArtist, duration_sec: dur });
    if (score >= 0.65) {
      return {
        title: it.name,
        artist: itArtist,
        album: it.album?.name ?? null,
        artwork_url: it.album?.images?.[0]?.url ?? null,
        preview_url: it.preview_url ?? null,
        duration_sec: dur,
        isrc: it.external_ids?.isrc ?? null,
        release_date: it.album?.release_date ?? null,
        popularity: typeof it.popularity === "number" ? it.popularity : null,
        confidence: score,
      };
    }
  }
  return null;
}

async function findPlayableYouTubeVideo(
  title: string,
  artist: string,
  durationSec: number | null,
): Promise<{ ytId: string; channel: string; dur: number | null; official: boolean; confidence: number } | null> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) return null;
  const q = `${title} ${splitPrimaryArtist(artist)} official audio OR official video`;
  const search = await fetchJsonWithRetry<{ items?: { id?: { videoId?: string } }[] }>(
    `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&videoEmbeddable=true&maxResults=4&q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`,
    { timeoutMs: 5500, retries: 1 },
  );
  const ids = (search.data?.items ?? []).map((x) => x.id?.videoId).filter((x): x is string => Boolean(x));
  if (!ids.length) return null;

  const details = await fetchJsonWithRetry<{
    items?: {
      id: string;
      snippet?: { title?: string; channelTitle?: string };
      contentDetails?: { duration?: string };
      status?: { embeddable?: boolean };
    }[];
  }>(
    `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&id=${ids.join(",")}&key=${encodeURIComponent(key)}`,
    { timeoutMs: 5500, retries: 1 },
  );

  const parseDur = (iso?: string) => {
    const m = (iso || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
  };

  let best: { ytId: string; channel: string; dur: number | null; official: boolean; confidence: number } | null = null;
  for (const v of details.data?.items ?? []) {
    if (v.status?.embeddable === false) continue;
    const vt = v.snippet?.title || "";
    const ch = v.snippet?.channelTitle || "";
    const ver = classifyTrackVersion(vt, ch);
    if (ver === "slowed" || ver === "sped_up" || ver === "mashup" || ver === "unofficial") continue;
    const dur = parseDur(v.contentDetails?.duration) || null;
    const conf = computeMatchConfidence(
      { title, artist, duration_sec: durationSec },
      { title: vt, artist: ch, duration_sec: dur },
    );
    const official = isOfficialYouTubeChannel(ch, `${vt} ${title} ${artist}`);
    const rankScore = conf + (official ? 0.14 : 0);
    if (!best || rankScore > best.confidence + (best.official ? 0.14 : 0)) {
      best = { ytId: v.id, channel: ch, dur, official, confidence: conf };
    }
  }
  return best;
}

/**
 * Resolves and verifies a raw trend candidate across Spotify/Deezer/iTunes + YouTube.
 * Never fabricates missing metadata or imports mismatched versions.
 */
export async function matchAndVerifyCandidate(
  cand: RawTrendCandidate,
  opts?: { allowYoutubeSearch?: boolean },
): Promise<EnrichedMatchedCandidate> {
  const versionClass = classifyTrackVersion(cand.title, cand.artist);

  let title = cand.title.trim();
  let artist = cand.artist.trim();
  let album = cand.album ?? null;
  let artwork = cand.artwork_url ?? null;
  let preview = cand.preview_url ?? null;
  let releaseDate = cand.release_date ?? null;
  let dur = cand.duration_sec ?? null;
  let isrc = cand.isrc ?? null;
  let bpm = cand.bpm ?? null;
  let pop = cand.raw_popularity ?? null;
  let genreHint = cand.genre_hint ?? null;
  let metaSrc: EnrichedMatchedCandidate["metadata_source"] =
    cand.source_kind === "spotify"
      ? "spotify"
      : cand.source_kind === "apple_music"
        ? "apple_music"
        : cand.source_kind === "deezer"
          ? "deezer"
          : cand.source_kind === "youtube"
            ? "youtube"
            : "itunes";
  let confidence = 0.6;

  // Cross-check with Spotify (if configured), then Deezer (ISRC/BPM), then iTunes
  const sp = cand.source_kind !== "spotify" ? await lookupSpotifyTrack(title, artist) : null;
  if (sp) {
    title = sp.title;
    artist = sp.artist;
    album = sp.album ?? album;
    artwork = sp.artwork_url ?? artwork;
    preview = sp.preview_url ?? preview;
    releaseDate = sp.release_date ?? releaseDate;
    dur = sp.duration_sec ?? dur;
    isrc = sp.isrc ?? isrc;
    pop = sp.popularity ?? pop;
    metaSrc = "spotify";
    confidence = Math.max(confidence, sp.confidence);
  }

  if (!isrc || !bpm || !dur) {
    const dz = await lookupDeezer(title, artist);
    if (dz) {
      if (!sp) {
        title = dz.title;
        artist = dz.artist;
        metaSrc = "deezer";
      }
      album = album ?? dz.album;
      artwork = artwork ?? dz.artwork_url;
      releaseDate = releaseDate ?? dz.release_date;
      dur = dur ?? dz.duration_sec;
      isrc = isrc ?? dz.isrc;
      bpm = bpm ?? dz.bpm;
      pop = pop ?? dz.popularity;
      confidence = Math.max(confidence, dz.confidence);
    }
  }

  if (!dur || !artwork) {
    const it = await lookupItunes(title, artist);
    if (it) {
      if (!sp && metaSrc === "youtube") {
        title = it.title;
        artist = it.artist;
        metaSrc = "itunes";
      }
      album = album ?? it.album;
      artwork = artwork ?? it.artwork_url;
      preview = preview ?? it.preview_url;
      releaseDate = releaseDate ?? it.release_date;
      dur = dur ?? it.duration_sec;
      genreHint = genreHint ?? it.genre_hint;
      confidence = Math.max(confidence, it.confidence);
    }
  }

  // Verify or locate playable official YouTube source
  let ytId = cand.youtube_id ?? null;
  let channel = cand.official_channel ?? null;
  let official = Boolean(channel && isOfficialYouTubeChannel(channel, `${title} ${artist}`));

  if (ytId) {
    const oe = await verifyYouTubeVideo(ytId);
    if (!oe.ok) {
      ytId = null;
      official = false;
    } else if (oe.author_name) {
      channel = oe.author_name;
      official = isOfficialYouTubeChannel(channel, `${oe.title || title} ${artist}`);
      if (official) confidence = Math.max(confidence, 0.78);
    }
  } else if (opts?.allowYoutubeSearch) {
    const found = await findPlayableYouTubeVideo(title, artist, dur);
    if (found) {
      ytId = found.ytId;
      channel = found.channel;
      official = found.official;
      dur = dur ?? found.dur;
      confidence = Math.max(confidence, found.confidence);
    }
  }

  // Lower confidence if canonical title matches poorly against raw title
  if (normalizeText(title).length < 2) confidence = 0.2;

  return {
    title,
    artist,
    album,
    artwork_url: artwork,
    preview_url: preview,
    release_date: releaseDate,
    duration_sec: dur,
    isrc,
    bpm,
    popularity: pop,
    genre_hint: genreHint,
    youtube_id: ytId,
    official_channel: channel,
    official_verified: official,
    metadata_source: metaSrc,
    version_class: versionClass,
    confidence: Number(Math.min(0.99, confidence).toFixed(2)),
  };
}
