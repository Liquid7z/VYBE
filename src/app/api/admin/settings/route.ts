import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import type { AppSettings } from "@/lib/domain/types";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const settings = await db.getAppSettings();
  return NextResponse.json({ settings });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as Partial<AppSettings>;
  const db = await getDb();
  let latest = await db.getAppSettings();

  for (const [k, v] of Object.entries(body)) {
    if (k in latest && v !== undefined) {
      latest = await db.updateAppSetting(
        k as keyof AppSettings,
        v as AppSettings[keyof AppSettings],
      );
    }
  }

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: "update_settings",
    target_type: "app_settings",
    details: body as Record<string, unknown>,
  });

  return NextResponse.json({ ok: true, settings: latest });
}
