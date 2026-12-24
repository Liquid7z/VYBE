import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { checkRateLimit, getClientIp, rateLimitResponse, readJsonWithLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export interface BugReportRecord {
  id: string;
  category: "playback" | "song_mismatch" | "login" | "ui_bug" | "other";
  message: string;
  page_url: string | null;
  user_id: string | null;
  user_email: string | null;
  user_agent: string | null;
  status: "open" | "resolved";
  created_at: string;
}

const reportSchema = z.object({
  category: z.enum(["playback", "song_mismatch", "login", "ui_bug", "other"]).default("other"),
  message: z.string().trim().min(5, "Please describe the error in at least 5 characters.").max(1200),
  page_url: z.string().trim().max(240).optional(),
});

const REPORTS_KEY = "bug_reports";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit({ key: `reports:${ip}`, limit: 10, windowMs: 60_000 });
    if (!rl.ok) return rateLimitResponse(rl.retryAfterSec);

    const bodyRes = await readJsonWithLimit(req, 8 * 1024);
    if (!bodyRes.ok) return bodyRes.response;
    const parsed = reportSchema.safeParse(bodyRes.data);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid bug report payload" },
        { status: 400 },
      );
    }

    const identity = await getActiveSessionIdentity().catch(() => null);
    const report: BugReportRecord = {
      id: `bug-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      category: parsed.data.category,
      message: parsed.data.message,
      page_url: parsed.data.page_url || null,
      user_id: identity?.uid ?? null,
      user_email: identity?.email ?? null,
      user_agent: (req.headers.get("user-agent") ?? "").slice(0, 180) || null,
      status: "open",
      created_at: new Date().toISOString(),
    };

    if (!isSupabaseAdminDbConfigured()) {
      return NextResponse.json({ error: "Report storage unavailable" }, { status: 503 });
    }
    const sb = createSupabaseAdminClient();
    if (!sb) {
      return NextResponse.json({ error: "Report storage unavailable" }, { status: 503 });
    }

    const { data } = await sb
      .from("app_settings")
      .select("value")
      .eq("key", REPORTS_KEY)
      .maybeSingle();
    const prev = Array.isArray(data?.value) ? (data.value as BugReportRecord[]) : [];
    const { error } = await sb.from("app_settings").upsert({
      key: REPORTS_KEY,
      value: [report, ...prev].slice(0, 200),
    });
    if (error) {
      return NextResponse.json({ error: "Couldn't store bug report right now." }, { status: 503 });
    }

    return NextResponse.json({ ok: true, id: report.id });
  } catch {
    return NextResponse.json({ error: "Couldn't submit bug report right now." }, { status: 500 });
  }
}
