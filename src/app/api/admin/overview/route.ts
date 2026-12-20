import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [stats, recentEvents, aiSessions, audits, settings] = await Promise.all([
    db.getAdminStats(),
    db.listPlaybackEvents(50),
    db.listAiPartySessions(15),
    db.listAdminAudits(25),
    db.getAppSettings(),
  ]);

  return NextResponse.json({
    admin: auth.admin,
    stats,
    recentEvents,
    aiSessions,
    audits,
    settings,
  });
}
