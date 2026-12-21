import { NextResponse } from "next/server";
import { getSupabaseAuthProviders, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const providers = await getSupabaseAuthProviders();
  return NextResponse.json(
    {
      ...providers,
      supabaseConfigured: isSupabaseConfigured(),
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
