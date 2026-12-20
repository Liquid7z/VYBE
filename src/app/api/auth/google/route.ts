import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  if (isSupabaseConfigured()) {
    const sb = await createSupabaseServerClient();
    if (sb) {
      const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
      const { data, error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${origin}/api/auth/callback`,
        },
      });
      if (!error && data.url) {
        return NextResponse.redirect(data.url);
      }
    }
  }

  // Local / standalone mode -> redirect to dedicated Sign-In experience
  const next = req.nextUrl.searchParams.get("next") || "/";
  return NextResponse.redirect(new URL(`/auth?next=${encodeURIComponent(next)}`, req.url));
}
