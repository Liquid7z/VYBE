/**
 * VYBE Autonomous Trending Music Discovery & Playlist Engine — Orchestrator
 *
 * Pipeline:
 * 1. Acquire concurrency lock (prevents duplicate concurrent sync jobs).
 * 2. Poll enabled, non-excluded, configured sources matching the requested tier.
 * 3. Record raw time-series observations (enables real growth velocity Δ).
 * 4. Match & verify candidates across Spotify / Deezer / iTunes / YouTube.
 * 5. Enforce strict rules: duration [60s..360s], version safety, deduplication.
 * 6. Import high-confidence verified tracks; route questionable matches to review queue.
 * 7. Compute transparent normalized trend scores (never fabricates unavailable metrics).
 * 8. Refresh all 13 automatic trending playlists (never overwrites personal playlists).
 * 9. Persist full run metrics, source stats, error logs & next scheduled sync timestamp.
 */

import { randomBytes } from "node:crypto";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { getDb } from "@/lib/db/repository";
import type { SongCue } from "@/lib/domain/types";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { matchAndVerifyCandidate } from "./matcher";
import { updateAutomaticTrendingPlaylists, type PlaylistSyncSummary } from "./playlists";
import {
  canonicalTrackKey,
  classifyTrackVersion,
  deriveAccurateMoodTags,
  inferLanguageFromTrack,
  isDurationEligible,
  normalizeText,
  slugifySongId,
  splitPrimaryArtist,
} from "./quality";
import { computeTrendScore } from "./scoring";
import { fetchSourceCandidates, isSourceConfigured, SOURCE_CATALOG } from "./sources";
import {
  appendObservations,
  readRecentObservations,
  readTrendConfig,
  readTrendReviewQueue,
  readTrendRuns,
  readTrendScores,
  readTrendSources,
  saveTrendRun,
  writeTrendReviewQueue,
  writeTrendScores,
  writeTrendSources,
} from "./storage";
import type {
  RawTrendCandidate,
  SyncTier,
  TrendObservationRecord,
  TrendReviewItem,
  TrendScoreBreakdown,
  TrendSourceRunStat,
  TrendSyncRunRecord,
} from "./types";

const STALE_LOCK_MS = 12 * 60_000;
let activePromise: Promise<{ run: TrendSyncRunRecord; playlists: PlaylistSyncSummary[] }> | null = null;

async function writeProfiles(profiles: Record<string, unknown>) {
  if (!isSupabaseAdminDbConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    { key: "track_audio_profiles", value: profiles, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
}

function shouldIncludeSourceForTier(sourceTier: SyncTier, runTier: SyncTier): boolean {
  if (runTier === "weekly" || runTier === "daily") return true;
  return sourceTier === "light";
}

function computeNextSyncIso(tier: SyncTier, lightHours: number, dailyHours: number): string {
  const hrs = tier === "light" ? lightHours : dailyHours;
  return new Date(Date.now() + hrs * 3_600_000).toISOString();
}

function buildSourceStatsPlaceholder(id: string, label: string, signalType: TrendSourceRunStat["signal_type"]): TrendSourceRunStat {
  return {
    source_id: id,
    label,
    signal_type: signalType,
    status: "ok",
    discovered: 0,
    imported: 0,
    updated: 0,
    duplicates: 0,
    duration_rejected: 0,
    failed_matches: 0,
    review_queued: 0,
    duration_ms: 0,
    error: null,
  };
}

export async function runAutonomousTrendingSync(opts?: {
  tier?: SyncTier;
  triggeredBy?: string;
  force?: boolean;
  sourceIds?: string[];
  targetMoods?: string[];
  allowYoutubeSearch?: boolean;
}): Promise<{ run: TrendSyncRunRecord; playlists: PlaylistSyncSummary[]; skippedReason?: string }> {
  const tier: SyncTier = opts?.tier ?? "light";
  const triggeredBy = opts?.triggeredBy ?? "cron";

  // In-process single-flight guard
  if (activePromise) {
    const res = await activePromise;
    return { ...res, skippedReason: "joined_active_sync" };
  }

  // Persistent DB lock guard (prevents duplicate concurrent runs across serverless instances)
  if (!opts?.force) {
    const recentRuns = await readTrendRuns(3);
    const activeRun = recentRuns.find(
      (r) => r.status === "running" && Date.now() - Date.parse(r.started_at) < STALE_LOCK_MS,
    );
    if (activeRun) {
      return { run: activeRun, playlists: [], skippedReason: "concurrent_sync_locked" };
    }
  }

  const work = async () => {
    const runId = `tr_${Date.now()}_${randomBytes(4).toString("hex")}`;
    const startedAt = new Date().toISOString();
    const config = await readTrendConfig();
    const sources = await readTrendSources();
    const excludedSet = new Set(config.excluded_source_ids);
    const requestedSet = opts?.sourceIds?.length ? new Set(opts.sourceIds) : null;

    const run: TrendSyncRunRecord = {
      id: runId,
      tier,
      triggered_by: triggeredBy,
      status: "running",
      sources_attempted: [],
      source_stats: {},
      discovered_count: 0,
      imported_count: 0,
      updated_count: 0,
      duplicates_rejected: 0,
      duration_rejected: 0,
      failed_matches: 0,
      awaiting_review: 0,
      playlists_updated: 0,
      error_log: [],
      started_at: startedAt,
      finished_at: null,
    };
    await saveTrendRun(run);

    const sourceMetaById = new Map(
      sources.map((s) => [
        s.id,
        { kind: s.kind, signal_type: s.signal_type, reliability_weight: s.reliability_weight, label: s.label },
      ]),
    );

    const collectedCandidates: RawTrendCandidate[] = [];
    const nextSources = sources.map((s) => ({ ...s }));
    const srcIdxById = new Map(nextSources.map((s, i) => [s.id, i]));

    // Step 1: Fetch candidates independently from each configured, enabled source
    for (const src of nextSources) {
      const desc = SOURCE_CATALOG.find((d) => d.id === src.id);
      if (!desc || desc.id === "deezer_metadata") continue;
      if (requestedSet && !requestedSet.has(src.id)) continue;

      const stat = buildSourceStatsPlaceholder(src.id, src.label, src.signal_type);
      run.source_stats[src.id] = stat;

      if (src.excluded || excludedSet.has(src.id)) {
        stat.status = "skipped_excluded";
        src.last_status = "skipped_excluded";
        continue;
      }
      if (!src.enabled) {
        stat.status = "skipped_disabled";
        continue;
      }
      if (!isSourceConfigured(desc)) {
        stat.status = "not_configured";
        src.last_status = "not_configured";
        continue;
      }
      if (!opts?.force && !requestedSet && !shouldIncludeSourceForTier(src.sync_tier, tier)) {
        continue;
      }

      run.sources_attempted.push(src.id);
      const res = await fetchSourceCandidates(src.id, { targetMoods: opts?.targetMoods });
      stat.duration_ms = res.duration_ms;

      if (res.status === "not_configured") {
        stat.status = "not_configured";
        src.last_status = "not_configured";
        continue;
      }
      if (res.status === "error") {
        stat.status = "error";
        stat.error = res.error ?? "source_error";
        src.last_status = "error";
        src.last_error = stat.error;
        run.error_log.push(`[${src.label}] ${stat.error}`);
        continue;
      }

      stat.status = "ok";
      stat.discovered = res.candidates.length;
      src.last_status = "ok";
      src.last_error = null;
      src.last_synced_at = new Date().toISOString();
      src.next_sync_at = computeNextSyncIso(src.sync_tier, config.light_interval_hours, config.daily_interval_hours);
      src.total_discovered += res.candidates.length;
      run.discovered_count += res.candidates.length;
      collectedCandidates.push(...res.candidates);
    }

    // Step 2: Load existing catalogue, audio profiles, previous observations & review queue
    const db = await getDb();
    const [existingSongs, rawProfiles, prevObservations, existingReviews, prevScores] = await Promise.all([
      db.listSongs({ includeInactive: true }),
      readTrackAudioProfiles(),
      readRecentObservations(1000),
      readTrendReviewQueue(),
      readTrendScores(),
    ]);
    const profiles = { ...(rawProfiles as unknown as Record<string, Record<string, unknown>>) };

    const songByYt = new Map<string, SongCue>();
    const songByIsrc = new Map<string, SongCue>();
    const songByCanonical = new Map<string, SongCue>();
    const songByTitle = new Map<string, SongCue>();
    for (const s of existingSongs) {
      for (const yt of s.youtube_ids ?? []) songByYt.set(yt, s);
      const pIsrc = typeof profiles[s.song_id]?.isrc === "string" ? String(profiles[s.song_id].isrc).toUpperCase() : null;
      if (pIsrc) songByIsrc.set(pIsrc, s);
      songByCanonical.set(canonicalTrackKey(s.title, s.artist), s);
      const nt = normalizeText(s.title);
      if (nt && !songByTitle.has(nt)) songByTitle.set(nt, s);
    }

    const existingReviewKeys = new Set(
      existingReviews.filter((r) => r.status === "pending").map((r) => `${r.source_id}::${r.canonical_key}`),
    );
    const newReviews: TrendReviewItem[] = [];
    const newObservations: TrendObservationRecord[] = [];
    const seenInRunCanonical = new Set<string>();
    const allowYtSearch = opts?.allowYoutubeSearch ?? tier !== "weekly";
    let ytSearchBudget = tier === "daily" ? 18 : 10; // Protect YouTube search quota!

    // Step 3: Process & deduplicate candidates (prioritize highest chart ranks first)
    const ordered = [...collectedCandidates].sort(
      (a, b) => (a.chart_rank ?? 999) - (b.chart_rank ?? 999),
    );

    const touchedSongIds = new Set<string>();
    const observationsBySong = new Map<string, TrendObservationRecord[]>();

    for (const cand of ordered) {
      const stat = run.source_stats[cand.source_id];
      const ver = classifyTrackVersion(cand.title, cand.artist);
      const cKey = canonicalTrackKey(cand.title, cand.artist, ver);

      // Block slowed/sped-up/mashup/unofficial versions immediately
      if (ver === "slowed" || ver === "sped_up" || ver === "mashup" || ver === "unofficial") {
        if (stat) stat.duplicates += 1;
        run.duplicates_rejected += 1;
        continue;
      }

      // Check existing duration early when source provides it
      if (cand.duration_sec !== undefined && cand.duration_sec !== null) {
        const dc = isDurationEligible(cand.duration_sec, {
          minSec: config.min_duration_sec,
          maxSec: config.max_duration_sec,
        });
        if (!dc.ok) {
          if (stat) stat.duration_rejected += 1;
          run.duration_rejected += 1;
          continue;
        }
      }

      // Quick match against existing catalogue BEFORE spending external API calls
      let matchedSong =
        (cand.youtube_id ? songByYt.get(cand.youtube_id) : undefined) ??
        (cand.isrc ? songByIsrc.get(cand.isrc.toUpperCase()) : undefined) ??
        songByCanonical.get(cKey) ??
        undefined;

      // Exact normalized title check only if primary artist overlaps (prevents colliding distinct songs like "Levels")
      if (!matchedSong) {
        const titleHit = songByTitle.get(normalizeText(cand.title));
        if (titleHit && splitPrimaryArtist(titleHit.artist) === splitPrimaryArtist(cand.artist)) {
          matchedSong = titleHit;
        }
      }

      if (matchedSong) {
        // Record real observation against existing matched song (powers growth velocity!)
        const obs: TrendObservationRecord = {
          id: `obs_${runId}_${randomBytes(3).toString("hex")}`,
          run_id: runId,
          source_id: cand.source_id,
          canonical_key: cKey,
          song_id: matchedSong.song_id,
          raw_title: cand.title,
          raw_artist: cand.artist,
          external_id: cand.external_id,
          external_url: cand.external_url,
          isrc: cand.isrc ?? (typeof profiles[matchedSong.song_id]?.isrc === "string" ? String(profiles[matchedSong.song_id].isrc) : null),
          region: cand.region,
          language_hint: cand.language_hint,
          chart_rank: cand.chart_rank ?? null,
          raw_popularity: cand.raw_popularity ?? null,
          raw_views: cand.raw_views ?? null,
          raw_likes: cand.raw_likes ?? null,
          raw_usage_count: cand.raw_usage_count ?? null,
          normalized_score: cand.chart_rank ? Math.max(0, 100 - (cand.chart_rank - 1) * 2) : cand.raw_popularity ?? 0,
          growth_delta: 0,
          observed_at: cand.observed_at,
        };
        newObservations.push(obs);
        const list = observationsBySong.get(matchedSong.song_id) ?? [];
        list.push(obs);
        observationsBySong.set(matchedSong.song_id, list);
        touchedSongIds.add(matchedSong.song_id);

        if (cand.release_date && !profiles[matchedSong.song_id]?.release_date) {
          profiles[matchedSong.song_id] = {
            ...(profiles[matchedSong.song_id] ?? { song_id: matchedSong.song_id }),
            release_date: cand.release_date,
            updated_at: new Date().toISOString(),
          };
        }
        if (stat) stat.updated += 1;
        run.updated_count += 1;
        continue;
      }

      // Deduplicate unseen candidates within the same run
      if (seenInRunCanonical.has(cKey)) {
        if (stat) stat.duplicates += 1;
        run.duplicates_rejected += 1;
        continue;
      }
      seenInRunCanonical.add(cKey);

      // Respect import cap per run (still log observations for scoring!)
      if (run.imported_count >= config.max_new_imports_per_run) {
        continue;
      }

      const canSearchYt = allowYtSearch && ytSearchBudget > 0 && !cand.youtube_id;
      if (canSearchYt) ytSearchBudget -= 1;

      const enriched = await matchAndVerifyCandidate(cand, { allowYoutubeSearch: canSearchYt });

      // Enforce strict post-match duration rule [60s, 360s]
      const durCheck = isDurationEligible(enriched.duration_sec, {
        minSec: config.min_duration_sec,
        maxSec: config.max_duration_sec,
      });
      if (!durCheck.ok) {
        if (stat) stat.duration_rejected += 1;
        run.duration_rejected += 1;
        continue;
      }

      // Re-check deduplication after canonical enrichment (ISRC / YT ID / standardized title)
      const enrichedKey = canonicalTrackKey(enriched.title, enriched.artist, enriched.version_class);
      const postDup =
        (enriched.youtube_id ? songByYt.get(enriched.youtube_id) : undefined) ??
        (enriched.isrc ? songByIsrc.get(enriched.isrc.toUpperCase()) : undefined) ??
        songByCanonical.get(enrichedKey);
      if (postDup) {
        const obs: TrendObservationRecord = {
          id: `obs_${runId}_${randomBytes(3).toString("hex")}`,
          run_id: runId,
          source_id: cand.source_id,
          canonical_key: enrichedKey,
          song_id: postDup.song_id,
          raw_title: cand.title,
          raw_artist: cand.artist,
          external_id: cand.external_id,
          external_url: cand.external_url,
          isrc: enriched.isrc,
          region: cand.region,
          language_hint: cand.language_hint,
          chart_rank: cand.chart_rank ?? null,
          raw_popularity: enriched.popularity ?? cand.raw_popularity ?? null,
          raw_views: cand.raw_views ?? null,
          raw_likes: cand.raw_likes ?? null,
          raw_usage_count: cand.raw_usage_count ?? null,
          normalized_score: cand.chart_rank ? Math.max(0, 100 - (cand.chart_rank - 1) * 2) : enriched.popularity ?? 0,
          growth_delta: 0,
          observed_at: cand.observed_at,
        };
        newObservations.push(obs);
        const list = observationsBySong.get(postDup.song_id) ?? [];
        list.push(obs);
        observationsBySong.set(postDup.song_id, list);
        touchedSongIds.add(postDup.song_id);
        if (stat) stat.duplicates += 1;
        run.duplicates_rejected += 1;
        continue;
      }

      // Unplayable or unverified metadata -> failed match or review queue
      if (!enriched.youtube_id) {
        if (stat) stat.failed_matches += 1;
        run.failed_matches += 1;
        continue;
      }

      const needsReview =
        !enriched.official_verified ||
        enriched.confidence < config.auto_import_confidence ||
        enriched.version_class === "remix" ||
        enriched.version_class === "live";

      if (needsReview) {
        if (enriched.confidence >= config.review_confidence && !existingReviewKeys.has(`${cand.source_id}::${enrichedKey}`)) {
          existingReviewKeys.add(`${cand.source_id}::${enrichedKey}`);
          newReviews.push({
            id: `rev_${Date.now()}_${randomBytes(3).toString("hex")}`,
            source_id: cand.source_id,
            canonical_key: enrichedKey,
            raw_title: enriched.title,
            raw_artist: enriched.artist,
            external_id: cand.external_id,
            external_url: cand.external_url ?? `https://www.youtube.com/watch?v=${enriched.youtube_id}`,
            matched_song_id: null,
            candidate: {
              ...cand,
              title: enriched.title,
              artist: enriched.artist,
              artwork_url: enriched.artwork_url,
              duration_sec: enriched.duration_sec,
              isrc: enriched.isrc,
              bpm: enriched.bpm,
              release_date: enriched.release_date,
              version_class: enriched.version_class,
              verified_youtube_id: enriched.youtube_id,
              verified_channel: enriched.official_channel,
            },
            reason: !enriched.official_verified
              ? `Unverified channel: ${enriched.official_channel || "unknown"}`
              : enriched.version_class !== "original"
                ? `Alternate version detected (${enriched.version_class})`
                : `Low match confidence (${Math.round(enriched.confidence * 100)}%)`,
            confidence: enriched.confidence,
            status: "pending",
            reviewed_by: null,
            reviewed_at: null,
            created_at: new Date().toISOString(),
          });
          if (stat) stat.review_queued += 1;
          run.awaiting_review += 1;
        } else {
          if (stat) stat.failed_matches += 1;
          run.failed_matches += 1;
        }
        continue;
      }

      // Verified official single inside [60s, 360s] -> Import cleanly into Supabase!
      const lang = inferLanguageFromTrack({
        title: enriched.title,
        artist: enriched.artist,
        channel: enriched.official_channel,
        genreHint: enriched.genre_hint,
        languageHint: cand.language_hint,
      });
      const dur = Math.round(enriched.duration_sec!);
      const energy = enriched.bpm ? Math.max(4, Math.min(9, Math.round((enriched.bpm - 62) / 9.5))) : 7;
      const moods = [
        ...new Set([
          ...(cand.tag_hint ? [cand.tag_hint.toLowerCase()] : []),
          ...deriveAccurateMoodTags({
            title: enriched.title,
            artist: enriched.artist,
            genreHint: enriched.genre_hint,
            energy,
            bpm: enriched.bpm,
          }),
        ]),
      ];
      const entrySec = Math.round(Math.max(15, Math.min(dur * 0.25, 48)));
      const exitSec = Math.min(dur - 10, entrySec + 62);
      const songId = slugifySongId(enriched.title, enriched.artist, enriched.youtube_id.slice(0, 5));
      const relYear = enriched.release_date ? Number(enriched.release_date.slice(0, 4)) : 2026;
      const era = relYear >= 2020 ? "post2020" : relYear >= 2010 ? "2010s" : "2000s";

      try {
        const saved = await db.upsertSong({
          song_id: songId,
          title: enriched.title.slice(0, 140),
          artist: enriched.artist.slice(0, 160),
          youtube_ids: [enriched.youtube_id],
          preview_url: enriched.preview_url,
          artwork_url: enriched.artwork_url,
          duration_sec: dur,
          entry_sec: entrySec,
          exit_sec: exitSec,
          play_full: false,
          era,
          language: lang,
          subtype: moods[0] || "pop",
          energy,
          tags: [
            ...new Set([
              "official-verified",
              "admin-approved",
              "trend-engine",
              "trending-2026",
              ...moods.map((m) => `mood:${m}`),
            ]),
          ],
          style: moods[0] || "pop",
          unsure: false,
          fame: (cand.chart_rank ?? 99) <= 5 ? 5 : (cand.chart_rank ?? 99) <= 15 ? 4 : 3,
          heat: deterministicHeat(`${songId}:${enriched.title}`, energy),
          source: `trend:${cand.source_kind}`,
          is_active: true,
        });

        profiles[saved.song_id] = {
          ...(profiles[saved.song_id] ?? { song_id: saved.song_id }),
          song_id: saved.song_id,
          bpm: enriched.bpm,
          energy: Number((energy / 10).toFixed(2)),
          popularity: enriched.popularity,
          isrc: enriched.isrc,
          album: enriched.album,
          release_date: enriched.release_date,
          official_channel: enriched.official_channel,
          official_verified: true,
          artwork_verified: Boolean(enriched.artwork_url),
          metadata_source: enriched.metadata_source,
          feature_source: enriched.metadata_source,
          youtube_views: cand.raw_views ?? null,
          chart_rank: cand.chart_rank ?? null,
          trending_source: cand.source_label,
          approval_status: "approved",
          moods,
          updated_at: new Date().toISOString(),
        };

        const obs: TrendObservationRecord = {
          id: `obs_${runId}_${randomBytes(3).toString("hex")}`,
          run_id: runId,
          source_id: cand.source_id,
          canonical_key: enrichedKey,
          song_id: saved.song_id,
          raw_title: saved.title,
          raw_artist: saved.artist,
          external_id: cand.external_id,
          external_url: cand.external_url,
          isrc: enriched.isrc,
          region: cand.region,
          language_hint: lang,
          chart_rank: cand.chart_rank ?? null,
          raw_popularity: enriched.popularity ?? cand.raw_popularity ?? null,
          raw_views: cand.raw_views ?? null,
          raw_likes: cand.raw_likes ?? null,
          raw_usage_count: cand.raw_usage_count ?? null,
          normalized_score: cand.chart_rank ? Math.max(0, 100 - (cand.chart_rank - 1) * 2) : enriched.popularity ?? 0,
          growth_delta: 0,
          observed_at: cand.observed_at,
        };
        newObservations.push(obs);
        observationsBySong.set(saved.song_id, [obs]);
        touchedSongIds.add(saved.song_id);

        songByYt.set(enriched.youtube_id, saved);
        if (enriched.isrc) songByIsrc.set(enriched.isrc.toUpperCase(), saved);
        songByCanonical.set(enrichedKey, saved);
        songByTitle.set(normalizeText(saved.title), saved);
        existingSongs.push(saved);

        if (stat) stat.imported += 1;
        const si = srcIdxById.get(cand.source_id);
        if (si !== undefined) nextSources[si].total_imported += 1;
        run.imported_count += 1;
      } catch (err) {
        if (stat) stat.failed_matches += 1;
        run.failed_matches += 1;
        run.error_log.push(`[upsert:${enriched.title}] ${err instanceof Error ? err.message : "db_error"}`);
      }
    }

    // Step 4: Compute transparent normalized trend scores for touched songs (preserve existing non-decayed scores)
    const nowMs = Date.now();
    const nextScores: Record<string, TrendScoreBreakdown> = { ...prevScores };
    const songById = new Map(existingSongs.map((s) => [s.song_id, s]));

    // Prune decayed scores older than decay_days during weekly cleanup
    if (tier === "weekly") {
      const decayCutoff = nowMs - config.decay_days * 86_400_000;
      for (const [sid, sc] of Object.entries(nextScores)) {
        if (Date.parse(sc.observed_at) < decayCutoff) delete nextScores[sid];
      }
    }

    for (const songId of touchedSongIds) {
      const song = songById.get(songId);
      if (!song) continue;
      const curObs = observationsBySong.get(songId) ?? [];
      const prevObs = prevObservations.filter((o) => o.song_id === songId && o.run_id !== runId);
      const breakdown = computeTrendScore({
        song_id: songId,
        language: song.language,
        release_date: typeof profiles[songId]?.release_date === "string" ? String(profiles[songId].release_date) : null,
        observations: curObs,
        previousObservations: prevObs,
        sourceMetaById,
        nowMs,
      });
      nextScores[songId] = {
        ...breakdown,
        title: song.title,
        artist: song.artist,
        language: song.language,
        artwork_url: song.artwork_url ?? null,
      };
    }

    // Step 5: Persist observations, profiles, review queue, scores, sources & automatic playlists
    await Promise.all([
      appendObservations(newObservations),
      writeProfiles(profiles),
      newReviews.length > 0 ? writeTrendReviewQueue([...newReviews, ...existingReviews]) : Promise.resolve(),
      writeTrendScores(nextScores),
      writeTrendSources(nextSources),
    ]);

    const playlistSummaries = await updateAutomaticTrendingPlaylists({
      allSongs: existingSongs,
      scores: nextScores,
      profiles: profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null; release_date?: string | null }>,
      decayDays: config.decay_days,
      maxDurationSec: config.max_duration_sec,
      minDurationSec: config.min_duration_sec,
      nowMs,
    });

    run.playlists_updated = playlistSummaries.filter((p) => p.updated).length;
    const anyError = run.error_log.length > 0;
    const anyOk = Object.values(run.source_stats).some((s) => s.status === "ok");
    run.status = anyError ? (anyOk ? "partial" : "failed") : "succeeded";
    run.finished_at = new Date().toISOString();
    await saveTrendRun(run);

    return { run, playlists: playlistSummaries };
  };

  activePromise = work().finally(() => {
    activePromise = null;
  });
  return activePromise;
}
