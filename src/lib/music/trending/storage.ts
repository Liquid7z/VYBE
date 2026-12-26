/**
 * VYBE Autonomous Trending Engine — Dual-Mode Persistent Supabase Storage
 *
 * Uses normalized relational tables from migration 007 when applied:
 * - trend_sources, trend_sync_runs, trend_observations, trend_track_scores,
 *   trend_playlist_memberships, trend_review_queue
 *
 * Seamlessly falls back to Supabase `app_settings` JSON keys when 007 has not
 * yet been executed manually — so persistence is 100% database-backed immediately
 * and upgrades automatically once 007 is run.
 */

import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";
import { buildDefaultSourceDefinitions } from "./sources";
import {
  DEFAULT_TREND_CONFIG,
  type TrendEngineConfig,
  type TrendObservationRecord,
  type TrendReviewItem,
  type TrendScoreBreakdown,
  type TrendSourceDefinition,
  type TrendSyncRunRecord,
} from "./types";

const KEYS = {
  config: "trend_engine_config",
  sources: "trend_engine_sources",
  runs: "trend_engine_runs",
  observations: "trend_engine_observations",
  scores: "trend_engine_scores",
  reviews: "trend_engine_reviews",
  memberships: "trend_engine_memberships",
} as const;

let cachedHas007: { value: boolean; checkedAt: number } | null = null;

export async function isMigration007Applied(): Promise<boolean> {
  if (!isSupabaseAdminDbConfigured()) return false;
  if (cachedHas007 && Date.now() - cachedHas007.checkedAt < 60_000) {
    return cachedHas007.value;
  }
  const sb = createSupabaseAdminClient();
  if (!sb) return false;
  const { error } = await sb.from("trend_sources").select("id").limit(1);
  const ok = !error;
  cachedHas007 = { value: ok, checkedAt: Date.now() };
  return ok;
}

async function readSetting<T>(key: string, fallback: T): Promise<T> {
  if (!isSupabaseAdminDbConfigured()) return fallback;
  const sb = createSupabaseAdminClient();
  if (!sb) return fallback;
  const { data } = await sb.from("app_settings").select("value").eq("key", key).maybeSingle();
  return data?.value !== undefined && data?.value !== null ? (data.value as T) : fallback;
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  if (!isSupabaseAdminDbConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    { key, value, updated_at: new Date().toISOString() },
    { onConflict: "key" },
  );
}

// Config
export async function readTrendConfig(): Promise<TrendEngineConfig> {
  const saved = await readSetting<Partial<TrendEngineConfig>>(KEYS.config, {});
  return { ...DEFAULT_TREND_CONFIG, ...saved };
}

export async function writeTrendConfig(next: Partial<TrendEngineConfig>): Promise<TrendEngineConfig> {
  const cur = await readTrendConfig();
  const merged: TrendEngineConfig = {
    ...cur,
    ...next,
    max_duration_sec: Math.max(60, Math.min(360, Number(next.max_duration_sec ?? cur.max_duration_sec) || 360)),
    min_duration_sec: Math.max(60, Math.min(240, Number(next.min_duration_sec ?? cur.min_duration_sec) || 60)),
    decay_days: Math.max(3, Math.min(90, Number(next.decay_days ?? cur.decay_days) || 21)),
    light_interval_hours: Math.max(1, Math.min(24, Number(next.light_interval_hours ?? cur.light_interval_hours) || 4)),
    max_new_imports_per_run: Math.max(1, Math.min(40, Number(next.max_new_imports_per_run ?? cur.max_new_imports_per_run) || 18)),
  };
  await writeSetting(KEYS.config, merged);
  return merged;
}

// Sources
export async function readTrendSources(): Promise<TrendSourceDefinition[]> {
  const defaults = buildDefaultSourceDefinitions();
  const byId = new Map(defaults.map((d) => [d.id, d]));

  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const { data } = await sb.from("trend_sources").select("*");
    for (const row of data ?? []) {
      const base = byId.get(String(row.id));
      if (!base) continue;
      byId.set(base.id, {
        ...base,
        enabled: row.enabled !== false,
        excluded: Boolean(row.excluded),
        last_status: base.configured ? ((row.last_status as TrendSourceDefinition["last_status"]) || "idle") : "not_configured",
        last_error: typeof row.last_error === "string" ? row.last_error : null,
        last_synced_at: typeof row.last_synced_at === "string" ? row.last_synced_at : null,
        next_sync_at: typeof row.next_sync_at === "string" ? row.next_sync_at : null,
        total_discovered: Number(row.total_discovered) || 0,
        total_imported: Number(row.total_imported) || 0,
      });
    }
    return [...byId.values()];
  }

  const saved = await readSetting<Record<string, Partial<TrendSourceDefinition>>>(KEYS.sources, {});
  for (const [id, patch] of Object.entries(saved)) {
    const base = byId.get(id);
    if (!base) continue;
    byId.set(id, {
      ...base,
      ...patch,
      configured: base.configured,
      requires_env: base.requires_env,
      honest_note: base.honest_note,
      last_status: base.configured ? (patch.last_status ?? base.last_status) : "not_configured",
    });
  }
  return [...byId.values()];
}

export async function writeTrendSources(sources: TrendSourceDefinition[]): Promise<void> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const now = new Date().toISOString();
    await sb.from("trend_sources").upsert(
      sources.map((s) => ({
        id: s.id,
        label: s.label,
        kind: s.kind,
        signal_type: s.signal_type,
        region: s.region,
        enabled: s.enabled,
        excluded: s.excluded,
        sync_tier: s.sync_tier,
        reliability_weight: s.reliability_weight,
        last_status: s.last_status,
        last_error: s.last_error,
        last_synced_at: s.last_synced_at,
        next_sync_at: s.next_sync_at,
        total_discovered: s.total_discovered,
        total_imported: s.total_imported,
        updated_at: now,
      })),
      { onConflict: "id" },
    );
    return;
  }

  const map: Record<string, Partial<TrendSourceDefinition>> = {};
  for (const s of sources) {
    map[s.id] = {
      enabled: s.enabled,
      excluded: s.excluded,
      last_status: s.last_status,
      last_error: s.last_error,
      last_synced_at: s.last_synced_at,
      next_sync_at: s.next_sync_at,
      total_discovered: s.total_discovered,
      total_imported: s.total_imported,
    };
  }
  await writeSetting(KEYS.sources, map);
}

// Sync runs (keeps last 30 runs in app_settings; unlimited in 007 table)
export async function readTrendRuns(limit = 20): Promise<TrendSyncRunRecord[]> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const { data } = await sb
      .from("trend_sync_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(limit);
    return (data ?? []) as unknown as TrendSyncRunRecord[];
  }
  const all = await readSetting<TrendSyncRunRecord[]>(KEYS.runs, []);
  return all.slice(0, limit);
}

export async function saveTrendRun(run: TrendSyncRunRecord): Promise<void> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    await sb.from("trend_sync_runs").upsert(run, { onConflict: "id" });
    return;
  }
  const cur = await readSetting<TrendSyncRunRecord[]>(KEYS.runs, []);
  const next = [run, ...cur.filter((r) => r.id !== run.id)].slice(0, 30);
  await writeSetting(KEYS.runs, next);
}

// Observations (keeps rolling 14-day window in app_settings, up to 1200 latest snapshots)
export async function readRecentObservations(maxItems = 1000): Promise<TrendObservationRecord[]> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const cutoff = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const { data } = await sb
      .from("trend_observations")
      .select("*")
      .gte("observed_at", cutoff)
      .order("observed_at", { ascending: false })
      .limit(maxItems);
    return (data ?? []) as unknown as TrendObservationRecord[];
  }
  const all = await readSetting<TrendObservationRecord[]>(KEYS.observations, []);
  return all.slice(0, maxItems);
}

export async function appendObservations(items: TrendObservationRecord[]): Promise<void> {
  if (!items.length) return;
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    // Batch upserts in chunks of 100
    for (let i = 0; i < items.length; i += 100) {
      await sb.from("trend_observations").upsert(items.slice(i, i + 100), { onConflict: "id" });
    }
    return;
  }
  const cur = await readSetting<TrendObservationRecord[]>(KEYS.observations, []);
  const cutoffMs = Date.now() - 14 * 86_400_000;
  const merged = [...items, ...cur]
    .filter((o) => Date.parse(o.observed_at) >= cutoffMs)
    .slice(0, 900);
  await writeSetting(KEYS.observations, merged);
}

// Trend Scores
export async function readTrendScores(): Promise<Record<string, TrendScoreBreakdown>> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const { data } = await sb
      .from("trend_track_scores")
      .select("*")
      .order("total_score", { ascending: false })
      .limit(500);
    const out: Record<string, TrendScoreBreakdown> = {};
    for (const r of data ?? []) {
      out[String(r.song_id)] = {
        song_id: String(r.song_id),
        total_score: Number(r.total_score) || 0,
        popularity_score: Number(r.popularity_score) || 0,
        growth_score: Number(r.growth_score) || 0,
        social_score: Number(r.social_score) || 0,
        cross_platform_score: Number(r.cross_platform_score) || 0,
        recency_score: Number(r.recency_score) || 0,
        regional_score: Number(r.regional_score) || 0,
        language_score: Number(r.language_score) || 0,
        reliability_score: Number(r.reliability_score) || 0,
        source_count: Number(r.source_count) || 0,
        sources: Array.isArray(r.sources_json) ? (r.sources_json as string[]) : [],
        has_direct_social_signal: Array.isArray(r.sources_json)
          ? (r.sources_json as string[]).some((s) => /instagram/i.test(s))
          : false,
        reasons: Array.isArray(r.explanation_json) ? (r.explanation_json as string[]) : [],
        observed_at: String(r.observed_at),
        updated_at: String(r.updated_at),
      };
    }
    return out;
  }
  return readSetting<Record<string, TrendScoreBreakdown>>(KEYS.scores, {});
}

export async function writeTrendScores(scores: Record<string, TrendScoreBreakdown>): Promise<void> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const rows = Object.values(scores).map((s) => ({
      song_id: s.song_id,
      total_score: s.total_score,
      popularity_score: s.popularity_score,
      growth_score: s.growth_score,
      social_score: s.social_score,
      cross_platform_score: s.cross_platform_score,
      recency_score: s.recency_score,
      regional_score: s.regional_score,
      language_score: s.language_score,
      reliability_score: s.reliability_score,
      source_count: s.source_count,
      sources_json: s.sources,
      explanation_json: s.reasons,
      observed_at: s.observed_at,
      updated_at: s.updated_at,
    }));
    for (let i = 0; i < rows.length; i += 100) {
      await sb.from("trend_track_scores").upsert(rows.slice(i, i + 100), { onConflict: "song_id" });
    }
    return;
  }
  await writeSetting(KEYS.scores, scores);
}

// Review Queue
export async function readTrendReviewQueue(): Promise<TrendReviewItem[]> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const { data } = await sb
      .from("trend_review_queue")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    return (data ?? []).map((r) => ({
      id: String(r.id),
      source_id: String(r.source_id),
      canonical_key: String(r.canonical_key),
      raw_title: String(r.raw_title),
      raw_artist: String(r.raw_artist),
      external_id: typeof r.external_id === "string" ? r.external_id : null,
      external_url: typeof r.external_url === "string" ? r.external_url : null,
      matched_song_id: typeof r.matched_song_id === "string" ? r.matched_song_id : null,
      candidate: (r.candidate_json as TrendReviewItem["candidate"]) ?? {},
      reason: String(r.reason),
      confidence: Number(r.confidence) || 0,
      status: (r.status as TrendReviewItem["status"]) || "pending",
      reviewed_by: typeof r.reviewed_by === "string" ? r.reviewed_by : null,
      reviewed_at: typeof r.reviewed_at === "string" ? r.reviewed_at : null,
      created_at: String(r.created_at),
    }));
  }
  return readSetting<TrendReviewItem[]>(KEYS.reviews, []);
}

export async function writeTrendReviewQueue(items: TrendReviewItem[]): Promise<void> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const rows = items.slice(0, 200).map((it) => ({
      id: it.id,
      source_id: it.source_id,
      canonical_key: it.canonical_key,
      raw_title: it.raw_title,
      raw_artist: it.raw_artist,
      external_id: it.external_id,
      external_url: it.external_url,
      matched_song_id: it.matched_song_id,
      candidate_json: it.candidate,
      reason: it.reason,
      confidence: it.confidence,
      status: it.status,
      reviewed_by: it.reviewed_by,
      reviewed_at: it.reviewed_at,
      created_at: it.created_at,
    }));
    if (rows.length > 0) {
      await sb.from("trend_review_queue").upsert(rows, { onConflict: "id" });
    }
    return;
  }
  await writeSetting(KEYS.reviews, items.slice(0, 200));
}

// Playlist memberships (007 table + app_settings backup)
export async function savePlaylistMemberships(
  memberships: Record<string, { song_id: string; trend_score: number; position: number; status: "active" | "decayed" }[]>,
): Promise<void> {
  if (await isMigration007Applied()) {
    const sb = createSupabaseAdminClient()!;
    const now = new Date().toISOString();
    const rows: {
      id: string;
      playlist_slug: string;
      song_id: string;
      trend_score: number;
      position: number;
      status: "active" | "decayed";
      last_confirmed_at: string;
    }[] = [];
    for (const [slug, list] of Object.entries(memberships)) {
      for (const m of list) {
        rows.push({
          id: `${slug}::${m.song_id}`,
          playlist_slug: slug,
          song_id: m.song_id,
          trend_score: m.trend_score,
          position: m.position,
          status: m.status,
          last_confirmed_at: now,
        });
      }
    }
    for (let i = 0; i < rows.length; i += 150) {
      await sb.from("trend_playlist_memberships").upsert(rows.slice(i, i + 150), { onConflict: "id" });
    }
    return;
  }
  await writeSetting(KEYS.memberships, memberships);
}
