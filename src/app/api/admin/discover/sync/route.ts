import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { readTrendingSyncState, syncTrendingTracks } from "@/lib/music/trending-sync";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const state = await readTrendingSyncState();
  return NextResponse.json({ state });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  let maxNewImports = 16;
  try {
    const body = (await req.json()) as { maxNewImports?: number };
    if (typeof body.maxNewImports === "number" && Number.isFinite(body.maxNewImports)) {
      maxNewImports = Math.max(1, Math.min(30, Math.floor(body.maxNewImports)));
    }
  } catch {
    // empty body ok
  }

  const state = await syncTrendingTracks({ force: true, maxNewImports });
  const db = await getDb();
  await db
    .logAdminAudit({
      admin_email: auth.admin.email,
      action: "trending_sync",
      target_type: "discover_catalog",
      details: {
        imported: state.imported_count,
        updated: state.updated_count,
        sources: state.sources,
      },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, state });
}
