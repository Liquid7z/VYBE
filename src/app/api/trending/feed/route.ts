import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { readTrendRuns, readTrendScores } from "@/lib/music/trending/storage";
import { AUTO_TRENDING_PLAYLISTS } from "@/lib/music/trending/types";

export const dynamic = "force-dynamic";

/**
 * Clean public read-only trending feed (approved playable tracks <= 6m only; zero secrets).
 * Powers user-facing Trending playlists, Rising Hits, Socially Popular & New Discoveries.
 */
export async function GET() {
  try {
    const db = await getDb();
    const [playlists, scores, runs] = await Promise.all([
      db.listSmartPlaylists(false),
      readTrendScores(),
      readTrendRuns(5),
    ]);

    const plBySlug = new Map(playlists.map((p) => [p.slug, p]));
    const trendingPlaylists = AUTO_TRENDING_PLAYLISTS.map((spec) => {
      const pl = plBySlug.get(spec.slug);
      return pl
        ? {
            ...pl,
            category: spec.category,
            song_count: pl.pinned_song_ids?.length ?? 0,
          }
        : null;
    }).filter((p): p is NonNullable<typeof p> => Boolean(p && p.song_count > 0));

    const sortedScores = Object.values(scores).sort((a, b) => b.total_score - a.total_score);
    const lastSync = runs.find((r) => r.status !== "running") ?? null;

    return NextResponse.json(
      {
        last_synced_at: lastSync?.finished_at ?? null,
        playlists: trendingPlaylists,
        rising: sortedScores
          .filter((s) => s.growth_score >= 55)
          .sort((a, b) => b.growth_score - a.growth_score)
          .slice(0, 12)
          .map(({ song_id, title, artist, language, artwork_url, total_score, growth_score, sources, reasons }) => ({
            song_id,
            title,
            artist,
            language,
            artwork_url,
            total_score,
            growth_score,
            sources,
            reasons,
          })),
      },
      { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=180" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load trending feed" },
      { status: 500 },
    );
  }
}
