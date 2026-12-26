"use client";

import { useCallback, useEffect, useState } from "react";

interface TrendSource {
  id: string;
  label: string;
  kind: string;
  signal_type: "direct_trend" | "social_api" | "indirect_chart" | "metadata_only";
  region: string;
  enabled: boolean;
  excluded: boolean;
  sync_tier: string;
  reliability_weight: number;
  requires_env: string[];
  configured: boolean;
  honest_note: string;
  last_status: string;
  last_error: string | null;
  last_synced_at: string | null;
  next_sync_at: string | null;
  total_discovered: number;
  total_imported: number;
}

interface TrendRun {
  id: string;
  tier: string;
  triggered_by: string;
  status: string;
  discovered_count: number;
  imported_count: number;
  updated_count: number;
  duplicates_rejected: number;
  duration_rejected: number;
  failed_matches: number;
  awaiting_review: number;
  playlists_updated: number;
  error_log: string[];
  started_at: string;
  finished_at: string | null;
}

interface AutoPlaylist {
  slug: string;
  title: string;
  subtitle: string;
  accent: string;
  category: string;
  exists: boolean;
  track_count: number;
  updated_at: string | null;
}

interface ReviewItem {
  id: string;
  source_id: string;
  raw_title: string;
  raw_artist: string;
  external_url: string | null;
  reason: string;
  confidence: number;
  created_at: string;
  candidate: {
    duration_sec?: number | null;
    verified_channel?: string | null;
    version_class?: string;
    artwork_url?: string | null;
  };
}

interface ScoreRow {
  song_id: string;
  title?: string;
  artist?: string;
  language?: string;
  artwork_url?: string | null;
  total_score: number;
  popularity_score: number;
  growth_score: number;
  social_score: number;
  cross_platform_score: number;
  recency_score: number;
  regional_score: number;
  language_score: number;
  reliability_score: number;
  source_count: number;
  sources: string[];
  reasons: string[];
  observed_at: string;
}

interface TrendConfig {
  light_interval_hours: number;
  daily_interval_hours: number;
  max_duration_sec: number;
  min_duration_sec: number;
  decay_days: number;
  max_new_imports_per_run: number;
}

interface AdminTrendingPayload {
  schema_007_applied: boolean;
  cron_secret_configured: boolean;
  config: TrendConfig;
  last_sync: TrendRun | null;
  active_sync: TrendRun | null;
  next_scheduled_sync: string | null;
  sources: TrendSource[];
  runs: TrendRun[];
  playlists: AutoPlaylist[];
  reviews: ReviewItem[];
  top_scored_tracks: ScoreRow[];
  mood_catalog?: { tag: string; label: string; occasion_hint: string }[];
}

function fmtWhen(iso?: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const diffMin = Math.round((Date.now() - d.getTime()) / 60_000);
  if (diffMin >= 0 && diffMin < 60) return `${diffMin}m ago`;
  if (diffMin >= 60 && diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
  if (diffMin < 0 && diffMin > -1440) return `in ${Math.abs(Math.floor(diffMin / 60))}h ${Math.abs(diffMin % 60)}m`;
  return d.toLocaleString();
}

const SIGNAL_BADGE: Record<TrendSource["signal_type"], { label: string; cls: string }> = {
  social_api: { label: "SOCIAL API", cls: "border-pink-400/50 bg-pink-500/15 text-pink-200" },
  direct_trend: { label: "DIRECT TREND", cls: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200" },
  indirect_chart: { label: "INDIRECT CHART", cls: "border-amber-400/45 bg-amber-500/15 text-amber-200" },
  metadata_only: { label: "METADATA ONLY", cls: "border-sky-400/45 bg-sky-500/15 text-sky-200" },
};

export function AdminTrendingPanel({
  onNotify,
  onCatalogMutated,
}: {
  onNotify: (msg: string) => void;
  onCatalogMutated?: () => void;
}) {
  const [data, setData] = useState<AdminTrendingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [inspected, setInspected] = useState<ScoreRow | null>(null);
  const [savingCfg, setSavingCfg] = useState(false);
  const [cfgDraft, setCfgDraft] = useState<TrendConfig | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/trending", { cache: "no-store" });
      if (!res.ok) {
        onNotify("Failed to load Trending AI status");
        return;
      }
      const json = (await res.json()) as AdminTrendingPayload;
      setData(json);
      setCfgDraft(json.config);
      if (!inspected && json.top_scored_tracks.length > 0) {
        setInspected(json.top_scored_tracks[0]);
      }
    } finally {
      setLoading(false);
    }
  }, [onNotify, inspected]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const triggerSync = async (
    tier: "light" | "daily" | "weekly",
    opts?: { sourceIds?: string[]; targetMoods?: string[]; label?: string },
  ) => {
    setSyncing(opts?.label || tier);
    try {
      const res = await fetch("/api/admin/trending", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "sync_now",
          tier,
          sourceIds: opts?.sourceIds,
          targetMoods: opts?.targetMoods,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        run?: TrendRun;
        skippedReason?: string;
      };
      if (!res.ok) {
        onNotify(json.error || "Sync failed");
        return;
      }
      if (json.skippedReason) {
        onNotify(`Sync skipped: ${json.skippedReason}`);
      } else {
        onNotify(
          `Synced (${opts?.label || tier}): ${json.run?.discovered_count ?? 0} found, ${json.run?.imported_count ?? 0} imported, ${json.run?.playlists_updated ?? 0} playlists refreshed`,
        );
      }
      await load();
      onCatalogMutated?.();
    } finally {
      setSyncing(null);
    }
  };

  const toggleSource = async (src: TrendSource, patch: { enabled?: boolean; excluded?: boolean }) => {
    const res = await fetch("/api/admin/trending", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "toggle_source", sourceId: src.id, ...patch }),
    });
    if (res.ok) {
      onNotify(`Updated ${src.label}`);
      await load();
    } else {
      onNotify("Failed to update source");
    }
  };

  const saveConfig = async () => {
    if (!cfgDraft) return;
    setSavingCfg(true);
    try {
      const res = await fetch("/api/admin/trending", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "update_config", ...cfgDraft }),
      });
      if (res.ok) {
        onNotify("Saved autonomous sync settings");
        await load();
      } else {
        onNotify("Failed to save settings");
      }
    } finally {
      setSavingCfg(false);
    }
  };

  const handleReview = async (id: string, action: "approve_review" | "reject_review") => {
    const res = await fetch("/api/admin/trending", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, reviewId: id }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      onNotify(json.error || "Review update failed");
      return;
    }
    onNotify(action === "approve_review" ? "Approved & imported into catalogue" : "Rejected review item");
    await load();
    if (action === "approve_review") onCatalogMutated?.();
  };

  const removeTrack = async (songId: string, title?: string) => {
    if (!confirm(`Remove "${title || songId}" from active catalogue & trending playlists?`)) return;
    const res = await fetch("/api/admin/trending", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "remove_track", songId }),
    });
    if (res.ok) {
      onNotify(`Removed "${title || songId}"`);
      setInspected(null);
      await load();
      onCatalogMutated?.();
    }
  };

  if (loading && !data) {
    return (
      <div className="chrome-panel mt-7 rounded-3xl p-8 text-center font-mono text-xs text-[#a19e99]">
        Loading Autonomous Trending Engine telemetry…
      </div>
    );
  }

  if (!data) return null;
  const last = data.last_sync;

  return (
    <div className="mt-7 space-y-6">
      {/* Status & Manual Sync Header */}
      <div className="chrome-panel flex flex-col gap-4 rounded-3xl p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
              Autonomous Trending Discovery
            </h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                data.schema_007_applied
                  ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
                  : "border-amber-400/45 bg-amber-500/15 text-amber-200"
              }`}
            >
              {data.schema_007_applied ? "007 Relational DB" : "app_settings Active (Run 007 optional)"}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                data.cron_secret_configured
                  ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
                  : "border-white/20 bg-white/5 text-[#a19e99]"
              }`}
            >
              {data.cron_secret_configured ? "CRON_SECRET OK" : "Set CRON_SECRET for Vercel Cron"}
            </span>
          </div>
          <p className="mt-1 font-mono text-[11px] text-[#a19e99]">
            Last sync: <span className="text-[#f5f0e8]">{fmtWhen(last?.finished_at)}</span> · Next check:{" "}
            <span className="text-[#c4b5fd]">{fmtWhen(data.next_scheduled_sync)}</span> · Strict duration:{" "}
            <span className="text-[#f5f0e8]">{data.config.min_duration_sec}s–{data.config.max_duration_sec}s</span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncing !== null}
            onClick={() => void triggerSync("light")}
            className="chrome-cta-primary rounded-full px-4 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
          >
            {syncing === "light" ? "Syncing…" : "⚡ Sync Now (Light)"}
          </button>
          <button
            type="button"
            disabled={syncing !== null}
            onClick={() => void triggerSync("daily")}
            className="rounded-full border border-[#c4b5fd]/50 bg-[#c4b5fd]/15 px-4 py-2 font-display text-xs font-semibold text-[#ede9fe] hover:bg-[#c4b5fd]/25 disabled:opacity-50"
          >
            {syncing === "daily" ? "Running…" : "Daily Full Sync"}
          </button>
          <button
            type="button"
            disabled={syncing !== null}
            onClick={() => void triggerSync("weekly")}
            className="rounded-full border border-white/20 px-4 py-2 font-display text-xs font-semibold text-[#d6d0c7] hover:border-white/40 disabled:opacity-50"
          >
            {syncing === "weekly" ? "Cleaning…" : "Weekly Decay"}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {[
          { label: "Discovered", val: last?.discovered_count ?? 0, sub: "Last sync" },
          { label: "Imported", val: last?.imported_count ?? 0, sub: "Verified official" },
          { label: "Duplicates Cut", val: last?.duplicates_rejected ?? 0, sub: "ISRC / YT / Title" },
          { label: "Duration Cut", val: last?.duration_rejected ?? 0, sub: `<60s or >6m` },
          { label: "Failed Matches", val: last?.failed_matches ?? 0, sub: "Unplayable / low conf" },
          { label: "Awaiting Review", val: data.reviews.length, sub: "Pending admin check" },
        ].map((k) => (
          <div key={k.label} className="chrome-panel rounded-2xl p-4">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">{k.label}</div>
            <div className="mt-1 font-display text-2xl font-bold text-[#f5f0e8]">{k.val}</div>
            <div className="text-[11px] text-[#7c7873]">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Sync Controls & Config */}
      {cfgDraft && (
        <div className="chrome-panel flex flex-wrap items-end gap-3 rounded-3xl p-4">
          <label className="text-[11px] text-[#a19e99]">
            <span className="block font-mono text-[9px] uppercase">Light Check (hrs)</span>
            <input
              type="number"
              min={1}
              max={24}
              value={cfgDraft.light_interval_hours}
              onChange={(e) => setCfgDraft({ ...cfgDraft, light_interval_hours: Number(e.target.value) || 4 })}
              className="mt-1 w-24 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-[#a19e99]">
            <span className="block font-mono text-[9px] uppercase">Max Duration (sec)</span>
            <input
              type="number"
              min={60}
              max={360}
              value={cfgDraft.max_duration_sec}
              onChange={(e) => setCfgDraft({ ...cfgDraft, max_duration_sec: Math.min(360, Number(e.target.value) || 360) })}
              className="mt-1 w-28 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-[#a19e99]">
            <span className="block font-mono text-[9px] uppercase">Trend Decay (days)</span>
            <input
              type="number"
              min={3}
              max={90}
              value={cfgDraft.decay_days}
              onChange={(e) => setCfgDraft({ ...cfgDraft, decay_days: Number(e.target.value) || 21 })}
              className="mt-1 w-24 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-[#a19e99]">
            <span className="block font-mono text-[9px] uppercase">Max Imports / Run</span>
            <input
              type="number"
              min={1}
              max={40}
              value={cfgDraft.max_new_imports_per_run}
              onChange={(e) => setCfgDraft({ ...cfgDraft, max_new_imports_per_run: Number(e.target.value) || 18 })}
              className="mt-1 w-24 rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <button
            type="button"
            disabled={savingCfg}
            onClick={() => void saveConfig()}
            className="rounded-full border border-[#c4b5fd]/50 bg-[#c4b5fd]/15 px-4 py-1.5 font-mono text-[11px] font-semibold text-[#ede9fe] hover:bg-[#c4b5fd]/25"
          >
            {savingCfg ? "Saving…" : "Save Rules"}
          </button>
        </div>
      )}

      {/* Discover by Mood / Occasion Launcher */}
      {data.mood_catalog && data.mood_catalog.length > 0 && (
        <div className="chrome-panel rounded-3xl p-5">
          <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
            Discover Songs by Tag &amp; Occasion
          </h3>
          <p className="mt-0.5 text-xs text-[#a19e99]">
            Click any tag to find &amp; add verified official songs for that real-life vibe (e.g. Dance → weddings &amp; festivals, Chill → friends hangout). Auto-rotates 2 tags per daily sync.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {data.mood_catalog.map((m) => (
              <button
                key={m.tag}
                type="button"
                disabled={syncing !== null}
                title={m.occasion_hint}
                onClick={() =>
                  void triggerSync("daily", {
                    sourceIds: ["mood_occasion_youtube"],
                    targetMoods: [m.tag],
                    label: `mood:${m.tag}`,
                  })
                }
                className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/10 px-3 py-1.5 font-mono text-[11px] text-[#ede9fe] transition hover:border-[#c4b5fd] hover:bg-[#c4b5fd]/20 disabled:opacity-45"
              >
                {syncing === `mood:${m.tag}` ? `Finding ${m.label}…` : `＋ ${m.label}`}
                <span className="ml-1.5 hidden text-[9px] text-[#a19e99] sm:inline">
                  {m.occasion_hint.split(",")[0]}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sources Grid (honest capability & signal badges) */}
      <div className="chrome-panel rounded-3xl p-5">
        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
          Configured Discovery Sources ({data.sources.length})
        </h3>
        <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.sources.map((src) => {
            const sig = SIGNAL_BADGE[src.signal_type];
            return (
              <div
                key={src.id}
                className={`flex flex-col justify-between gap-2.5 rounded-2xl border p-4 ${
                  src.excluded ? "border-rose-500/30 bg-rose-500/[0.04] opacity-70" : "border-white/10 bg-black/35"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-semibold ${sig.cls}`}>
                      {sig.label}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[9px] uppercase ${
                        src.configured
                          ? src.last_status === "error"
                            ? "bg-rose-500/20 text-rose-200"
                            : "bg-emerald-500/15 text-emerald-300"
                          : "bg-white/10 text-[#a19e99]"
                      }`}
                    >
                      {!src.configured ? "Needs Env" : src.last_status}
                    </span>
                  </div>
                  <div className="mt-2 font-display text-sm font-bold text-[#f5f0e8]">{src.label}</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#a19e99]">{src.honest_note}</p>
                  {src.requires_env.length > 0 && !src.configured && (
                    <p className="mt-1 font-mono text-[10px] text-amber-200/90">
                      Env: {src.requires_env.join(", ")}
                    </p>
                  )}
                  {src.last_error && (
                    <p className="mt-1 font-mono text-[10px] text-rose-300">Error: {src.last_error}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 font-mono text-[10px] text-[#7c7873]">
                  <span>
                    {src.total_discovered} found · {src.total_imported} imported
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void toggleSource(src, { enabled: !src.enabled })}
                      className={`rounded-full border px-2.5 py-0.5 uppercase ${
                        src.enabled
                          ? "border-emerald-400/45 text-emerald-200"
                          : "border-white/20 text-[#a19e99]"
                      }`}
                    >
                      {src.enabled ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleSource(src, { excluded: !src.excluded })}
                      className="rounded-full border border-rose-500/35 px-2.5 py-0.5 uppercase text-rose-300 hover:bg-rose-500/15"
                    >
                      {src.excluded ? "Restore" : "Exclude"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Automatic Trending Playlists (13 dynamic playlists) */}
      <div className="chrome-panel rounded-3xl p-5">
        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
          Automatic Trending Playlists ({data.playlists.length})
        </h3>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {data.playlists.map((pl) => (
            <div key={pl.slug} className="rounded-2xl border border-white/10 bg-black/35 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: pl.accent }} />
                <span className="font-mono text-[10px] text-[#c4b5fd]">{pl.track_count} tracks</span>
              </div>
              <div className="mt-1.5 font-display text-sm font-bold text-[#f5f0e8]">{pl.title}</div>
              <div className="text-[11px] text-[#7c7873]">{pl.subtitle}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Score Inspector & Top Ranked Tracks */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="chrome-panel rounded-3xl p-5">
          <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
            Top Scored Trending Tracks ({data.top_scored_tracks.length})
          </h3>
          <div className="lc-scroll mt-3 max-h-96 space-y-2 overflow-y-auto pr-1">
            {data.top_scored_tracks.length === 0 ? (
              <p className="text-xs text-[#a19e99]">Run &ldquo;Sync Now&rdquo; to populate live trend scores.</p>
            ) : (
              data.top_scored_tracks.map((row) => (
                <button
                  key={row.song_id}
                  type="button"
                  onClick={() => setInspected(row)}
                  className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3 text-left transition ${
                    inspected?.song_id === row.song_id
                      ? "border-[#c4b5fd] bg-[#c4b5fd]/12"
                      : "border-white/10 bg-black/35 hover:border-white/25"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                      {row.title || row.song_id}
                    </div>
                    <div className="truncate text-[11px] text-[#a19e99]">
                      {row.artist || ""} · {row.sources.join(", ")}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-display text-lg font-bold text-[#c4b5fd]">{row.total_score}</div>
                    <div className="font-mono text-[9px] text-[#7c7873]">G:{row.growth_score}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="chrome-panel rounded-3xl p-5">
          <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Trend Score Breakdown</h3>
          {!inspected ? (
            <p className="mt-3 text-xs text-[#a19e99]">Click any track on the left to inspect why it scored.</p>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-display text-base font-bold text-[#f5f0e8]">{inspected.title || inspected.song_id}</div>
                  <div className="text-xs text-[#a19e99]">{inspected.artist} · {inspected.language}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void removeTrack(inspected.song_id, inspected.title)}
                  className="rounded-full border border-rose-500/40 px-3 py-1 font-mono text-[10px] text-rose-300 hover:bg-rose-500/20"
                >
                  Remove
                </button>
              </div>
              {[
                { label: "Growth Velocity (28%)", val: inspected.growth_score },
                { label: "Current Popularity (18%)", val: inspected.popularity_score },
                { label: "Social Audio /ig_audio (14%)", val: inspected.social_score },
                { label: "Cross-Platform (14%)", val: inspected.cross_platform_score },
                { label: "Recency (12%)", val: inspected.recency_score },
                { label: "Regional Lift (6%)", val: inspected.regional_score },
                { label: "Language Relevance (4%)", val: inspected.language_score },
                { label: "Source Reliability (4%)", val: inspected.reliability_score },
              ].map((b) => (
                <div key={b.label}>
                  <div className="flex justify-between font-mono text-[10px] text-[#d6d0c7]">
                    <span>{b.label}</span>
                    <span>{b.val}/100</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#c4b5fd] to-[#f5f0e8]"
                      style={{ width: `${Math.min(100, Math.max(0, b.val))}%` }}
                    />
                  </div>
                </div>
              ))}
              {inspected.reasons.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {inspected.reasons.map((r) => (
                    <span key={r} className="rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-2.5 py-0.5 font-mono text-[10px] text-[#ede9fe]">
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Review Queue */}
      <div className="chrome-panel rounded-3xl p-5">
        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
          Tracks Awaiting Review ({data.reviews.length})
        </h3>
        {data.reviews.length === 0 ? (
          <p className="mt-2 text-xs text-[#a19e99]">No questionable matches waiting for review.</p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {data.reviews.map((rv) => (
              <div key={rv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-3.5">
                <div className="min-w-0">
                  <div className="font-display text-sm font-bold text-[#f5f0e8]">
                    {rv.raw_title} — <span className="font-normal text-[#a19e99]">{rv.raw_artist}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-amber-200">
                    {rv.reason} · Confidence {Math.round(rv.confidence * 100)}%
                    {rv.external_url && (
                      <>
                        {" "}·{" "}
                        <a href={rv.external_url} target="_blank" rel="noreferrer" className="underline">
                          Source ↗
                        </a>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleReview(rv.id, "approve_review")}
                    className="rounded-full border border-emerald-400/50 bg-emerald-500/15 px-3 py-1 font-mono text-[10px] text-emerald-200 hover:bg-emerald-500/25"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleReview(rv.id, "reject_review")}
                    className="rounded-full border border-rose-500/40 px-3 py-1 font-mono text-[10px] text-rose-300 hover:bg-rose-500/20"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sync History & Error Logs */}
      <div className="chrome-panel rounded-3xl p-5">
        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Sync History &amp; Logs ({data.runs.length})</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="border-b border-white/10 text-[10px] uppercase text-[#a19e99]">
              <tr>
                <th className="p-2.5">Started</th>
                <th className="p-2.5">Tier</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Found</th>
                <th className="p-2.5">Imported</th>
                <th className="p-2.5">Dups</th>
                <th className="p-2.5">Dur Cut</th>
                <th className="p-2.5">Errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {data.runs.map((r) => (
                <tr key={r.id}>
                  <td className="p-2.5 text-[#f5f0e8]">{fmtWhen(r.started_at)}</td>
                  <td className="p-2.5 uppercase text-[#c4b5fd]">{r.tier}</td>
                  <td className="p-2.5 uppercase">{r.status}</td>
                  <td className="p-2.5">{r.discovered_count}</td>
                  <td className="p-2.5 text-emerald-300">{r.imported_count}</td>
                  <td className="p-2.5">{r.duplicates_rejected}</td>
                  <td className="p-2.5">{r.duration_rejected}</td>
                  <td className="max-w-[260px] truncate p-2.5 text-rose-300" title={r.error_log.join(" | ")}>
                    {r.error_log.length ? r.error_log[0] : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
