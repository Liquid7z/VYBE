"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { LANGUAGES, TIME_VIBES } from "@/lib/domain/catalog-meta";
import type { SmartPlaylist, SongCue, TimeVibe } from "@/lib/domain/types";

export default function SmartPlaylistsPage() {
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{ playlist: SmartPlaylist; cues: SongCue[] } | null>(null);

  // Create Custom Smart Playlist Builder
  const [showBuilder, setShowBuilder] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [langs, setLangs] = useState<string[]>(["hindi", "punjabi"]);
  const [energyMin, setEnergyMin] = useState(6);
  const [energyMax, setEnergyMax] = useState(10);
  const [time, setTime] = useState<TimeVibe>("peak");
  const [sortStrategy, setSortStrategy] = useState<"energy_arc" | "bangers_first" | "chill_wave">("energy_arc");
  const [saving, setSaving] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/playlists", { cache: "no-store" });
      const data = (await res.json()) as { playlists?: SmartPlaylist[] };
      setPlaylists(data.playlists ?? []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const inspectPlaylist = async (slug: string) => {
    const res = await fetch(`/api/playlists?slug=${encodeURIComponent(slug)}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { playlist: SmartPlaylist; cues: SongCue[] };
      setSelected(data);
    }
  };

  const createPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/playlists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          subtitle: subtitle.trim() || `Smart rules · Energy ${energyMin}–${energyMax}`,
          mode: "smart",
          accent: "#00f0ff",
          rules: {
            languages: langs,
            energy_min: energyMin,
            energy_max: energyMax,
            time,
            crowd: "medium",
            sort_strategy: sortStrategy,
            max_tracks: 30,
          },
        }),
      });
      if (res.ok) {
        setTitle("");
        setSubtitle("");
        setShowBuilder(false);
        await loadAll();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={7} accentHex={selected?.playlist.accent ?? "#c4b5fd"} subtle />
      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-20 pt-5 sm:px-6 lg:px-8">
        <header className="studio-nav mx-auto flex h-14 max-w-4xl flex-wrap items-center justify-between gap-4 rounded-full px-4">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7 rounded-full" />
            <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
              VYBE
            </span>
          </Link>
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#a19e99]">
            <Link href="/?discover=1" className="rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-3 py-1.5 font-semibold text-[#ede9fe] transition hover:bg-[#c4b5fd]/20">
              ∞ Discover
            </Link>
            <Link href="/ai" className="rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white">
              AI Studio
            </Link>
            <Link href="/songs" className="rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white">
              Catalog
            </Link>
            <Link href="/" className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-3.5 py-1.5 font-mono text-[11px] text-[#ede9fe] hover:bg-[#c4b5fd]/20">
              ← Wizard
            </Link>
          </div>
        </header>

        <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="inline-block rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/[0.08] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#ddd6fe]">
              Curated Rotations
            </span>
            <h1 className="mercury-title mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">
              Intelligent Playlists
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-400 sm:text-base">
              Rule-clustered smart rotations sorted by energy gradient, drop hooks, and language flow.
            </p>
          </div>
          <button
            onClick={() => setShowBuilder((v) => !v)}
            className="chrome-cta-primary h-11 rounded-xl px-5 font-display text-xs font-semibold uppercase tracking-[0.06em]"
          >
            {showBuilder ? "CLOSE BUILDER" : "＋ BUILD SMART PLAYLIST"}
          </button>
        </div>

        {showBuilder && (
          <form onSubmit={createPlaylist} className="chrome-panel mt-6 rounded-3xl p-6 space-y-4">
            <h2 className="font-display text-2xl uppercase text-cyan-200">
              Create Rule-Driven Smart Playlist
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="Playlist Title (e.g. Midnight Delhi Bass)"
                className="rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
              />
              <input
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="Subtitle (optional)"
                className="rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-slate-400">
                Languages
              </p>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.slice(0, 11).map((l) => {
                  const on = langs.includes(l.id);
                  return (
                    <button
                      type="button"
                      key={l.id}
                      onClick={() =>
                        setLangs(on ? langs.filter((x) => x !== l.id) : [...langs, l.id])
                      }
                      className={`rounded-full border px-3 py-1 text-sm ${
                        on
                          ? "border-cyan-400 bg-cyan-400/20 text-cyan-100"
                          : "border-white/20 text-slate-300"
                      }`}
                    >
                      {l.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <label className="text-sm text-slate-300">
                Energy Min ({energyMin})
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={energyMin}
                  onChange={(e) => setEnergyMin(Number(e.target.value))}
                  className="mt-1 w-full accent-cyan-400"
                />
              </label>
              <label className="text-sm text-slate-300">
                Energy Max ({energyMax})
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={energyMax}
                  onChange={(e) => setEnergyMax(Number(e.target.value))}
                  className="mt-1 w-full accent-cyan-400"
                />
              </label>
              <label className="text-sm text-slate-300">
                Time Vibe
                <select
                  value={time}
                  onChange={(e) => setTime(e.target.value as TimeVibe)}
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/60 px-3 py-2 text-white"
                >
                  {TIME_VIBES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-slate-300">
                Ordering Strategy
                <select
                  value={sortStrategy}
                  onChange={(e) =>
                    setSortStrategy(e.target.value as "energy_arc" | "bangers_first" | "chill_wave")
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/60 px-3 py-2 text-white"
                >
                  <option value="energy_arc">Dynamic Energy Arc</option>
                  <option value="bangers_first">Bangers First (E10→E6)</option>
                  <option value="chill_wave">Chill Ascent (Low→Warm)</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="chrome-cta-primary rounded-2xl px-6 py-3 font-display text-2xl"
            >
              {saving ? "SAVING…" : "SAVE SMART PLAYLIST →"}
            </button>
          </form>
        )}

        {loading ? (
          <p className="mt-10 text-slate-400">Loading intelligent playlists…</p>
        ) : (
          <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {playlists.map((pl) => (
              <div
                key={pl.id}
                className="chrome-panel flex flex-col justify-between rounded-3xl p-6 transition hover:border-white/50"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="rounded-full px-3 py-0.5 font-mono text-xs uppercase text-black font-bold"
                      style={{ background: pl.accent }}
                    >
                      {pl.mode} · {pl.song_count ?? 0} tracks
                    </span>
                    {pl.is_new && (
                      <span className="new-sticker uppercase tracking-wider">
                        Newly Dropped
                      </span>
                    )}
                  </div>
                  <h2 className="mt-4 font-display text-3xl uppercase leading-none text-white">
                    {pl.title}
                  </h2>
                  <p className="mt-2 text-sm text-slate-300/80">{pl.subtitle}</p>
                  {pl.description && (
                    <p className="mt-2 text-xs text-slate-400">{pl.description}</p>
                  )}
                </div>

                <div className="mt-6 flex gap-2">
                  <Link
                    href={`/?playlist=${encodeURIComponent(pl.slug)}`}
                    className="chrome-cta-primary flex-1 rounded-2xl py-2.5 text-center font-display text-xl tracking-wide"
                  >
                    PLAY SET →
                  </Link>
                  <button
                    onClick={() => void inspectPlaylist(pl.slug)}
                    className="rounded-2xl border border-white/25 px-4 py-2.5 font-display text-lg text-white/80 hover:border-white"
                  >
                    TRACKS
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {selected && (
          <section className="chrome-panel mt-10 rounded-3xl p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl uppercase">{selected.playlist.title}</h2>
                <p className="text-sm text-slate-400">{selected.cues.length} matched tracks</p>
              </div>
              <div className="flex gap-3">
                <Link
                  href={`/?playlist=${encodeURIComponent(selected.playlist.slug)}`}
                  className="chrome-cta-primary rounded-2xl px-6 py-2.5 font-display text-xl"
                >
                  PLAY ALL →
                </Link>
                <button
                  onClick={() => setSelected(null)}
                  className="rounded-2xl border border-white/25 px-4 py-2 text-white/70"
                >
                  CLOSE
                </button>
              </div>
            </div>

            <ol className="mt-4 divide-y divide-white/10">
              {selected.cues.map((c, idx) => (
                <li key={c.song_id} className="flex items-center gap-4 py-2.5">
                  <span className="w-7 font-mono text-sm text-slate-500">{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-xl uppercase">{c.title}</div>
                    <div className="truncate text-sm text-slate-400">{c.artist}</div>
                  </div>
                  <span className="font-mono text-xs text-cyan-300">E{c.energy}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </main>
    </div>
  );
}
