"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  entry_sec: number;
  exit_sec: number | null;
  play_full?: boolean;
  record_origin?: "staged" | "catalog";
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
  review_note?: string | null;
  suggested_title?: string | null;
  suggested_artist?: string | null;
  flagged_by?: string | null;
  rejected_reason?: string | null;
  rejected_by?: string | null;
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
  staged?: number;
  catalog?: number;
}

const STATUS_BADGE: Record<ApprovalStatus, string> = {
  pending: "border-amber-400/45 bg-amber-500/15 text-amber-200",
  approved: "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
  rejected: "border-rose-400/45 bg-rose-500/15 text-rose-200",
  needs_review: "border-orange-400/45 bg-orange-500/15 text-orange-200",
};

const STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: "Pending",
  approved: "Verified",
  rejected: "Rejected",
  needs_review: "Review",
};

function fmtDur(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function makeBars(seed: string, count = 56): number[] {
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
    staged: 0,
    catalog: 0,
  });

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [langFilter, setLangFilter] = useState<string>("all");
  const [moodFilter, setMoodFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState<string>("");
  const [currentIdx, setCurrentIdx] = useState<number>(0);

  // Hook / Best-Part playback state (defaults ON!)
  const [hookMode, setHookMode] = useState<boolean>(true);
  const [playing, setPlaying] = useState<boolean>(false);
  const [customStartSec, setCustomStartSec] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [narration, setNarration] = useState<string>(
    "All songs loaded · previews start at the hook (best part). Tap any waveform bar to jump.",
  );
  const [aiCommand, setAiCommand] = useState<string>("");
  const [drawer, setDrawer] = useState<"none" | "filters" | "import" | "list">("list");
  const [importText, setImportText] = useState<string>("");
  const [editing, setEditing] = useState<StagedTrack | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadQueue = useCallback(
    async (overrideQ?: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (langFilter !== "all") params.set("language", langFilter);
        if (moodFilter !== "all") params.set("mood", moodFilter);
        const qVal = overrideQ !== undefined ? overrideQ : searchText;
        if (qVal.trim()) params.set("q", qVal.trim());

        const res = await fetch(`/api/admin/discover/queue?${params.toString()}`, {
          cache: "no-store",
        });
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
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, langFilter, moodFilter, searchText],
  );

  useEffect(() => {
    void loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, langFilter, moodFilter]);

  const handleSearchChange = (value: string) => {
    setSearchText(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setCurrentIdx(0);
      void loadQueue(value);
    }, 240);
  };

  const activeTrack = tracks[currentIdx] ?? null;
  const nextTrack = tracks.length > 1 ? tracks[(currentIdx + 1) % tracks.length] : null;

  // Reset custom seek position whenever active track changes
  useEffect(() => {
    setCustomStartSec(null);
  }, [activeTrack?.id]);

  const waveBars = useMemo(
    () => (activeTrack ? makeBars(`${activeTrack.id}:${activeTrack.title}`, 56) : []),
    [activeTrack],
  );

  const trackDur = Math.max(30, activeTrack?.duration_sec || 210);
  const hookIn = activeTrack
    ? Math.max(0, Math.min(trackDur - 15, Math.round(activeTrack.entry_sec || trackDur * 0.22)))
    : 0;
  const hookOut = activeTrack
    ? Math.max(
        hookIn + 15,
        Math.min(trackDur, Math.round(activeTrack.exit_sec || hookIn + 64)),
      )
    : 0;

  const embedSrc = useMemo(() => {
    if (!playing || !activeTrack?.youtube_id) return "";
    const params = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      modestbranding: "1",
      playsinline: "1",
    });
    const startAt = customStartSec !== null ? customStartSec : hookMode ? hookIn : 0;
    if (startAt > 0) params.set("start", String(Math.round(startAt)));
    if (hookMode && customStartSec === null && hookOut > startAt + 10) {
      params.set("end", String(Math.round(hookOut)));
    }
    return `https://www.youtube.com/embed/${activeTrack.youtube_id}?${params.toString()}`;
  }, [playing, activeTrack?.youtube_id, hookMode, hookIn, hookOut, customStartSec]);

  const goToIndex = useCallback(
    (nextIdx: number, autoPlay = false) => {
      if (!tracks.length) return;
      const wrapped = ((nextIdx % tracks.length) + tracks.length) % tracks.length;
      setCustomStartSec(null);
      setCurrentIdx(wrapped);
      setPlaying(autoPlay);
    },
    [tracks.length],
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
        ? `Verified ${activeTrack.title} · live on Discover`
        : status === "rejected"
          ? `Rejected ${activeTrack.title} · hidden from public`
          : `Moved ${activeTrack.title} to Review`;
    const ok = await callQueueAction({ action: "set_status", id: activeTrack.id, status }, label);
    if (ok && advance && tracks.length > 1) {
      goToIndex(currentIdx + 1, playing);
    }
  };

  const handleAiFixCurrent = async () => {
    if (!activeTrack) return;
    if (activeTrack.record_origin === "catalog") {
      setEditing(activeTrack);
      setNarration("Live catalog song · fine-tune hook IN/OUT, mood tags, or artwork directly.");
      return;
    }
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
      setDrawer("list");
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

  const startBar = Math.round((hookIn / trackDur) * waveBars.length);
  const endBar = Math.round((hookOut / trackDur) * waveBars.length);

  return (
    <div className="mt-6 space-y-4">
      {/* Top Bar: Status Filter Pills (All · Verified · Pending · Review · Rejected) + Live Search */}
      <div className="chrome-panel flex flex-col gap-3 rounded-[26px] border border-[#f5f0e8]/12 bg-[#0f0e15]/88 p-3.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#c4b5fd] shadow-[0_0_10px_#c4b5fd]" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ede9fe]">
              Admin Discover
            </span>
          </div>

          {(
            [
              { id: "all", label: "All Songs", count: counts.total, tone: "border-white/25 bg-white/10 text-white" },
              { id: "approved", label: "Verified", count: counts.approved, tone: "border-emerald-400/45 bg-emerald-500/15 text-emerald-200" },
              { id: "pending", label: "Pending", count: counts.pending, tone: "border-amber-400/45 bg-amber-500/15 text-amber-200" },
              { id: "needs_review", label: "Review", count: counts.needs_review, tone: "border-orange-400/45 bg-orange-500/15 text-orange-200" },
              { id: "rejected", label: "Rejected", count: counts.rejected, tone: "border-rose-400/45 bg-rose-500/15 text-rose-200" },
            ] as const
          ).map((pill) => {
            const active = statusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setStatusFilter(pill.id);
                  setCurrentIdx(0);
                  setCustomStartSec(null);
                }}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[10px] font-semibold transition ${
                  active
                    ? pill.tone
                    : "border-white/10 bg-white/[0.03] text-[#a19e99] hover:border-white/25 hover:text-white"
                }`}
              >
                <span>{pill.label}</span>
                <span className={`rounded-full px-1.5 py-0.2 text-[9px] ${active ? "bg-black/30" : "bg-white/[0.06]"}`}>
                  {pill.count}
                </span>
              </button>
            );
          })}

          <span className="ml-auto font-mono text-[10px] text-[#a19e99]">
            {tracks.length ? `${currentIdx + 1} / ${tracks.length}` : "0 / 0"}
          </span>
        </div>

        {/* Search + Filter Chip Row */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <input
              value={searchText}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search any song, artist, language, genre, or channel…"
              className="w-full rounded-full border border-white/12 bg-black/45 px-4 py-1.5 text-xs text-white placeholder:text-white/35 focus:border-[#c4b5fd]/70 focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => handleSearchChange("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-[#a19e99] hover:text-white"
              >
                ✕
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDrawer((d) => (d === "filters" ? "none" : "filters"))}
            className={`rounded-full border px-3.5 py-1.5 font-mono text-[10px] transition ${
              langFilter !== "all" || moodFilter !== "all" || drawer === "filters"
                ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/15 text-[#ede9fe]"
                : "border-white/12 bg-white/[0.04] text-[#d6d0c7] hover:border-white/25"
            }`}
          >
            {langFilter === "all" ? "All langs" : langFilter} · {moodFilter === "all" ? "All moods" : moodFilter} ▾
          </button>

          <button
            type="button"
            onClick={() => setHookMode((h) => !h)}
            title="Toggle Hook (best part) vs Full track preview"
            className={`rounded-full border px-3.5 py-1.5 font-mono text-[10px] font-semibold transition ${
              hookMode
                ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                : "border-white/15 bg-white/[0.04] text-[#d6d0c7] hover:border-[#c4b5fd]/50"
            }`}
          >
            {hookMode ? "✂ HOOK MODE ON" : "▶ FULL SONG"}
          </button>
        </div>
      </div>

      {/* Dual-Deck Stage */}
      {loading && tracks.length === 0 ? (
        <div className="chrome-panel rounded-[30px] p-14 text-center font-mono text-xs text-[#a19e99]">
          Loading complete Discover catalogue…
        </div>
      ) : activeTrack ? (
        <div className="relative grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.82fr)] lg:items-center">
          {/* DECK A — Active Song Card */}
          <section className="chrome-panel relative flex flex-col gap-5 overflow-hidden rounded-[30px] border border-[#f5f0e8]/14 bg-gradient-to-br from-[#14131d]/95 via-[#100f17]/95 to-[#0b0a10]/95 p-5 shadow-[0_20px_54px_rgba(0,0,0,0.55)] sm:p-7">
            <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#f5f0e8]/[0.08] pb-3.5 font-mono text-[11px] tracking-wider">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.06] px-2.5 py-0.5 font-semibold text-[#f5f0e8]">
                  DECK A
                </span>
                <span className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] uppercase ${STATUS_BADGE[activeTrack.approval_status]}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {playing ? (hookMode ? "HOOK LIVE" : "FULL LIVE") : STATUS_LABEL[activeTrack.approval_status]}
                </span>
                <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[9px] uppercase text-[#a19e99]">
                  {activeTrack.record_origin === "catalog" ? "Catalog" : "Staged"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="rounded-full border border-white/10 px-2.5 py-0.5 text-[10px] uppercase text-[#d6d0c7]">
                  {activeTrack.language}
                </span>
                <span className="text-[10px] text-[#a19e99]">E{activeTrack.energy}/10</span>
                <button
                  type="button"
                  onClick={() => activeTrack.youtube_id && setPlaying((p) => !p)}
                  aria-label={playing ? "Pause preview" : "Play hook preview"}
                  className={`flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[11px] font-semibold transition active:scale-95 ${
                    playing
                      ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                      : "border-[#c4b5fd]/55 bg-[#c4b5fd]/16 text-[#f5f0e8] hover:border-[#c4b5fd]"
                  }`}
                >
                  {playing ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><rect x="6" y="4" width="4.5" height="16" rx="1.2" /><rect x="13.5" y="4" width="4.5" height="16" rx="1.2" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.68-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" /></svg>
                  )}
                  <span>{playing ? "PAUSE" : hookMode ? "PLAY HOOK" : "PLAY"}</span>
                </button>
              </div>
            </header>

            <div className="flex items-start gap-5 sm:items-center">
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[clamp(26px,3.6vw,46px)] font-bold leading-[1.06] tracking-[-0.03em] text-[#f5f0e8] [overflow-wrap:anywhere]">
                  {activeTrack.title}
                </h2>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium text-[#b8b3ab] sm:text-base">
                  <span className="truncate">{activeTrack.artist}</span>
                  <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] text-[#ddd6fe]">
                    ✦ {activeTrack.genre} · {activeTrack.bpm ? `${activeTrack.bpm} BPM` : fmtDur(trackDur)}
                  </span>
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  {activeTrack.moods.slice(0, 6).map((m) => (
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
                      Check Art
                    </span>
                  )}
                  {activeTrack.is_alt_version && (
                    <span className="rounded-full border border-sky-400/40 bg-sky-500/12 px-2.5 py-0.5 text-sky-200">
                      ALT: {activeTrack.version_note}
                    </span>
                  )}
                  {activeTrack.source_url && (
                    <a href={activeTrack.source_url} target="_blank" rel="noreferrer" className="text-[#c4b5fd] underline-offset-2 hover:underline">
                      YouTube ↗
                    </a>
                  )}
                  {activeTrack.release_url && (
                    <a href={activeTrack.release_url} target="_blank" rel="noreferrer" className="text-emerald-300 underline-offset-2 hover:underline">
                      Release ↗
                    </a>
                  )}
                </div>

                {(activeTrack.review_note || activeTrack.suggested_title || activeTrack.suggested_artist) && (
                  <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    <div className="font-mono text-[9px] font-semibold uppercase tracking-widest text-amber-300">
                      ⚑ Title Fix Requested{activeTrack.flagged_by ? ` by ${activeTrack.flagged_by}` : ""}
                    </div>
                    {activeTrack.review_note && <p className="mt-0.5">{activeTrack.review_note}</p>}
                    {(activeTrack.suggested_title || activeTrack.suggested_artist) && (
                      <p className="mt-0.5 font-mono text-[10px] text-amber-200/90">
                        Suggested: {activeTrack.suggested_title ?? activeTrack.title} — {activeTrack.suggested_artist ?? activeTrack.artist}
                      </p>
                    )}
                  </div>
                )}
                {activeTrack.rejected_reason && activeTrack.approval_status === "rejected" && (
                  <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200">
                    Rejected{activeTrack.rejected_by ? ` by ${activeTrack.rejected_by}` : ""}: {activeTrack.rejected_reason}
                  </div>
                )}
              </div>

              {/* Rounded-Square Album Art + Live EQ */}
              <div className="flex shrink-0 flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => activeTrack.youtube_id && setPlaying((p) => !p)}
                  className={`relative h-20 w-20 overflow-hidden rounded-2xl border bg-[#16151f] transition sm:h-28 sm:w-28 sm:rounded-[20px] ${
                    playing
                      ? "border-[#c4b5fd]/65 shadow-[0_14px_34px_rgba(0,0,0,0.58),0_0_26px_rgba(196,181,253,0.3)]"
                      : "border-[#f5f0e8]/18 shadow-[0_12px_30px_rgba(0,0,0,0.5)] hover:border-[#c4b5fd]/40"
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
                      className={`w-1 rounded-full bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8] ${playing ? "lc-eq-bar" : "opacity-30"}`}
                      style={{ height: `${h * 16}px`, "--eq-dur": `${0.7 + i * 0.12}s`, "--eq-delay": `${i * 0.08}s` } as React.CSSProperties}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Interactive Hook Waveform Stage — click any bar to jump right to that timestamp! */}
            <div className="rounded-2xl border border-white/[0.07] bg-black/30 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#ede9fe]">
                <span className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/14 px-2.5 py-0.5">
                  ✂ HOOK {fmtDur(hookIn)} → {fmtDur(hookOut)}
                </span>
                <span className="text-[#a19e99]">
                  {customStartSec !== null
                    ? `Jumping from ${fmtDur(customStartSec)}`
                    : `Full ${fmtDur(trackDur)} · Click bar to jump`}
                </span>
              </div>
              <div className="flex h-14 items-center gap-[3px]" role="group" aria-label="Interactive song waveform">
                {waveBars.map((amp, i) => {
                  const inWin = i >= startBar && i <= endBar;
                  const barSec = Math.round((i / waveBars.length) * trackDur);
                  const isCustomHere = customStartSec !== null && Math.abs(barSec - customStartSec) <= 4;
                  return (
                    <button
                      key={i}
                      type="button"
                      title={`Jump preview to ${fmtDur(barSec)}`}
                      onClick={() => {
                        setCustomStartSec(barSec);
                        setPlaying(true);
                        setNarration(`Previewing ${activeTrack.title} from ${fmtDur(barSec)}`);
                      }}
                      className={`flex-1 rounded-full transition hover:bg-white ${
                        isCustomHere
                          ? "bg-[#f5f0e8] shadow-[0_0_10px_rgba(245,240,232,0.75)]"
                          : inWin
                            ? "bg-[#c4b5fd] shadow-[0_0_8px_rgba(196,181,253,0.45)]"
                            : "bg-white/15 hover:bg-white/40"
                      }`}
                      style={{ height: `${amp * 100}%` }}
                    />
                  );
                })}
              </div>
            </div>

            {playing && activeTrack.youtube_id && embedSrc && (
              <div className="overflow-hidden rounded-2xl border border-[#c4b5fd]/30 bg-black/70">
                <iframe
                  key={embedSrc}
                  title={`Preview ${activeTrack.title}`}
                  src={embedSrc}
                  allow="autoplay; encrypted-media"
                  className="h-24 w-full"
                />
              </div>
            )}

            {activeTrack.validation_errors.length > 0 && (
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 font-mono text-[11px] text-amber-200">
                ⚠ {activeTrack.validation_errors.join(" · ")}
              </div>
            )}
          </section>

          {/* DECK B — Cueing Next Track Card */}
          {nextTrack && (
            <button
              type="button"
              onClick={() => goToIndex(currentIdx + 1, playing)}
              className="chrome-panel hidden scale-[0.94] flex-col gap-3.5 rounded-[28px] border border-[#f5f0e8]/12 bg-[#111018]/65 p-6 text-left opacity-70 transition hover:scale-[0.98] hover:border-[#c4b5fd]/45 hover:opacity-100 lg:flex"
            >
              <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-[#a19e99]">
                <span>DECK B · UP NEXT</span>
                <span className="uppercase">{nextTrack.language}</span>
              </div>
              <div className="flex items-center gap-3.5">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-black/50">
                  {nextTrack.artwork_url ? (
                    <img src={nextTrack.artwork_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#c4b5fd]">♪</div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-xl font-bold text-[#f5f0e8]">
                    {nextTrack.title}
                  </div>
                  <div className="truncate text-sm text-[#a19e99]">{nextTrack.artist}</div>
                  <div className="mt-1 font-mono text-[10px] text-[#c4b5fd]">
                    ✂ {fmtDur(nextTrack.entry_sec)}–{fmtDur(nextTrack.exit_sec || nextTrack.entry_sec + 60)}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className={`w-fit rounded-full border px-2.5 py-0.5 font-mono text-[9px] uppercase ${STATUS_BADGE[nextTrack.approval_status]}`}>
                  {STATUS_LABEL[nextTrack.approval_status]}
                </span>
                <span className="font-mono text-[9px] uppercase text-[#7c7873]">
                  {nextTrack.record_origin === "catalog" ? "Catalog" : "Staged"}
                </span>
              </div>
            </button>
          )}
        </div>
      ) : (
        <div className="chrome-panel rounded-[30px] p-12 text-center text-sm text-[#a19e99]">
          No songs match these filters. Try switching to <strong>All Songs</strong> or clearing search.
        </div>
      )}

      {/* Control Console Dock */}
      <div className="chrome-panel space-y-3 rounded-[28px] border border-[#f5f0e8]/14 bg-[#111018]/92 p-3.5 sm:p-4">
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
              disabled={tracks.length < 2}
              onClick={() => goToIndex(currentIdx - 1, playing)}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55 disabled:opacity-40"
            >
              ← PREV
            </button>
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
              ✦ AUDIT STAGED
            </button>
            <button
              type="button"
              disabled={!activeTrack}
              onClick={() => activeTrack && setEditing(activeTrack)}
              className="rounded-full border border-white/15 bg-white/[0.04] px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
            >
              ✎ EDIT / HOOK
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
              className={`rounded-full border px-3 py-1 font-mono text-[10px] transition ${
                drawer === "list"
                  ? "border-[#c4b5fd] bg-[#c4b5fd]/18 text-[#ede9fe]"
                  : "border-white/15 bg-white/[0.04] text-[#f5f0e8] hover:border-[#c4b5fd]/55"
              }`}
            >
              ALL SONGS ({tracks.length})
            </button>
          </div>
        </div>

        {/* Big Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)]">
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("rejected")}
            className="rounded-full border border-rose-400/40 bg-rose-500/12 px-5 py-3 font-display text-xs font-bold uppercase tracking-wider text-rose-200 transition hover:bg-rose-500/22 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ✕ REJECT
          </button>
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("needs_review")}
            className="rounded-full border border-orange-400/40 bg-orange-500/12 px-5 py-3 font-display text-xs font-bold uppercase tracking-wider text-orange-200 transition hover:bg-orange-500/22 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ↺ REVIEW
          </button>
          <button
            type="button"
            disabled={busy || !activeTrack}
            onClick={() => void handleDecision("approved")}
            className="chrome-cta-primary rounded-full px-6 py-3 font-display text-xs font-bold uppercase tracking-wider transition active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            ✓ VERIFY &amp; NEXT
          </button>
          <button
            type="button"
            disabled={tracks.length < 2}
            onClick={() => goToIndex(currentIdx + 1, playing)}
            className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.05] px-6 py-3 font-display text-xs font-bold uppercase tracking-wider text-[#f5f0e8] transition hover:border-[#f5f0e8]/40 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
          >
            NEXT →
          </button>
        </div>

        {/* AI Natural-Language Command Bar */}
        <form onSubmit={handleAiCommand} className="flex items-center gap-2">
          <input
            value={aiCommand}
            onChange={(e) => setAiCommand(e.target.value)}
            placeholder='Ask AI: "show pending", "show needs review", "approve verified hindi", "reject duplicates"…'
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

        {/* Language & Mood Filters Drawer */}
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

        {/* Source Importer Drawer */}
        {drawer === "import" && (
          <div className="space-y-2.5 border-t border-[#f5f0e8]/[0.08] pt-3">
            <p className="text-xs text-[#a19e99]">
              Paste YouTube watch URLs, video IDs, or <code className="text-[#c4b5fd]">RD*</code> Mix URLs (one per line). Verified via YouTube oEmbed + iTunes IN and staged safely as pending / review.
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

        {/* Complete Unified All-Songs List Drawer (Visible by Default!) */}
        {drawer === "list" && (
          <div className="space-y-3 border-t border-[#f5f0e8]/[0.08] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Showing {tracks.length} songs ({counts.approved} verified · {counts.pending} pending · {counts.needs_review} review · {counts.rejected} rejected)
              </span>
              <button
                type="button"
                disabled={busy || selectedIds.size === 0}
                onClick={() => void handleBulkApprove()}
                className="rounded-full border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-1 font-mono text-[10px] font-semibold text-emerald-200 disabled:opacity-40"
              >
                ✓ Bulk Verify Selected ({selectedIds.size})
              </button>
            </div>

            <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
              {tracks.map((t, idx) => {
                const isSelected = idx === currentIdx;
                return (
                  <div
                    key={t.id}
                    className={`flex items-center gap-3 rounded-2xl border px-3 py-2 text-xs transition ${
                      isSelected
                        ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/12 shadow-[0_0_16px_rgba(196,181,253,0.12)]"
                        : "border-white/[0.08] bg-black/30 hover:border-white/22"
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
                      className="h-3.5 w-3.5 shrink-0 accent-[#c4b5fd]"
                    />
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/50">
                      {t.artwork_url ? (
                        <img src={t.artwork_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[11px] text-[#c4b5fd]">♪</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => goToIndex(idx, true)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-semibold text-[#f5f0e8]">{t.title}</div>
                      <div className="truncate text-[10px] text-[#a19e99]">
                        {t.artist} · {t.language} · {t.genre}
                      </div>
                    </button>
                    <span className="hidden shrink-0 rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/10 px-2 py-0.5 font-mono text-[9px] text-[#ddd6fe] sm:inline">
                      ✂ {fmtDur(t.entry_sec)}–{fmtDur(t.exit_sec || t.entry_sec + 60)}
                    </span>
                    <span className="hidden shrink-0 font-mono text-[9px] uppercase text-[#7c7873] md:inline">
                      {t.record_origin === "catalog" ? "CAT" : "STG"}
                    </span>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${STATUS_BADGE[t.approval_status]}`}>
                      {STATUS_LABEL[t.approval_status]}
                    </span>
                  </div>
                );
              })}
            </div>

            {imports.length > 0 && (
              <div className="pt-2">
                <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                  Recent Import Sources ({imports.length})
                </div>
                <div className="max-h-28 space-y-1 overflow-y-auto text-[10px] text-[#a19e99]">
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

      {/* Edit Metadata & Hook Timing Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="chrome-panel w-full max-w-lg rounded-3xl border border-[#f5f0e8]/15 p-6">
            <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Edit Metadata &amp; Hook Window</h3>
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
              <label className="flex flex-col gap-1 text-[10px] font-mono text-[#a19e99]">
                HOOK IN (sec)
                <input
                  type="number"
                  min={0}
                  max={editing.duration_sec}
                  value={editing.entry_sec}
                  onChange={(e) => setEditing({ ...editing, entry_sec: Math.max(0, Number(e.target.value) || 0) })}
                  className="rounded-full border border-[#c4b5fd]/35 bg-black/50 px-4 py-2 text-xs text-white"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10px] font-mono text-[#a19e99]">
                HOOK OUT (sec)
                <input
                  type="number"
                  min={0}
                  max={editing.duration_sec}
                  value={editing.exit_sec ?? editing.entry_sec + 60}
                  onChange={(e) => setEditing({ ...editing, exit_sec: Math.max(0, Number(e.target.value) || 0) })}
                  className="rounded-full border border-[#c4b5fd]/35 bg-black/50 px-4 py-2 text-xs text-white"
                />
              </label>
              <input value={editing.artwork_url ?? ""} onChange={(e) => setEditing({ ...editing, artwork_url: e.target.value, artwork_verified: true })} placeholder="Official Artwork URL" className="rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white sm:col-span-2" />
              <label className="flex items-center gap-2 text-xs text-[#d6d0c7] sm:col-span-2">
                <input
                  type="checkbox"
                  checked={Boolean(editing.play_full)}
                  onChange={(e) => setEditing({ ...editing, play_full: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#c4b5fd]"
                />
                Play full song by default (disable hook cut for this track)
              </label>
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
                        entry_sec: editing.entry_sec,
                        exit_sec: editing.exit_sec,
                        play_full: editing.play_full,
                        artwork_url: editing.artwork_url,
                        artwork_verified: editing.artwork_verified,
                      },
                    },
                    `Updated ${editing.title} · hook ${fmtDur(editing.entry_sec)}–${fmtDur(editing.exit_sec ?? editing.entry_sec + 60)}`,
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
