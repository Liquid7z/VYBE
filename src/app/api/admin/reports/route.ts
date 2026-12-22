import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { BugReportRecord } from "@/app/api/reports/route";

export const dynamic = "force-dynamic";

const REPORTS_KEY = "bug_reports";

async function readReports(): Promise<BugReportRecord[]> {
  if (!isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", REPORTS_KEY)
    .maybeSingle();
  return Array.isArray(data?.value) ? (data.value as BugReportRecord[]) : [];
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const reports = await readReports();
  return NextResponse.json({ reports }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const body = (await req.json()) as { id?: string; status?: "open" | "resolved" };
  if (!body.id || !body.status) {
    return NextResponse.json({ error: "id and status are required" }, { status: 400 });
  }
  const sb = createSupabaseAdminClient();
  if (!sb) return NextResponse.json({ error: "Supabase unavailable" }, { status: 500 });
  const prev = await readReports();
  const next = prev.map((r) => (r.id === body.id ? { ...r, status: body.status! } : r));
  await sb.from("app_settings").upsert({ key: REPORTS_KEY, value: next });
  return NextResponse.json({ ok: true, reports: next });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  const sb = createSupabaseAdminClient();
  if (!sb) return NextResponse.json({ error: "Supabase unavailable" }, { status: 500 });
  const prev = await readReports();
  const next = prev.filter((r) => r.id !== id);
  await sb.from("app_settings").upsert({ key: REPORTS_KEY, value: next });
  return NextResponse.json({ ok: true, reports: next });
}
