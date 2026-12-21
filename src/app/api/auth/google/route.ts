import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseServerClient,
  getPublicOrigin,
  getSupabaseAuthProviders,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export async function GET(req: NextRequest) {
  const next = sanitizeNext(req.nextUrl.searchParams.get("next"));
  const origin = getPublicOrigin(req);

  if (isSupabaseConfigured()) {
    const providers = await getSupabaseAuthProviders();
    if (!providers.google) {
      // Google OAuth is disabled in Supabase Auth -> go directly to email/password sign-in
      return NextResponse.redirect(`${origin}/auth?next=${encodeURIComponent(next)}`);
    }

    try {
      const sb = await createSupabaseServerClient();
      if (sb) {
        const { data, error } = await sb.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: `${origin}/api/auth/callback?next=${encodeURIComponent(next)}`,
          },
        });
        if (!error && data.url) {
          return NextResponse.redirect(data.url);
        }
      }
    } catch (err) {
      console.warn(
        "[VYBE AUTH] Google OAuth init failed; redirecting to /auth:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  return NextResponse.redirect(`${origin}/auth?next=${encodeURIComponent(next)}`);
}
