"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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

const STATUS_BADGE: Record<ApprovalStatus, string> = {
  pending: "border-amber-400/45 bg-amber-500/15 text-amber-200",
  approved: "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
  rejected: "border-rose-400/45 bg-rose-500/15 text-rose-200",
  needs_review: "border-orange-400/45 bg-orange-500/15 text-orange-200",
};

function fmtDur(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function makeBars(seed: string, count = 48): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Array.from({ length: count }, (_, i) => {
    h ^= i * 37;
    h = Math.imul(h, 16777619);
    const n = ((h >>> 0) % 1000) / 1000;
    const bell = Math.sin((i / (count - 1)) * Math.PI);
    return 0.16 + 0.56 * bell + 0.28 * n;
  });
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
  const [currentIdx, setCurrentIdx] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [narration, setNarration] = useState<string>("Ready to review · tap AI Fix for instant metadata & approval guidance");
  const [aiCommand, setAiCommand] = useState<string>("");
  const [drawer, setDrawer] = useState<"none" | "filters" | "import" | "list">("none");
  const [importText, setImportText] = useState<string>("");
  const [editing, setEditing] = useState<StagedTrack | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadQueue = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (langFilter !== "all") params.set("language", langFilter);
    if (moodFilter !== "all") params.set("mood", moodFilter);
    const res = await fetch(`/api/admin/discover/queue?${params.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        tracks: StagedTrack[];
        imports: ImportRecord[];
        counts: QueueCounts;
      };
      const list = data.tracks ?? [];
      setTracks(list);
      setImports(data.imports ?? []);
      if (data.counts) setCounts(data.counts);
      setCurrentIdx((idx) => (list.length ? Math.min(idx, list.length - 1) : 0));
    }
  }, [statusFilter, langFilter, moodFilter]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const activeTrack = tracks[currentIdx] ?? null;
  const nextTrack = tracks.length > 1 ? tracks[(currentIdx + 1) % tracks.length] : null;

  const waveBars = useMemo(
    () => (activeTrack ? makeBars(`${activeTrack.id}:${activeTrack.title}`, 48) : []),
    [activeTrack],
  );

  const callQueueAction = async (payload: Record<string, unknown>, okMsg?: string) => {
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
        setNarration(json.error || "Action failed");
        onNotify(json.error || "Action failed");
        return false;
      }
      if (okMsg) {
        setNarration(okMsg);
        onNotify(okMsg);
      }
      await loadQueue();
      return json;
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (status: ApprovalStatus, advance = true) => {
    if (!activeTrack) return;
    const label =
      status === "approved"
        ? `Approved ${activeTrack.title} · now live on Discover`
        : status === "rejected"
          ? `Rejected ${activeTrack.title} · blocked from public`
          : `Sent ${activeTrack.title} to Needs Review`;
    const ok = await callQueueAction({ action: "set_status", id: activeTrack.id, status }, label);
    if (ok && advance && tracks.length > 1) {
      setPlaying(false);
      setCurrentIdx((i) => (i + 1) % tracks.length);
    }
  };

  const handleAiFixCurrent = async () => {
    if (!activeTrack) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/discover/ai-assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "fix_one", id: activeTrack.id }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        onNotify(data.error || "AI assist failed");
        return;
      }
      setNarration(data.message || "AI analysis complete");
      onNotify(data.message || "AI analysis complete");
      await loadQueue();
    } finally {
      setBusy(false);
    }
  };

  const handleAiAuditQueue = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/discover/ai-assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "audit_queue" }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (res.ok) {
        setNarration(data.message || "AI audit finished");
        onNotify(data.message || "AI audit finished");
        await loadQueue();
      } else {
        onNotify(data.error || "AI audit failed");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAiCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiCommand.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/discover/ai-assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "command", command: aiCommand.trim() }),
      });
      const data = (await res.json()) as {
        message?: string;
        uiAction?: string;
        filter?: { language?: string; status?: string };
        error?: string;
      };
      if (!res.ok) {
        onNotify(data.error || "AI command failed");
        return;
      }
      if (data.uiAction === "filter" && data.filter) {
        if (data.filter.language) setLangFilter(data.filter.language);
        if (data.filter.status) setStatusFilter(data.filter.status);
        setCurrentIdx(0);
      }
      setNarration(data.message || "Done");
      onNotify(data.message || "Done");
      setAiCommand("");
      await loadQueue();
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const inputs = importText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!inputs.length) return;
    const res = await callQueueAction({ action: "import_seeds", inputs });
    if (res && typeof res === "object" && "stagedCount" in res) {
      const msg = `Staged ${res.stagedCount ?? 0} verified track(s) for review`;
      setNarration(msg);
      onNotify(msg);
      setImportText("");
      setDrawer("none");
    }
  };

  const handleBulkApprove = async () => {
    const ids = [...selectedIds];
    const res = await callQueueAction({ action: "bulk_approve", ids });
    if (res && typeof res === "object" && "approved" in res) {
      const msg = `Bulk approved ${res.approved ?? 0} valid track(s)${
        Array.isArray(res.skipped) && res.skipped.length ? ` · ${res.skipped.length} held for review` : ""
      }`;
      setNarration(msg);
      onNotify(msg);
      setSelectedIds(new Set());
    }
  };

  const hookIn = activeTrack ? Math.round(Math.max(10, activeTrack.duration_sec * 0.22)) : 0;
  const hookOut = activeTrack ? Math.min(activeTrack.duration_sec - 10, hookIn + 60) : 0;

  return (
    <div className="mt-6 space-y-4">
      {/* Top Capsule Status Bar (matches public /discover top bar!) */}
      <div className="studio-nav flex flex-wrap items-center gap-2.5 rounded-full px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#c4b5fd] shadow-[0_0_10px_#c4b5fd]" />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ede9fe]">
            Admin Discover
          </span>
        </div>

        <button
          type="button"
          onClick={() => setDrawer((d) => (d === "filters" ? "none" : "filters"))}
          className="flex items-center gap-2 rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-3 py-1 font-mono text-[10px] text-[#d6d0c7] transition hover:border-[#c4b5fd]/55 hover:text-white"
        >
          <span>
            {statusFilter === "all" ? "All" : statusFilter.replace("_", " ")} ·{" "}
            {langFilter === "all" ? "All langs" : langFilter} ·{" "}
            {moodFilter === "all" ? "All moods" : moodFilter}
          </span>
          <span className="font-semibold text-[#c4b5fd]">CHANGE</span>
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-2 font-mono text-[10px]">
          <button
            type="button"
            onClick={() => { setStatusFilter("pending"); setCurrentIdx(0); }}
            className="rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-amber-200"
          >
            Pending {counts.pending}
          </button>
          <button
            type="button"
            onClick={() => { setStatusFilter("needs_review"); setCurrentIdx(0); }}
            className="rounded-full border border-orange-400/35 bg-orange-500/12 px-2.5 py-1 text-orange-200"
          >
            Review {counts.needs_review}
          </button>
          <button
            type="button"
            onClick={() => { setStatusFilter("approved"); setCurrentIdx(0); }}
            className="rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1 text-emerald-200"
          >
            Live {counts.approved}
          </button>
          <span className="rounded-full border border-white/12 px-2.5 py-1 text-[#d6d0c7]">
            {tracks.length ? `${currentIdx + 1} / ${tracks.length}` : "0 / 0"}
          </span>
        </div>
      </div>

      {/* Dual-Deck Spatial Stage (Visual Mirror of Public /discover Screenshot!) */}
      {activeTrack ? (
        <div className="relative grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(240px,0.85fr)] lg:items-center">
          {/* DECK A — Active Review Card */}
          <section className="chrome-panel relative flex flex-col gap-4 overflow-hidden rounded-[30px] border border-[#f5f0e8]/14 bg-[#111018]/88 p-5 shadow-[0_18px_46px_rgba(0,0,0,0.48)] sm:p-7">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f5f0e8]/[0.08] pb-3 font-mono text-xs tracking-wider">
              <div className="flex items-center gap-2.5">
                <span className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.05] px-2.5 py-0.5 font-semibold text-[#f5f0e8]">
                  DECK A
                </span>
                <span className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] uppercase ${STATUS_BADGE[activeTrack.approval_status]}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {playing ? "PREVIEW LIVE" : activeTrack.approval_status.replace("_", " ")}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[11px] uppercase text-[#a19e99]">
                  {activeTrack.language}
                </span>
                <span className="text-[11px] text-[#a19e99]">E{activeTrack.energy}/10</span>
                <button
                  type="button"
                  onClick={() => activeTrack.youtube_id && setPlaying((p) => !p)}
                  aria-label={playing ? "Pause preview" : "Play preview"}
                  className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition active:scale-95 ${
                    playing
                      ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                      : "border-[#c4b5fd]/50 bg-[#c4b5fd]/14 text-[#f5f0e8] hover:border-[#c4b5fd]"
                  }`}
                >
                  {playing ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><rect x="6" y="4" width="4.5" height="16" rx="1.2" /><rect x="13.5" y="4" width="4.5" height="16" rx="1.2" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.68-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" /></svg>
                  )}
                  <span className="hidden sm:inline">{playing ? "PAUSE" : "PLAY"}</span>
                </button>
              </div>
            </header>

            <div className="flex items-center gap-5">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[clamp(28px,4vw,54px)] font-bold leading-[1.04] tracking-[-0.03em] text-[#f5f0e8] [overflow-wrap:anywhere]">
                  {activeTrack.title}
                </h2>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-base font-medium text-[#a19e99] sm:text-lg">
                  <span className="truncate">{activeTrack.artist}</span>
                  <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] text-[#ddd6fe]">
                    ✦ {activeTrack.genre} · {activeTrack.bpm ? `${activeTrack.bpm} BPM` : fmtDur(activeTrack.duration_sec)}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  {activeTrack.moods.map((m) => (
                    <span key={m} className="rounded-full border border-white/12 bg-black/35 px-2.5 py-0.5 text-[#d6d0c7]">
                      {m}
                    </span>
                  ))}
                  {activeTrack.is_duplicate && (
                    <span className="rounded-full border border-rose-400/45 bg-rose-500/15 px-2.5 py-0.5 text-rose-200">
                      DUP: {activeTrack.duplicate_of_song_id}
                    </span>
                  )}
                  {!activeTrack.artwork_verified && (
                    <span className="rounded-full border border-amber-400/45 bg-amber-500/12 px-2.5 py-0.5 text-amber-200">
                      Verify Artwork
                    </span>
                  )}
                  {activeTrack.is_alt_version && (
                    <span className="rounded-full border border-sky-400/40 bg-sky-500/12 px-2.5 py-0.5 text-sky-200">
                      ALT: {activeTrack.version_note}
                    </span>
                  )}
                  <a href={activeTrack.source_url} target="_blank" rel="noreferrer" className="text-[#c4b5fd] underline">
                    YouTube ↗
                  </a>
                  {activeTrack.release_url && (
                    <a href={activeTrack.release_url} target="_blank" rel="noreferrer" className="text-emerald-300 underline">
                      Release ↗
                    </a>
                  )}
                </div>
              </div>

              {/* Upright Rounded-Square Album Art + Animated EQ Bars */}
              <div className="flex shrink-0 flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => activeTrack.youtube_id && setPlaying((p) => !p)}
                  className={`relative h-20 w-20 overflow-hidden rounded-2xl border bg-[#16151f] transition sm:h-28 sm:w-28 sm:rounded-[20px] ${
                    playing
                      ? "border-[#c4b5fd]/60 shadow-[0_14px_34px_rgba(0,0,0,0.55),0_0_26px_rgba(196,181,253,0.28)]"
                      : "border-[#f5f0e8]/18 shadow-[0_12px_30px_rgba(0,0,0,0.5)]"
                  }`}
                >
                  {activeTrack.artwork_url ? (
                    <img src={activeTrack.artwork_url} alt={activeTrack.title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-2xl text-[#c4b5fd]">♪</div>
                  )}
                </button>
                <div className="flex h-4 items-end gap-1" aria-hidden="true">
                  {[0.55, 1.0, 0.72, 0.9, 0.5].map((h, i) => (
                    <span
                      key={i}
                      className={`w-1 rounded-full bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8] ${playing ? "lc-eq-bar" : "opacity-35"}`}
                      style={{ height: `${h * 16}px`, "--eq-dur": `${0.7 + i * 0.12}s`, "--eq-delay": `${i * 0.08}s` } as React.CSSProperties}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Waveform Stage (exact visual mirror of public /discover!) */}
            <div className="relative pt-6">
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] text-[#ede9fe]">
                <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5">
                  IN {fmtDur(hookIn)}
                </span>
                <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5">
                  OUT {fmtDur(hookOut)}
                </span>
              </div>
              <div className="flex h-14 items-center gap-[3px]">
                {waveBars.map((amp, i) => {
                  const inWin = i >= 10 && i <= 24;
                  return (
                    <div
                      key={i}
                      className={`flex-1 rounded-full ${inWin ? "bg-[#c4b5fd] shadow-[0_0_8px_rgba(196,181,253,0.45)]" : "bg-white/15"}`}
                      style={{ height: `${amp * 100}%` }}
                    />
                  );
                })}
              </div>
            </div>

            {playing && activeTrack.youtube_id && (
              <iframe
                title={`Preview ${activeTrack.title}`}
                src={`https://www.youtube.com/embed/${activeTrack.youtube_id}?autoplay=1`}
                allow="autoplay; encrypted-media"
                className="h-24 w-full rounded-2xl border border-[#c4b5fd]/25"
              />
            )}

            {activeTrack.validation_errors.length > 0 && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 font-mono text-[11px] text-amber-200">
                ⚠ {activeTrack.validation_errors.join(" · ")}
              </div>
            )}
          </section>

          {/* DECK B — Faded Cueing Next Track Card (click to jump!) */}
          {nextTrack && (
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCurrentIdx((i) => (i + 1) % tracks.length);
              }}
              className="chrome-panel hidden scale-[0.9] flex-col gap-3 rounded-[28px] border border-[#f5f0e8]/10 bg-[#111018]/50 p-6 text-left opacity-55 transition hover:scale-[0.94] hover:border-[#c4b5fd]/40 hover:opacity-90 lg:flex"
            >
              <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-[#a19e99]">
                <span>DECK B · ○ CUEING</span>
                <span className="uppercase">{nextTrack.language}</span>
              </div>
              <div className="flex items-center gap-3.5">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-black/50">
                  {nextTrack.artwork_url ? (
                    <img src={nextTrack.artwork_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#c4b5fd]">♪</div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-2xl font-bold text-[#f5f0e8]">
                    {nextTrack.title}
                  </div>
                  <div className="truncate text-sm text-[#a19e99]">{nextTrack.artist}</div>
                </div>
              </div>
              <span className={`w-fit rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${STATUS_BADGE[nextTrack.approval_status]}`}>
                {nextTrack.approval_status.replace("_", " ")}
              </span>
            </button>
          )}
        </div>
      ) : (
        <div className="chrome-panel rounded-[30px] p-12 text-center text-sm text-[#a19e99]">
          No songs match these filters. Try resetting filters or importing new sources.
        </div>
      )}

      {/* Floating Bottom Capsule Console Dock (Exact Visual Mirror of Public /discover Dock!) */}
      <div className="chrome-panel space-y-3 rounded-[28px] border border-[#f5f0e8]/14 bg-[#111018]/90 p-3.5 sm:p-4">
        {/* Telemetry & Quick Controls Strip */}
        <div className="flex flex-col gap-2.5 border-b border-[#f5f0e8]/[0.08] pb-3 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-[#ddd6fe]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
              AI
            </span>
            <p className="min-w-0 truncate text-xs text-slate-200 sm:text-sm">{narration}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !activeTrack}
              onClick={() => void handleAiFixCurrent()}
              className="rounded-full border border-[#c4b5fd]/55 bg-[#c4b5fd]/15 px-3 py-1 font-mono text-[10px] font-semibold text-[#ede9fe] hover:bg-[#c4b5fd]/25 disabled:opacity-40"
            >
              ✦ AI FIX
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAiAuditQueue()}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
            >
              ✦ AI AUDIT ALL
            </button>
            <button
              type="button"
              disabled={!activeTrack}
              onClick={() => activeTrack && setEditing(activeTrack)}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
            >
              ✎ EDIT
            </button>
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === "import" ? "none" : "import"))}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
            >
              ＋ IMPORT
            </button>
            <button
              type="button"
              onClick={() => setDrawer((d) => (d === "list" ? "none" : "list"))}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
            >
              QUEUE ({tracks.length})
            </button>
          </div>
        </div>

        {/* Big Easy Action Buttons (matches iconic 2-button dock!) */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)]">
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("rejected")}
            className="rounded-full border border-rose-400/40 bg-rose-500/12 px-5 py-3.5 font-display text-xs font-bold uppercase tracking-wider text-rose-200 transition hover:bg-rose-500/22 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ✕ REJECT
          </button>
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("needs_review")}
            className="rounded-full border border-orange-400/40 bg-orange-500/12 px-5 py-3.5 font-display text-xs font-bold uppercase tracking-wider text-orange-200 transition hover:bg-orange-500/22 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ↺ REVIEW
          </button>
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("approved")}
            className="chrome-cta-primary rounded-full px-6 py-3.5 font-display text-xs font-bold uppercase tracking-wider transition active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ✓ APPROVE &amp; NEXT
          </button>
          <button
            type="button"
            disabled={tracks.length < 2}
            onClick={() => {
              setPlaying(false);
              setCurrentIdx((i) => (i + 1) % tracks.length);
            }}
            className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.05] px-6 py-3.5 font-display text-xs font-bold uppercase tracking-wider text-[#f5f0e8] transition hover:border-[#f5f0e8]/40 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            SKIP →
          </button>
        </div>

        {/* AI Natural-Language Control Bar */}
        <form onSubmit={handleAiCommand} className="flex items-center gap-2 pt-0.5">
          <input
            value={aiCommand}
            onChange={(e) => setAiCommand(e.target.value)}
            placeholder='Ask AI: "approve verified hindi", "reject duplicates", "fix all titles", "show needs review"…'
            className="min-w-0 flex-1 rounded-full border border-[#c4b5fd]/25 bg-black/45 px-4 py-2 text-xs text-white placeholder:text-white/40 focus:border-[#c4b5fd] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !aiCommand.trim()}
            className="shrink-0 rounded-full border border-[#c4b5fd]/55 bg-[#c4b5fd]/18 px-4 py-2 font-mono text-[11px] font-semibold text-[#ede9fe] transition hover:bg-[#c4b5fd]/30 disabled:opacity-40"
          >
            ✦ RUN AI
          </button>
        </form>

        {/* Expandable Filters Drawer */}
        {drawer === "filters" && (
          <div className="space-y-2.5 border-t border-[#f5f0e8]/[0.08] pt-3">
            <div className="flex flex-wrap gap-1.5">
              {LANGUAGE_SELECTOR_OPTIONS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => { setLangFilter(langFilter === l.id && l.id !== "all" ? "all" : l.id); setCurrentIdx(0); }}
                  className={`rounded-full border px-3 py-1 font-mono text-[10px] ${
                    langFilter === l.id ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]" : "border-white/12 bg-black/30 text-[#d6d0c7]"
                  }`}
                >
                  {l.emoji} {l.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MOOD_SELECTOR_OPTIONS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { setMoodFilter(moodFilter === m.id && m.id !== "all" ? "all" : m.id); setCurrentIdx(0); }}
                  className={`rounded-full border px-3 py-1 font-mono text-[10px] ${
                    moodFilter === m.id ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]" : "border-white/10 bg-white/[0.03] text-[#a19e99]"
                  }`}
                >
                  {m.emoji} {m.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Expandable Permitted Source Importer */}
        {drawer === "import" && (
          <div className="space-y-2.5 border-t border-[#f5f0e8]/[0.08] pt-3">
            <p className="text-xs text-[#a19e99]">
              Paste YouTube watch URLs, video IDs, or <code className="text-[#c4b5fd]">RD*</code> Mix URLs (one per line). Verified via permitted YouTube oEmbed + iTunes IN — staged safely as pending/needs_review.
            </p>
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={"https://youtube.com/watch?v=VdyBtGaspss\nhttps://youtube.com/playlist?list=RDjZa0YyB5ZhY"}
              className="w-full rounded-2xl border border-white/15 bg-black/50 p-3 font-mono text-xs text-white"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void callQueueAction({ action: "detect_duplicates" }, "Duplicate scan complete")}
                className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-[11px] text-white"
              >
                Scan Duplicates
              </button>
              <button
                type="button"
                disabled={busy || !importText.trim()}
                onClick={() => void handleImport()}
                className="chrome-cta-primary rounded-full px-5 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Verify &amp; Stage
              </button>
            </div>
          </div>
        )}

        {/* Expandable Compact Queue List + Bulk Approve + Import History */}
        {drawer === "list" && (
          <div className="space-y-3 border-t border-[#f5f0e8]/[0.08] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Click any song to load onto Deck A · Select for bulk approve
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBulkApprove()}
                className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-1 font-mono text-[10px] font-semibold text-emerald-200"
              >
                ✓ Bulk Approve Valid{selectedIds.size ? ` (${selectedIds.size})` : ""}
              </button>
            </div>
            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {tracks.map((t, idx) => (
                <div
                  key={t.id}
                  className={`flex items-center gap-3 rounded-2xl border px-3 py-2 text-xs transition ${
                    idx === currentIdx
                      ? "border-[#c4b5fd]/55 bg-[#c4b5fd]/12"
                      : "border-white/10 bg-black/30 hover:border-white/25"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.has(t.id)}
                    onChange={() =>
                      setSelectedIds((prev) => {
                        const n = new Set(prev);
                        if (n.has(t.id)) n.delete(t.id);
                        else n.add(t.id);
                        return n;
                      })
                    }
                    className="h-3.5 w-3.5 accent-[#c4b5fd]"
                  />
                  <button
                    type="button"
                    onClick={() => { setPlaying(false); setCurrentIdx(idx); }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-semibold text-[#f5f0e8]">{t.title}</div>
                    <div className="truncate text-[10px] text-[#a19e99]">
                      {t.artist} · {t.language} · {t.genre}
                    </div>
                  </button>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${STATUS_BADGE[t.approval_status]}`}>
                    {t.approval_status.replace("_", " ")}
                  </span>
                </div>
              ))}
            </div>
            {imports.length > 0 && (
              <div className="pt-2">
                <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                  Recent Import Sources ({imports.length})
                </div>
                <div className="max-h-32 space-y-1 overflow-y-auto text-[10px] text-[#a19e99]">
                  {imports.slice(0, 8).map((imp) => (
                    <div key={imp.id} className="truncate font-mono">
                      • {imp.source_label}: {imp.limitation_note || `staged ${imp.tracks_staged}`}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="chrome-panel w-full max-w-lg rounded-3xl p-6">
            <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Edit Metadata</h3>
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
                  const ok = await callQueueAction(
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
    </div>
  );
}
