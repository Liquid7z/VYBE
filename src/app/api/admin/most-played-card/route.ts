import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import {
  MOST_PLAYED_CONFIG_KEY,
  readMostPlayedConfig,
  type CustomRankEntry,
  type MostPlayedCardConfig,
} from "@/lib/music/most-played-config";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const config = await readMostPlayedConfig();
  return NextResponse.json({ config }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as Partial<MostPlayedCardConfig>;
    const prev = await readMostPlayedConfig();

    const cleanEntries: CustomRankEntry[] = Array.isArray(body.customEntries)
      ? body.customEntries
          .filter((e) => e && typeof e.song_id === "string" && e.song_id.trim())
          .map((e, idx) => ({
            song_id: e.song_id.trim(),
            rank: Math.max(1, Number(e.rank) || idx + 1),
            plays: Math.max(0, Math.round(Number(e.plays) || 0)),
            likes: Math.max(0, Math.round(Number(e.likes) || 0)),
          }))
          .slice(0, 10)
      : prev.customEntries;

    const next: MostPlayedCardConfig = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : prev.enabled,
      title: body.title !== undefined ? String(body.title).trim().slice(0, 60) || "Most Played Songs" : prev.title,
      limit: body.limit !== undefined ? Math.min(10, Math.max(1, Number(body.limit) || 5)) : prev.limit,
      useCustomValues:
        body.useCustomValues !== undefined ? Boolean(body.useCustomValues) : prev.useCustomValues,
      customEntries: cleanEntries,
    };

    if (isSupabaseConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        await sb.from("app_settings").upsert({
          key: MOST_PLAYED_CONFIG_KEY,
          value: next,
        });
      }
    }

    return NextResponse.json({ ok: true, config: next });
  } catch {
    return NextResponse.json({ error: "Failed to save card configuration" }, { status: 500 });
  }
}
