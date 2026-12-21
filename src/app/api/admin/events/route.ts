import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rawLimit = Number(req.nextUrl.searchParams.get("limit") || 100);
  const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(10, rawLimit)) : 100;

  const db = await getDb();
  const [events, audits, sessions] = await Promise.all([
    db.listPlaybackEvents(limit),
    db.listAdminAudits(limit),
    db.listActiveSessions(15),
  ]);

  return NextResponse.json({ events, audits, sessions });
}
