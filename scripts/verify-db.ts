/**
 * Read-only Supabase Database Verification Script (`npm run test:db`).
 * Never writes, drops, deletes, or exposes secrets.
 */
import fs from "node:fs";
import path from "node:path";

const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

if (!url || !key) {
  console.error("[verify-db] FAIL: Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

async function headCount(table: string): Promise<{ ok: boolean; status: number; count: string }> {
  const res = await fetch(`${url}/rest/v1/${table}?select=*&limit=1`, {
    method: "HEAD",
    headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" },
  });
  const range = res.headers.get("content-range") || "";
  const count = range.includes("/") ? range.split("/")[1] : "0";
  return { ok: res.ok, status: res.status, count };
}

async function main() {
  console.log("[verify-db] Running read-only checks against configured Supabase...");

  const coreTables = [
    "profiles",
    "categories",
    "songs",
    "saved_sets",
    "smart_playlists",
    "tune_votes",
    "song_requests",
    "playback_events",
    "ai_party_sessions",
    "app_settings",
    "admin_audit_logs",
  ];

  let missingCore = 0;
  for (const t of coreTables) {
    const r = await headCount(t);
    if (!r.ok) {
      missingCore += 1;
      console.error(`  [MISSING] public.${t} (HTTP ${r.status})`);
    } else {
      console.log(`  [OK]      public.${t} (${r.count} rows)`);
    }
  }

  // Verify no active songs are shorter than 60s
  const shortRes = await fetch(`${url}/rest/v1/songs?select=song_id,duration_sec&is_active=eq.true&duration_sec=lt.60`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (shortRes.ok) {
    const shortRows = (await shortRes.json()) as unknown[];
    console.log(`  [${shortRows.length === 0 ? "OK" : "WARN"}]    active songs < 60s: ${shortRows.length}`);
  }

  // Report optional v2 migration status (informational, non-fatal)
  const v2Tables = [
    "music_source_imports",
    "discovered_tracks",
    "song_approvals",
    "song_verifications",
    "user_playback_history",
    "recommendation_events",
    "user_music_profiles",
    "user_artist_affinity",
    "listening_sessions",
    "recommendation_impressions",
    "recommendation_feedback",
    "recommendation_explanations",
  ];
  console.log("[verify-db] Migration 002/003 table status:");
  for (const t of v2Tables) {
    const r = await headCount(t);
    console.log(`  [${r.ok ? "APPLIED" : "PENDING"}] public.${t}`);
  }

  if (missingCore > 0) {
    console.error(`[verify-db] FAIL: ${missingCore} core table(s) missing.`);
    process.exit(1);
  }
  console.log("[verify-db] PASS: All core tables accessible and healthy.");
}

main().catch((err) => {
  console.error("[verify-db] ERROR:", err instanceof Error ? err.message : err);
  process.exit(1);
});
