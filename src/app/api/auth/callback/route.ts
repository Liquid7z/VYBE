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

function popupHtmlResponse(payload: { ok: boolean; error?: string; fallbackUrl: string }) {
  const msg = JSON.stringify(
    payload.ok
      ? { type: "vybe:auth-success" }
      : { type: "vybe:auth-error", error: payload.error || "Sign-in failed" },
  );
  const safeFallback = JSON.stringify(payload.fallbackUrl);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>VYBE Sign In</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0a0c;color:#f5f0e8;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px;}
    .card{max-width:340px;border:1px solid rgba(196,181,253,.28);background:rgba(20,18,28,.9);border-radius:24px;padding:28px;}
    h1{margin:0 0 8px;font-size:20px;}
    p{margin:0;font-size:13px;color:#a19e99;line-height:1.5;}
  </style>
</head>
<body>
  <div class="card">
    <h1>${payload.ok ? "Signed in to VYBE" : "Sign-in incomplete"}</h1>
    <p>${payload.ok ? "Returning you to your music…" : "Closing this window…"}</p>
  </div>
  <script>
    (function(){
      var data = ${msg};
      var fallback = ${safeFallback};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, window.location.origin);
        }
      } catch (e) {}
      try { window.close(); } catch (e) {}
      setTimeout(function(){
        if (!window.closed) {
          window.location.replace(fallback);
        }
      }, 450);
    })();
  </script>
</body>
</html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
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
  const isPopup = req.cookies.get("lc_auth_popup")?.value === "1";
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
            const errRes = isPopup
              ? popupHtmlResponse({
                  ok: false,
                  error: "This account has been suspended.",
                  fallbackUrl: `${origin}/auth?error=suspended`,
                })
              : NextResponse.redirect(`${origin}/auth?error=suspended`);
            errRes.cookies.delete("lc_auth_popup");
            errRes.cookies.delete("lc_auth_next");
            return errRes;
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
          const res = isPopup
            ? popupHtmlResponse({ ok: true, fallbackUrl: `${origin}${dest}` })
            : NextResponse.redirect(`${origin}${dest}`);
          res.cookies.set(SESSION_COOKIE_NAME, cookieVal, {
            httpOnly: true,
            sameSite: "lax",
            secure: isHttps,
            path: "/",
            maxAge: 30 * 24 * 60 * 60,
          });
          res.cookies.delete("lc_auth_next");
          res.cookies.delete("lc_auth_popup");
          return res;
        }
      }
    } catch (err) {
      console.warn("[VYBE AUTH] OAuth callback failed:", err instanceof Error ? err.message : err);
    }
  }

  const failRes = isPopup
    ? popupHtmlResponse({
        ok: false,
        error: "Google sign-in could not be completed. Please try again.",
        fallbackUrl: `${origin}/auth?error=oauth_failed`,
      })
    : NextResponse.redirect(`${origin}/auth?error=oauth_failed`);
  failRes.cookies.delete("lc_auth_popup");
  failRes.cookies.delete("lc_auth_next");
  return failRes;
}
