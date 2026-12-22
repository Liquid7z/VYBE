import { deterministicHeat } from "@/lib/domain/catalog-meta";
import {
  isOfficialYouTubeChannel,
  isUnofficialTrackVersion,
} from "@/lib/domain/track-filter";
import type { SongCue } from "@/lib/domain/types";

export type PlatformSource =
  | "catalog"
  | "youtube"
  | "spotify"
  | "itunes"
  | "deezer"
  | "url";

export interface LiveMusicSearchResult extends SongCue {
  external: boolean;
  verified_embed: boolean;
  platform?: PlatformSource;
  platform_label?: string;
  platform_url?: string | null;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function parseDurationText(text: string | undefined): number {
  if (!text) return 210;
  const parts = text.split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 210;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 210;
}

function inferLanguageFromText(text: string): string {
  const t = text.toLowerCase();
  if (/punjabi|sidhu|aujla|diljit|ap dhillon|karan|jatt|patiala/.test(t)) return "punjabi";
  if (/tamil|anirudh|kuthu|thalapathy|dhanush/.test(t)) return "tamil";
  if (/telugu|tollywood|allu|rrr|pushpa|puspha|thaman/.test(t)) return "telugu";
  if (/marathi|zingaat|ajay-atul|lavani/.test(t)) return "marathi";
  if (/haryanvi|sapna|renuka|dhanda/.test(t)) return "haryanvi";
  if (/bhojpuri|pawan singh|khesari/.test(t)) return "bhojpuri";
  if (/gujarati|garba|falguni|dandiya/.test(t)) return "gujarati";
  if (/bengali|rabindra|anupam|arjit bangla/.test(t)) return "bengali";
  if (/kannada|kgf|kantara|puneeth/.test(t)) return "kannada";
  if (/malayalam|mollywood|sushin|faasil/.test(t)) return "malayalam";
  if (/bollywood|arijit|pritam|shreya|hindi|badshah|honey singh|neha kakkar|t-series/.test(t)) {
    return "hindi";
  }
  return "english";
}

function inferHookWindow(durationSec: number): { entry: number; exit: number } {
  const safeDur = Math.max(60, Math.min(600, durationSec));
  const entry = Math.round(safeDur * 0.24);
  const exit = Math.min(safeDur - 8, entry + 58);
  return { entry, exit };
}

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractYouTubeVideoId(url: string): string | null {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.replace("/", "").slice(0, 11);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "music.youtube.com") {
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live");
      if (embedIdx >= 0 && /^[A-Za-z0-9_-]{11}$/.test(parts[embedIdx + 1] ?? "")) {
        return parts[embedIdx + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveExternalLink(rawUrl: string): Promise<{
  query?: string;
  youtubeResult?: LiveMusicSearchResult;
  platform?: PlatformSource;
  platformUrl?: string;
} | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();

  // 1. Direct YouTube / YouTube Music link
  const ytId = extractYouTubeVideoId(rawUrl);
  if (ytId) {
    const info = await verifyYouTubeVideo(ytId);
    const rawTitle = info.title ?? `YouTube Track (${ytId})`;
    let cleanTitle = rawTitle
      .replace(/\((official|music|lyric|audio|video|4k|hd)[^)]*\)/gi, "")
      .replace(/\[(official|music|lyric|audio|video|4k|hd)[^\]]*\]/gi, "")
      .trim();
    let owner = (info.author_name ?? "Artist").replace(/\s*-\s*Topic$/i, "").trim();
    if (cleanTitle.includes(" - ")) {
      const [left, ...rest] = cleanTitle.split(" - ");
      if (left && rest.length) {
        owner = left.trim();
        cleanTitle = rest.join(" - ").trim();
      }
    }
    const { entry, exit } = inferHookWindow(210);
    const sid = `${slugify(cleanTitle || ytId)}-${ytId}`;
    const lang = inferLanguageFromText(`${rawTitle} ${owner}`);
    return {
      query: `${cleanTitle} ${owner}`.trim(),
      platform: "youtube",
      platformUrl: `https://www.youtube.com/watch?v=${ytId}`,
      youtubeResult: {
        song_id: sid,
        title: cleanTitle || rawTitle,
        artist: owner || "Unknown Artist",
        youtube_ids: [ytId],
        artwork_url: info.thumbnail_url ?? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        preview_url: null,
        duration_sec: 210,
        entry_sec: entry,
        exit_sec: exit,
        play_full: false,
        era: "post2020",
        language: lang,
        subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop",
        energy: 8,
        tags: ["live-search"],
        style: "pop",
        unsure: false,
        fame: 4,
        heat: deterministicHeat(sid, 8),
        source: "youtube-url",
        is_active: true,
        external: true,
        verified_embed: true,
        platform: "youtube",
        platform_label: host.includes("music.youtube") ? "YT Music Link" : "YouTube Link",
        platform_url: `https://www.youtube.com/watch?v=${ytId}`,
      },
    };
  }

  // 2. Spotify track link via public oEmbed
  if (host.includes("spotify.com")) {
    const data = await fetchJsonWithTimeout<{ title?: string; thumbnail_url?: string }>(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl.trim())}`,
    );
    if (data?.title) {
      return {
        query: data.title,
        platform: "spotify",
        platformUrl: rawUrl.trim(),
      };
    }
  }

  // 3. Deezer track link via public API
  if (host.includes("deezer.com")) {
    const m = parsed.pathname.match(/\/track\/(\d+)/);
    if (m?.[1]) {
      const dz = await fetchJsonWithTimeout<{
        title?: string;
        artist?: { name?: string };
      }>(`https://api.deezer.com/track/${m[1]}`);
      if (dz?.title) {
        return {
          query: `${dz.title} ${dz.artist?.name ?? ""}`.trim(),
          platform: "deezer",
          platformUrl: rawUrl.trim(),
        };
      }
    }
  }

  // 4. Apple Music link via iTunes lookup
  if (host.includes("music.apple.com")) {
    const idParam = parsed.searchParams.get("i") || parsed.pathname.match(/\/(\d+)(?:$|\?)/)?.[1];
    if (idParam) {
      const it = await fetchJsonWithTimeout<{
        results?: { trackName?: string; artistName?: string }[];
      }>(`https://itunes.apple.com/lookup?id=${encodeURIComponent(idParam)}`);
      const t = it?.results?.[0];
      if (t?.trackName) {
        return {
          query: `${t.trackName} ${t.artistName ?? ""}`.trim(),
          platform: "itunes",
          platformUrl: rawUrl.trim(),
        };
      }
    }
  }

  // 5. SoundCloud oEmbed
  if (host.includes("soundcloud.com")) {
    const sc = await fetchJsonWithTimeout<{ title?: string; author_name?: string }>(
      `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(rawUrl.trim())}`,
    );
    if (sc?.title) {
      return {
        query: sc.title,
        platform: "url",
        platformUrl: rawUrl.trim(),
      };
    }
  }

  return null;
}

export async function searchYouTubeLive(
  query: string,
  limit = 8,
  opts?: { officialOnly?: boolean },
): Promise<LiveMusicSearchResult[]> {
  try {
    const officialOnly = opts?.officialOnly !== false;
    const q = encodeURIComponent(
      officialOnly ? `${query} official` : `${query} official audio`,
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://www.youtube.com/results?search_query=${q}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const html = await res.text();

    const match = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!match?.[1]) {
      const ids: string[] = [];
      for (const m of html.matchAll(/"videoId":"([A-Za-z0-9_-]{11})"/g)) {
        if (!ids.includes(m[1])) ids.push(m[1]);
        if (ids.length >= limit) break;
      }
      return ids.map((id, i) => {
        const sid = `yt-${id}`;
        const dur = 210;
        const { entry, exit } = inferHookWindow(dur);
        return {
          song_id: sid,
          title: `${query} (Mix ${i + 1})`,
          artist: "YouTube Discovery",
          youtube_ids: [id],
          artwork_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          preview_url: null,
          duration_sec: dur,
          entry_sec: entry,
          exit_sec: exit,
          play_full: false,
          era: "post2020",
          language: inferLanguageFromText(query),
          subtype: "party",
          energy: 7,
          tags: ["live-search"],
          style: "pop",
          unsure: false,
          fame: 3,
          heat: deterministicHeat(sid, 7),
          source: "youtube-search",
          is_active: true,
          external: true,
          verified_embed: true,
          platform: "youtube",
          platform_label: "YouTube",
          platform_url: `https://www.youtube.com/watch?v=${id}`,
        };
      });
    }

    const data = JSON.parse(match[1]) as {
      contents?: {
        twoColumnSearchResultsRenderer?: {
          primaryContents?: {
            sectionListRenderer?: {
              contents?: {
                itemSectionRenderer?: { contents?: Record<string, unknown>[] };
              }[];
            };
          };
        };
      };
    };
    const contents =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents ?? [];

    const out: LiveMusicSearchResult[] = [];
    const seenIds = new Set<string>();

    for (const section of contents) {
      const items = section.itemSectionRenderer?.contents ?? [];
      for (const item of items) {
        const vr = item.videoRenderer as
          | {
              videoId?: string;
              title?: { runs?: { text?: string }[] };
              ownerText?: { runs?: { text?: string }[] };
              lengthText?: { simpleText?: string };
            }
          | undefined;
        if (!vr?.videoId || seenIds.has(vr.videoId)) continue;
        seenIds.add(vr.videoId);

        const rawTitle = (vr.title?.runs?.map((r) => r.text).join("") ?? query).trim();
        const ownerRaw = (vr.ownerText?.runs?.map((r) => r.text).join("") ?? "").trim();
        const owner = ownerRaw.replace(/\s*-\s*Topic$/i, "");
        // Restrict slowed, reverb, sped-up, nightcore, 8D, bass-boosted, status clips, mashups, etc.
        if (isUnofficialTrackVersion(rawTitle, ownerRaw)) continue;
        // Strictly verify official YouTube channel / label / Topic / artist channel when officialOnly is on
        if (officialOnly && !isOfficialYouTubeChannel(ownerRaw, `${rawTitle} ${query}`)) {
          continue;
        }
        const dur = parseDurationText(vr.lengthText?.simpleText);
        if (dur < 60) continue;
        let title = rawTitle
          .replace(/\((official|music|lyric|audio|video|4k|hd)[^)]*\)/gi, "")
          .replace(/\[(official|music|lyric|audio|video|4k|hd)[^\]]*\]/gi, "")
          .trim();
        let artist = owner;
        if (title.includes(" - ")) {
          const [left, ...rest] = title.split(" - ");
          if (left && rest.length) {
            artist = left.trim();
            title = rest.join(" - ").trim();
          }
        }
        const { entry, exit } = inferHookWindow(dur);
        const sid = `${slugify(title || query)}-${vr.videoId}`;
        const lang = inferLanguageFromText(`${rawTitle} ${owner} ${query}`);
        out.push({
          song_id: sid,
          title: title || rawTitle,
          artist: artist || "Unknown Artist",
          youtube_ids: [vr.videoId],
          artwork_url: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
          preview_url: null,
          duration_sec: dur,
          entry_sec: entry,
          exit_sec: exit,
          play_full: false,
          era: "post2020",
          language: lang,
          subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop",
          energy: 8,
          tags: ["live-search"],
          style: "pop",
          unsure: false,
          fame: 4,
          heat: deterministicHeat(sid, 8),
          source: "youtube-search",
          is_active: true,
          external: true,
          verified_embed: true,
          platform: "youtube",
          platform_label: ownerRaw || "YouTube Official",
          platform_url: `https://www.youtube.com/watch?v=${vr.videoId}`,
        });
        if (out.length >= limit) break;
      }
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

interface ItunesTrack {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
  trackViewUrl?: string;
}

async function searchItunesTracks(query: string, limit = 6): Promise<ItunesTrack[]> {
  const data = await fetchJsonWithTimeout<{ results?: ItunesTrack[] }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=${limit}`,
    3800,
  );
  return data?.results ?? [];
}

interface DeezerTrack {
  id?: number;
  title?: string;
  duration?: number;
  preview?: string;
  link?: string;
  artist?: { name?: string };
  album?: { cover_medium?: string; cover_big?: string };
}

async function searchDeezerTracks(query: string, limit = 6): Promise<DeezerTrack[]> {
  const data = await fetchJsonWithTimeout<{ data?: DeezerTrack[] }>(
    `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`,
    3800,
  );
  return data?.data ?? [];
}

function titlesMatch(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

export async function searchLiveMusic(
  query: string,
  limit = 10,
): Promise<LiveMusicSearchResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  let searchQuery = clean;
  let linkHint: Awaited<ReturnType<typeof resolveExternalLink>> = null;
  if (/^https?:\/\//i.test(clean)) {
    linkHint = await resolveExternalLink(clean);
    if (linkHint?.query) searchQuery = linkHint.query;
  }

  const [ytResultsRaw, itunesResults, deezerResults] = await Promise.all([
    searchYouTubeLive(searchQuery, Math.max(limit, 8)),
    searchItunesTracks(searchQuery, 6),
    searchDeezerTracks(searchQuery, 6),
  ]);

  // If the user pasted a direct YouTube link, put it at the top
  const ytResults: LiveMusicSearchResult[] = linkHint?.youtubeResult
    ? [
        linkHint.youtubeResult,
        ...ytResultsRaw.filter(
          (y) => !y.youtube_ids.includes(linkHint!.youtubeResult!.youtube_ids[0]),
        ),
      ]
    : ytResultsRaw;

  // Enrich YouTube results with iTunes / Deezer high-res artwork & MP3 previewUrl
  const enrichedYt = ytResults
    .filter((item) => !isUnofficialTrackVersion(item.title, item.artist))
    .map((item, idx) => {
    const itMatch =
      itunesResults.find((it) => titlesMatch(item.title, it.trackName ?? "")) ??
      (idx === 0 ? itunesResults[0] : undefined);
    const dzMatch =
      deezerResults.find((dz) => titlesMatch(item.title, dz.title ?? "")) ??
      (idx === 0 ? deezerResults[0] : undefined);

    const preview = itMatch?.previewUrl ?? dzMatch?.preview ?? item.preview_url ?? null;
    const artwork = itMatch?.artworkUrl100
      ? itMatch.artworkUrl100.replace("100x100bb", "600x600bb")
      : dzMatch?.album?.cover_big ?? dzMatch?.album?.cover_medium ?? item.artwork_url;

    const isSpotifyLink = linkHint?.platform === "spotify" && idx === 0;
    return {
      ...item,
      preview_url: preview,
      artwork_url: artwork,
      platform: isSpotifyLink ? "spotify" : item.platform ?? "youtube",
      platform_label: isSpotifyLink
        ? "Spotify → YT Audio"
        : item.platform_label ?? "YouTube",
      platform_url: isSpotifyLink ? linkHint?.platformUrl : item.platform_url,
    };
  });

  // Also include distinct Deezer & iTunes/Apple Music hits (so search ALWAYS works even if YouTube fails!)
  const combined: LiveMusicSearchResult[] = [...enrichedYt];
  const primaryYtId = enrichedYt[0]?.youtube_ids[0] ?? null;

  for (const it of itunesResults) {
    if (!it.trackName || !it.artistName) continue;
    if (isUnofficialTrackVersion(it.trackName, it.artistName)) continue;
    const exists = combined.some(
      (c) =>
        titlesMatch(c.title, it.trackName!) &&
        titlesMatch(c.artist, it.artistName!),
    );
    if (exists) continue;
    const dur = Math.round((it.trackTimeMillis ?? 210_000) / 1000);
    const { entry, exit } = inferHookWindow(dur);
    const sid = `${slugify(`${it.trackName}-${it.artistName}`)}-am${it.trackId ?? ""}`;
    const lang = inferLanguageFromText(`${it.trackName} ${it.artistName} ${it.primaryGenreName ?? ""}`);
    combined.push({
      song_id: sid,
      title: it.trackName,
      artist: it.artistName,
      youtube_ids: primaryYtId ? [primaryYtId] : [],
      preview_url: it.previewUrl ?? null,
      artwork_url: it.artworkUrl100
        ? it.artworkUrl100.replace("100x100bb", "600x600bb")
        : null,
      duration_sec: dur,
      entry_sec: entry,
      exit_sec: exit,
      play_full: false,
      era: "post2020",
      language: lang,
      subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop",
      energy: 7,
      tags: ["live-search"],
      style: "pop",
      unsure: false,
      fame: 4,
      heat: deterministicHeat(sid, 7),
      source: "itunes-search",
      is_active: true,
      external: true,
      verified_embed: Boolean(primaryYtId),
      platform: "itunes",
      platform_label: "Apple / iTunes",
      platform_url: it.trackViewUrl ?? null,
    });
  }

  for (const dz of deezerResults) {
    if (!dz.title || !dz.artist?.name) continue;
    if (isUnofficialTrackVersion(dz.title, dz.artist.name)) continue;
    const exists = combined.some(
      (c) =>
        titlesMatch(c.title, dz.title!) &&
        titlesMatch(c.artist, dz.artist!.name!),
    );
    if (exists) continue;
    const dur = dz.duration && dz.duration > 30 ? dz.duration : 210;
    const { entry, exit } = inferHookWindow(dur);
    const sid = `${slugify(`${dz.title}-${dz.artist.name}`)}-dz${dz.id ?? ""}`;
    const lang = inferLanguageFromText(`${dz.title} ${dz.artist.name}`);
    combined.push({
      song_id: sid,
      title: dz.title,
      artist: dz.artist.name,
      youtube_ids: primaryYtId ? [primaryYtId] : [],
      preview_url: dz.preview ?? null,
      artwork_url: dz.album?.cover_big ?? dz.album?.cover_medium ?? null,
      duration_sec: dur,
      entry_sec: entry,
      exit_sec: exit,
      play_full: false,
      era: "post2020",
      language: lang,
      subtype: lang === "hindi" ? "dance" : lang === "punjabi" ? "party" : "pop",
      energy: 7,
      tags: ["live-search"],
      style: "pop",
      unsure: false,
      fame: 4,
      heat: deterministicHeat(sid, 7),
      source: "deezer-search",
      is_active: true,
      external: true,
      verified_embed: Boolean(primaryYtId),
      platform: "deezer",
      platform_label: "Deezer",
      platform_url: dz.link ?? null,
    });
  }

  return combined
    .filter((c) => {
      if (linkHint?.youtubeResult && c.song_id === linkHint.youtubeResult.song_id) {
        return true;
      }
      return !isUnofficialTrackVersion(c.title, c.artist);
    })
    .slice(0, Math.max(limit, 12));
}

export async function verifyYouTubeVideo(videoId: string): Promise<{
  ok: boolean;
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
}> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`,
      )}&format=json`,
      { cache: "no-store" },
    );
    if (!res.ok) return { ok: false };
    const json = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return { ok: true, ...json };
  } catch {
    return { ok: false };
  }
}
