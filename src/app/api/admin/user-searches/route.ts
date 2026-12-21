import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ searches: [] });
  }
  const sb = createSupabaseAdminClient();
  if (!sb) return NextResponse.json({ searches: [] });
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", "user_searched_songs")
    .maybeSingle();
  const searches = Array.isArray(data?.value) ? data.value : [];
  return NextResponse.json({ searches });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const songId = req.nextUrl.searchParams.get("song_id");
  if (!songId) return NextResponse.json({ error: "Missing song_id" }, { status: 400 });

  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", "user_searched_songs")
        .maybeSingle();
      const list = Array.isArray(data?.value) ? data.value : [];
      const next = list.filter((x: { song_id?: string }) => x.song_id !== songId);
      await sb.from("app_settings").upsert(
        { key: "user_searched_songs", value: next, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    }
  }
  return NextResponse.json({ ok: true });
}
