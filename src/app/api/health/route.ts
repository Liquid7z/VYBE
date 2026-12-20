import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { computeCatalogCounts } from "@/lib/db/party-engine";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export async function GET() {
  const db = await getDb();
  const songs = await db.listSongs();
  const { counts, unsure } = computeCatalogCounts(songs);
  return NextResponse.json({
    ok: true,
    driver: db.driver,
    supabaseConfigured: isSupabaseConfigured(),
    songCount: songs.length,
    unsureCount: unsure,
    languagesReady: Object.keys(counts).filter((k) => !k.includes(":")).length,
  });
}
