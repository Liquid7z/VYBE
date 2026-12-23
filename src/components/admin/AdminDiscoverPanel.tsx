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
  bpm?: number | null;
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
  pending: "border-amber-400/45 bg-amber-500/15 text-amber-200",
  approved: "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
  rejected: "border-rose-400/45 bg-rose-500/15 text-rose-200",
  needs_review: "border-orange-400/45 bg-orange-500/15 text-orange-200",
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
  const [importOpen, setImportOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewTrack, setPreviewTrack] = useState<StagedTrack | null>(null);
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
      if (data.counts) setCounts(data.counts);
    }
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
      const json = (await res.json()) as {
        error?: string;
        stagedCount?: number;
        approved?: number;
        skipped?: unknown[];
      };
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
      onNotify(`Staged ${res.stagedCount ?? 0} verified track(s) as pending/needs_review`);
      setImportText("");
      setImportOpen(false);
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
      {/* Discover-Matched Hero Console (mirrors public /discover floating dock) */}
      <div className="chrome-panel rounded-[30px] border border-[#f5f0e8]/14 bg-[#111018]/88 p-5 shadow-[0_18px_46px_rgba(0,0,0,0.48)] sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#f5f0e8]/[0.08] pb-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-[#ddd6fe]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
              Admin Discover Mirror
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8] sm:text-3xl">
              Discover Approval Studio
            </h2>
            <p className="mt-1 max-w-2xl text-xs text-[#a19e99]">
              Visually matched to public <code className="text-[#c4b5fd]">/discover</code>. Pending, rejected, and needs-review tracks are blocked server-side and never reach listeners until approved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen((o) => !o)}
              className="chrome-cta-primary rounded-full px-4 py-2 text-xs font-semibold"
            >
              {importOpen ? "Close Importer" : "＋ Import Sources"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void callAction({ action: "detect_duplicates" }, "Duplicate scan complete")}
              className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.04] px-4 py-2 font-mono text-[11px] text-[#f5f0e8] hover:border-[#c4b5fd]"
            >
              Scan Duplicates
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBulkApprove()}
              className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-4 py-2 font-mono text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40"
            >
              ✓ Bulk Approve Valid{selectedIds.size ? ` (${selectedIds.size})` : ""}
            </button>
          </div>
        </div>

        {/* Status Pill Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {(
            [
              { key: "all", label: `All (${counts.total})` },
              { key: "pending", label: `Pending (${counts.pending})` },
              { key: "needs_review", label: `Needs Review (${counts.needs_review})` },
              { key: "approved", label: `Approved (${counts.approved})` },
              { key: "rejected", label: `Rejected (${counts.rejected})` },
            ] as const
          ).map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStatusFilter(s.key)}
              className={`rounded-full border px-3.5 py-1.5 font-mono text-[11px] font-semibold transition ${
                statusFilter === s.key
                  ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                  : "border-white/12 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55"
              }`}
            >
              {s.label}
            </button>
          ))}
          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search title, artist, album, source…"
            className="ml-auto min-w-[200px] flex-1 rounded-full border border-white/15 bg-black/45 px-4 py-1.5 text-xs text-white placeholder:text-white/35 sm:max-w-xs"
          />
        </div>

        {/* Matching Public /discover Language Pill Strip */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#f5f0e8]/[0.06] pt-3">
          {LANGUAGE_SELECTOR_OPTIONS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setLangFilter(langFilter === l.id && l.id !== "all" ? "all" : l.id)}
              className={`whitespace-nowrap rounded-full border px-3 py-1 font-mono text-[10px] font-medium transition ${
                langFilter === l.id
                  ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                  : "border-white/12 bg-black/30 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
              }`}
            >
              {l.emoji} {l.label}
            </button>
          ))}
        </div>

        {/* Matching Public /discover 14-Mood Pill Strip */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {MOOD_SELECTOR_OPTIONS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMoodFilter(moodFilter === m.id && m.id !== "all" ? "all" : m.id)}
              className={`whitespace-nowrap rounded-full border px-3 py-1 font-mono text-[10px] font-medium transition ${
                moodFilter === m.id
                  ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                  : "border-white/10 bg-white/[0.03] text-[#a19e99] hover:border-[#c4b5fd]/50 hover:text-white"
              }`}
            >
              {m.emoji} {m.label}
            </button>
          ))}
        </div>

        {/* Collapsible Permitted Seed Importer */}
        {importOpen && (
          <div className="mt-4 rounded-2xl border border-[#c4b5fd]/25 bg-black/40 p-4">
            <p className="text-xs text-[#d6d0c7]">
              Paste YouTube watch URLs, 11-char video IDs, or <code className="text-[#c4b5fd]">RD*</code> Mix URLs (one per line). Verified via permitted YouTube oEmbed + iTunes IN — staged as pending/needs_review (never scraped).
            </p>
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={"https://youtube.com/watch?v=VdyBtGaspss\nhttps://youtube.com/playlist?list=RDjZa0YyB5ZhY"}
              className="mt-2.5 w-full rounded-xl border border-white/15 bg-black/55 p-3 font-mono text-xs text-white"
            />
            <div className="mt-2.5 flex justify-end">
              <button
                type="button"
                disabled={busy || !importText.trim()}
                onClick={() => void handleImport()}
                className="chrome-cta-primary rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-40"
              >
                {busy ? "Verifying…" : "Verify & Stage Tracks"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Live Preview Bar (Matches VYBE Discover Deck Feel) */}
      {previewTrack?.youtube_id && (
        <div className="chrome-panel flex flex-wrap items-center justify-between gap-4 rounded-[26px] border border-[#c4b5fd]/40 bg-[#141220]/92 p-4 shadow-[0_14px_40px_rgba(196,181,253,0.16)]">
          <div className="flex items-center gap-3.5">
            <iframe
              title={`Preview ${previewTrack.title}`}
              src={`https://www.youtube.com/embed/${previewTrack.youtube_id}?autoplay=1`}
              allow="autoplay; encrypted-media"
              className="h-20 w-36 shrink-0 rounded-2xl border border-white/15"
            />
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-widest text-[#c4b5fd]">
                ● Preview Playing · {previewTrack.language}
              </div>
              <div className="truncate font-display text-lg font-bold text-[#f5f0e8]">
                {previewTrack.title}
              </div>
              <div className="truncate text-xs text-[#a19e99]">{previewTrack.artist}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPreviewTrack(null)}
            className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-xs text-white hover:border-[#c4b5fd]"
          >
            ✕ Close Preview
          </button>
        </div>
      )}

      {/* Discover-Style Card Grid (Identical Upright Square Art + Rounded-26px Glass Deck Aesthetic) */}
      <div className="grid gap-4 md:grid-cols-2">
        {tracks.map((t) => (
          <article
            key={t.id}
            className="chrome-panel flex flex-col gap-3.5 overflow-hidden rounded-[26px] border border-[#f5f0e8]/14 bg-[#111018]/88 p-4 shadow-[0_14px_38px_rgba(0,0,0,0.45)] transition hover:border-[#c4b5fd]/40 sm:p-5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#f5f0e8]/[0.08] pb-2.5 font-mono text-[10px] tracking-wider">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedIds.has(t.id)}
                  onChange={() => toggleSelect(t.id)}
                  aria-label={`Select ${t.title}`}
                  className="h-3.5 w-3.5 accent-[#c4b5fd]"
                />
                <span className={`rounded-full border px-2 py-0.5 uppercase ${STATUS_STYLE[t.approval_status]}`}>
                  {t.approval_status.replace("_", " ")}
                </span>
                <span className="rounded-full border border-white/10 px-2 py-0.5 uppercase text-[#c4b5fd]">
                  {t.language}
                </span>
              </div>
              <span className="text-[#a19e99]">
                E{t.energy}/10 · {fmtDur(t.duration_sec)}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-display text-xl font-bold leading-tight text-[#f5f0e8]">
                  {t.title}
                </h3>
                <p className="mt-1 truncate text-sm text-[#a19e99]">{t.artist}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 text-[#ddd6fe]">
                    ✦ {t.genre}
                    {t.bpm ? ` · ${t.bpm} BPM` : ""}
                  </span>
                  {t.is_alt_version && (
                    <span className="rounded-full border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-sky-200">
                      {t.version_note}
                    </span>
                  )}
                  {t.is_duplicate && (
                    <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-rose-200">
                      DUP ({t.duplicate_reason})
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {t.moods.map((m) => (
                    <span
                      key={m}
                      className="rounded-full border border-white/10 bg-black/35 px-2 py-0.5 font-mono text-[9px] text-[#d6d0c7]"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              {/* Crisp Upright Rounded-Square Album Artwork (exact match to /discover Deck!) */}
              <button
                type="button"
                onClick={() => t.youtube_id && setPreviewTrack(t)}
                title="Preview song"
                className="group relative h-[76px] w-[76px] shrink-0 overflow-hidden rounded-2xl border border-[#f5f0e8]/18 bg-[#16151f] shadow-[0_12px_28px_rgba(0,0,0,0.5)] transition hover:border-[#c4b5fd]/60 sm:h-24 sm:w-24"
              >
                {t.artwork_url ? (
                  <img src={t.artwork_url} alt={t.title} className="h-full w-full object-cover object-center" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xl text-[#c4b5fd]">♪</div>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-base text-white opacity-0 transition group-hover:bg-black/45 group-hover:opacity-100">
                  ▶
                </span>
              </button>
            </div>

            {t.validation_errors.length > 0 && (
              <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-1.5 font-mono text-[10px] text-amber-200">
                {t.validation_errors.join(" · ")}
              </div>
            )}

            {/* Admin-Only Action Dock */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f5f0e8]/[0.08] pt-3">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#a19e99]">
                <a href={t.source_url} target="_blank" rel="noreferrer" className="text-[#c4b5fd] hover:underline">
                  YouTube ↗
                </a>
                {t.release_url && (
                  <a href={t.release_url} target="_blank" rel="noreferrer" className="text-emerald-300 hover:underline">
                    Release ↗
                  </a>
                )}
                {!t.artwork_verified && <span className="text-amber-300">Verify art</span>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditing(t)}
                  className="rounded-full border border-white/18 px-3 py-1 text-[11px] text-[#f5f0e8] hover:border-[#c4b5fd]"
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
                  onClick={() => void callAction({ action: "set_status", id: t.id, status: "needs_review" }, `Needs Review: ${t.title}`)}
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
          </article>
        ))}
      </div>

      {tracks.length === 0 && (
        <div className="chrome-panel rounded-3xl p-10 text-center text-sm text-[#a19e99]">
          No songs match the selected Status, Language, and Mood filters.
        </div>
      )}

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="chrome-panel w-full max-w-lg rounded-3xl p-6">
            <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Edit Song Metadata</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Title" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white" />
              <input value={editing.artist} onChange={(e) => setEditing({ ...editing, artist: e.target.value })} placeholder="Artist" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white" />
              <input value={editing.album ?? ""} onChange={(e) => setEditing({ ...editing, album: e.target.value })} placeholder="Album" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white" />
              <input value={editing.genre} onChange={(e) => setEditing({ ...editing, genre: e.target.value })} placeholder="Genre" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white" />
              <select value={editing.language} onChange={(e) => setEditing({ ...editing, language: e.target.value })} className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white">
                {LANGUAGE_SELECTOR_OPTIONS.filter((l) => l.id !== "all").map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
              <input value={editing.moods.join(", ")} onChange={(e) => setEditing({ ...editing, moods: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) })} placeholder="Mood tags (comma-separated)" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white" />
              <input value={editing.artwork_url ?? ""} onChange={(e) => setEditing({ ...editing, artwork_url: e.target.value, artwork_verified: true })} placeholder="Official Artwork URL" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white sm:col-span-2" />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-full border border-white/20 px-4 py-2 text-xs text-white">Cancel</button>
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
                        genre: editing.genre,
                        language: editing.language,
                        moods: editing.moods,
                        artwork_url: editing.artwork_url,
                        artwork_verified: editing.artwork_verified,
                      },
                    },
                    `Updated ${editing.title}`,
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
          {imports.slice(0, 12).map((imp) => (
            <div key={imp.id} className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[#ede9fe]">{imp.source_label}</span>
                <span className="font-mono text-[10px] text-[#a19e99]">{imp.source_type} · {new Date(imp.created_at).toLocaleString()}</span>
              </div>
              {imp.limitation_note && <p className="mt-1 text-[11px] text-amber-200/90">{imp.limitation_note}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
