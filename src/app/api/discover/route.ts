import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import type { ListeningContext } from "@/lib/music/audio-profile";
import {
  isSpotifyApiConfigured,
  readTrendingSyncState,
  triggerBackgroundTrendingSyncIfStale,
} from "@/lib/music/trending-sync";
import { getRegionalLanguageBoosts, getTimeDayRotation } from "@/lib/music/rotation";
import { resolveUserRegion } from "@/lib/playlists/playlist-hub";
import { runUnifiedRecommendationService } from "@/lib/music/recommendation/service";
import { loadRecommendationContext } from "@/lib/music/recommendation/server-loader";
import { resolveTimeWindow } from "@/lib/music/recommendation/context";

export const dynamic = "force-dynamic";

interface DiscoverRequestPayload {
  count?: number;
  fresh?: boolean;
  vibe?: string;
  context?: ListeningContext;
  mood?: string | null;
  language?: string | null;
  region?: string | null;
  clientHour?: number | null;
  clientTimezone?: string | null;
  session?: string | null;
  seedId?: string | null;
  nonce?: number;
  exclude?: string[];
  skipped?: string[];
  recentPlayed?: { id: string; at: number }[];
}

/**
 * Unified AI Discover API (powered by VYBE Recommendation Engine v2).
 * - Shares the EXACT same pipeline as /api/autoplay.
 * - NEVER stamps user-selected language/mood/official-verified tags onto unverified live tracks.
 * - NEVER silently switches language or mood when matching catalogue is insufficient.
 */
async function handleDiscover(payload: DiscoverRequestPayload, reqHeaders?: Headers) {
  triggerBackgroundTrendingSyncIfStale();

  const limit = Math.max(6, Math.min(40, Number.isFinite(payload.count) ? Number(payload.count) : 18));
  const sessionId = typeof payload.session === "string" && payload.session.trim() ? payload.session.trim() : "anon";
  const reqMood = (payload.mood ?? "").trim().toLowerCase();
  const reqLang = (payload.language ?? "").trim().toLowerCase();
  const hasLangFilter = Boolean(reqLang && reqLang !== "all");
  const hasMoodFilter = Boolean(reqMood && reqMood !== "all");

  const identity = await getActiveSessionIdentity().catch(() => null);
  const region = resolveUserRegion(reqHeaders ?? new Headers(), payload.region ?? null);
  const regionalBoosts = getRegionalLanguageBoosts(region.code);
  const rotation = getTimeDayRotation(new Date(), payload.clientHour, payload.clientTimezone);
  const timeWindow = resolveTimeWindow(payload.clientHour, payload.clientTimezone);

  const [ctx, syncState] = await Promise.all([
    loadRecommendationContext({
      verifiedUserId: identity?.uid ?? null,
      sessionId,
      clientRecentPlayed: payload.recentPlayed,
      clientSkippedIds: payload.skipped,
    }),
    readTrendingSyncState(),
  ]);

  const seedSong = payload.seedId ? ctx.songsById.get(payload.seedId) ?? null : null;
  const excludeIds = new Set((payload.exclude ?? []).filter(Boolean));

  const result = runUnifiedRecommendationService({
    entryPoint: "discover",
    catalogue: ctx.allSongs,
    storedMetadata: ctx.storedMetadata,
    profile: ctx.profile,
    seedSong,
    coOccurrenceMap: ctx.coOccurrenceMap,
    globalPlayCounts: ctx.globalPlayCounts,
    globalSkipRates: ctx.globalSkipRates,
    unavailableSongIds: ctx.unavailableSongIds,
    trendingSongIds: ctx.trendingSongIds,
    nostalgicSongIds: ctx.nostalgicSongIds,
    explicitLanguage: hasLangFilter ? reqLang : null,
    explicitMood: hasMoodFilter ? reqMood : null,
    context: payload.context ?? "auto",
    vibeQuery: payload.vibe ?? null,
    excludeIds,
    timeWindow,
    rotationPreferredMoods: rotation.preferredMoods,
    regionalBoosts,
    limit,
    refreshSeed: payload.nonce ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
    dailySeed: rotation.dailySeed,
    config: {
      weeklyDislikedCap: ctx.recConfig.weeklyDislikedCap,
      earlySkipSec: ctx.recConfig.earlySkipSec,
      accidentalSkipSec: ctx.recConfig.accidentalSkipSec,
      nearEndCompletionPct: ctx.recConfig.nearEndPct,
    },
  });

  return NextResponse.json(
    {
      cues: result.cues,
      remaining_catalog: Math.max(0, result.filterDiagnostics.eligibleCount - result.cues.length),
      unlimited: false,
      playback_mode: "single_official",
      model_version: result.modelVersion,
      mix_meta: {
        context: result.effectiveContext,
        anchor_mood: result.ranked[0]?.track.moodCluster ?? null,
        anchor_song: result.ranked[0]?.track.song.title ?? null,
        avg_bpm_step: result.sequenceMetrics.avgBpmStep,
        avg_energy_step: result.sequenceMetrics.avgEnergyStep,
        artist_diversity_ratio: result.sequenceMetrics.artistDiversityRatio,
        explore_slot_count: result.sequenceMetrics.exploreSlotCount,
        mood_flow: result.sequenceMetrics.moodFlow,
        genre_flow: result.sequenceMetrics.genreFlow,
        language_flow: result.sequenceMetrics.languageFlow,
        cooldown_filtered: result.filterDiagnostics.blockedCooldown,
        short_filtered: result.filterDiagnostics.blockedShort,
        unofficial_filtered: result.filterDiagnostics.blockedUnofficial + result.filterDiagnostics.blockedUnapproved,
        duplicate_filtered: result.filterDiagnostics.blockedDuplicate,
        unavailable_filtered: result.filterDiagnostics.blockedUnavailable,
        session_mood: result.sessionMood,
        rotation: {
          day: rotation.dayName,
          slot: rotation.slotId,
          time_window: timeWindow,
          label: rotation.label,
          preferred_moods: rotation.preferredMoods,
        },
        region: {
          code: region.code,
          label: region.label,
          source: region.source,
          boosts: regionalBoosts,
        },
        taste_summary: ctx.profile.summary,
        coverage_signal: result.coverageSignal,
        migration_fallback_active: ctx.migrationFallbackActive,
        trending_last_synced: syncState.last_synced_at,
        trending_sources: syncState.sources,
        spotify_connected: isSpotifyApiConfigured(),
        min_duration_sec: 60,
        official_only: true,
        strict_filters: {
          language: hasLangFilter ? reqLang : null,
          mood: hasMoodFilter ? reqMood : null,
          empty_match: result.cues.length === 0,
          message: result.emptyCatalogueReason,
        },
      },
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

export async function GET(req: NextRequest) {
  try {
    const excludeParam = req.nextUrl.searchParams.get("exclude") ?? "";
    const skippedParam = req.nextUrl.searchParams.get("skipped") ?? "";
    const countParam = Number(req.nextUrl.searchParams.get("count") ?? "18");

    return await handleDiscover(
      {
        count: countParam,
        fresh: req.nextUrl.searchParams.get("fresh") === "1",
        vibe: req.nextUrl.searchParams.get("vibe") ?? "",
        context: (req.nextUrl.searchParams.get("context") as ListeningContext) ?? "auto",
        mood: req.nextUrl.searchParams.get("mood") ?? null,
        language: req.nextUrl.searchParams.get("language") ?? null,
        region: req.nextUrl.searchParams.get("region") ?? null,
        clientHour: req.nextUrl.searchParams.has("hour") ? Number(req.nextUrl.searchParams.get("hour")) : null,
        session: req.nextUrl.searchParams.get("session"),
        seedId: req.nextUrl.searchParams.get("seed"),
        exclude: excludeParam.split(",").map((x) => x.trim()).filter(Boolean),
        skipped: skippedParam.split(",").map((x) => x.trim()).filter(Boolean),
      },
      req.headers,
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as DiscoverRequestPayload;
    return await handleDiscover(body, req.headers);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}
