import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SongCue } from "../src/lib/domain/types.ts";
import {
  DEFAULT_RANKING_WEIGHTS,
  RECOMMENDATION_MODEL_VERSION,
  buildUserMusicProfile,
  classifySkipSeverity,
  computeCompletion,
  deduplicateCanonicalEvents,
  estimateSessionMood,
  evaluateQueueQuality,
  ndcgAtK,
  recallAtK,
  runUnifiedRecommendationService,
  toCanonicalEvent,
  type CanonicalMusicEvent,
} from "../src/lib/music/recommendation-engine.ts";

const NOW = Date.parse("2026-12-24T10:30:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

function song(overrides: Partial<SongCue> & { song_id: string; title: string; artist: string }): SongCue {
  return {
    youtube_ids: [`yt-${overrides.song_id}`],
    duration_sec: 240,
    entry_sec: 30,
    exit_sec: 95,
    play_full: false,
    era: "post2020",
    language: "hindi",
    subtype: "romantic",
    energy: 4,
    tags: ["mood:love", "mood:romantic", "official-verified"],
    style: "romantic",
    unsure: false,
    fame: 4,
    heat: [],
    is_active: true,
    ...overrides,
  };
}

const CATALOGUE: SongCue[] = [
  song({ song_id: "hi-love-1", title: "Apna Bana Le", artist: "Arijit Singh", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:romantic", "mood:chill", "official-verified"], fame: 5 }),
  song({ song_id: "hi-love-2", title: "Raataan Lambiyan", artist: "Jubin Nautiyal", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:romantic", "official-verified"], fame: 5 }),
  song({ song_id: "hi-love-3", title: "Satranga", artist: "Arijit Singh", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:chill", "official-verified"], fame: 5 }),
  song({ song_id: "hi-love-4", title: "Kesariya", artist: "Pritam, Arijit Singh", subtype: "romantic", energy: 5, tags: ["mood:love", "mood:romantic", "official-verified"], fame: 5 }),
  song({ song_id: "hi-love-remix", title: "Apna Bana Le (Official Remix)", artist: "Arijit Singh", subtype: "dance", energy: 8, tags: ["mood:party", "mood:dance", "official-verified"], youtube_ids: ["yt-hi-love-remix"] }),
  song({ song_id: "hi-dup", title: "Apna Bana Le (Official Video)", artist: "Arijit Singh", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:romantic"], youtube_ids: ["yt-hi-love-1"] }),
  song({ song_id: "hi-party-1", title: "Ghungroo", artist: "Vishal-Shekhar", subtype: "dance", energy: 8, tags: ["mood:party", "mood:dance", "official-verified"], fame: 5 }),
  song({ song_id: "hi-hiphop-1", title: "Seedha Makeover", artist: "KR$NA", subtype: "hiphop", energy: 8, tags: ["mood:hiphop", "mood:aggressive", "official-verified"], fame: 4 }),
  song({ song_id: "as-love-1", title: "Meghali Suli Tari", artist: "Zubeen Garg", language: "assamese", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:romantic", "mood:chill", "official-verified"], fame: 4 }),
  song({ song_id: "as-love-2", title: "Soku Meli Saute", artist: "Zubeen Garg", language: "assamese", subtype: "romantic", energy: 4, tags: ["mood:love", "mood:romantic", "official-verified"], fame: 4 }),
  song({ song_id: "as-dance-1", title: "Kahili Puwate", artist: "Zubeen Garg & Zublee Baruah", language: "assamese", subtype: "bihu", energy: 8, tags: ["mood:dance", "mood:party", "official-verified"], fame: 4 }),
  song({ song_id: "as-chill-1", title: "Mayabini", artist: "Papon", language: "assamese", subtype: "chill", energy: 3, tags: ["mood:chill", "mood:love", "official-verified"], fame: 4 }),
  song({ song_id: "bn-sad-1", title: "Ekhon Onek Raat", artist: "Anupam Roy", language: "bengali", subtype: "sad", energy: 3, tags: ["mood:sad", "mood:chill", "mood:late-night", "official-verified"], fame: 4 }),
  song({ song_id: "bn-love-1", title: "Amake Amar Moto", artist: "Anupam Roy", language: "bengali", subtype: "chill", energy: 4, tags: ["mood:chill", "mood:late-night", "official-verified"], fame: 4 }),
  song({ song_id: "en-chill-1", title: "Die For You", artist: "The Weeknd", language: "english", subtype: "chill", energy: 5, tags: ["mood:chill", "mood:romantic", "mood:late-night", "official-verified"], fame: 5 }),
  song({ song_id: "hi-short", title: "Short Clip", artist: "Clip", duration_sec: 35, tags: ["mood:love"], youtube_ids: ["yt-short"] }),
  song({ song_id: "hi-pending", title: "Pending Track", artist: "Pending", tags: ["mood:love"], youtube_ids: ["yt-pending"] }),
  song({ song_id: "hi-rejected", title: "Rejected Track", artist: "Fake", tags: ["mood:love"], youtube_ids: ["yt-rejected"] }),
  song({ song_id: "hi-review", title: "Review Track", artist: "Unknown", tags: ["mood:love"], youtube_ids: ["yt-review"] }),
  song({ song_id: "hi-slowed", title: "Apna Bana Le (Slowed + Reverb)", artist: "Edits", tags: ["mood:love"], youtube_ids: ["yt-slowed"] }),
];

const META: Record<string, { song_id: string; approval_status?: string; official_verified?: boolean }> = {
  "hi-pending": { song_id: "hi-pending", approval_status: "pending", official_verified: false },
  "hi-rejected": { song_id: "hi-rejected", approval_status: "rejected", official_verified: false },
  "hi-review": { song_id: "hi-review", approval_status: "needs_review", official_verified: false },
};

const SONGS_BY_ID = new Map(CATALOGUE.map((s) => [s.song_id, s]));

function ev(partial: Partial<CanonicalMusicEvent> & { type: CanonicalMusicEvent["type"]; session_id?: string; user_id?: string | null }): CanonicalMusicEvent {
  return {
    event_id: partial.event_id ?? `${Math.random().toString(36).slice(2)}`,
    idempotency_key: partial.idempotency_key ?? `${Math.random().toString(36).slice(2)}`,
    user_id: partial.user_id !== undefined ? partial.user_id : "user-a",
    session_id: partial.session_id ?? "sess-a",
    song_id: partial.song_id ?? null,
    type: partial.type,
    occurred_at: partial.occurred_at ?? hoursAgo(1),
    listened_sec: partial.listened_sec ?? null,
    duration_sec: partial.duration_sec ?? 240,
    completion_pct: partial.completion_pct ?? null,
    skip_position_sec: partial.skip_position_sec ?? null,
    playback_source: partial.playback_source ?? "discover",
    mood_context: partial.mood_context ?? null,
    language_context: partial.language_context ?? null,
  };
}

describe("VYBE Unified Recommendation Engine v2", () => {
  it("normalizes ranking weights strictly to 1.00 and exposes model version", () => {
    const sum = Object.values(DEFAULT_RANKING_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-9, `Expected 1.00, got ${sum}`);
    assert.equal(RECOMMENDATION_MODEL_VERSION, "vybe-rec-v2.0.0");
  });

  it("handles new-user cold start gracefully without crashing or leaking history", () => {
    const profile = buildUserMusicProfile({ userId: "brand-new", sessionId: "s-new", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    assert.equal(profile.isColdStart, true);
    const res = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, nowMs: NOW, limit: 8 });
    assert.ok(res.cues.length >= 5);
    assert.equal(res.sessionMood.calibrated, false);
    assert.equal(res.sessionMood.sufficientEvidence, false);
  });

  it("strictly isolates User A and User B profiles and events", () => {
    const sharedEvents: CanonicalMusicEvent[] = [
      ev({ user_id: "user-a", song_id: "bn-sad-1", type: "song_liked", occurred_at: hoursAgo(2) }),
      ev({ user_id: "user-a", song_id: "bn-sad-1", type: "song_completed", listened_sec: 240, duration_sec: 240, occurred_at: hoursAgo(2) }),
      ev({ user_id: "user-b", song_id: "hi-party-1", type: "not_interested", occurred_at: hoursAgo(2) }),
    ];
    const profileA = buildUserMusicProfile({ userId: "user-a", sessionId: "s1", events: sharedEvents, songsById: SONGS_BY_ID, nowMs: NOW });
    const profileB = buildUserMusicProfile({ userId: "user-b", sessionId: "s2", events: sharedEvents, songsById: SONGS_BY_ID, nowMs: NOW });
    assert.equal(profileA.likedSongIds.has("bn-sad-1"), true);
    assert.equal(profileA.notInterestedSongIds.has("hi-party-1"), false);
    assert.equal(profileB.likedSongIds.has("bn-sad-1"), false);
    assert.equal(profileB.notInterestedSongIds.has("hi-party-1"), true);
  });

  it("enforces strict Assamese and Bengali language filtering with zero violations", () => {
    const profile = buildUserMusicProfile({ userId: "u1", sessionId: "s1", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    const asRes = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "assamese", nowMs: NOW });
    const bnRes = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "bengali", nowMs: NOW });
    assert.ok(asRes.cues.length >= 3);
    assert.equal(evaluateQueueQuality(asRes, { expectedLanguage: "assamese" }).languageViolations, 0);
    assert.ok(bnRes.cues.length >= 2);
    assert.equal(evaluateQueueQuality(bnRes, { expectedLanguage: "bengali" }).languageViolations, 0);
  });

  it("gives explicit mood priority over inferred session mood and prevents cross-mood leaks", () => {
    const events = [
      ev({ song_id: "hi-love-1", type: "song_liked" }),
      ev({ song_id: "hi-love-2", type: "song_completed", listened_sec: 240 }),
      ev({ song_id: "hi-love-3", type: "song_replayed" }),
    ];
    const profile = buildUserMusicProfile({ userId: "user-a", sessionId: "sess-a", events, songsById: SONGS_BY_ID, nowMs: NOW });
    const res = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitMood: "party", nowMs: NOW });
    assert.equal(res.sessionMood.source, "explicit_user");
    assert.equal(res.sessionMood.mood, "party");
    assert.equal(evaluateQueueQuality(res, { expectedMood: "party" }).moodViolations, 0);
    assert.equal(res.cues.some((c) => c.song_id === "hi-hiphop-1"), false);
  });

  it("returns explicit empty-catalogue reason and admin coverage signal when no tracks match", () => {
    const profile = buildUserMusicProfile({ userId: "u1", sessionId: "s1", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    const res = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "odia", explicitMood: "aggressive", nowMs: NOW });
    assert.equal(res.cues.length, 0);
    assert.ok(res.emptyCatalogueReason?.includes("odia"));
    assert.equal(res.coverageSignal.needsAdminExpansion, true);
  });

  it("classifies accidental, early, mid & near-end skips accurately and never bans after 1 skip", () => {
    assert.equal(classifySkipSeverity({ listenedSec: 1.5, durationSec: 240 }), "accidental");
    assert.equal(classifySkipSeverity({ listenedSec: 8, durationSec: 240 }), "early");
    assert.equal(classifySkipSeverity({ listenedSec: 90, durationSec: 240 }), "mid");
    assert.equal(classifySkipSeverity({ listenedSec: 210, durationSec: 240 }), "near_end");

    const events = [
      ev({ song_id: "hi-love-2", type: "song_skipped", skip_position_sec: 7, listened_sec: 7, occurred_at: daysAgo(3) }),
      ev({ song_id: "hi-love-3", type: "song_skipped", skip_position_sec: 225, listened_sec: 225, occurred_at: daysAgo(3) }),
      ev({ song_id: "hi-love-4", type: "song_skipped", skip_position_sec: 1, listened_sec: 1, occurred_at: daysAgo(1) }),
    ];
    const profile = buildUserMusicProfile({ userId: "user-a", sessionId: "sess-a", events, songsById: SONGS_BY_ID, nowMs: NOW });
    assert.equal(profile.suppressedSongIds.size, 0, "Single skip must NEVER suppress a track");
    assert.equal(profile.artistRecentSkips.size, 1, "Accidental skip must not penalize artist");

    const res = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "hindi", explicitMood: "love", nowMs: NOW });
    const early = res.ranked.find((r) => r.track.song.song_id === "hi-love-2")!;
    const late = res.ranked.find((r) => r.track.song.song_id === "hi-love-3")!;
    const acc = res.ranked.find((r) => r.track.song.song_id === "hi-love-4")!;
    assert.ok(early.penalties.earlySkip > late.penalties.nearEndSkip);
    assert.equal(acc.penalties.earlySkip, 0);
  });

  it("applies temporary suppression on repeated early skips without banning liked tracks", () => {
    const events = [
      ev({ song_id: "hi-love-2", type: "song_skipped", skip_position_sec: 6, listened_sec: 6, occurred_at: hoursAgo(4) }),
      ev({ song_id: "hi-love-2", type: "song_skipped", skip_position_sec: 9, listened_sec: 9, occurred_at: hoursAgo(2) }),
      ev({ song_id: "hi-love-1", type: "song_liked", occurred_at: daysAgo(5) }),
      ev({ song_id: "hi-love-1", type: "song_skipped", skip_position_sec: 5, listened_sec: 5, occurred_at: hoursAgo(3) }),
      ev({ song_id: "hi-love-1", type: "song_skipped", skip_position_sec: 5, listened_sec: 5, occurred_at: hoursAgo(1) }),
    ];
    const profile = buildUserMusicProfile({ userId: "user-a", sessionId: "sess-a", events, songsById: SONGS_BY_ID, nowMs: NOW });
    assert.equal(profile.suppressedSongIds.has("hi-love-2"), true);
    assert.equal(profile.suppressedSongIds.has("hi-love-1"), false, "Liked song stays recoverable");
  });

  it("blocks pending, rejected, needs_review, <60s, unofficial, unavailable & duplicate tracks while preserving remixes", () => {
    const profile = buildUserMusicProfile({ userId: "u1", sessionId: "s1", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    const res = runUnifiedRecommendationService({
      entryPoint: "discover",
      catalogue: CATALOGUE,
      storedMetadata: META,
      profile,
      unavailableSongIds: new Set(["hi-love-4"]),
      nowMs: NOW,
      limit: 30,
    });
    const ids = new Set(res.cues.map((c) => c.song_id));
    assert.equal(ids.has("hi-pending"), false);
    assert.equal(ids.has("hi-rejected"), false);
    assert.equal(ids.has("hi-review"), false);
    assert.equal(ids.has("hi-short"), false);
    assert.equal(ids.has("hi-slowed"), false);
    assert.equal(ids.has("hi-dup"), false);
    assert.equal(ids.has("hi-love-4"), false);
    assert.equal(ids.has("hi-love-remix"), true, "Legitimate remix must remain distinct");
  });

  it("deduplicates retry keys while preserving legitimate later replays", () => {
    const e1 = toCanonicalEvent({ idempotency_key: "retry-key-1", verifiedUserId: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_started", occurred_at: hoursAgo(2) })!;
    const e1Dup = toCanonicalEvent({ idempotency_key: "retry-key-1", verifiedUserId: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_started", occurred_at: hoursAgo(2) })!;
    const eReplay = toCanonicalEvent({ idempotency_key: "replay-key-2", verifiedUserId: "u1", session_id: "s1", song_id: "hi-love-1", type: "song_replayed", occurred_at: hoursAgo(1) })!;
    const deduped = deduplicateCanonicalEvents([e1, e1Dup, eReplay]);
    assert.equal(deduped.length, 2);
  });

  it("keeps Discover and Autoplay consistent via the exact same unified pipeline", () => {
    const profile = buildUserMusicProfile({ userId: "u1", sessionId: "s1", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    const disc = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "assamese", nowMs: NOW });
    const auto = runUnifiedRecommendationService({ entryPoint: "autoplay", catalogue: CATALOGUE, storedMetadata: META, profile, seedSong: CATALOGUE[8], explicitLanguage: "assamese", excludeIds: new Set(["as-love-1"]), nowMs: NOW });
    assert.equal(disc.modelVersion, auto.modelVersion);
    assert.equal(evaluateQueueQuality(auto, { expectedLanguage: "assamese" }).languageViolations, 0);
    assert.ok(auto.cues.every((c) => c.song_id !== "as-love-1"));
  });

  it("avoids back-to-back identical artists and rewards smooth transitions", () => {
    const profile = buildUserMusicProfile({ userId: "u1", sessionId: "s1", events: [], songsById: SONGS_BY_ID, nowMs: NOW });
    const res = runUnifiedRecommendationService({ entryPoint: "discover", catalogue: CATALOGUE, storedMetadata: META, profile, explicitLanguage: "hindi", explicitMood: "love", nowMs: NOW });
    assert.ok(res.cues.length >= 2);
    assert.notEqual(res.cues[0].artist, res.cues[1].artist);
    assert.ok(res.sequenceMetrics.artistDiversityRatio >= 0.5);
  });

  it("requires minimum evidence for session mood inference and computes Recall@K / NDCG@K cleanly", () => {
    const oneEv = [ev({ song_id: "hi-love-1", type: "song_started" })];
    const low = estimateSessionMood({ recentEvents: oneEv, songsById: SONGS_BY_ID });
    assert.equal(low.sufficientEvidence, false);
    assert.equal(low.calibrated, false);

    assert.equal(computeCompletion(120, 240), 0.5);
    assert.equal(recallAtK(["a", "b", "c"], new Set(["b", "d"]), 3), 0.5);
    assert.ok(ndcgAtK(["b", "a", "c"], new Set(["b", "c"]), 3) > ndcgAtK(["a", "c", "b"], new Set(["b", "c"]), 3));
  });
});
