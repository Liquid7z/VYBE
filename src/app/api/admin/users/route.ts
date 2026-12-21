import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [profiles, savedSetCounts, activeSessions] = await Promise.all([
    db.listProfiles(),
    db.countSavedSetsByUser(),
    db.listActiveSessions(15),
  ]);

  const onlineCutoff = Date.now() - 15 * 60_000;
  const users = profiles.map((u) => ({
    ...u,
    is_active: u.is_active !== false,
    saved_sets_count: savedSetCounts[u.id] ?? 0,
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
  };
  if (!body.id || (body.role === undefined && body.is_active === undefined)) {
    return NextResponse.json({ error: "Invalid user update payload" }, { status: 400 });
  }
  const db = await getDb();
  let updated = null;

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

  if (!updated) return NextResponse.json({ error: "User not found" }, { status: 404 });
  return NextResponse.json({ ok: true, user: updated });
}
