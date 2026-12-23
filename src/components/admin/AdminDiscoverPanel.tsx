"use client";

import { useCallback, useEffect, useState } from "react";
import { LANGUAGE_SELECTOR_OPTIONS, MOOD_SELECTOR_OPTIONS } from "@/lib/music/audio-profile";

type ApprovalStatus = "pending" | "approved" | "rejected" | "needs_review";

interface StagedTrack {
  id: string;
  song_id: string | null;
  youtube_id: string | null;
  source_url: string;
  source_label: string;
  release_url: string | null;
  title: string;
  artist: string;
  album: string | null;
  release_year: number | null;
  duration_sec: number;
  language: string;
  genre: string;
  moods: string[];
  energy: number;
  official_channel: string | null;
  artwork_url: string | null;
  artwork_verified: boolean;
  is_duplicate: boolean;
  duplicate_of_song_id: string | null;
  duplicate_reason: string | null;
  validation_errors: string[];
  approval_status: ApprovalStatus;
  metadata_source: string;
  is_alt_version: boolean;
  version_note: string | null;
  updated_at: string;
}

interface ImportRecord {
  id: string;
  source_url: string;
  source_type: string;
  source_label: string;
  accessible: boolean;
  limitation_note: string | null;
  tracks_discovered: number;
  tracks_staged: number;
  tracks_duplicates: number;
  imported_by: string | null;
  created_at: string;
}

interface QueueCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  needs_review: number;
  duplicates: number;
}

const STATUS_STYLE: Record<ApprovalStatus, string> = {
  pending: "border-amber-400/40 bg-amber-500/15 text-amber-200",
  approved: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
  rejected: "border-rose-400/40 bg-rose-500/15 text-rose-200",
  needs_review: "border-orange-400/40 bg-orange-500/15 text-orange-200",
};

function fmtDur(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function AdminDiscoverPanel({ onNotify }: { onNotify: (msg: string) => void }) {
  const [tracks, setTracks] = useState<StagedTrack[]>([]);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [counts, setCounts] = useState<QueueCounts>({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    needs_review: 0,
    duplicates: 0,
  });
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [moodFilter, setMoodFilter] = useState<string>("all");
  const [searchQ, setSearchQ] = useState<string>("");
  const [importText, setImportText] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [previewYtId, setPreviewYtId] = useState<string | null>(null);
  const [editing, setEditing] = useState<StagedTrack | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadQueue = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (langFilter !== "all") params.set("language", langFilter);
    if (moodFilter !== "all") params.set("mood", moodFilter);
    if (searchQ.trim()) params.set("q", searchQ.trim());
    const res = await fetch(`/api/admin/discover/queue?${params.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        tracks: StagedTrack[];
        imports: ImportRecord[];
        counts: QueueCounts;
      };
      setTracks(data.tracks ?? []);
      setImports(data.imports ?? []);
      setCounts(data.counts ?? counts);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, langFilter, moodFilter, searchQ]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const callAction = async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/discover/queue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string; stagedCount?: number; approved?: number; skipped?: unknown[]; duplicates?: number };
      if (!res.ok) {
        onNotify(json.error || "Action failed");
        return false;
      }
      if (okMsg) onNotify(okMsg);
      await loadQueue();
      return json;
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const inputs = importText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!inputs.length) return;
    const res = await callAction({ action: "import_seeds", inputs });
    if (res && typeof res === "object" && "stagedCount" in res) {
      onNotify(`Imported ${res.stagedCount ?? 0} verified track(s) as pending/needs_review`);
      setImportText("");
    }
  };

  const handleBulkApprove = async () => {
    const ids = [...selectedIds];
    const res = await callAction({ action: "bulk_approve", ids });
    if (res && typeof res === "object" && "approved" in res) {
      onNotify(
        `Bulk approved ${res.approved ?? 0} valid track(s)${
          Array.isArray(res.skipped) && res.skipped.length ? ` · ${res.skipped.length} held for review` : ""
        }`,
      );
      setSelectedIds(new Set());
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="mt-7 space-y-6">
      {/* Status KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {(
          [
            { key: "pending", label: "Pending Review", val: counts.pending, cls: "text-amber-300" },
            { key: "needs_review", label: "Needs Review", val: counts.needs_review, cls: "text-orange-300" },
            { key: "approved", label: "Approved (Live)", val: counts.approved, cls: "text-emerald-300" },
            { key: "rejected", label: "Rejected", val: counts.rejected, cls: "text-rose-300" },
            { key: "all", label: "Duplicates Flagged", val: counts.duplicates, cls: "text-[#c4b5fd]" },
          ] as const
        ).map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => setStatusFilter(c.key)}
            className="chrome-panel rounded-2xl p-4 text-left transition hover:border-[#c4b5fd]/50"
          >
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">{c.label}</div>
            <div className={`mt-1 font-display text-2xl font-bold ${c.cls}`}>{c.val}</div>
          </button>
        ))}
      </div>

      {/* Alternative Permitted Import Workflow */}
      <div className="chrome-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#f5f0e8]">
              Discover Source Import &amp; Verification
            </h2>
            <p className="mt-1 text-xs text-[#a19e99]">
              Paste YouTube watch URLs, 11-char video IDs, or <code className="text-[#c4b5fd]">RD*</code> Mix URLs (one per line). Verified via permitted YouTube oEmbed + iTunes IN — staged as <strong className="text-amber-200">pending</strong>/<strong className="text-orange-200">needs_review</strong> and NEVER exposed to users until approved.
            </p>
          </div>
          <span className="rounded-full border border-amber-400/35 bg-amber-500/10 px-3 py-1 font-mono text-[10px] text-amber-200">
            No Scraping · RD* Seed Mode
          </span>
        </div>

        <textarea
          rows={3}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={"https://youtube.com/watch?v=VdyBtGaspss\nhttps://youtube.com/playlist?list=RDjZa0YyB5ZhY"}
          className="mt-3 w-full rounded-2xl border border-[#f5f0e8]/15 bg-black/45 p-3 font-mono text-xs text-white placeholder:text-white/30 focus:border-[#c4b5fd] focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || !importText.trim()}
            onClick={() => void handleImport()}
            className="chrome-cta-primary rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-40"
          >
            {busy ? "Verifying…" : "Verify & Stage Tracks"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void callAction({ action: "detect_duplicates" }, "Duplicate scan complete")}
            className="rounded-full border border-white/20 px-4 py-2 text-xs text-[#f5f0e8] hover:border-[#c4b5fd]"
          >
            Scan Duplicates
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBulkApprove()}
            className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
          >
            Bulk Approve Valid{selectedIds.size ? ` (${selectedIds.size})` : " Pending"}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="chrome-panel flex flex-wrap items-center gap-2.5 rounded-2xl p-3.5">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="needs_review">Needs Review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <select
          value={langFilter}
          onChange={(e) => setLangFilter(e.target.value)}
          className="rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
        >
          {LANGUAGE_SELECTOR_OPTIONS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.id === "all" ? "All Languages" : l.label}
            </option>
          ))}
        </select>
        <select
          value={moodFilter}
          onChange={(e) => setMoodFilter(e.target.value)}
          className="rounded-full border border-white/15 bg-black/50 px-3 py-1.5 font-mono text-xs text-white"
        >
          {MOOD_SELECTOR_OPTIONS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id === "all" ? "All Moods" : m.label}
            </option>
          ))}
        </select>
        <input
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          placeholder="Search title, artist, source…"
          className="min-w-[180px] flex-1 rounded-full border border-white/15 bg-black/50 px-4 py-1.5 text-xs text-white placeholder:text-white/35"
        />
      </div>

      {/* Inline Audio Preview */}
      {previewYtId && (
        <div className="chrome-panel flex items-center justify-between gap-4 rounded-2xl p-3">
          <div className="flex items-center gap-3">
            <iframe
              title="Discover Track Preview"
              src={`https://www.youtube.com/embed/${previewYtId}?autoplay=1`}
              allow="autoplay; encrypted-media"
              className="h-20 w-36 rounded-xl border border-white/10"
            />
            <span className="font-mono text-xs text-[#d6d0c7]">Previewing {previewYtId}</span>
          </div>
          <button
            type="button"
            onClick={() => setPreviewYtId(null)}
            className="rounded-full border border-white/20 px-3 py-1 text-xs text-white"
          >
            Close Preview
          </button>
        </div>
      )}

      {/* Staged Tracks List */}
      <div className="space-y-3">
        {tracks.map((t) => (
          <div
            key={t.id}
            className="chrome-panel flex flex-col gap-3 rounded-2xl p-4 lg:flex-row lg:items-center"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <input
                type="checkbox"
                checked={selectedIds.has(t.id)}
                onChange={() => toggleSelect(t.id)}
                aria-label={`Select ${t.title}`}
                className="mt-2 h-4 w-4 accent-[#c4b5fd]"
              />
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-black/50">
                {t.artwork_url ? (
                  <img src={t.artwork_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[#c4b5fd]">♪</div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-display text-sm font-bold text-[#f5f0e8]">{t.title}</span>
                  <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${STATUS_STYLE[t.approval_status]}`}>
                    {t.approval_status.replace("_", " ")}
                  </span>
                  {t.is_alt_version && (
                    <span className="rounded-full border border-sky-400/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[9px] text-sky-200">
                      ALT: {t.version_note}
                    </span>
                  )}
                  {!t.artwork_verified && (
                    <span className="rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[9px] text-amber-200">
                      Verify Artwork
                    </span>
                  )}
                  {t.is_duplicate && (
                    <span className="rounded-full border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 font-mono text-[9px] text-rose-200">
                      DUP ({t.duplicate_reason}) → {t.duplicate_of_song_id}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-[#d6d0c7]">
                  {t.artist}
                  {t.album ? ` · ${t.album}` : ""}
                  {t.release_year ? ` (${t.release_year})` : ""}
                  {` · ${fmtDur(t.duration_sec)}`}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#a19e99]">
                  <span className="rounded-full border border-white/10 px-2 py-0.5 uppercase text-[#c4b5fd]">
                    {t.language}
                  </span>
                  <span className="rounded-full border border-white/10 px-2 py-0.5">{t.genre}</span>
                  {t.moods.map((m) => (
                    <span key={m} className="rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/10 px-2 py-0.5 text-[#ddd6fe]">
                      {m}
                    </span>
                  ))}
                  <span className="text-[#7c7873]">· {t.source_label}</span>
                  <a href={t.source_url} target="_blank" rel="noreferrer" className="text-[#c4b5fd] underline">
                    YouTube ↗
                  </a>
                  {t.release_url && (
                    <a href={t.release_url} target="_blank" rel="noreferrer" className="text-emerald-300 underline">
                      Release ↗
                    </a>
                  )}
                </div>
                {t.validation_errors.length > 0 && (
                  <div className="mt-1 font-mono text-[10px] text-rose-300">
                    Issues: {t.validation_errors.join(" · ")}
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {t.youtube_id && (
                <button
                  type="button"
                  onClick={() => setPreviewYtId(t.youtube_id)}
                  className="rounded-full border border-white/20 px-3 py-1 text-[11px] text-[#f5f0e8] hover:border-[#c4b5fd]"
                >
                  ▶ Preview
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditing(t)}
                className="rounded-full border border-white/20 px-3 py-1 text-[11px] text-[#f5f0e8] hover:border-[#c4b5fd]"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void callAction({ action: "set_status", id: t.id, status: "approved" }, `Approved: ${t.title}`)}
                className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                Approve
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void callAction({ action: "set_status", id: t.id, status: "needs_review" }, `Marked needs review: ${t.title}`)}
                className="rounded-full border border-orange-400/40 bg-orange-500/10 px-3 py-1 text-[11px] text-orange-200 hover:bg-orange-500/20 disabled:opacity-40"
              >
                Review
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void callAction({ action: "set_status", id: t.id, status: "rejected" }, `Rejected: ${t.title}`)}
                className="rounded-full border border-rose-400/40 bg-rose-500/10 px-3 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
              >
                Reject
              </button>
            </div>
          </div>
        ))}
        {tracks.length === 0 && (
          <div className="chrome-panel rounded-2xl p-8 text-center text-sm text-[#a19e99]">
            No discovered tracks match the selected filters.
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="chrome-panel w-full max-w-lg rounded-3xl p-6">
            <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Edit Metadata</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <input
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="Title"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              />
              <input
                value={editing.artist}
                onChange={(e) => setEditing({ ...editing, artist: e.target.value })}
                placeholder="Artist"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              />
              <input
                value={editing.album ?? ""}
                onChange={(e) => setEditing({ ...editing, album: e.target.value })}
                placeholder="Album"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              />
              <input
                type="number"
                value={editing.duration_sec}
                onChange={(e) => setEditing({ ...editing, duration_sec: Number(e.target.value) })}
                placeholder="Duration (sec)"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              />
              <select
                value={editing.language}
                onChange={(e) => setEditing({ ...editing, language: e.target.value })}
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              >
                {LANGUAGE_SELECTOR_OPTIONS.filter((l) => l.id !== "all").map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <input
                value={editing.moods.join(", ")}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    moods: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean),
                  })
                }
                placeholder="Moods (comma-separated)"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white"
              />
              <input
                value={editing.artwork_url ?? ""}
                onChange={(e) => setEditing({ ...editing, artwork_url: e.target.value, artwork_verified: true })}
                placeholder="Artwork URL"
                className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white sm:col-span-2"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-full border border-white/20 px-4 py-2 text-xs text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await callAction(
                    {
                      action: "update",
                      id: editing.id,
                      patch: {
                        title: editing.title,
                        artist: editing.artist,
                        album: editing.album,
                        duration_sec: editing.duration_sec,
                        language: editing.language,
                        moods: editing.moods,
                        artwork_url: editing.artwork_url,
                        artwork_verified: editing.artwork_verified,
                      },
                    },
                    `Updated metadata for ${editing.title}`,
                  );
                  if (ok) setEditing(null);
                }}
                className="chrome-cta-primary rounded-full px-5 py-2 text-xs font-semibold"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import History */}
      <div className="chrome-panel rounded-3xl p-5">
        <h3 className="font-display text-base font-bold text-[#f5f0e8]">Source Import History ({imports.length})</h3>
        <div className="mt-3 space-y-2">
          {imports.slice(0, 15).map((imp) => (
            <div key={imp.id} className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[#ede9fe]">{imp.source_label}</span>
                <span className="font-mono text-[10px] text-[#a19e99]">
                  {imp.source_type} · {new Date(imp.created_at).toLocaleString()}
                </span>
              </div>
              {imp.limitation_note && (
                <p className="mt-1 text-[11px] text-amber-200/90">{imp.limitation_note}</p>
              )}
              <div className="mt-1 font-mono text-[10px] text-[#a19e99]">
                Discovered: {imp.tracks_discovered} · Staged: {imp.tracks_staged} · Duplicates: {imp.tracks_duplicates}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
