"use client";

import { useEffect, useState } from "react";
import type { PlayerEngine } from "@/lib/client/player-engine";
import { fmtTime } from "@/lib/domain/catalog-meta";
import type { SongCue } from "@/lib/domain/types";

interface CutEditorModalProps {
  engine: PlayerEngine;
  cue: SongCue;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

export function CutEditorModal({ engine, cue, onClose, onSaved }: CutEditorModalProps) {
  const [entrySec, setEntrySec] = useState(cue.entry_sec);
  const [exitSec, setExitSec] = useState<number | null>(cue.exit_sec);
  const [playFull, setPlayFull] = useState(Boolean(cue.play_full) || cue.exit_sec === null);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(cue.duration_sec);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    engine.setHoldCut(true);
    const timer = setInterval(() => {
      const p = engine.getPosition();
      if (p) {
        setPos(p.seconds);
        if (p.duration > 0) setDur(p.duration);
      }
    }, 200);
    return () => {
      clearInterval(timer);
      engine.setHoldCut(false);
    };
  }, [engine]);

  const maxDur = dur > 0 ? Math.floor(dur) : 3600;
  const clamp = (v: number) => Math.max(0, Math.min(maxDur, Math.round(v)));
  const resolvedExit = playFull ? null : exitSec ?? Math.min(maxDur, entrySec + 60);
  const invalidWindow = resolvedExit !== null && resolvedExit <= entrySec + 5;

  const saveCut = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/cues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "apply",
          song_id: cue.song_id,
          entry_sec: entrySec,
          exit_sec: resolvedExit,
          play_full: playFull,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      engine.applyCut(cue.song_id, entrySec, resolvedExit, playFull);
      engine.seek(entrySec);
      onSaved(
        `Saved ${cue.title}: ${fmtTime(entrySec)} to ${
          resolvedExit === null ? "the end" : fmtTime(resolvedExit)
        }`,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save cut");
      setSaving(false);
    }
  };

  const nudgeBtn =
    "rounded-full border border-white/25 px-3 py-1 font-display text-lg text-white/80 transition hover:border-white hover:text-white";

  const renderControl = (
    label: string,
    val: number,
    onChange: (n: number) => void,
    disabled = false,
  ) => (
    <div className={`flex flex-wrap items-center gap-2 ${disabled ? "pointer-events-none opacity-30" : ""}`}>
      <span className="w-16 font-display text-2xl text-white/60">{label}</span>
      <button className={nudgeBtn} onClick={() => onChange(clamp(val - 5))}>
        −5
      </button>
      <button className={nudgeBtn} onClick={() => onChange(clamp(val - 1))}>
        −1
      </button>
      <span className="w-24 text-center font-display text-4xl text-[var(--color-lime)] tabular-nums">
        {fmtTime(val)}
      </span>
      <button className={nudgeBtn} onClick={() => onChange(clamp(val + 1))}>
        +1
      </button>
      <button className={nudgeBtn} onClick={() => onChange(clamp(val + 5))}>
        +5
      </button>
      <button
        className="ml-1 rounded-full border-2 border-[var(--color-lime)] px-3 py-1 font-display text-lg text-[var(--color-lime)] transition hover:bg-[var(--color-lime)] hover:text-[#040407]"
        onClick={() => onChange(clamp(pos))}
      >
        SET TO NOW ({fmtTime(pos)})
      </button>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040407]/85 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="chrome-panel w-full max-w-2xl rounded-3xl p-6 md:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-4xl uppercase leading-none text-white">
              Edit the hook cut
            </h2>
            <p className="mt-2 text-lg text-white/60">
              {cue.title} · {cue.artist}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full border border-white/25 px-3 py-1 text-xl text-white/70 hover:text-white"
          >
            ✕
          </button>
        </div>

        <p className="mt-3 text-base text-white/45">
          Track stays held while this editor is open. Currently at {fmtTime(pos)}.
        </p>

        <div className="mt-6 flex flex-col gap-4">
          {renderControl("IN", entrySec, setEntrySec)}
          {renderControl("OUT", resolvedExit ?? entrySec, (v) => setExitSec(v), playFull)}
          <label className="flex items-center gap-3 text-lg text-white/80">
            <input
              type="checkbox"
              checked={playFull}
              onChange={(e) => setPlayFull(e.target.checked)}
              className="h-5 w-5 accent-[var(--color-lime)]"
            />
            Play to the end (no OUT)
          </label>
        </div>

        {invalidWindow && (
          <p className="mt-4 text-lg text-amber-300">OUT must be at least 5 seconds after IN.</p>
        )}
        {error && <p className="mt-4 text-lg text-rose-400">Didn&apos;t save: {error}</p>}

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            onClick={() => engine.seek(entrySec)}
            className="rounded-full border-2 border-white/40 px-5 py-2 font-display text-xl text-white transition hover:border-white"
          >
            ▶ HEAR FROM IN
          </button>
          <button
            onClick={() => void saveCut()}
            disabled={saving || invalidWindow}
            className="chrome-cta-primary rounded-full px-6 py-2 font-display text-xl transition hover:scale-[1.03] disabled:opacity-40"
          >
            {saving ? "SAVING…" : "SAVE CUT"}
          </button>
        </div>
      </div>
    </div>
  );
}
