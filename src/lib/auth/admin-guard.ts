import { NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import type { UserProfile } from "@/lib/domain/types";

export async function requireAdmin(): Promise<
  | { ok: true; admin: UserProfile }
  | { ok: false; response: NextResponse }
> {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Admin authentication required" }, { status: 401 }),
    };
  }
  const db = await getDb();
  const profile = await db.getProfileById(identity.uid);
  if (profile && profile.is_active === false) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Account suspended" }, { status: 403 }),
    };
  }
  const effectiveRole = profile?.role ?? identity.role;
  if (effectiveRole !== "admin") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Admin role required" }, { status: 403 }),
    };
  }
  return {
    ok: true,
    admin: profile ?? {
      id: identity.uid,
      email: identity.email,
      name: "Chrome Admin",
      avatar_url: null,
      role: "admin",
      use_case: "dj",
      traffic_source: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  };
}
