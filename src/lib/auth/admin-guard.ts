import { NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import type { UserProfile } from "@/lib/domain/types";

if (typeof window !== "undefined") {
  throw new Error("SECURITY: src/lib/auth/admin-guard.ts is server-only.");
}

/**
 * Authoritative server-side administrator guard.
 * Fail-closed rules:
 * 1. Requires a valid verified session identity.
 * 2. Requires a live database profile lookup to succeed — NEVER falls back to token role
 *    when the profile lookup fails or returns null.
 * 3. Requires `profile.is_active !== false` AND `profile.role === "admin"`.
 */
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

  let profile: UserProfile | null = null;
  try {
    const db = await getDb();
    profile = await db.getProfileById(identity.uid);
  } catch (err) {
    console.error(
      "[VYBE SECURITY] Admin profile lookup failed; denying access:",
      err instanceof Error ? err.message : "unknown_error",
    );
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unable to verify administrator privileges" },
        { status: 503 },
      ),
    };
  }

  if (!profile) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Verified administrator profile required" },
        { status: 403 },
      ),
    };
  }

  if (profile.is_active === false) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Account suspended" }, { status: 403 }),
    };
  }

  if (profile.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Admin role required" }, { status: 403 }),
    };
  }

  return { ok: true, admin: profile };
}
