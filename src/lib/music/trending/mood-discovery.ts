/**
 * VYBE Autonomous Trending Engine — Mood & Occasion Tag Discovery
 *
 * Actively discovers real, verified official songs tailored to each mood tag
 * and its real-world listening occasion (e.g., Dance -> weddings/festivals,
 * Chill -> hanging out with friends / house hangout, Road Trip -> long drive).
 *
 * Uses YouTube Data API v3 (`search.list` + `videos.list`) filtered strictly to:
 * - Official label & verified artist channels
 * - Duration 60s..360s (max 6 min)
 * - Embeddable, non-mashup, non-slowed, non-sped-up releases
 * - Rotating cursor across runs so YouTube quota stays low (< 400 units/run)
 */

import { isOfficialYouTubeChannel } from "@/lib/domain/track-filter";
import { classifyTrackVersion, inferLanguageFromTrack, parseArtistAndTitle } from "./quality";
import type { RawTrendCandidate } from "./types";

export interface MoodOccasionSpec {
  tag: string;
  label: string;
  occasion_hint: string;
  queries: { q: string; lang?: string }[];
  min_views: number;
}

export const MOOD_OCCASION_CATALOG: MoodOccasionSpec[] = [
  {
    tag: "dance",
    label: "Dance",
    occasion_hint: "Wedding, Sangeet, Baraat, Garba & Festivals",
    min_views: 500_000,
    queries: [
      { q: "best bollywood wedding sangeet dance song official video", lang: "hindi" },
      { q: "indian festival garba baraat dance song official video", lang: "hindi" },
      { q: "punjabi wedding dance floor hit official video", lang: "punjabi" },
    ],
  },
  {
    tag: "party",
    label: "Party",
    occasion_hint: "House Party, Club Night, New Year & Weekend Hype",
    min_views: 500_000,
    queries: [
      { q: "bollywood club party banger song official video", lang: "hindi" },
      { q: "new year house party dance anthem official video", lang: "english" },
      { q: "punjabi party banger official music video", lang: "punjabi" },
    ],
  },
  {
    tag: "chill",
    label: "Chill",
    occasion_hint: "Friends Hangout, Rooftop House Party & Acoustic Vibe",
    min_views: 300_000,
    queries: [
      { q: "chill with friends hindi indie acoustic song official video", lang: "hindi" },
      { q: "chill rooftop hangout english pop acoustic official video", lang: "english" },
      { q: "assamese chill acoustic official song", lang: "assamese" },
    ],
  },
  {
    tag: "feel-good",
    label: "Feel-Good",
    occasion_hint: "Friends Day Out, Morning Coffee & Happy Vibes",
    min_views: 300_000,
    queries: [
      { q: "feel good friends hangout hindi song official video", lang: "hindi" },
      { q: "happy upbeat feel good english pop official video", lang: "english" },
    ],
  },
  {
    tag: "roadtrip",
    label: "Road Trip",
    occasion_hint: "Highway Long Drive, Bike Ride & Friends Trip",
    min_views: 300_000,
    queries: [
      { q: "best hindi road trip long drive song official video", lang: "hindi" },
      { q: "punjabi car drive highway song official video", lang: "punjabi" },
      { q: "english road trip driving anthem official video", lang: "english" },
    ],
  },
  {
    tag: "love",
    label: "Love",
    occasion_hint: "Date Night, Couples & Soulful Love Songs",
    min_views: 500_000,
    queries: [
      { q: "latest hindi love song official video T-Series YRF", lang: "hindi" },
      { q: "english love ballad official music video VEVO", lang: "english" },
    ],
  },
  {
    tag: "romantic",
    label: "Romantic",
    occasion_hint: "Soft Evening, Candlelight & Melodic Duets",
    min_views: 400_000,
    queries: [
      { q: "romantic hindi duet official video Sony Music India", lang: "hindi" },
      { q: "bengali romantic official music video SVF", lang: "bengali" },
    ],
  },
  {
    tag: "sad",
    label: "Sad",
    occasion_hint: "Heartbreak, Breakup & Late-Night Emotional",
    min_views: 400_000,
    queries: [
      { q: "emotional hindi heartbreak sad song official video", lang: "hindi" },
      { q: "sad english breakup ballad official music video", lang: "english" },
    ],
  },
  {
    tag: "hiphop",
    label: "Hip-Hop",
    occasion_hint: "Desi Hip-Hop (DHH), Rap Cyphers & Global Rap",
    min_views: 300_000,
    queries: [
      { q: "desi hip hop official music video krsna divine raftaar seedhe maut", lang: "hindi" },
      { q: "global hip hop rap official music video VEVO", lang: "english" },
    ],
  },
  {
    tag: "gangsta",
    label: "Gangsta",
    occasion_hint: "Heavy Car Bass, Drill & High-Attitude Trap",
    min_views: 300_000,
    queries: [
      { q: "punjabi gangsta trap bass official music video", lang: "punjabi" },
      { q: "haryanvi bass attitude official music video", lang: "haryanvi" },
    ],
  },
  {
    tag: "late-night",
    label: "Late Night",
    occasion_hint: "2 AM Midnight Drive, Moody R&B & Quiet Room",
    min_views: 250_000,
    queries: [
      { q: "late night drive moody R&B official music video", lang: "english" },
      { q: "late night soulful hindi song official video", lang: "hindi" },
    ],
  },
  {
    tag: "focus",
    label: "Focus",
    occasion_hint: "Study, Work, Coding & Calm Background",
    min_views: 150_000,
    queries: [
      { q: "calm acoustic instrumental study focus official audio", lang: "english" },
      { q: "soft hindi unplugged acoustic official video", lang: "hindi" },
    ],
  },
  {
    tag: "dark",
    label: "Dark",
    occasion_hint: "Moody Bass, Dark Synth & Nocturnal Vibes",
    min_views: 250_000,
    queries: [
      { q: "dark moody alt pop synthwave official music video", lang: "english" },
      { q: "dark trap desi hip hop official music video", lang: "hindi" },
    ],
  },
  {
    tag: "aggressive",
    label: "Aggressive",
    occasion_hint: "Gym Workout, Heavy PRs & High-Energy Adrenaline",
    min_views: 300_000,
    queries: [
      { q: "gym workout high energy rap bass official music video", lang: "english" },
      { q: "hard workout hindi punjabi rap official video", lang: "hindi" },
    ],
  },
  {
    tag: "pop",
    label: "Pop",
    occasion_hint: "Chart-Topping Hindi, English & Regional Pop",
    min_views: 500_000,
    queries: [
      { q: "latest hindi pop hit official music video T-Series", lang: "hindi" },
      { q: "new english pop hit official music video VEVO", lang: "english" },
    ],
  },
  {
    tag: "sufi",
    label: "Sufi",
    occasion_hint: "Soulful Qawwali, Coke Studio & Spiritual Nights",
    min_views: 300_000,
    queries: [
      { q: "sufi qawwali coke studio official music video", lang: "hindi" },
    ],
  },
];

function parseIsoDurationSec(iso: string | undefined): number {
  if (!iso) return 0;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

/**
 * Selects which mood buckets to scan on this sync run using a deterministic
 * rotation cursor so every mood/occasion is refreshed over time within quota.
 */
export function selectMoodBucketsForRun(opts?: {
  targetMoods?: string[];
  bucketCount?: number;
  cursorSeed?: number;
}): MoodOccasionSpec[] {
  if (opts?.targetMoods?.length) {
    const wanted = new Set(opts.targetMoods.map((m) => m.trim().toLowerCase()));
    const matched = MOOD_OCCASION_CATALOG.filter((m) => wanted.has(m.tag));
    if (matched.length > 0) return matched;
  }
  const count = Math.max(1, Math.min(4, opts?.bucketCount ?? 2));
  const seed = opts?.cursorSeed ?? Math.floor(Date.now() / (4 * 3_600_000));
  const out: MoodOccasionSpec[] = [];
  for (let i = 0; i < count; i++) {
    out.push(MOOD_OCCASION_CATALOG[(seed + i) % MOOD_OCCASION_CATALOG.length]);
  }
  return out;
}

export async function fetchMoodOccasionCandidates(opts?: {
  targetMoods?: string[];
  bucketCount?: number;
}): Promise<{ ok: boolean; candidates: RawTrendCandidate[]; moodsScanned: string[]; error?: string }> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) {
    return { ok: false, candidates: [], moodsScanned: [], error: "YOUTUBE_API_KEY not configured" };
  }

  const buckets = selectMoodBucketsForRun({
    targetMoods: opts?.targetMoods,
    bucketCount: opts?.bucketCount ?? (opts?.targetMoods?.length ? 4 : 2),
  });

  const nowIso = new Date().toISOString();
  const candidates: RawTrendCandidate[] = [];
  const seenYt = new Set<string>();
  let anyOk = false;
  let lastError: string | undefined;

  for (const spec of buckets) {
    // Pick 1–2 queries per mood bucket to stay quota-friendly (100 units/search call)
    const queries = opts?.targetMoods?.length ? spec.queries.slice(0, 2) : [spec.queries[Math.floor(Date.now() / 86_400_000) % spec.queries.length]];
    for (const qSpec of queries) {
      try {
        const sUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(qSpec.q)}&key=${encodeURIComponent(key)}`;
        const sr = await fetch(sUrl, { signal: AbortSignal.timeout(6500), cache: "no-store" });
        if (!sr.ok) {
          lastError = `HTTP ${sr.status}`;
          continue;
        }
        const sJson = (await sr.json()) as { items?: { id?: { videoId?: string } }[] };
        const ids = (sJson.items ?? []).map((x) => x.id?.videoId).filter((x): x is string => Boolean(x && !seenYt.has(x)));
        if (!ids.length) continue;

        const dUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics,status&id=${ids.join(",")}&key=${encodeURIComponent(key)}`;
        const dr = await fetch(dUrl, { signal: AbortSignal.timeout(6500), cache: "no-store" });
        if (!dr.ok) {
          lastError = `HTTP ${dr.status}`;
          continue;
        }
        anyOk = true;
        const dJson = (await dr.json()) as {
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
        };

        const ranked = (dJson.items ?? [])
          .filter((v) => v.status?.embeddable !== false && v.status?.privacyStatus !== "private")
          .map((v) => ({
            v,
            dur: parseIsoDurationSec(v.contentDetails?.duration),
            views: Number(v.statistics?.viewCount || 0),
          }))
          .filter(({ dur, views }) => dur >= 60 && dur <= 360 && views >= spec.min_views)
          .sort((a, b) => b.views - a.views);

        ranked.forEach(({ v, dur, views }, idx) => {
          const rawTitle = v.snippet?.title || "";
          const channel = v.snippet?.channelTitle || "";
          const ver = classifyTrackVersion(rawTitle, channel);
          if (ver === "slowed" || ver === "sped_up" || ver === "mashup" || ver === "unofficial") return;
          if (!isOfficialYouTubeChannel(channel, `${rawTitle} ${qSpec.q}`)) return;

          const parsed = parseArtistAndTitle(rawTitle, channel);
          const lang = inferLanguageFromTrack({
            title: rawTitle,
            artist: parsed.artist,
            channel,
            languageHint: qSpec.lang,
          });
          seenYt.add(v.id);
          candidates.push({
            source_id: "mood_occasion_youtube",
            source_label: `${spec.label} · ${spec.occasion_hint.split(",")[0]}`,
            source_kind: "youtube",
            signal_type: "indirect_chart",
            reliability_weight: 0.85,
            region: lang === "english" ? "US" : "IN",
            language_hint: lang,
            tag_hint: spec.tag,
            title: parsed.title,
            artist: parsed.artist,
            external_id: v.id,
            external_url: `https://www.youtube.com/watch?v=${v.id}`,
            youtube_id: v.id,
            official_channel: channel,
            artwork_url: v.snippet?.thumbnails?.maxres?.url || v.snippet?.thumbnails?.high?.url || v.snippet?.thumbnails?.medium?.url || null,
            release_date: v.snippet?.publishedAt ? v.snippet.publishedAt.slice(0, 10) : null,
            duration_sec: dur,
            chart_rank: idx + 1,
            raw_views: views,
            raw_likes: v.statistics?.likeCount ? Number(v.statistics.likeCount) : null,
            observed_at: nowIso,
          });
        });
      } catch (err) {
        lastError = err instanceof Error ? err.message : "mood_fetch_error";
      }
    }
  }

  return {
    ok: anyOk,
    candidates,
    moodsScanned: buckets.map((b) => b.tag),
    error: anyOk ? undefined : lastError,
  };
}
