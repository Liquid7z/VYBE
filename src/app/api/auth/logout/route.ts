import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import {
  createSupabaseServerClient,
  isSecureRequest,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const isHttps = isSecureRequest(req);
  if (isSupabaseConfigured()) {
    const sb = await createSupabaseServerClient();
    if (sb) {
      await sb.auth.signOut().catch(() => {});
    }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 0,
  });
  return res;
}
