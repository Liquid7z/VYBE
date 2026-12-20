import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const users = await db.listProfiles();
  return NextResponse.json({ users });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as { id?: string; role?: "user" | "admin" };
  if (!body.id || (body.role !== "user" && body.role !== "admin")) {
    return NextResponse.json({ error: "Invalid user id or role" }, { status: 400 });
  }
  const db = await getDb();
  const updated = await db.updateProfileRole(body.id, body.role);
  if (!updated) return NextResponse.json({ error: "User not found" }, { status: 404 });

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "update_user_role",
    target_type: "profile",
    target_id: body.id,
    details: { role: body.role },
  });
  return NextResponse.json({ ok: true, user: updated });
}
