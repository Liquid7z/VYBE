import { NextResponse } from "next/server";
import { readPublicNavItems } from "@/lib/db/nav-store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const items = await readPublicNavItems();
    return NextResponse.json(
      { items },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load navigation items" },
      { status: 500 },
    );
  }
}
