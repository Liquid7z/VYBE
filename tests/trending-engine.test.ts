import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalTrackKey,
  classifyTrackVersion,
  computeMatchConfidence,
  inferLanguageFromTrack,
  isDurationEligible,
  parseArtistAndTitle,
} from "../src/lib/music/trending/quality";
import { computeTrendScore } from "../src/lib/music/trending/scoring";
import { MOOD_OCCASION_CATALOG, selectMoodBucketsForRun } from "../src/lib/music/trending/mood-discovery";
import { buildDefaultSourceDefinitions } from "../src/lib/music/trending/sources";
import { AUTO_TRENDING_PLAYLISTS, type TrendObservationRecord } from "../src/lib/music/trending/types";

describe("VYBE Autonomous Trending Engine", () => {
  it("strictly enforces [60s, 360s] duration limits (rejects <60s & >6min)", () => {
    assert.equal(isDurationEligible(59).ok, false);
    assert.equal(isDurationEligible(59).reason, "too_short");
    assert.equal(isDurationEligible(60).ok, true);
    assert.equal(isDurationEligible(215).ok, true);
    assert.equal(isDurationEligible(360).ok, true);
    assert.equal(isDurationEligible(361).ok, false);
    assert.equal(isDurationEligible(361).reason, "too_long");
    assert.equal(isDurationEligible(null).ok, false);
    assert.equal(isDurationEligible(45, { allowShortOverride: true }).ok, true);
  });

  it("distinguishes original, remix, live, slowed, sped-up, mashup & unofficial versions", () => {
    assert.equal(classifyTrackVersion("Kesariya", "Arijit Singh"), "original");
    assert.equal(classifyTrackVersion("Kesariya (Remix)", "DJ Chetas"), "remix");
    assert.equal(classifyTrackVersion("Blinding Lights (Slowed + Reverb)", "Unknown"), "slowed");
    assert.equal(classifyTrackVersion("Espresso (Sped Up)", "Sabrina"), "sped_up");
    assert.equal(classifyTrackVersion("Heat Waves (Live from Red Rocks)", "Glass Animals"), "live");
    assert.equal(classifyTrackVersion("90s Golden Hit Songs Jukebox", "Saregama"), "mashup");
    assert.equal(classifyTrackVersion("Shape of You 8D Audio", "Channel"), "unofficial");
  });

  it("never matches a remix or slowed version as the original track", () => {
    const score = computeMatchConfidence(
      { title: "Kesariya", artist: "Arijit Singh", duration_sec: 268 },
      { title: "Kesariya (Remix)", artist: "Arijit Singh", duration_sec: 265 },
    );
    assert.ok(score < 0.3, `Expected remix vs original mismatch score <0.3, got ${score}`);

    const sameIsrc = computeMatchConfidence(
      { title: "Sajni", artist: "Arijit Singh", isrc: "INS182400123" },
      { title: "Sajni (From Laapataa Ladies)", artist: "Ram Sampath, Arijit Singh", isrc: "INS182400123" },
    );
    assert.ok(sameIsrc >= 0.98);
  });

  it("parses Artist - Title strings without relying solely on YouTube channel name", () => {
    const p = parseArtistAndTitle("Travis Scott - Burn This Down (Official Music Video)", "TravisScottVEVO");
    assert.equal(p.artist, "Travis Scott");
    assert.equal(p.title, "Burn This Down");

    const k1 = canonicalTrackKey("Sahiba (Official Video)", "Aditya Rikhari");
    const k2 = canonicalTrackKey("Sahiba | Official Audio", "Aditya Rikhari, Ankita Chhetri");
    assert.equal(k1, k2);
  });

  it("detects Indian regional scripts & languages accurately", () => {
    assert.equal(inferLanguageFromTrack({ title: "মেঘালী চুলি তাৰী", artist: "Zubeen Garg" }), "assamese");
    assert.equal(inferLanguageFromTrack({ title: "Mon Majhi Re", artist: "Arijit Singh", channel: "SVF" }), "bengali");
    assert.equal(inferLanguageFromTrack({ title: "Ashke", artist: "Karan Aujla & MXRCI" }), "punjabi");
    assert.equal(inferLanguageFromTrack({ title: "Raghukula Tilaka", artist: "Bheems", channel: "Saregama Telugu" }), "telugu");
  });

  it("scores rising tracks higher than stagnant tracks and never fabricates missing social score", () => {
    const now = Date.parse("2026-12-26T12:00:00Z");
    const earlier = Date.parse("2026-12-26T06:00:00Z");
    const meta = new Map([
      ["youtube_trending_in", { kind: "youtube", signal_type: "direct_trend" as const, reliability_weight: 0.94, label: "YouTube Trending IN" }],
      ["apple_rss_in", { kind: "apple_music", signal_type: "indirect_chart" as const, reliability_weight: 0.9, label: "Apple Music IN" }],
    ]);

    const prevObs: TrendObservationRecord[] = [
      {
        id: "p1", run_id: "r1", source_id: "youtube_trending_in", canonical_key: "k1", song_id: "s1",
        raw_title: "Hit", raw_artist: "A", external_id: "yt1", external_url: null, isrc: null,
        region: "IN", language_hint: "hindi", chart_rank: 18, raw_popularity: null,
        raw_views: 500_000, raw_likes: 20_000, raw_usage_count: null, normalized_score: 64, growth_delta: 0,
        observed_at: new Date(earlier).toISOString(),
      },
    ];
    const risingObs: TrendObservationRecord[] = [
      { ...prevObs[0], id: "c1", run_id: "r2", chart_rank: 4, raw_views: 1_900_000, observed_at: new Date(now).toISOString() },
      {
        id: "c2", run_id: "r2", source_id: "apple_rss_in", canonical_key: "k1", song_id: "s1",
        raw_title: "Hit", raw_artist: "A", external_id: "am1", external_url: null, isrc: null,
        region: "IN", language_hint: "hindi", chart_rank: 3, raw_popularity: null,
        raw_views: null, raw_likes: null, raw_usage_count: null, normalized_score: 96, growth_delta: 0,
        observed_at: new Date(now).toISOString(),
      },
    ];
    const staleObs: TrendObservationRecord[] = [
      { ...prevObs[0], id: "s1", run_id: "r2", chart_rank: 18, raw_views: 505_000, observed_at: new Date(now).toISOString() },
    ];

    const rising = computeTrendScore({
      song_id: "s1", language: "hindi", release_date: "2026-12-20",
      observations: risingObs, previousObservations: prevObs, sourceMetaById: meta, nowMs: now,
    });
    const stale = computeTrendScore({
      song_id: "s2", language: "hindi", release_date: "2025-01-01",
      observations: staleObs, previousObservations: prevObs, sourceMetaById: meta, nowMs: now,
    });

    assert.equal(rising.social_score, 0, "Must NEVER fabricate social_score when Meta /ig_audio is absent");
    assert.ok(rising.growth_score > stale.growth_score);
    assert.ok(rising.total_score > stale.total_score + 15);
    assert.ok(rising.reasons.some((r) => r.includes("Climbed") || r.includes("views/hr")));
  });

  it("honestly reports source capabilities and includes all 13 required automatic playlists", () => {
    const sources = buildDefaultSourceDefinitions();
    const ig = sources.find((s) => s.id === "instagram_reels_graph");
    assert.ok(ig);
    assert.equal(ig.signal_type, "social_api");
    assert.deepEqual(ig.requires_env, ["IG_USER_ID", "IG_ACCESS_TOKEN"]);

    const yt = sources.find((s) => s.id === "youtube_trending_in");
    assert.equal(yt?.signal_type, "direct_trend");

    const appleRss = sources.find((s) => s.id === "apple_rss_in");
    assert.equal(appleRss?.signal_type, "indirect_chart");
    assert.equal(appleRss?.configured, true);

    const requiredSlugs = [
      "instagram-reels-trending",
      "viral-right-now",
      "rising-hits",
      "global-top-tracks",
      "hindi-trending",
      "assamese-trending",
      "bengali-trending",
      "english-trending",
      "youtube-trending",
      "spotify-trending",
      "apple-music-trending",
      "weekly-discoveries",
      "new-and-rising",
    ];
    const definedSlugs = new Set(AUTO_TRENDING_PLAYLISTS.map((p) => p.slug));
    for (const slug of requiredSlugs) {
      assert.ok(definedSlugs.has(slug), `Missing required auto playlist: ${slug}`);
    }
  });

  it("maps mood tags to real-life occasions and rotates buckets safely within quota", () => {
    const tags = new Set(MOOD_OCCASION_CATALOG.map((m) => m.tag));
    assert.ok(tags.has("dance"));
    assert.ok(tags.has("chill"));
    assert.ok(tags.has("party"));
    assert.ok(tags.has("roadtrip"));
    assert.ok(tags.has("pop"));

    const dance = MOOD_OCCASION_CATALOG.find((m) => m.tag === "dance")!;
    assert.ok(/wedding|festival|sangeet/i.test(dance.occasion_hint));
    const chill = MOOD_OCCASION_CATALOG.find((m) => m.tag === "chill")!;
    assert.ok(/friend/i.test(chill.occasion_hint));

    const b1 = selectMoodBucketsForRun({ cursorSeed: 0, bucketCount: 2 });
    const b2 = selectMoodBucketsForRun({ cursorSeed: 2, bucketCount: 2 });
    assert.equal(b1.length, 2);
    assert.notEqual(b1[0].tag, b2[0].tag);

    const targeted = selectMoodBucketsForRun({ targetMoods: ["dance"] });
    assert.equal(targeted.length, 1);
    assert.equal(targeted[0].tag, "dance");
  });
});
