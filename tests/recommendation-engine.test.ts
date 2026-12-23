import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_RANKING_WEIGHTS,
  computeCompletion,
  deduplicateEvents,
  estimateSessionMood,
  runRecommendationPipeline,
  type RecBehaviorEvent,
  type RecSong,
} from "../src/lib/music/recommendation-engine.ts";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(NOW - d * 86400_000).toISOString();

const CATALOGUE: RecSong[] = [
  { song_id: "hi-love-1", title: "Apna Bana Le", artist: "Arijit Singh", language: "hindi", subtype: "romantic", energy: 4, bpm: 86, duration_sec: 261, tags: ["mood:love", "mood:romantic", "mood:chill"], youtube_ids: ["yt1"], fame: 5, approval_status: "approved", release_year: 2022, is_trending: true },
  { song_id: "hi-love-2", title: "Raataan Lambiyan", artist: "Jubin Nautiyal", language: "hindi", subtype: "romantic", energy: 4, bpm: 88, duration_sec: 230, tags: ["mood:love", "mood:romantic"], youtube_ids: ["yt2"], fame: 5, approval_status: "approved", release_year: 2021 },
  { song_id: "hi-love-3", title: "Satranga", artist: "Arijit Singh", language: "hindi", subtype: "romantic", energy: 4, bpm: 82, duration_sec: 271, tags: ["mood:love", "mood:chill"], youtube_ids: ["yt3"], fame: 5, approval_status: "approved", release_year: 2023 },
  { song_id: "hi-party-1", title: "Ghungroo", artist: "Vishal-Shekhar", language: "hindi", subtype: "dance", energy: 8, bpm: 120, duration_sec: 302, tags: ["mood:party", "mood:dance"], youtube_ids: ["yt4"], fame: 5, approval_status: "approved", release_year: 2019 },
  { song_id: "as-love-1", title: "Meghali Suli Tari", artist: "Zubeen Garg", language: "assamese", subtype: "romantic", energy: 4, bpm: 82, duration_sec: 280, tags: ["mood:love", "mood:romantic", "mood:chill"], youtube_ids: ["yt5"], fame: 4, approval_status: "approved", release_year: 2018 },
  { song_id: "as-love-2", title: "Soku Meli Saute", artist: "Zubeen Garg", language: "assamese", subtype: "romantic", energy: 4, bpm: 88, duration_sec: 217, tags: ["mood:love", "mood:romantic"], youtube_ids: ["yt6"], fame: 4, approval_status: "approved", release_year: 2017 },
  { song_id: "as-dance-1", title: "Kahili Puwate", artist: "Zubeen Garg & Zublee Baruah", language: "assamese", subtype: "bihu", energy: 8, bpm: 126, duration_sec: 245, tags: ["mood:dance", "mood:party"], youtube_ids: ["yt7"], fame: 4, approval_status: "approved", release_year: 2009 },
  { song_id: "bn-sad-1", title: "Ekhon Onek Raat", artist: "Anupam Roy", language: "bengali", subtype: "sad", energy: 3, bpm: 76, duration_sec: 254, tags: ["mood:sad", "mood:chill", "mood:late-night"], youtube_ids: ["yt8"], fame: 4, approval_status: "approved", release_year: 2015 },
  { song_id: "en-chill-1", title: "Die For You", artist: "The Weeknd", language: "english", subtype: "chill", energy: 5, bpm: 92, duration_sec: 260, tags: ["mood:chill", "mood:romantic", "mood:late-night"], youtube_ids: ["yt9"], fame: 5, approval_status: "approved", release_year: 2016 },
  { song_id: "en-chill-2", title: "Until I Found You", artist: "Stephen Sanchez", language: "english", subtype: "romantic", energy: 4, bpm: 94, duration_sec: 177, tags: ["mood:romantic", "mood:love", "mood:chill"], youtube_ids: ["yt10"], fame: 5, approval_status: "approved", release_year: 2022 },
  { song_id: "hi-short", title: "Short Clip", artist: "Clip", language: "hindi", subtype: "romantic", energy: 4, bpm: 90, duration_sec: 35, tags: ["mood:love"], youtube_ids: ["yt11"], approval_status: "approved" },
  { song_id: "hi-pending", title: "Unreleased Track", artist: "Pending Artist", language: "hindi", subtype: "romantic", energy: 4, bpm: 90, duration_sec: 220, tags: ["mood:love"], youtube_ids: ["yt12"], approval_status: "pending" },
  { song_id: "hi-rejected", title: "Unofficial Upload", artist: "Fake", language: "hindi", subtype: "romantic", energy: 4, bpm: 90, duration_sec: 220, tags: ["mood:love"], youtube_ids: ["yt13"], approval_status: "rejected" },
  { song_id: "hi-review", title: "Needs Review Track", artist: "Unknown", language: "hindi", subtype: "romantic", energy: 4, bpm: 90, duration_sec: 220, tags: ["mood:love"], youtube_ids: ["yt14"], approval_status: "needs_review" },
  { song_id: "hi-dup", title: "Apna Bana Le (Official)", artist: "Arijit Singh", language: "hindi", subtype: "romantic", energy: 4, bpm: 86, duration_sec: 261, tags: ["mood:love"], youtube_ids: ["yt1"], approval_status: "approved" },
];

describe("VYBE Instagram-Inspired Recommendation Engine", () => {
  it("weights sum strictly to 1.0", () => {
    const sum = Object.values(DEFAULT_RANKING_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-9, `Expected 1.0, got ${sum}`);
  });

  it("enforces strict language filtering without silent fallback", () => {
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "assamese", events: [], nowMs: NOW });
    assert.ok(res.queue.length >= 2);
    assert.ok(res.queue.every((q) => q.song.language === "assamese"));
  });

  it("returns empty catalogue reason instead of unrelated songs when filter has no matches", () => {
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "odia", explicitMood: "aggressive", events: [], nowMs: NOW });
    assert.equal(res.queue.length, 0);
    assert.ok(res.emptyCatalogueReason?.includes("odia"));
  });

  it("gives explicit mood priority over session mood", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_liked", created_at: hoursAgo(1) },
      { user_id: "u1", session_id: "s1", song_id: "hi-love-2", type: "song_completed", listened_sec: 230, duration_sec: 230, created_at: hoursAgo(1) },
    ];
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitMood: "party", events: evs, sessionSongIds: ["hi-love-1"], nowMs: NOW });
    assert.equal(res.sessionMood.source, "explicit_user");
    assert.equal(res.sessionMood.mood, "party");
    assert.ok(res.queue.every((q) => q.song.tags.includes("mood:party")));
  });

  it("blocks pending, rejected, needs_review, <60s & duplicate tracks", () => {
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "hindi", events: [], nowMs: NOW });
    const ids = new Set(res.queue.map((q) => q.song.song_id));
    assert.equal(ids.has("hi-pending"), false);
    assert.equal(ids.has("hi-rejected"), false);
    assert.equal(ids.has("hi-review"), false);
    assert.equal(ids.has("hi-short"), false);
    assert.equal(ids.has("hi-dup"), false);
  });

  it("infers session mood from real behavior with calibrated confidence", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_completed", listened_sec: 261, duration_sec: 261, created_at: hoursAgo(1) },
      { user_id: "u1", session_id: "s1", song_id: "as-love-1", type: "song_replayed", created_at: hoursAgo(0.5) },
      { user_id: "u1", session_id: "s1", song_id: "en-chill-2", type: "song_liked", created_at: hoursAgo(0.2) },
    ];
    const mood = estimateSessionMood({ sessionSongs: CATALOGUE, recentEvents: evs });
    assert.equal(mood.source, "session_behavior");
    assert.ok(mood.confidence > 0.5 && mood.confidence <= 0.95);
    assert.ok(["love", "romantic", "chill"].includes(mood.mood));
  });

  it("penalizes early skips more heavily than late skips and never bans after 1 skip", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "u1", session_id: "s1", song_id: "hi-love-2", type: "song_skipped", listened_sec: 6, duration_sec: 230, created_at: daysAgo(2) },
      { user_id: "u1", session_id: "s1", song_id: "hi-love-3", type: "song_skipped", listened_sec: 245, duration_sec: 271, created_at: daysAgo(2) },
    ];
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "hindi", explicitMood: "love", events: evs, nowMs: NOW });
    const early = res.queue.find((q) => q.song.song_id === "hi-love-2");
    const late = res.queue.find((q) => q.song.song_id === "hi-love-3");
    assert.ok(early && late, "Neither track should be permanently banned after 1 skip");
    assert.ok(early.penalties.earlySkip > late.penalties.earlySkip);
  });

  it("rewards replays and completions over unengaged tracks", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_replayed", created_at: daysAgo(3) },
      { user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_completed", listened_sec: 261, duration_sec: 261, created_at: daysAgo(3) },
    ];
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "hindi", explicitMood: "love", events: evs, nowMs: NOW });
    const replayed = res.queue.find((q) => q.song.song_id === "hi-love-1")!;
    const fresh = res.queue.find((q) => q.song.song_id === "hi-love-2")!;
    assert.ok(replayed.components.completionReplay > fresh.components.completionReplay);
  });

  it("keeps listening profiles strictly isolated per user", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "userA", session_id: "s1", song_id: "bn-sad-1", type: "song_liked", created_at: hoursAgo(2) },
      { user_id: "userB", session_id: "s2", song_id: "hi-party-1", type: "not_interested", created_at: hoursAgo(2) },
    ];
    const resA = runRecommendationPipeline(CATALOGUE, { userId: "userA", events: evs, nowMs: NOW });
    const resB = runRecommendationPipeline(CATALOGUE, { userId: "userB", events: evs, nowMs: NOW });
    assert.ok(resA.queue.find((q) => q.song.song_id === "hi-party-1")!.penalties.notInterested === 0);
    assert.ok(resB.sessionMood.mood !== "sad");
  });

  it("deduplicates duplicate idempotency keys and rapid retries", () => {
    const deduped = deduplicateEvents([
      { idempotency_key: "k1", user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_started", created_at: hoursAgo(1) },
      { idempotency_key: "k1", user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_started", created_at: hoursAgo(1) },
      { user_id: "u1", session_id: "s1", song_id: "hi-love-1", type: "live", created_at: new Date(NOW - 3595_000).toISOString() },
    ]);
    assert.equal(deduped.length, 1);
  });

  it("applies cooldown to recently played songs", () => {
    const evs: RecBehaviorEvent[] = [
      { user_id: "u1", session_id: "s1", song_id: "as-love-1", type: "song_started", created_at: hoursAgo(2) },
    ];
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "assamese", events: evs, cooldownHours: 12, nowMs: NOW });
    assert.equal(res.queue.some((q) => q.song.song_id === "as-love-1"), false);
  });

  it("avoids back-to-back identical artists when alternatives exist", () => {
    const res = runRecommendationPipeline(CATALOGUE, { userId: "u1", explicitLanguage: "hindi", explicitMood: "love", events: [], nowMs: NOW });
    assert.ok(res.queue.length >= 2);
    assert.notEqual(res.queue[0].song.artist, res.queue[1].song.artist);
  });

  it("computes completion ratios safely within [0, 1]", () => {
    assert.equal(computeCompletion(130, 260), 0.5);
    assert.equal(computeCompletion(500, 260), 1);
    assert.equal(computeCompletion(-10, 260), 0);
  });
});
