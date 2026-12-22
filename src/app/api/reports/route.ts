import { NextRequest, NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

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

const VALID_CATEGORIES = new Set(["playback", "song_mismatch", "login", "ui_bug", "other"]);
const REPORTS_KEY = "bug_reports";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      category?: string;
      message?: string;
      page_url?: string;
    };

    const message = String(body.message ?? "").trim().slice(0, 1200);
    if (message.length < 5) {
      return NextResponse.json(
        { error: "Please describe the error in at least 5 characters." },
        { status: 400 },
      );
    }

    const category = (
      VALID_CATEGORIES.has(String(body.category)) ? String(body.category) : "other"
    ) as BugReportRecord["category"];

    const identity = await getActiveSessionIdentity().catch(() => null);
    const report: BugReportRecord = {
      id: `bug-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      category,
      message,
      page_url: body.page_url ? String(body.page_url).slice(0, 240) : null,
      user_id: identity?.uid ?? null,
      user_email: identity?.email ?? null,
      user_agent: (req.headers.get("user-agent") ?? "").slice(0, 180) || null,
      status: "open",
      created_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        const { data } = await sb
          .from("app_settings")
          .select("value")
          .eq("key", REPORTS_KEY)
          .maybeSingle();
        const prev = Array.isArray(data?.value) ? (data.value as BugReportRecord[]) : [];
        await sb.from("app_settings").upsert({
          key: REPORTS_KEY,
          value: [report, ...prev].slice(0, 200),
        });
      }
    }

    return NextResponse.json({ ok: true, id: report.id });
  } catch {
    return NextResponse.json({ error: "Couldn't submit bug report right now." }, { status: 500 });
  }
}
