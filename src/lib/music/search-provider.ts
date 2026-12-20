import { deterministicHeat } from "@/lib/domain/catalog-meta";
import type { SongCue } from "@/lib/domain/types";

export interface LiveMusicSearchResult extends SongCue {
  external: boolean;
  verified_embed: boolean;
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
  if (/telugu|tollywood|allu|rrr|puspha|thaman/.test(t)) return "telugu";
  if (/bollywood|arijit|pritam|shreya|hindi|badshah|honey singh|nehakakkar|t-series/.test(t)) {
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

async function searchYouTubeLive(query: string, limit = 10): Promise<LiveMusicSearchResult[]> {
  try {
    const q = encodeURIComponent(`${query} official audio`);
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
      // Lightweight fallback extracting videoId + title runs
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
          artist: "YouTube Live Discovery",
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
        };
      });
    }

    const data = JSON.parse(match[1]) as Record<string, unknown>;
    const contents =
      (
        data as {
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
        }
      )?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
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
        const owner = (vr.ownerText?.runs?.map((r) => r.text).join("") ?? "Artist").replace(
          /\s*-\s*Topic$/i,
          "",
        );
        const dur = parseDurationText(vr.lengthText?.simpleText);
        // Split "Artist - Title" if formatted that way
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
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
}

async function searchItunesMetadata(query: string): Promise<ItunesTrack[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6`,
      { signal: controller.signal, cache: "no-store" },
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: ItunesTrack[] };
    return data.results ?? [];
  } catch {
    return [];
  }
}

export async function searchLiveMusic(query: string, limit = 10): Promise<LiveMusicSearchResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  const [ytResults, itunesResults] = await Promise.all([
    searchYouTubeLive(clean, limit),
    searchItunesMetadata(clean),
  ]);

  // Enrich YouTube results with iTunes high-res artwork & audio previewUrl when titles match
  return ytResults.map((item, idx) => {
    const match =
      itunesResults.find((it) => {
        const tn = (it.trackName ?? "").toLowerCase();
        return tn && (item.title.toLowerCase().includes(tn) || tn.includes(item.title.toLowerCase()));
      }) ?? (idx === 0 ? itunesResults[0] : undefined);

    if (!match) return item;
    return {
      ...item,
      preview_url: match.previewUrl ?? item.preview_url ?? null,
      artwork_url: match.artworkUrl100
        ? match.artworkUrl100.replace("100x100bb", "600x600bb")
        : item.artwork_url,
    };
  });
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
