import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [stats, recentEvents, aiSessions, audits, settings, activeSessions] = await Promise.all([
    db.getAdminStats(),
    db.listPlaybackEvents(50),
    db.listAiPartySessions(15),
    db.listAdminAudits(25),
    db.getAppSettings(),
    db.listActiveSessions(15),
  ]);

  return NextResponse.json({
    admin: auth.admin,
    stats,
    recentEvents,
    aiSessions,
    audits,
    settings,
    activeSessions,
  });
}
