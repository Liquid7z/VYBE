import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseServerClient,
  getPublicOrigin,
  getSupabaseAuthProviders,
  isSecureRequest,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export async function GET(req: NextRequest) {
  const next = sanitizeNext(req.nextUrl.searchParams.get("next"));
  const popup = req.nextUrl.searchParams.get("popup") === "1";
  const origin = getPublicOrigin(req).replace(/\/+$/, "");
  const isHttps = isSecureRequest(req);

  if (isSupabaseConfigured()) {
    const providers = await getSupabaseAuthProviders();
    if (!providers.google) {
      return NextResponse.redirect(`${origin}/auth?next=${encodeURIComponent(next)}`);
    }

    try {
      const sb = await createSupabaseServerClient();
      if (sb) {
        // Keep redirectTo strictly free of query strings so Supabase's exact-match
        // Redirect URL allowlist never falls back to Site URL (localhost:3000).
        const { data, error } = await sb.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: `${origin}/api/auth/callback`,
          },
        });
        if (!error && data.url) {
          const res = NextResponse.redirect(data.url);
          res.cookies.set("lc_auth_next", next, {
            httpOnly: true,
            sameSite: "lax",
            secure: isHttps,
            path: "/",
            maxAge: 600,
          });
          if (popup) {
            res.cookies.set("lc_auth_popup", "1", {
              httpOnly: true,
              sameSite: "lax",
              secure: isHttps,
              path: "/",
              maxAge: 600,
            });
          } else {
            res.cookies.delete("lc_auth_popup");
          }
          return res;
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
