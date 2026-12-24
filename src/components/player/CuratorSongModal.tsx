"use client";

import { useEffect, useState } from "react";
import type { SongCue } from "@/lib/domain/types";
import { MOOD_SELECTOR_OPTIONS } from "@/lib/music/audio-profile";

interface CuratorSongModalProps {
  song: SongCue | null;
  onClose: () => void;
  onMoodsSaved: (songId: string, moods: string[], tags: string[]) => void;
  onFlagged: (songId: string, note: string) => void;
  onRejected: (songId: string, title: string) => void;
}

const CURATOR_MOOD_LIST = [
  ...MOOD_SELECTOR_OPTIONS.filter((m) => m.id !== "all"),
  { id: "sufi", label: "Sufi", emoji: "🪔" },
];

export function CuratorSongModal({
  song,
  onClose,
  onMoodsSaved,
  onFlagged,
  onRejected,
}: CuratorSongModalProps) {
  const [tab, setTab] = useState<"moods" | "fix" | "reject">("moods");
  const [selectedMoods, setSelectedMoods] = useState<Set<string>>(new Set());
  const [suggestedTitle, setSuggestedTitle] = useState("");
  const [suggestedArtist, setSuggestedArtist] = useState("");
  const [note, setNote] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!song) return;
    const initial = new Set<string>();
    for (const t of song.tags ?? []) {
      if (t.startsWith("mood:")) {
        const id = t.slice(5).trim().toLowerCase();
        if (id) initial.add(id);
      }
    }
    if (initial.size === 0 && song.subtype) {
      initial.add(song.subtype.toLowerCase());
    }
    setSelectedMoods(initial);
    setSuggestedTitle(song.title);
    setSuggestedArtist(song.artist);
    setNote("");
    setRejectReason("");
    setError(null);
    setTab("moods");
  }, [song]);

  useEffect(() => {
    if (!song) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [song, onClose]);

  if (!song) return null;

  const toggleMood = (id: string) => {
    setSelectedMoods((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSaveMoods = async () => {
    const moods = [...selectedMoods];
    if (!moods.length) {
      setError("Pick at least one mood tag.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/curator/song", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "set_moods", song_id: song.song_id, moods }),
      });
      const json = (await res.json()) as { error?: string; moods?: string[]; tags?: string[] };
      if (!res.ok) throw new Error(json.error || "Could not save mood tags");
      onMoodsSaved(song.song_id, json.moods ?? moods, json.tags ?? song.tags);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save tags");
    } finally {
      setBusy(false);
    }
  };

  const handleFlagFix = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/curator/song", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "flag_title_fix",
          song_id: song.song_id,
          suggested_title: suggestedTitle.trim() !== song.title ? suggestedTitle.trim() : undefined,
          suggested_artist: suggestedArtist.trim() !== song.artist ? suggestedArtist.trim() : undefined,
          note: note.trim() || "Title or artist metadata needs fixing",
        }),
      });
      const json = (await res.json()) as { error?: string; note?: string };
      if (!res.ok) throw new Error(json.error || "Could not flag song for review");
      onFlagged(song.song_id, json.note ?? "Flagged for title fix");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to flag song");
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/curator/song", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "reject",
          song_id: song.song_id,
          reason: rejectReason.trim() || "Rejected from Discover by curator",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not reject song");
      onRejected(song.song_id, song.title);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reject song");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Curator tools"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-md sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="chrome-panel relative max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-[#c4b5fd]/35 p-4 shadow-[0_28px_90px_rgba(0,0,0,0.85)] sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close curator tools"
          className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.05] text-sm text-[#a19e99] hover:text-white"
        >
          ✕
        </button>

        <div className="pr-10">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-widest text-amber-200">
            ⚑ Curator Tools · Low-Admin
          </div>
          <h3 className="mt-2 truncate font-display text-lg font-bold text-[#f5f0e8]">
            {song.title}
          </h3>
          <p className="truncate text-xs text-[#a19e99]">
            {song.artist} · <span className="uppercase">{song.language}</span>
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="mt-3.5 grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-black/40 p-1">
          {(
            [
              { id: "moods", label: "Mood Tags" },
              { id: "fix", label: "Title Fix" },
              { id: "reject", label: "Reject" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={`rounded-full py-1.5 font-display text-[11px] font-semibold transition ${
                tab === t.id
                  ? t.id === "reject"
                    ? "bg-rose-500/90 text-white"
                    : "chrome-cta-primary"
                  : "text-[#a19e99] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        {tab === "moods" && (
          <div className="mt-3.5 space-y-3">
            <p className="text-[11px] text-[#a19e99]">
              Select all matching moods — this song will appear in every selected mood filter.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {CURATOR_MOOD_LIST.map((m) => {
                const active = selectedMoods.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleMood(m.id)}
                    className={`rounded-full border px-2.5 py-1 font-mono text-[11px] transition active:scale-95 ${
                      active
                        ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                        : "border-white/15 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
                    }`}
                  >
                    {m.emoji} {m.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={busy || selectedMoods.size === 0}
              onClick={() => void handleSaveMoods()}
              className="chrome-cta-primary w-full rounded-full py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-45"
            >
              {busy ? "Saving…" : `Save ${selectedMoods.size} Mood Tag${selectedMoods.size === 1 ? "" : "s"}`}
            </button>
          </div>
        )}

        {tab === "fix" && (
          <div className="mt-3.5 space-y-2.5">
            <p className="text-[11px] text-[#a19e99]">
              Send this song to Admin → Discover &ldquo;Review&rdquo; queue for a title, artist, or artwork fix.
            </p>
            <label className="block">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Suggested Title
              </span>
              <input
                type="text"
                value={suggestedTitle}
                onChange={(e) => setSuggestedTitle(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-[#f5f0e8] outline-none focus:border-[#c4b5fd]"
              />
            </label>
            <label className="block">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Suggested Artist
              </span>
              <input
                type="text"
                value={suggestedArtist}
                onChange={(e) => setSuggestedArtist(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-[#f5f0e8] outline-none focus:border-[#c4b5fd]"
              />
            </label>
            <label className="block">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Issue Note (Optional)
              </span>
              <input
                type="text"
                placeholder="e.g. Wrong spelling, extra channel text, wrong cover"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-[#f5f0e8] placeholder:text-[#7c7873] outline-none focus:border-[#c4b5fd]"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFlagFix()}
              className="w-full rounded-full border border-amber-400/60 bg-amber-500/20 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-45"
            >
              {busy ? "Flagging…" : "Flag: Need Title Fix"}
            </button>
          </div>
        )}

        {tab === "reject" && (
          <div className="mt-3.5 space-y-3">
            <p className="text-[11px] leading-relaxed text-rose-200/90">
              This removes the song from Discover &amp; recommendations right away, logs your review for Admin, and skips to the next song.
            </p>
            <label className="block">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                Reason (Optional)
              </span>
              <input
                type="text"
                placeholder="e.g. Unofficial upload, wrong song, duplicate, bad audio"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-[#f5f0e8] placeholder:text-[#7c7873] outline-none focus:border-rose-400"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReject()}
              className="w-full rounded-full border border-rose-400/70 bg-rose-500/90 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-white transition hover:bg-rose-500 disabled:opacity-45"
            >
              {busy ? "Rejecting…" : "Reject & Skip Song"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
