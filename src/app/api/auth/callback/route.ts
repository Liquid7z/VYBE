import { NextRequest, NextResponse } from "next/server";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import {
  createSupabaseServerClient,
  getPublicOrigin,
  isSecureRequest,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/?signedin=1&welcome=1";
  return raw;
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const tokenHash = req.nextUrl.searchParams.get("token_hash");
  const otpType = req.nextUrl.searchParams.get("type") as
    | "signup"
    | "email"
    | "recovery"
    | "invite"
    | null;
  const cookieNext = req.cookies.get("lc_auth_next")?.value ?? null;
  const nextPath = sanitizeNext(req.nextUrl.searchParams.get("next") ?? cookieNext);
  const origin = getPublicOrigin(req).replace(/\/+$/, "");
  const isHttps = isSecureRequest(req);

  if ((code || (tokenHash && otpType)) && isSupabaseConfigured()) {
    try {
      const sb = await createSupabaseServerClient();
      if (sb) {
        const result = code
          ? await sb.auth.exchangeCodeForSession(code)
          : await sb.auth.verifyOtp({ token_hash: tokenHash!, type: otpType! });
        const { data, error } = result;
        if (!error && data.user?.email) {
          const db = await getDb();
          const existing = await db.getProfileByEmail(data.user.email);
          if (existing && existing.is_active === false) {
            return NextResponse.redirect(`${origin}/auth?error=suspended`);
          }
          const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
          const profile = await db.upsertProfile({
            id: existing?.id ?? data.user.id,
            email: data.user.email,
            name: (data.user.user_metadata?.full_name as string) || data.user.email.split("@")[0],
            avatar_url: (data.user.user_metadata?.avatar_url as string) || null,
            role:
              adminEmail && data.user.email.toLowerCase() === adminEmail
                ? "admin"
                : existing?.role ?? "user",
          });
          await db.touchProfileSeen(profile.id).catch(() => {});
          const cookieVal = createSessionCookieValue(profile);
          const dest = profile.role === "admin" && nextPath === "/admin" ? "/admin" : nextPath;
          const res = NextResponse.redirect(`${origin}${dest}`);
          res.cookies.set(SESSION_COOKIE_NAME, cookieVal, {
            httpOnly: true,
            sameSite: "lax",
            secure: isHttps,
            path: "/",
            maxAge: 30 * 24 * 60 * 60,
          });
          res.cookies.delete("lc_auth_next");
          return res;
        }
      }
    } catch (err) {
      console.warn("[VYBE AUTH] OAuth callback failed:", err instanceof Error ? err.message : err);
    }
  }

  return NextResponse.redirect(`${origin}/auth?error=oauth_failed`);
}
