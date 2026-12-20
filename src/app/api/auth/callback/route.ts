import { NextRequest, NextResponse } from "next/server";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const origin = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;

  if (code && isSupabaseConfigured()) {
    const sb = await createSupabaseServerClient();
    if (sb) {
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (!error && data.user?.email) {
        const db = await getDb();
        const profile = await db.upsertProfile({
          id: data.user.id,
          email: data.user.email,
          name: (data.user.user_metadata?.full_name as string) || data.user.email.split("@")[0],
          avatar_url: (data.user.user_metadata?.avatar_url as string) || null,
        });
        const cookieVal = createSessionCookieValue(profile);
        const res = NextResponse.redirect(`${origin}/?signedin=1&welcome=1`);
        res.cookies.set(SESSION_COOKIE_NAME, cookieVal, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: 30 * 24 * 60 * 60,
        });
        return res;
      }
    }
  }

  return NextResponse.redirect(`${origin}/auth?error=oauth_failed`);
}
