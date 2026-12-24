"use client";

import { useCallback, useEffect, useState } from "react";
import { fmtTime } from "@/lib/domain/catalog-meta";

interface DuplicateTrackItem {
  song_id: string;
  title: string;
  artist: string;
  language: string;
  subtype: string;
  duration_sec: number;
  entry_sec: number;
  exit_sec: number | null;
  youtube_id: string | null;
  artwork_url: string | null;
  is_active: boolean;
  fame: number;
  isrc: string | null;
  source: string;
}

interface DuplicateGroupPayload {
  group_key: string;
  match_kind: "youtube_id" | "isrc" | "exact_title_artist" | "similar_title";
  match_label: string;
  similarity: number;
  suggested_keep_id: string;
  dismissed: boolean;
  songs: DuplicateTrackItem[];
}

interface DuplicateCounts {
  total: number;
  youtube_id: number;
  isrc: number;
  exact_title_artist: number;
  similar_title: number;
  dismissed: number;
}

interface AdminDuplicatesPanelProps {
  onNotify: (msg: string) => void;
  onAudition?: (ytId: string | null, title?: string) => void;
  onCountChange?: (count: number) => void;
  onCatalogMutated?: () => void;
}

const BADGE_STYLE: Record<DuplicateGroupPayload["match_kind"], string> = {
  youtube_id: "border-rose-400/50 bg-rose-500/15 text-rose-200",
  isrc: "border-amber-400/50 bg-amber-500/15 text-amber-200",
  exact_title_artist: "border-[#c4b5fd]/50 bg-[#c4b5fd]/15 text-[#ede9fe]",
  similar_title: "border-sky-400/45 bg-sky-500/15 text-sky-200",
};

export function AdminDuplicatesPanel({
  onNotify,
  onAudition,
  onCountChange,
  onCatalogMutated,
}: AdminDuplicatesPanelProps) {
  const [groups, setGroups] = useState<DuplicateGroupPayload[]>([]);
  const [counts, setCounts] = useState<DuplicateCounts>({
    total: 0,
    youtube_id: 0,
    isrc: 0,
    exact_title_artist: 0,
    similar_title: 0,
    dismissed: 0,
  });
  const [scanned, setScanned] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (kindFilter !== "all") params.set("kind", kindFilter);
      if (includeInactive) params.set("includeInactive", "1");
      if (showDismissed) params.set("showDismissed", "1");
      if (debouncedQ) params.set("q", debouncedQ);
      const res = await fetch(`/api/admin/duplicates?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        onNotify("Failed to scan duplicate songs");
        return;
      }
      const data = (await res.json()) as {
        groups: DuplicateGroupPayload[];
        counts: DuplicateCounts;
        scanned_songs: number;
      };
      setGroups(data.groups ?? []);
      if (data.counts) {
        setCounts(data.counts);
        onCountChange?.(data.counts.total);
      }
      setScanned(data.scanned_songs ?? 0);
    } finally {
      setLoading(false);
    }
  }, [kindFilter, includeInactive, showDismissed, debouncedQ, onNotify, onCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (key: string, body: Record<string, unknown>, okMsg: string) => {
    setBusyKey(key);
    try {
      const res = await fetch("/api/admin/duplicates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify(json.error || "Duplicate action failed");
        return;
      }
      onNotify(okMsg);
      await load();
      onCatalogMutated?.();
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="mt-7 space-y-5">
      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="chrome-panel rounded-2xl p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">Duplicate Groups</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#f5f0e8]">{counts.total}</div>
          <div className="text-[11px] text-[#7c7873]">of {scanned} scanned songs</div>
        </div>
        <div className="chrome-panel rounded-2xl p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-rose-300">Same YouTube ID</div>
          <div className="mt-1 font-display text-2xl font-bold text-rose-200">{counts.youtube_id}</div>
          <div className="text-[11px] text-[#7c7873]">Identical audio source</div>
        </div>
        <div className="chrome-panel rounded-2xl p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-amber-300">Same ISRC</div>
          <div className="mt-1 font-display text-2xl font-bold text-amber-200">{counts.isrc}</div>
          <div className="text-[11px] text-[#7c7873]">Same master recording</div>
        </div>
        <div className="chrome-panel rounded-2xl p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#c4b5fd]">Title + Artist</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#ede9fe]">{counts.exact_title_artist}</div>
          <div className="text-[11px] text-[#7c7873]">Exact normalized match</div>
        </div>
        <div className="chrome-panel rounded-2xl p-4">
          <div className="font-mono text-[10px] uppercase tracking-widest text-sky-300">Similar Titles</div>
          <div className="mt-1 font-display text-2xl font-bold text-sky-200">{counts.similar_title}</div>
          <div className="text-[11px] text-[#7c7873]">{counts.dismissed} dismissed</div>
        </div>
      </div>

      {/* Controls Toolbar */}
      <div className="chrome-panel flex flex-col gap-3 rounded-3xl p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "all", label: `All (${counts.total})` },
              { id: "youtube_id", label: `YT ID (${counts.youtube_id})` },
              { id: "isrc", label: `ISRC (${counts.isrc})` },
              { id: "exact_title_artist", label: `Title+Artist (${counts.exact_title_artist})` },
              { id: "similar_title", label: `Similar Title (${counts.similar_title})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setKindFilter(pill.id)}
              className={`rounded-full border px-3 py-1.5 font-mono text-[11px] transition ${
                kindFilter === pill.id
                  ? "chrome-cta-primary border-transparent"
                  : "border-white/15 bg-black/35 text-[#a19e99] hover:text-white"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search duplicate title, artist, ID…"
            className="w-56 rounded-full border border-white/15 bg-black/45 px-3.5 py-1.5 text-xs text-[#f5f0e8] placeholder:text-[#7c7873] outline-none focus:border-[#c4b5fd]"
          />
          <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/35 px-3 py-1.5 font-mono text-[10px] text-[#d6d0c7]">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="accent-[#c4b5fd]"
            />
            Include Inactive
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-black/35 px-3 py-1.5 font-mono text-[10px] text-[#d6d0c7]">
            <input
              type="checkbox"
              checked={showDismissed}
              onChange={(e) => setShowDismissed(e.target.checked)}
              className="accent-[#c4b5fd]"
            />
            Show Dismissed
          </label>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/10 px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#ede9fe] hover:border-[#c4b5fd]"
          >
            ↻ Rescan
          </button>
        </div>
      </div>

      {/* Duplicate Groups */}
      {loading ? (
        <div className="chrome-panel rounded-3xl p-8 text-center font-mono text-xs text-[#a19e99]">
          Scanning catalogue for duplicate songs, YouTube IDs, ISRCs &amp; similar titles…
        </div>
      ) : groups.length === 0 ? (
        <div className="chrome-panel rounded-3xl p-8 text-center">
          <div className="font-display text-lg font-bold text-[#f5f0e8]">No duplicates matching this filter</div>
          <p className="mt-1 text-xs text-[#a19e99]">
            Your catalogue is clean for this category. Try rescanning or toggling &ldquo;Include Inactive&rdquo;.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const busy = busyKey === g.group_key;
            return (
              <div
                key={g.group_key}
                className={`chrome-panel rounded-3xl border p-4 sm:p-5 ${
                  g.dismissed ? "border-white/10 opacity-65" : "border-[#f5f0e8]/14"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${BADGE_STYLE[g.match_kind]}`}
                    >
                      {g.match_label}
                    </span>
                    <span className="font-mono text-[10px] text-[#a19e99]">
                      {g.songs.length} copies
                    </span>
                    {g.dismissed && (
                      <span className="rounded-full border border-white/20 bg-white/5 px-2 py-0.5 font-mono text-[9px] uppercase text-[#a19e99]">
                        Dismissed
                      </span>
                    )}
                  </div>

                  {g.dismissed ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          g.group_key,
                          { action: "restore_dismissed", groupKey: g.group_key },
                          "Restored duplicate group",
                        )
                      }
                      className="rounded-full border border-white/20 px-3 py-1 font-mono text-[10px] uppercase text-[#d6d0c7] hover:text-white"
                    >
                      Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          g.group_key,
                          { action: "dismiss", groupKey: g.group_key },
                          "Marked as not a duplicate",
                        )
                      }
                      className="rounded-full border border-white/20 px-3 py-1 font-mono text-[10px] uppercase text-[#a19e99] hover:border-white/40 hover:text-white"
                    >
                      Not Duplicate
                    </button>
                  )}
                </div>

                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {g.songs.map((s) => {
                    const isSuggested = s.song_id === g.suggested_keep_id;
                    const others = g.songs.filter((o) => o.song_id !== s.song_id).map((o) => o.song_id);
                    return (
                      <div
                        key={s.song_id}
                        className={`flex flex-col justify-between gap-3 rounded-2xl border p-3 ${
                          isSuggested
                            ? "border-emerald-400/35 bg-emerald-500/[0.06]"
                            : "border-white/10 bg-black/35"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-[#16151f]">
                            {s.artwork_url ? (
                              <img
                                src={s.artwork_url}
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-sm text-[#c4b5fd]">
                                ♪
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isSuggested && (
                                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase text-emerald-300">
                                  Recommended Keep
                                </span>
                              )}
                              {!s.is_active && (
                                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[9px] uppercase text-rose-300">
                                  Inactive
                                </span>
                              )}
                              <span className="rounded-full border border-white/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#a19e99]">
                                {s.language}
                              </span>
                            </div>
                            <h4 className="mt-1 truncate font-display text-sm font-bold text-[#f5f0e8]" title={s.title}>
                              {s.title}
                            </h4>
                            <p className="truncate text-xs text-[#a19e99]">{s.artist}</p>
                            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#7c7873]">
                              <span>{fmtTime(s.duration_sec)}</span>
                              <span>·</span>
                              <span>Hook {fmtTime(s.entry_sec)}–{fmtTime(s.exit_sec ?? s.duration_sec)}</span>
                              {s.youtube_id && (
                                <>
                                  <span>·</span>
                                  <span>YT: {s.youtube_id}</span>
                                </>
                              )}
                              {s.isrc && (
                                <>
                                  <span>·</span>
                                  <span>ISRC: {s.isrc}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/8 pt-2.5">
                          {s.youtube_id && onAudition && (
                            <button
                              type="button"
                              onClick={() => onAudition(s.youtube_id, s.title)}
                              className="rounded-full border border-white/20 bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]"
                            >
                              ▶ Preview
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy || others.length === 0}
                            onClick={() =>
                              void runAction(
                                g.group_key,
                                {
                                  action: "keep_remove_others",
                                  keepSongId: s.song_id,
                                  removeSongIds: others,
                                  hardDelete: false,
                                },
                                `Kept "${s.title}" & merged/deactivated ${others.length} duplicate(s)`,
                              )
                            }
                            className="rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
                          >
                            Keep Only This
                          </button>
                          {s.is_active && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(
                                  g.group_key,
                                  { action: "deactivate", songId: s.song_id },
                                  `Deactivated "${s.title}"`,
                                )
                              }
                              className="rounded-full border border-amber-400/40 px-2.5 py-1 font-mono text-[10px] text-amber-200 hover:bg-amber-500/15"
                            >
                              Deactivate
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (
                                typeof window !== "undefined" &&
                                window.confirm(`Permanently delete "${s.title}" (${s.song_id})?`)
                              ) {
                                void runAction(
                                  g.group_key,
                                  { action: "delete", songId: s.song_id },
                                  `Deleted "${s.title}"`,
                                );
                              }
                            }}
                            className="rounded-full border border-rose-500/40 px-2.5 py-1 font-mono text-[10px] text-rose-300 hover:bg-rose-500/15"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
