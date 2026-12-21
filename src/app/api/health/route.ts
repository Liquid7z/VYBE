import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { computeCatalogCounts } from "@/lib/db/party-engine";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const [songs, categories] = await Promise.all([
      db.listSongs(),
      db.listCategories(false),
    ]);
    const { counts, unsure } = computeCatalogCounts(songs);
    return NextResponse.json({
      ok: true,
      driver: db.driver,
      supabaseConfigured: isSupabaseConfigured(),
      songCount: songs.length,
      categoriesCount: categories.length,
      unsureCount: unsure,
      languagesReady: Object.keys(counts).filter((k) => !k.includes(":")).length,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Health check failed" },
      { status: 500 },
    );
  }
}
