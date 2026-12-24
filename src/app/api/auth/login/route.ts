import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
  getPublicOrigin,
  isSecureRequest,
  isSupabaseAuthConfigured,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  mode: z.enum(["password", "register"]).default("password"),
  email: z.string().email(),
  password: z.string().min(4, "Password must be at least 4 characters"),
  name: z.string().max(80).optional(),
  next: z.string().optional(),
});

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function sanitizeNext(raw: string | undefined, fallback: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}

function attachSessionCookie(
  res: NextResponse,
  profile: { id: string; email: string; role: "user" | "admin" },
  isHttps: boolean,
) {
  res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(profile), {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
  return res;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `auth-login:${ip}`, limit: 20, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const bodyRes = await readJsonWithLimit(req, 8 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const raw = bodyRes.data;
    const parsed = loginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid email or password" },
        { status: 400 },
      );
    }

    const db = await getDb();
    const isHttps = isSecureRequest(req);
    const { mode, password, name, next } = parsed.data;
    const normEmail = parsed.data.email.toLowerCase().trim();

    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party")
      .trim()
      .toLowerCase();
    const configuredAdminPass = (process.env.ADMIN_PASSWORD || "").trim();
    const effectiveAdminPass =
      configuredAdminPass || (process.env.NODE_ENV !== "production" ? "liquid-chrome-admin" : "");
    const isAdminEmail = normEmail === adminEmail;

    // 1. Primary path: Supabase Auth Email/Password when Supabase Auth is configured
    if (isSupabaseAuthConfigured()) {
      const sb = await createSupabaseServerClient();
      const origin = getPublicOrigin(req);
      if (sb) {
        if (mode === "register") {
          if (isAdminEmail) {
            return NextResponse.json(
              { error: "This email is reserved. Please sign in instead." },
              { status: 403 },
            );
          }
          const displayName = name?.trim() || normEmail.split("@")[0];

          // Use server-side admin createUser with email_confirm=true so mobile/web users
          // never get stuck on a Supabase email confirmation link pointing to localhost:3000.
          const adminSb = createSupabaseAdminClient();
          if (adminSb) {
            const created = await adminSb.auth.admin.createUser({
              email: normEmail,
              password,
              email_confirm: true,
              user_metadata: { full_name: displayName },
            });
            if (created.error) {
              const msg = created.error.message || "Registration failed";
              const exists = /already|exists|registered/i.test(msg);
              return NextResponse.json(
                { error: exists ? "An account with this email already exists. Please sign in." : msg },
                { status: exists ? 409 : 400 },
              );
            }
            const userId = created.data.user?.id ?? `usr_${randomBytes(6).toString("hex")}`;
            // Establish Supabase session cookies too (best-effort)
            await sb.auth.signInWithPassword({ email: normEmail, password }).catch(() => {});
            const profile = await db.upsertProfile({
              id: userId,
              email: normEmail,
              name: displayName,
              role: "user",
            });
            await db.touchProfileSeen(profile.id).catch(() => {});
            const redirect = sanitizeNext(next, "/?signedin=1&welcome=1");
            return attachSessionCookie(
              NextResponse.json({ ok: true, user: profile, redirect }),
              profile,
              isHttps,
            );
          }

          // Fallback to standard signUp with clean exact emailRedirectTo (no query params)
          const redirectTo = `${origin.replace(/\/+$/, "")}/api/auth/callback`;
          const { data, error } = await sb.auth.signUp({
            email: normEmail,
            password,
            options: {
              emailRedirectTo: redirectTo,
              data: { full_name: displayName },
            },
          });
          if (error) {
            return NextResponse.json({ error: error.message }, { status: 400 });
          }
          if (!data.user) {
            return NextResponse.json({ error: "Registration could not be completed." }, { status: 400 });
          }
          if (!data.session) {
            return NextResponse.json({
              ok: true,
              needsEmailConfirm: true,
              message: "Check your email to confirm your account, then sign in.",
            });
          }
          const profile = await db.upsertProfile({
            id: data.user.id,
            email: normEmail,
            name: displayName,
            role: "user",
          });
          await db.touchProfileSeen(profile.id).catch(() => {});
          const redirect = sanitizeNext(next, "/?signedin=1&welcome=1");
          return attachSessionCookie(
            NextResponse.json({ ok: true, user: profile, redirect }),
            profile,
            isHttps,
          );
        }

        // Sign in with Supabase email/password
        const authRes = await sb.auth.signInWithPassword({ email: normEmail, password });
        if (!authRes.error && authRes.data.user) {
          const existing = await db.getProfileByEmail(normEmail);
          if (existing && existing.is_active === false) {
            await sb.auth.signOut().catch(() => {});
            return NextResponse.json(
              { error: "This account has been suspended. Contact an administrator." },
              { status: 403 },
            );
          }
          const profile = await db.upsertProfile({
            id: existing?.id ?? authRes.data.user.id,
            email: normEmail,
            name:
              name?.trim() ||
              (authRes.data.user.user_metadata?.full_name as string) ||
              existing?.name ||
              normEmail.split("@")[0],
            role: isAdminEmail ? "admin" : existing?.role ?? "user",
          });
          await db.touchProfileSeen(profile.id).catch(() => {});
          const redirect = sanitizeNext(
            next,
            profile.role === "admin" ? "/admin" : "/?signedin=1&welcome=1",
          );
          return attachSessionCookie(
            NextResponse.json({ ok: true, user: profile, redirect }),
            profile,
            isHttps,
          );
        }

        // Secure server-side fallback strictly for the configured ADMIN_EMAIL + ADMIN_PASSWORD
        // (allows /admin login even if the admin account hasn't been created inside Supabase Auth yet)
        if (isAdminEmail && effectiveAdminPass && safeCompare(password, effectiveAdminPass)) {
          const existing = await db.getProfileByEmail(normEmail);
          if (existing && existing.is_active === false) {
            return NextResponse.json(
              { error: "This account has been suspended. Contact an administrator." },
              { status: 403 },
            );
          }
          const profile = await db.upsertProfile({
            id: existing?.id ?? `usr_${randomBytes(6).toString("hex")}`,
            email: normEmail,
            name: existing?.name || "VYBE Admin",
            role: "admin",
          });
          await db.touchProfileSeen(profile.id).catch(() => {});
          const redirect = sanitizeNext(next, "/admin");
          return attachSessionCookie(
            NextResponse.json({ ok: true, user: profile, redirect }),
            profile,
            isHttps,
          );
        }

        const msg = authRes.error?.message || "Invalid email or password";
        const isConfigErr = /no api key|invalid api key|apikey/i.test(msg);
        return NextResponse.json(
          {
            error: isConfigErr
              ? "Authentication service configuration error. Verify Supabase API keys."
              : msg,
          },
          { status: isConfigErr ? 500 : 401 },
        );
      }
    }

    // 2. Fail closed in production if Supabase Auth is unavailable
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "Authentication service unavailable. Please verify Supabase configuration." },
        { status: 503 },
      );
    }

    // Local development-only standalone fallback
    if (isAdminEmail) {
      if (!effectiveAdminPass || !safeCompare(password, effectiveAdminPass)) {
        return NextResponse.json({ error: "Invalid admin password" }, { status: 401 });
      }
    }

    const existing = await db.getProfileByEmail(normEmail);
    if (existing && existing.is_active === false) {
      return NextResponse.json(
        { error: "This account has been suspended. Contact an administrator." },
        { status: 403 },
      );
    }
    const profile = await db.upsertProfile({
      id: existing?.id ?? `usr_${randomBytes(6).toString("hex")}`,
      email: normEmail,
      name: name?.trim() || existing?.name || normEmail.split("@")[0],
      role: isAdminEmail ? "admin" : existing?.role ?? "user",
    });
    await db.touchProfileSeen(profile.id).catch(() => {});

    const redirect = sanitizeNext(
      next,
      profile.role === "admin" ? "/admin" : "/?signedin=1&welcome=1",
    );
    return attachSessionCookie(
      NextResponse.json({ ok: true, user: profile, redirect }),
      profile,
      isHttps,
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication failed" },
      { status: 500 },
    );
  }
}
