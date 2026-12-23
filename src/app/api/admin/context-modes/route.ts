import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import {
  CONTEXT_MODES_CONFIG_KEY,
  readContextModesConfig,
  type ContextModesConfig,
} from "@/lib/music/context-modes-config";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const config = await readContextModesConfig();
  return NextResponse.json({ config }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  try {
    const body = (await req.json()) as Partial<ContextModesConfig>;
    const prev = await readContextModesConfig();
    const next: ContextModesConfig = {
      riders: body.riders !== undefined ? Boolean(body.riders) : prev.riders,
      room: body.room !== undefined ? Boolean(body.room) : prev.room,
      party: body.party !== undefined ? Boolean(body.party) : prev.party,
    };
    if (isSupabaseConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        await sb.from("app_settings").upsert({
          key: CONTEXT_MODES_CONFIG_KEY,
          value: next,
        });
      }
    }
    return NextResponse.json({ ok: true, config: next });
  } catch {
    return NextResponse.json({ error: "Failed to save context modes config" }, { status: 500 });
  }
}
