import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  checkRateLimit,
  resetRateLimitsForTest,
} from "../src/lib/security/rate-limit.ts";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("VYBE Production Security & Migration Audit", () => {
  it("session.ts contains no hardcoded fallback secret and never trusts user_metadata for admin", () => {
    const src = read("src/lib/auth/session.ts");
    assert.equal(src.includes("liquid-chrome-local-dev-secret-change-in-prod"), false);
    assert.equal(src.includes("user.user_metadata?.role"), false);
    assert.ok(src.includes("LIQUID_CHROME_SESSION_SECRET"));
    assert.ok(src.includes("CURRENT_SESSION_VERSION"));
  });

  it("admin-guard.ts fails closed and never falls back to token role", () => {
    const src = read("src/lib/auth/admin-guard.ts");
    assert.equal(src.includes("profile?.role ?? identity.role"), false);
    assert.ok(src.includes("if (!profile)"));
    assert.ok(src.includes("profile.is_active === false"));
    assert.ok(src.includes('profile.role !== "admin"'));
  });

  it("/api/cues removes spoofable Host-header localhost bypass and enforces requireAdmin()", () => {
    const src = read("src/app/api/cues/route.ts");
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    assert.equal(codeOnly.includes("localhost"), false);
    assert.equal(codeOnly.includes("127.0.0.1"), false);
    assert.equal(codeOnly.includes('headers.get("host")'), false);
    assert.ok(codeOnly.includes("requireAdmin()"));
  });

  it("/api/music/search POST blocks unauthenticated global catalogue poisoning", () => {
    const src = read("src/app/api/music/search/route.ts");
    assert.equal(src.includes("db.upsertSong("), false);
    assert.ok(src.includes("temporary: true"));
    assert.ok(src.includes("approved: false"));
  });

  it("/api/playlists enforces auth, admin role for global curated/featured, and owner checks", () => {
    const src = read("src/app/api/playlists/route.ts");
    assert.ok(src.includes("if (!identity)"));
    assert.ok(src.includes("isVerifiedAdmin"));
    assert.ok(src.includes("isOwnedByIdentity"));
    assert.ok(src.includes("status: 403"));
  });

  it("/api/requests GET and /api/ai/party GET are private (401 unauth, owner/admin filtered)", () => {
    const reqSrc = read("src/app/api/requests/route.ts");
    const aiSrc = read("src/app/api/ai/party/route.ts");
    assert.ok(reqSrc.includes("if (!identity)"));
    assert.ok(reqSrc.includes("session_id === `user:${identity.uid}`"));
    assert.ok(aiSrc.includes("if (!identity)"));
    assert.ok(aiSrc.includes("s.user_id === identity.uid"));
  });

  it("repository.ts never silently falls back to SQLite or Memory in production", () => {
    const src = read("src/lib/db/repository.ts");
    assert.ok(src.includes('process.env.NODE_ENV === "production"'));
    assert.ok(src.includes("Production database unavailable"));
    assert.ok(src.includes("Production database is not configured"));
  });

  it("rate limiter enforces sliding-window limits and returns retryAfterSec", () => {
    resetRateLimitsForTest();
    const key = "test-ip-1";
    const t0 = 1_000_000;
    assert.equal(checkRateLimit({ key, limit: 2, windowMs: 60_000, nowMs: t0 }).ok, true);
    assert.equal(checkRateLimit({ key, limit: 2, windowMs: 60_000, nowMs: t0 + 100 }).ok, true);
    const blocked = checkRateLimit({ key, limit: 2, windowMs: 60_000, nowMs: t0 + 200 });
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retryAfterSec >= 1);
    assert.equal(checkRateLimit({ key, limit: 2, windowMs: 60_000, nowMs: t0 + 61_000 }).ok, true);
  });

  it("corrected SQL migrations 002_v2 & 003_v2 use TEXT FKs matching profiles.id (no UUID FKs)", () => {
    const m2 = read("supabase/migrations/002_discover_approval_and_history_v2.sql");
    const m3 = read("supabase/migrations/003_recommendation_engine_v2.sql");
    assert.equal(/UUID\s+(?:NOT\s+NULL\s+)?REFERENCES\s+public\.profiles/i.test(m2), false);
    assert.equal(/UUID\s+(?:NOT\s+NULL\s+)?REFERENCES\s+public\.profiles/i.test(m3), false);
    assert.equal(/language\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'hindi'/i.test(m2), false);
    assert.ok(m2.includes("ALTER TABLE public.admin_audit_logs"));
    assert.ok(m2.includes("ALTER COLUMN language DROP NOT NULL"));
    assert.ok(m3.includes("idx_listening_sessions_key_unique"));
    assert.ok(m3.includes("CREATE UNIQUE INDEX idx_listening_sessions_key_unique"));
    assert.ok(m3.includes("idx_playback_events_idempotency"));
    assert.ok(m3.includes("idx_rec_feedback_idempotency"));
  });

  it("security migration 004 reconciles all legacy policies, splits anon vs auth & revokes sequences", () => {
    const m4 = read("supabase/migrations/004_security_rls_and_grants.sql");
    const sqlOnly = m4.replace(/--.*/g, "");
    assert.ok(sqlOnly.includes("auth.uid()::text"));
    assert.ok(sqlOnly.includes("FROM pg_policies"));
    assert.ok(sqlOnly.includes("DROP POLICY IF EXISTS"));
    assert.ok(sqlOnly.includes("REVOKE ALL PRIVILEGES ON TABLE"));
    assert.ok(sqlOnly.includes("REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public"));
    assert.ok(sqlOnly.includes("FOR ROLE postgres IN SCHEMA public"));
    assert.ok(sqlOnly.includes("FOR ROLE supabase_admin IN SCHEMA public"));
    assert.ok(sqlOnly.includes("REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated"));
    assert.ok(sqlOnly.includes("EXCEPTION WHEN insufficient_privilege"));
    assert.ok(sqlOnly.includes("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE"));
    assert.ok(sqlOnly.includes("TO service_role"));
    assert.ok(sqlOnly.includes("SET search_path = public, pg_temp"));
    assert.ok(sqlOnly.includes("REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC, anon"));
    assert.ok(sqlOnly.includes("GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role"));
    assert.ok(sqlOnly.includes("ENABLE ROW LEVEL SECURITY"));
    assert.equal(sqlOnly.includes("CREATE POLICY v2_profiles_update"), false);
    // Critical: NO `TO anon` policy may ever invoke public.is_active_admin()
    const anonPolicies = [...sqlOnly.matchAll(/FOR\s+SELECT\s+TO\s+anon\s+USING\s*\(([^;]+)\);/gi)];
    assert.ok(anonPolicies.length >= 3);
    for (const m of anonPolicies) {
      assert.equal(m[1].includes("is_active_admin"), false, `anon policy leaked is_active_admin: ${m[0]}`);
    }
  });

  it("backfill SQL 005 is deterministic (no random IDs), scoped by user_id, fault-tolerant & non-destructive", () => {
    const m5 = read("supabase/migrations/005_backfill_and_verification.sql");
    const sqlOnly = m5.replace(/--.*/g, "");
    assert.equal(/^\s*(DROP|TRUNCATE|DELETE)\s+/im.test(sqlOnly), false);
    assert.equal(sqlOnly.includes("gen_random_bytes"), false);
    assert.ok(sqlOnly.includes("md5(v_uid || '|' || v_raw_id)"));
    assert.ok(sqlOnly.includes("stg-yt-"));
    assert.ok(sqlOnly.includes("migration_backfill_issues"));
    assert.ok(sqlOnly.includes("EXCEPTION WHEN OTHERS"));
    assert.ok(sqlOnly.includes("ON CONFLICT"));
  });

  it("preflight 000 is strictly read-only and verifier 006 runs active denial assertions", () => {
    const m0 = read("supabase/migrations/000_preflight_checks_readonly.sql");
    const m6 = read("supabase/migrations/006_post_migration_verification.sql");
    assert.equal(/^\s*(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\s+/im.test(m0), false);
    assert.ok(m0.includes("role_usage_grants"));
    assert.ok(m6.includes("has_function_privilege"));
    assert.ok(m6.includes("policyname NOT LIKE 'v2_%'"));
    assert.ok(m6.includes("insufficient_privilege"));
    assert.ok(m6.includes("ROLLBACK;"));
  });

  it("Discover and Autoplay share the single unified recommendation service", () => {
    const disc = read("src/app/api/discover/route.ts");
    const auto = read("src/app/api/autoplay/route.ts");
    assert.ok(disc.includes("runUnifiedRecommendationService"));
    assert.ok(auto.includes("runUnifiedRecommendationService"));
    assert.ok(disc.includes("loadRecommendationContext"));
    assert.ok(auto.includes("loadRecommendationContext"));
    assert.equal(disc.includes("sequenceDiscoverMix"), false);
    assert.equal(auto.includes("sequenceDiscoverMix"), false);
  });

  it("Every API route under src/app/api/admin enforces requireAdmin()", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
        const full = path.join(dir, ent.name);
        return ent.isDirectory() ? walk(full) : ent.name === "route.ts" ? [full] : [];
      });
    const adminRoutes = walk(path.join(ROOT, "src/app/api/admin"));
    assert.ok(adminRoutes.length >= 20);
    for (const file of adminRoutes) {
      const content = fs.readFileSync(file, "utf8");
      assert.ok(content.includes("requireAdmin()"), `Missing requireAdmin() in ${file}`);
    }
  });
});
