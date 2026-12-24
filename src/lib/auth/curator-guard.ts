import { NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import type { UserProfile } from "@/lib/domain/types";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

if (typeof window !== "undefined") {
  throw new Error("SECURITY: src/lib/auth/curator-guard.ts is server-only.");
}

export const CURATORS_SETTINGS_KEY = "curator_user_ids";

/**
 * Reads the allowlist of Low-Admin / Curator user IDs from app_settings.
 * Keeping curators in app_settings preserves the existing profiles.role
 * CHECK (role IN ('user', 'admin')) constraint without any risky SQL migration
 * and ensures curators never gain full admin privileges.
 */
export async function getCuratorUserIds(): Promise<Set<string>> {
  if (!isSupabaseAdminDbConfigured()) return new Set();
  try {
    const sb = createSupabaseAdminClient();
    if (!sb) return new Set();
    const { data, error } = await sb
      .from("app_settings")
      .select("value")
      .eq("key", CURATORS_SETTINGS_KEY)
      .maybeSingle();
    if (error || !data?.value) return new Set();
    const val = data.value as unknown;
    if (Array.isArray(val)) {
      return new Set(val.filter((x): x is string => typeof x === "string" && x.length > 0));
    }
    if (typeof val === "object" && val !== null) {
      const out = new Set<string>();
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v === true && k.trim().length > 0) out.add(k);
      }
      return out;
    }
    return new Set();
  } catch {
    return new Set();
  }
}

export async function isUserCurator(userId: string): Promise<boolean> {
  if (!userId) return false;
  const ids = await getCuratorUserIds();
  return ids.has(userId);
}

export async function setUserCurator(userId: string, enabled: boolean): Promise<Set<string>> {
  const ids = await getCuratorUserIds();
  if (enabled) ids.add(userId);
  else ids.delete(userId);

  if (isSupabaseAdminDbConfigured()) {
    const sb = createSupabaseAdminClient();
    if (!sb) throw new Error("Database unavailable");
    const map: Record<string, boolean> = {};
    for (const id of ids) map[id] = true;
    const { error } = await sb.from("app_settings").upsert(
      {
        key: CURATORS_SETTINGS_KEY,
        value: map,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) throw new Error(error.message);
  }
  return ids;
}

/**
 * Fail-closed server guard for Discover Low-Admin / Curator actions ONLY:
 * - Tagging moods (multi-select)
 * - Flagging title/metadata fixes (needs_review)
 * - Rejecting bad songs from Discover
 * NEVER grants access to /api/admin/* endpoints.
 */
export async function requireCuratorOrAdmin(): Promise<
  | { ok: true; actor: UserProfile; isAdmin: boolean }
  | { ok: false; response: NextResponse }
> {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Authentication required" }, { status: 401 }),
    };
  }

  let profile: UserProfile | null = null;
  try {
    const db = await getDb();
    profile = await db.getProfileById(identity.uid);
  } catch (err) {
    console.error(
      "[VYBE SECURITY] Curator profile lookup failed; denying access:",
      err instanceof Error ? err.message : "unknown_error",
    );
    return {
      ok: false,
      response: NextResponse.json({ error: "Unable to verify curator privileges" }, { status: 503 }),
    };
  }

  if (!profile) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Active profile required" }, { status: 403 }),
    };
  }
  if (profile.is_active === false) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden: Account suspended" }, { status: 403 }),
    };
  }

  if (profile.role === "admin") {
    return { ok: true, actor: profile, isAdmin: true };
  }

  const curatorIds = await getCuratorUserIds();
  if (!curatorIds.has(profile.id)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Curator (low-admin) or Admin access required" },
        { status: 403 },
      ),
    };
  }

  return { ok: true, actor: { ...profile, is_curator: true }, isAdmin: false };
}
