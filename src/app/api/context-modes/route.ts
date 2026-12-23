import { NextResponse } from "next/server";
import { readContextModesConfig } from "@/lib/music/context-modes-config";

export const dynamic = "force-dynamic";

export async function GET() {
  const config = await readContextModesConfig();
  return NextResponse.json(config, { headers: { "Cache-Control": "no-store" } });
}
