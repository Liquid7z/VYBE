import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const modes = await db.listPartyModes(false);
    return NextResponse.json(
      { modes },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load party modes" },
      { status: 500 },
    );
  }
}
