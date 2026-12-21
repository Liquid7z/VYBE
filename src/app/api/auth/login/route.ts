import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSessionCookieValue, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";

const loginSchema = z.object({
  mode: z.enum(["guest-google", "password", "register"]).default("password"),
  email: z.string().email().optional(),
  password: z.string().optional(),
  name: z.string().max(80).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const parsed = loginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid credentials payload" }, { status: 400 });
    }

    const db = await getDb();
    const { mode, email, password, name } = parsed.data;
    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const adminPass = process.env.ADMIN_PASSWORD || "liquid-chrome-admin";

    if (mode === "guest-google") {
      const guestEmail = (email || "host@liquidchrome.party").toLowerCase();
      const existing = await db.getProfileByEmail(guestEmail);
      if (existing && existing.is_active === false) {
        return NextResponse.json(
          { error: "This account has been suspended. Contact an administrator." },
          { status: 403 },
        );
      }
      const profile = await db.upsertProfile({
        id: existing?.id ?? `usr_${randomBytes(6).toString("hex")}`,
        email: guestEmail,
        name: name?.trim() || existing?.name || "Chrome Host",
        role: guestEmail === adminEmail ? "admin" : existing?.role ?? "user",
      });
      await db.touchProfileSeen(profile.id).catch(() => {});
      const res = NextResponse.json({ ok: true, user: profile, redirect: "/?signedin=1&welcome=1" });
      res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(profile), {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 30 * 24 * 60 * 60,
      });
      return res;
    }

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    const normEmail = email.toLowerCase().trim();

    // Check Supabase Auth if configured and not using local admin bootstrap
    if (isSupabaseConfigured()) {
      const sb = await createSupabaseServerClient();
      if (sb && password) {
        const authRes =
          mode === "register"
            ? await sb.auth.signUp({
                email: normEmail,
                password,
                options: { data: { full_name: name || normEmail.split("@")[0] } },
              })
            : await sb.auth.signInWithPassword({ email: normEmail, password });

        if (authRes.error) {
          return NextResponse.json({ error: authRes.error.message }, { status: 401 });
        }
        if (authRes.data.user) {
          const profile = await db.upsertProfile({
            id: authRes.data.user.id,
            email: normEmail,
            name: name || normEmail.split("@")[0],
            role: normEmail === adminEmail ? "admin" : "user",
          });
          const res = NextResponse.json({ ok: true, user: profile, redirect: "/?signedin=1" });
          res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(profile), {
            httpOnly: true,
            sameSite: "lax",
            path: "/",
            maxAge: 30 * 24 * 60 * 60,
          });
          return res;
        }
      }
    }

    // Admin credential verification
    if (normEmail === adminEmail) {
      if (password !== adminPass) {
        return NextResponse.json({ error: "Invalid admin password" }, { status: 401 });
      }
    } else if (mode === "password" && (!password || password.length < 4)) {
      return NextResponse.json({ error: "Password must be at least 4 characters" }, { status: 400 });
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
      role: normEmail === adminEmail ? "admin" : existing?.role ?? "user",
    });
    await db.touchProfileSeen(profile.id).catch(() => {});

    const res = NextResponse.json({
      ok: true,
      user: profile,
      redirect: profile.role === "admin" ? "/admin" : "/?signedin=1&welcome=1",
    });
    res.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(profile), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication failed" },
      { status: 500 },
    );
  }
}
