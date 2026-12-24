import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import type { ListeningContext } from "@/lib/music/audio-profile";
import { getRegionalLanguageBoosts, getTimeDayRotation } from "@/lib/music/rotation";
import { resolveUserRegion } from "@/lib/playlists/playlist-hub";
import { resolveTimeWindow } from "@/lib/music/recommendation/context";
import { loadRecommendationContext } from "@/lib/music/recommendation/server-loader";
import { runUnifiedRecommendationService } from "@/lib/music/recommendation/service";
import type { SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

/**
 * Unified Autoplay Next-Song API (powered by VYBE Recommendation Engine v2).
 * Calls the EXACT same shared recommendation service as /api/discover with
 * entryPoint: "autoplay" and full user profile + strict language/mood enforcement.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      seedSong?: SongCue;
      context?: ListeningContext;
      mood?: string | null;
      language?: string | null;
      region?: string | null;
      clientHour?: number | null;
      clientTimezone?: string | null;
      session?: string | null;
      exclude?: string[];
      skipped?: string[];
      recentPlayed?: { id: string; at: number }[];
      count?: number;
    };

    const seedSong = body.seedSong;
    if (!seedSong?.song_id) {
      return NextResponse.json({ error: "seedSong is required" }, { status: 400 });
    }

    const limit = Math.max(6, Math.min(20, Number(body.count) || 12));
    const sessionId = typeof body.session === "string" && body.session.trim() ? body.session.trim() : "anon";
    const identity = await getActiveSessionIdentity().catch(() => null);
    const region = resolveUserRegion(req.headers, body.region ?? null);
    const regionalBoosts = getRegionalLanguageBoosts(region.code);
    const rotation = getTimeDayRotation(new Date(), body.clientHour, body.clientTimezone);
    const timeWindow = resolveTimeWindow(body.clientHour, body.clientTimezone);

    const ctx = await loadRecommendationContext({
      verifiedUserId: identity?.uid ?? null,
      sessionId,
      clientRecentPlayed: body.recentPlayed,
      clientSkippedIds: body.skipped,
    });

    // Validate seed song against authoritative server-side catalogue record when present
    // so clients cannot spoof language/mood/approval fields on known tracks.
    const verifiedSeed = ctx.songsById.get(seedSong.song_id) ?? null;
    const effectiveSeed = verifiedSeed ?? seedSong;
    const excludeIds = new Set([...(body.exclude ?? []), effectiveSeed.song_id].filter(Boolean));
    const reqLang = (body.language ?? "").trim().toLowerCase();
    const reqMood = (body.mood ?? "").trim().toLowerCase();

    const result = runUnifiedRecommendationService({
      entryPoint: "autoplay",
      catalogue: ctx.allSongs,
      storedMetadata: ctx.storedMetadata,
      profile: ctx.profile,
      seedSong: effectiveSeed,
      coOccurrenceMap: ctx.coOccurrenceMap,
      globalPlayCounts: ctx.globalPlayCounts,
      globalSkipRates: ctx.globalSkipRates,
      unavailableSongIds: ctx.unavailableSongIds,
      trendingSongIds: ctx.trendingSongIds,
      nostalgicSongIds: ctx.nostalgicSongIds,
      explicitLanguage: reqLang && reqLang !== "all" ? reqLang : null,
      explicitMood: reqMood && reqMood !== "all" ? reqMood : null,
      context: body.context ?? "auto",
      excludeIds,
      timeWindow,
      rotationPreferredMoods: rotation.preferredMoods,
      regionalBoosts,
      limit,
      refreshSeed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0,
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
        model_version: result.modelVersion,
        session_mood: result.sessionMood,
        empty_reason: result.emptyCatalogueReason,
        coverage_signal: result.coverageSignal,
        diagnostics: {
          context: result.effectiveContext,
          avg_bpm_step: result.sequenceMetrics.avgBpmStep,
          avg_energy_step: result.sequenceMetrics.avgEnergyStep,
          artist_diversity_ratio: result.sequenceMetrics.artistDiversityRatio,
          filter: result.filterDiagnostics,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Autoplay failed" },
      { status: 500 },
    );
  }
}
