import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const categories = await db.listCategories(false);
    return NextResponse.json(
      { categories },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load categories" },
      { status: 500 },
    );
  }
}
