"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { fmtTime, LANGUAGES, TIME_VIBES } from "@/lib/domain/catalog-meta";
import type { SmartPlaylist, SongCue, TimeVibe } from "@/lib/domain/types";

interface FeaturedArtist {
  id: string;
  name: string;
  role: "male" | "female" | "band";
  slug: string;
  tagline: string;
  accent: string;
  artwork_url: string | null;
  track_count: number;
  top_tracks: SongCue[];
}

interface HubResponse {
  rotation_date: string;
  next_rotation_iso: string;
  region: {
    code: string;
    label: string;
    city?: string | null;
    source: string;
  };
  daily_artists: FeaturedArtist[];
  sections: {
    trending?: SmartPlaylist[];
    hindi: SmartPlaylist[];
    english: SmartPlaylist[];
    regional: SmartPlaylist[];
    more: SmartPlaylist[];
  };
}

const REGION_OPTIONS = [
  { code: "auto", label: "Auto (Near Me)" },
  { code: "northeast", label: "Assam & NE" },
  { code: "north", label: "North India" },
  { code: "south", label: "South India" },
  { code: "west", label: "West India" },
  { code: "east", label: "East India" },
  { code: "global", label: "Global" },
];

function formatCountdown(iso: string | null): string {
  if (!iso) return "";
  const ms = Math.max(0, Date.parse(iso) - Date.now());
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function roleBadgeStyle(role: "male" | "female" | "band"): string {
  switch (role) {
    case "female":
      return "border-pink-400/45 bg-pink-500/15 text-pink-200";
    case "band":
      return "border-sky-400/45 bg-sky-500/15 text-sky-200";
    default:
      return "border-[#c4b5fd]/45 bg-[#c4b5fd]/15 text-[#ede9fe]";
  }
}

export default function SmartPlaylistsPage() {
  const [hub, setHub] = useState<HubResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [regionPick, setRegionPick] = useState<string>("auto");
  const [countdown, setCountdown] = useState("");
  const [selected, setSelected] = useState<{
    title: string;
    subtitle: string;
    slug: string;
    accent: string;
    cues: SongCue[];
  } | null>(null);

  // Create Custom Smart Playlist Builder
  const [showBuilder, setShowBuilder] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [langs, setLangs] = useState<string[]>(["hindi", "punjabi"]);
  const [energyMin, setEnergyMin] = useState(6);
  const [energyMax, setEnergyMax] = useState(10);
  const [time, setTime] = useState<TimeVibe>("peak");
  const [sortStrategy, setSortStrategy] = useState<"energy_arc" | "bangers_first" | "chill_wave">(
    "energy_arc",
  );
  const [saving, setSaving] = useState(false);

  const loadHub = useCallback(async (regionCode: string) => {
    setLoading(true);
    try {
      const qs =
        regionCode && regionCode !== "auto"
          ? `?region=${encodeURIComponent(regionCode)}`
          : "";
      const res = await fetch(`/api/playlists/hub${qs}`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as HubResponse;
        setHub(data);
        setCountdown(formatCountdown(data.next_rotation_iso));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("vybe.region") || "auto";
      setRegionPick(saved);
      void loadHub(saved);
    } catch {
      void loadHub("auto");
    }
  }, [loadHub]);

  useEffect(() => {
    if (!hub?.next_rotation_iso) return;
    const t = setInterval(() => setCountdown(formatCountdown(hub.next_rotation_iso)), 60_000);
    return () => clearInterval(t);
  }, [hub?.next_rotation_iso]);

  // Soft auto-refresh every 5 minutes so trending playlists update without manual reloads
  useEffect(() => {
    const t = setInterval(() => {
      void loadHub(regionPick);
    }, 5 * 60_000);
    return () => clearInterval(t);
  }, [loadHub, regionPick]);

  const handleRegionChange = (code: string) => {
    setRegionPick(code);
    try {
      localStorage.setItem("vybe.region", code);
    } catch {
      // ignore
    }
    void loadHub(code);
  };

  const inspectPlaylist = async (pl: SmartPlaylist) => {
    const qs =
      pl.slug === "trending-near-you" && regionPick !== "auto"
        ? `&region=${encodeURIComponent(regionPick)}`
        : "";
    const res = await fetch(`/api/playlists?slug=${encodeURIComponent(pl.slug)}${qs}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = (await res.json()) as { playlist: SmartPlaylist; cues: SongCue[] };
      setSelected({
        title: data.playlist.title,
        subtitle: data.playlist.subtitle,
        slug:
          pl.slug === "trending-near-you" && regionPick !== "auto"
            ? `trending-near-you`
            : data.playlist.slug,
        accent: data.playlist.accent || "#c4b5fd",
        cues: data.cues,
      });
    }
  };

  const inspectArtist = (artist: FeaturedArtist) => {
    setSelected({
      title: `${artist.name} · Top Bangers`,
      subtitle: `${artist.role.toUpperCase()} SPOTLIGHT · ${artist.tagline}`,
      slug: artist.slug,
      accent: artist.accent,
      cues: artist.top_tracks,
    });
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
          accent: "#c4b5fd",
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
        await loadHub(regionPick);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={6} accentHex={selected?.accent ?? "#c4b5fd"} subtle />
      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-24 pt-5 sm:px-6 lg:px-8">
        {/* Top Capsule Navbar */}
        <header className="studio-nav mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 rounded-full px-3.5 sm:px-4">
          <Link href="/" className="flex shrink-0 items-center gap-2.5">
            <BrandMark className="h-7 w-7 rounded-full" />
            <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
              VYBE
            </span>
          </Link>
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#a19e99]">
            <Link
              href="/?discover=1"
              className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-3 py-1.5 font-semibold text-[#ede9fe] transition hover:bg-[#c4b5fd]/22"
            >
              ∞ Discover
            </Link>
            <Link
              href="/ai"
              className="hidden rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white sm:inline-block"
            >
              AI Studio
            </Link>
            <Link
              href="/songs"
              className="hidden rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white sm:inline-block"
            >
              Catalog
            </Link>
            <Link
              href="/"
              className="rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] px-3.5 py-1.5 font-mono text-[11px] text-[#f5f0e8] transition hover:border-[#c4b5fd]/50"
            >
              ← Home
            </Link>
          </div>
        </header>

        {/* Page Hero */}
        <div className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/[0.09] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#ddd6fe]">
              ♫ Curated Collections
            </span>
            <h1 className="mercury-title mt-2.5 font-display text-3xl font-bold leading-tight tracking-[-0.03em] sm:text-5xl">
              Playlists
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-[#a19e99] sm:text-base">
              Daily artist spotlights, Hindi &amp; English moods, and Assamese &amp; regional picks
              powered by real popularity and verified tracks (60s+ only).
            </p>
          </div>
          <button
            onClick={() => setShowBuilder((v) => !v)}
            className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.06] px-5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.06em] text-[#f5f0e8] transition hover:border-[#c4b5fd]/60 hover:bg-[#c4b5fd]/14"
          >
            {showBuilder ? "Close Builder" : "＋ Build Smart Playlist"}
          </button>
        </div>

        {/* Custom Smart Playlist Builder */}
        {showBuilder && (
          <form
            onSubmit={createPlaylist}
            className="chrome-panel mt-6 space-y-4 rounded-3xl border border-[#c4b5fd]/30 p-6"
          >
            <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
              Create Custom Smart Playlist
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="Playlist Title (e.g. Midnight Guwahati Chill)"
                className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
              />
              <input
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="Subtitle (optional)"
                className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
              />
            </div>

            <div>
              <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">
                Languages
              </p>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.slice(0, 12).map((l) => {
                  const on = langs.includes(l.id);
                  return (
                    <button
                      type="button"
                      key={l.id}
                      onClick={() =>
                        setLangs(on ? langs.filter((x) => x !== l.id) : [...langs, l.id])
                      }
                      className={`rounded-full border px-3 py-1 text-xs transition ${
                        on
                          ? "border-[#c4b5fd] bg-[#c4b5fd]/20 text-[#ede9fe]"
                          : "border-white/15 text-[#a19e99] hover:text-white"
                      }`}
                    >
                      {l.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <label className="text-xs text-[#d6d0c7]">
                Energy Min ({energyMin})
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={energyMin}
                  onChange={(e) => setEnergyMin(Number(e.target.value))}
                  className="mt-1 w-full accent-[#c4b5fd]"
                />
              </label>
              <label className="text-xs text-[#d6d0c7]">
                Energy Max ({energyMax})
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={energyMax}
                  onChange={(e) => setEnergyMax(Number(e.target.value))}
                  className="mt-1 w-full accent-[#c4b5fd]"
                />
              </label>
              <label className="text-xs text-[#d6d0c7]">
                Time Vibe
                <select
                  value={time}
                  onChange={(e) => setTime(e.target.value as TimeVibe)}
                  className="mt-1 w-full rounded-full border border-white/15 bg-[#121116] px-3 py-2 text-xs text-white"
                >
                  {TIME_VIBES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-[#d6d0c7]">
                Ordering
                <select
                  value={sortStrategy}
                  onChange={(e) =>
                    setSortStrategy(e.target.value as "energy_arc" | "bangers_first" | "chill_wave")
                  }
                  className="mt-1 w-full rounded-full border border-white/15 bg-[#121116] px-3 py-2 text-xs text-white"
                >
                  <option value="energy_arc">Dynamic Energy Arc</option>
                  <option value="bangers_first">Bangers First</option>
                  <option value="chill_wave">Chill Ascent</option>
                </select>
              </label>
            </div>

            <button
              type="submit"
              disabled={saving || !title.trim()}
              className="rounded-full bg-[#c4b5fd] px-6 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] transition hover:bg-[#ddd6fe] disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Smart Playlist →"}
            </button>
          </form>
        )}

        {loading && !hub ? (
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="chrome-panel h-52 animate-pulse rounded-3xl border border-white/10"
              />
            ))}
          </div>
        ) : hub ? (
          <div className="mt-10 space-y-12">
            {/* SECTION 0: AUTONOMOUS TRENDING & SOCIAL PLAYLISTS */}
            {hub.sections.trending && hub.sections.trending.length > 0 && (
              <section>
                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8]">
                      Trending &amp; Social
                    </h2>
                    <p className="mt-0.5 text-xs text-[#a19e99]">
                      Auto-updated official tracks rising right now across YouTube, Apple Music &amp; social signals.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-emerald-200">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    Auto-Synced
                  </span>
                </div>
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  {hub.sections.trending.map((pl) => (
                    <button
                      key={pl.slug}
                      type="button"
                      onClick={() => void inspectPlaylist(pl)}
                      className="group chrome-panel flex flex-col items-start justify-between gap-3 rounded-3xl border border-[#f5f0e8]/12 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/55"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ background: pl.accent || "#c4b5fd" }}
                        />
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]">
                          {pl.song_count ?? 0} tracks
                        </span>
                      </div>
                      <div>
                        <div className="font-display text-base font-bold text-[#f5f0e8] group-hover:text-white">
                          {pl.title}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#a19e99]">
                          {pl.subtitle}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* SECTION 1: DAILY ARTIST TOP BANGERS (2–3 featured: Male, Female, Band) */}
            {hub.daily_artists.length > 0 && (
              <section>
                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8]">
                      Artist Top Bangers
                    </h2>
                    <p className="mt-0.5 text-xs text-[#a19e99]">
                      Daily spotlight synced for everyone — male, female &amp; band favorites.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-3.5 py-1 font-mono text-[10px] uppercase tracking-wider text-[#ddd6fe]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c4b5fd]" />
                    <span>
                      {hub.rotation_date}
                      {countdown ? ` · Rotates in ${countdown}` : ""}
                    </span>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  {hub.daily_artists.map((artist) => (
                    <div
                      key={artist.id}
                      className="group chrome-panel relative flex flex-col justify-between overflow-hidden rounded-3xl border border-[#f5f0e8]/12 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/55"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-20 blur-2xl transition group-hover:opacity-35"
                        style={{ background: artist.accent }}
                      />
                      <div className="relative flex items-start gap-3.5">
                        {artist.artwork_url ? (
                          <img
                            src={artist.artwork_url}
                            alt={artist.name}
                            className="h-16 w-16 shrink-0 rounded-2xl border border-white/15 object-cover shadow-lg"
                          />
                        ) : (
                          <div
                            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl font-display text-2xl font-bold text-[#0a0a0c]"
                            style={{ background: artist.accent }}
                          >
                            {artist.name.slice(0, 1)}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <span
                            className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider ${roleBadgeStyle(artist.role)}`}
                          >
                            {artist.role} · {artist.track_count} tracks
                          </span>
                          <h3 className="mt-1.5 truncate font-display text-xl font-bold text-[#f5f0e8]">
                            {artist.name}
                          </h3>
                          <p className="mt-0.5 line-clamp-2 text-xs text-[#a19e99]">
                            {artist.tagline}
                          </p>
                        </div>
                      </div>

                      <div className="relative mt-4 flex flex-wrap gap-1.5">
                        {artist.top_tracks.slice(0, 3).map((t) => (
                          <span
                            key={t.song_id}
                            className="max-w-full truncate rounded-full border border-white/10 bg-black/35 px-2.5 py-1 text-[11px] text-[#d6d0c7]"
                          >
                            {t.title}
                          </span>
                        ))}
                      </div>

                      <div className="relative mt-5 flex gap-2">
                        <Link
                          href={`/?playlist=${encodeURIComponent(artist.slug)}`}
                          className="flex-1 rounded-full bg-[#c4b5fd] py-2.5 text-center font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] transition hover:bg-[#ddd6fe]"
                        >
                          Play Bangers →
                        </Link>
                        <button
                          type="button"
                          onClick={() => inspectArtist(artist)}
                          className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.05] px-4 py-2.5 font-mono text-[11px] text-[#f5f0e8] transition hover:border-[#c4b5fd]/55"
                        >
                          Tracks
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* SECTION 2: HINDI MUSIC */}
            {hub.sections.hindi.length > 0 && (
              <PlaylistSection
                title="Hindi Music"
                subtitle="Chill evenings, fresh pop, timeless romance & high-energy party cuts."
                playlists={hub.sections.hindi}
                onInspect={inspectPlaylist}
              />
            )}

            {/* SECTION 3: ENGLISH MUSIC */}
            {hub.sections.english.length > 0 && (
              <PlaylistSection
                title="English Music"
                subtitle="Pop hooks, late-night chill atmospheres & global chart favorites."
                playlists={hub.sections.english}
                onInspect={inspectPlaylist}
              />
            )}

            {/* SECTION 4: ASSAMESE & REGIONAL */}
            {hub.sections.regional.length > 0 && (
              <section>
                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8]">
                      Assamese &amp; Regional
                    </h2>
                    <p className="mt-0.5 text-xs text-[#a19e99]">
                      Assamese pop, hits, classics, Northeast gems &amp; Trending Near You ({hub.region.label}).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {REGION_OPTIONS.map((opt) => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => handleRegionChange(opt.code)}
                        className={`rounded-full border px-3 py-1 font-mono text-[10px] transition ${
                          regionPick === opt.code
                            ? "border-[#c4b5fd] bg-[#c4b5fd]/20 text-[#ede9fe]"
                            : "border-white/12 bg-black/30 text-[#a19e99] hover:border-white/30 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {hub.sections.regional.map((pl) => (
                    <PlaylistCard key={pl.id} playlist={pl} onInspect={inspectPlaylist} />
                  ))}
                </div>
              </section>
            )}

            {/* SEPARATE DISCOVER CALLOUT (Completely separate from Playlists) */}
            <section className="chrome-panel flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[#c4b5fd]/35 bg-[linear-gradient(135deg,rgba(196,181,253,0.14),rgba(18,17,24,0.88))] p-6">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#ddd6fe]">
                  Separate AI Experience
                </span>
                <h2 className="mt-1 font-display text-2xl font-bold text-[#f5f0e8]">
                  ∞ Discover Continuous DJ Mode
                </h2>
                <p className="mt-1 max-w-xl text-xs leading-relaxed text-[#a19e99]">
                  Unlike curated playlists above, Discover sequences endless mixed songs by rhythm,
                  tempo, mood &amp; energy — smoothly transitioning between styles with cooldowns.
                </p>
              </div>
              <Link
                href="/?discover=1"
                className="shrink-0 rounded-full bg-[#c4b5fd] px-7 py-3 font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] shadow-[0_0_24px_rgba(196,181,253,0.3)] transition hover:bg-[#ddd6fe]"
              >
                Launch Discover →
              </Link>
            </section>

            {/* MORE CURATED SETS */}
            {hub.sections.more.length > 0 && (
              <PlaylistSection
                title="More Curated Sets"
                subtitle="Additional house-party, festival & mood collections curated in VYBE."
                playlists={hub.sections.more}
                onInspect={inspectPlaylist}
              />
            )}
          </div>
        ) : null}

        {/* Track Inspector Modal */}
        {selected && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
            onClick={() => setSelected(null)}
          >
            <section
              className="chrome-panel flex max-h-[84dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#c4b5fd]/30"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-white/10 p-5 sm:p-6">
                <div className="min-w-0">
                  <h2 className="truncate font-display text-2xl font-bold text-[#f5f0e8]">
                    {selected.title}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#a19e99]">
                    {selected.cues.length} verified tracks (60s+) · {selected.subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-sm text-[#a19e99] hover:text-white"
                >
                  ✕
                </button>
              </div>

              <ol className="lc-scroll min-h-0 flex-1 divide-y divide-white/[0.07] overflow-y-auto px-4 py-2 sm:px-6">
                {selected.cues.map((c, idx) => (
                  <li key={`${c.song_id}-${idx}`} className="flex items-center gap-3 py-2.5">
                    <span className="w-6 shrink-0 font-mono text-xs text-[#7c7873]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    {c.artwork_url ? (
                      <img
                        src={c.artwork_url}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#c4b5fd]/15 text-xs text-[#ede9fe]">
                        ♪
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                        {c.title}
                      </div>
                      <div className="truncate text-xs text-[#a19e99]">{c.artist}</div>
                    </div>
                    <span className="hidden shrink-0 font-mono text-[10px] text-[#a19e99] sm:inline">
                      {fmtTime(c.duration_sec)}
                    </span>
                    <span className="shrink-0 rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/10 px-2 py-0.5 font-mono text-[10px] text-[#ddd6fe]">
                      E{c.energy}
                    </span>
                  </li>
                ))}
              </ol>

              <div className="flex items-center justify-end gap-3 border-t border-white/10 p-4 sm:px-6">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-full border border-white/20 px-5 py-2.5 font-mono text-xs text-[#d6d0c7] hover:text-white"
                >
                  Close
                </button>
                <Link
                  href={`/?playlist=${encodeURIComponent(selected.slug)}`}
                  className="rounded-full bg-[#c4b5fd] px-7 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] transition hover:bg-[#ddd6fe]"
                >
                  Play All →
                </Link>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function PlaylistSection({
  title,
  subtitle,
  playlists,
  onInspect,
}: {
  title: string;
  subtitle: string;
  playlists: SmartPlaylist[];
  onInspect: (pl: SmartPlaylist) => void;
}) {
  return (
    <section>
      <div className="mb-4">
        <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8]">
          {title}
        </h2>
        <p className="mt-0.5 text-xs text-[#a19e99]">{subtitle}</p>
      </div>
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {playlists.map((pl) => (
          <PlaylistCard key={pl.id} playlist={pl} onInspect={onInspect} />
        ))}
      </div>
    </section>
  );
}

function PlaylistCard({
  playlist: pl,
  onInspect,
}: {
  playlist: SmartPlaylist;
  onInspect: (pl: SmartPlaylist) => void;
}) {
  return (
    <div className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#f5f0e8]/12 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/50">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className="rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#0a0a0c]"
            style={{ background: pl.accent || "#c4b5fd" }}
          >
            {pl.song_count ?? 0} tracks
          </span>
          {pl.is_new && <span className="new-sticker uppercase">New</span>}
        </div>
        <h3 className="mt-3.5 font-display text-xl font-bold leading-tight text-[#f5f0e8]">
          {pl.title}
        </h3>
        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#a19e99]">
          {pl.subtitle}
        </p>
      </div>

      <div className="mt-5 flex gap-2">
        <Link
          href={`/?playlist=${encodeURIComponent(pl.slug)}`}
          className="flex-1 rounded-full bg-[#f5f0e8] py-2 text-center font-display text-xs font-bold uppercase tracking-wider text-[#0a0a0c] transition hover:bg-[#ede9fe]"
        >
          Play →
        </Link>
        <button
          type="button"
          onClick={() => onInspect(pl)}
          className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.04] px-3.5 py-2 font-mono text-[11px] text-[#d6d0c7] transition hover:border-[#c4b5fd]/55 hover:text-white"
        >
          List
        </button>
      </div>
    </div>
  );
}
