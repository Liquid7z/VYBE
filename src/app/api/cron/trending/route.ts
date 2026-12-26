import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { runAutonomousTrendingSync } from "@/lib/music/trending/engine";
import type { SyncTier } from "@/lib/music/trending/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorizedCron(req: NextRequest): boolean {
  const configured = (process.env.CRON_SECRET || "").trim();
  if (!configured || configured.length < 16) return false;
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return false;
  try {
    const a = Buffer.from(token, "utf8");
    const b = Buffer.from(configured, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function handle(req: NextRequest) {
  const cronOk = isAuthorizedCron(req);
  let triggeredBy = "cron";

  if (!cronOk) {
    // Allow authenticated admin to invoke cron route manually too; otherwise fail closed!
    const admin = await requireAdmin();
    if (!admin.ok) {
      return NextResponse.json(
        { error: "Unauthorized: valid CRON_SECRET bearer token or admin session required" },
        { status: 401 },
      );
    }
    triggeredBy = `admin:${admin.admin.email}`;
  }

  const rawTier = (req.nextUrl.searchParams.get("tier") || "daily").toLowerCase();
  const tier: SyncTier = rawTier === "light" || rawTier === "weekly" ? rawTier : "daily";

  const result = await runAutonomousTrendingSync({
    tier,
    triggeredBy,
    force: false,
  });

  return NextResponse.json({
    ok: result.run.status !== "failed",
    skipped: result.skippedReason ?? null,
    run: result.run,
    playlists: result.playlists,
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
