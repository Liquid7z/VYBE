import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getCuratorUserIds, setUserCurator } from "@/lib/auth/curator-guard";
import { getDb } from "@/lib/db/repository";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

async function readSubscriptions(): Promise<Record<string, "pro" | "free">> {
  if (!isSupabaseConfigured()) return {};
  const sb = createSupabaseAdminClient();
  if (!sb) return {};
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", "user_subscriptions")
    .maybeSingle();
  return data?.value && typeof data.value === "object"
    ? (data.value as Record<string, "pro" | "free">)
    : {};
}

async function writeSubscriptions(map: Record<string, "pro" | "free">): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    { key: "user_subscriptions", value: map, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [profiles, savedSetCounts, activeSessions, subs, curatorIds] = await Promise.all([
    db.listProfiles(),
    db.countSavedSetsByUser(),
    db.listActiveSessions(15),
    readSubscriptions(),
    getCuratorUserIds(),
  ]);

  const onlineCutoff = Date.now() - 15 * 60_000;
  const users = profiles.map((u) => ({
    ...u,
    is_active: u.is_active !== false,
    is_curator: u.role === "admin" || curatorIds.has(u.id),
    saved_sets_count: savedSetCounts[u.id] ?? 0,
    subscription_tier:
      u.role === "admin" ||
      subs[u.id] === "pro" ||
      subs[u.email.toLowerCase()] === "pro"
        ? "pro"
        : "free",
  }));

  const onlineUsersCount = users.filter(
    (u) => u.is_active && u.last_seen_at && Date.parse(u.last_seen_at) >= onlineCutoff,
  ).length;
  const onlineSessionsCount = activeSessions.filter((s) => s.is_online).length;
  const totalActiveUsers = users.filter((u) => u.is_active).length;

  return NextResponse.json({
    users,
    activeSessions,
    onlineUsersCount,
    onlineSessionsCount,
    totalActiveUsers,
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as {
    id?: string;
    role?: "user" | "admin";
    is_active?: boolean;
    is_curator?: boolean;
    subscription_tier?: "free" | "pro";
  };
  if (
    !body.id ||
    (body.role === undefined &&
      body.is_active === undefined &&
      body.is_curator === undefined &&
      body.subscription_tier === undefined)
  ) {
    return NextResponse.json({ error: "Invalid user update payload" }, { status: 400 });
  }
  const db = await getDb();
  let updated = await db.getProfileById(body.id);

  if (body.role === "user" || body.role === "admin") {
    updated = await db.updateProfileRole(body.id, body.role);
    if (updated) {
      await db.logAdminAudit({
        admin_email: auth.admin.email,
        action: "update_user_role",
        target_type: "profile",
        target_id: body.id,
        details: { role: body.role },
      });
    }
  }

  if (typeof body.is_active === "boolean") {
    if (body.id === auth.admin.id && !body.is_active) {
      return NextResponse.json(
        { error: "You cannot suspend your own active admin account." },
        { status: 400 },
      );
    }
    updated = await db.updateProfileStatus(body.id, body.is_active);
    if (updated) {
      await db.logAdminAudit({
        admin_email: auth.admin.email,
        action: body.is_active ? "activate_user" : "suspend_user",
        target_type: "profile",
        target_id: body.id,
        details: { is_active: body.is_active },
      });
    }
  }

  if (typeof body.is_curator === "boolean") {
    if (!updated) return NextResponse.json({ error: "User not found" }, { status: 404 });
    const nextCurators = await setUserCurator(updated.id, body.is_curator);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: body.is_curator ? "grant_curator_role" : "revoke_curator_role",
      target_type: "profile",
      target_id: updated.id,
      details: { email: updated.email, is_curator: body.is_curator },
    });
    return NextResponse.json({
      ok: true,
      user: { ...updated, is_curator: updated.role === "admin" || nextCurators.has(updated.id) },
    });
  }

  if (body.subscription_tier === "free" || body.subscription_tier === "pro") {
    if (!updated) return NextResponse.json({ error: "User not found" }, { status: 404 });
    const subs = await readSubscriptions();
    subs[updated.id] = body.subscription_tier;
    subs[updated.email.toLowerCase()] = body.subscription_tier;
    await writeSubscriptions(subs);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "update_user_subscription",
      target_type: "profile",
      target_id: updated.id,
      details: { subscription_tier: body.subscription_tier },
    });
    return NextResponse.json({
      ok: true,
      user: { ...updated, subscription_tier: body.subscription_tier },
    });
  }

  if (!updated) return NextResponse.json({ error: "User not found" }, { status: 404 });
  return NextResponse.json({ ok: true, user: updated });
}
