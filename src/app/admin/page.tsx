"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import type { AdminStatsSummary, TuneConsensusItem } from "@/lib/db/repository";
import { fmtTime, LANGUAGES } from "@/lib/domain/catalog-meta";
import type {
  AdminAuditRecord,
  AiPartySessionRecord,
  AppSettings,
  PlaybackEventRecord,
  SmartPlaylist,
  SongCue,
  SongRequestRecord,
  UserProfile,
} from "@/lib/domain/types";
import type { LiveMusicSearchResult } from "@/lib/music/search-provider";

type AdminTab = "overview" | "songs" | "tuning" | "requests" | "playlists" | "users";

export default function AdminDashboardPage() {
  const [authState, setAuthState] = useState<"checking" | "unauthorized" | "ready">("checking");
  const [adminUser, setAdminUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<AdminTab>("overview");
  const [toast, setToast] = useState<string | null>(null);

  // Login state
  const [loginEmail, setLoginEmail] = useState("admin@liquidchrome.party");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  // Data slices
  const [stats, setStats] = useState<AdminStatsSummary | null>(null);
  const [recentEvents, setRecentEvents] = useState<PlaybackEventRecord[]>([]);
  const [aiSessions, setAiSessions] = useState<AiPartySessionRecord[]>([]);
  const [audits, setAudits] = useState<AdminAuditRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const [songs, setSongs] = useState<SongCue[]>([]);
  const [songQuery, setSongQuery] = useState("");
  const [songLangFilter, setSongLangFilter] = useState("");
  const [songUnsureOnly, setSongUnsureOnly] = useState(false);

  const [consensus, setConsensus] = useState<TuneConsensusItem[]>([]);
  const [unsureSongs, setUnsureSongs] = useState<SongCue[]>([]);
  const [requests, setRequests] = useState<SongRequestRecord[]>([]);
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);

  // Song Add/Edit modal
  const [editingSong, setEditingSong] = useState<Partial<SongCue> | null>(null);
  const [autoSearching, setAutoSearching] = useState(false);
  const [autoMatches, setAutoMatches] = useState<LiveMusicSearchResult[]>([]);
  const [auditionYtId, setAuditionYtId] = useState<string | null>(null);

  // Playlist Add modal
  const [newPlTitle, setNewPlTitle] = useState("");
  const [newPlSub, setNewPlSub] = useState("");
  const [newPlLangs, setNewPlLangs] = useState<string[]>(["hindi", "punjabi"]);
  const [newPlEnergyMin, setNewPlEnergyMin] = useState(6);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const loadOverview = useCallback(async () => {
    const meRes = await fetch("/api/me", { cache: "no-store" });
    if (meRes.ok) {
      const meData = (await meRes.json()) as { user: UserProfile | null };
      if (!meData.user || meData.user.role !== "admin") {
        setAuthState("unauthorized");
        return false;
      }
    }
    const res = await fetch("/api/admin/overview", { cache: "no-store" });
    if (res.status === 401 || res.status === 403) {
      setAuthState("unauthorized");
      return false;
    }
    if (!res.ok) return false;
    const data = (await res.json()) as {
      admin: UserProfile;
      stats: AdminStatsSummary;
      recentEvents: PlaybackEventRecord[];
      aiSessions: AiPartySessionRecord[];
      audits: AdminAuditRecord[];
      settings: AppSettings;
    };
    setAdminUser(data.admin);
    setStats(data.stats);
    setRecentEvents(data.recentEvents);
    setAiSessions(data.aiSessions);
    setAudits(data.audits);
    setSettings(data.settings);
    setAuthState("ready");
    return true;
  }, []);

  const loadSongs = useCallback(async () => {
    const params = new URLSearchParams();
    if (songQuery.trim()) params.set("q", songQuery.trim());
    if (songLangFilter) params.set("language", songLangFilter);
    if (songUnsureOnly) params.set("unsure", "1");
    const res = await fetch(`/api/admin/songs?${params.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { songs: SongCue[] };
      setSongs(data.songs);
    }
  }, [songQuery, songLangFilter, songUnsureOnly]);

  const loadTuning = useCallback(async () => {
    const res = await fetch("/api/admin/tune", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        consensus: TuneConsensusItem[];
        unsureSongs: SongCue[];
      };
      setConsensus(data.consensus);
      setUnsureSongs(data.unsureSongs);
    }
  }, []);

  const loadRequests = useCallback(async () => {
    const res = await fetch("/api/admin/requests", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { requests: SongRequestRecord[] };
      setRequests(data.requests);
    }
  }, []);

  const loadPlaylists = useCallback(async () => {
    const res = await fetch("/api/admin/playlists", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { playlists: SmartPlaylist[] };
      setPlaylists(data.playlists);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    const res = await fetch("/api/admin/users", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { users: UserProfile[] };
      setUsers(data.users);
    }
  }, []);

  useEffect(() => {
    void loadOverview().then((ok) => {
      if (ok) {
        void loadSongs();
        void loadTuning();
        void loadRequests();
        void loadPlaylists();
        void loadUsers();
      }
    });
  }, [loadOverview, loadSongs, loadTuning, loadRequests, loadPlaylists, loadUsers]);

  useEffect(() => {
    if (authState === "ready") void loadSongs();
  }, [authState, loadSongs]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "password", email: loginEmail, password: loginPassword }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error || "Login failed");
      const ok = await loadOverview();
      if (!ok) throw new Error("Account does not have admin privileges");
      await Promise.all([loadSongs(), loadTuning(), loadRequests(), loadPlaylists(), loadUsers()]);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoginBusy(false);
    }
  };

  const runLiveMusicLookup = async () => {
    const q = `${editingSong?.title ?? ""} ${editingSong?.artist ?? ""}`.trim();
    if (q.length < 2) return;
    setAutoSearching(true);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}&live=1`);
      const data = (await res.json()) as { external?: LiveMusicSearchResult[]; combined?: LiveMusicSearchResult[] };
      setAutoMatches(data.combined ?? []);
    } finally {
      setAutoSearching(false);
    }
  };

  const saveSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSong?.title || !editingSong?.artist) return;
    const slug =
      editingSong.song_id ||
      `${editingSong.title}-${editingSong.artist}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);

    const payload = {
      song_id: slug,
      title: editingSong.title,
      artist: editingSong.artist,
      youtube_ids:
        editingSong.youtube_ids && editingSong.youtube_ids.length
          ? editingSong.youtube_ids
          : ["dQw4w9WgXcQ"],
      preview_url: editingSong.preview_url ?? null,
      artwork_url: editingSong.artwork_url ?? null,
      duration_sec: Number(editingSong.duration_sec) || 210,
      entry_sec: Number(editingSong.entry_sec) || 0,
      exit_sec: editingSong.play_full
        ? null
        : editingSong.exit_sec !== undefined && editingSong.exit_sec !== null
          ? Number(editingSong.exit_sec)
          : 110,
      play_full: Boolean(editingSong.play_full),
      era: editingSong.era || "post2020",
      language: editingSong.language || "hindi",
      subtype: editingSong.subtype || "dance",
      energy: Number(editingSong.energy) || 7,
      tags: editingSong.tags ?? [],
      style: editingSong.style || "film",
      unsure: Boolean(editingSong.unsure),
      fame: Number(editingSong.fame) || 3,
      is_active: editingSong.is_active !== false,
    };

    const res = await fetch("/api/admin/songs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setEditingSong(null);
      setAutoMatches([]);
      notify(`Saved track "${payload.title}"`);
      await Promise.all([loadSongs(), loadOverview(), loadTuning()]);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(`Error: ${err.error ?? "Failed to save"}`);
    }
  };

  const deleteSong = async (songId: string, title: string) => {
    const res = await fetch(`/api/admin/songs?song_id=${encodeURIComponent(songId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      notify(`Deleted "${title}"`);
      await Promise.all([loadSongs(), loadOverview()]);
    }
  };

  const handleTuneDecision = async (
    action: "apply" | "dismiss",
    songId: string,
    entrySec?: number,
    exitSec?: number | null,
  ) => {
    const res = await fetch("/api/admin/tune", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action,
        song_id: songId,
        entry_sec: entrySec,
        exit_sec: exitSec,
        play_full: false,
      }),
    });
    if (res.ok) {
      notify(action === "apply" ? `Applied consensus cut for ${songId}` : `Dismissed votes for ${songId}`);
      await Promise.all([loadTuning(), loadSongs(), loadOverview()]);
    }
  };

  const handleRequestAction = async (
    id: string,
    action: "fulfill-auto" | "fulfill" | "archive" | "reopen",
  ) => {
    const res = await fetch("/api/admin/requests", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; song?: SongCue };
    if (res.ok) {
      notify(
        action === "fulfill-auto" && json.song
          ? `Auto-resolved & added "${json.song.title}"!`
          : `Request updated (${action})`,
      );
      await Promise.all([loadRequests(), loadSongs(), loadOverview()]);
    } else {
      notify(json.error ?? "Failed to update request");
    }
  };

  const createPlaylistAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlTitle.trim()) return;
    const res = await fetch("/api/admin/playlists", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: newPlTitle.trim(),
        subtitle: newPlSub.trim() || "Admin Smart Rotation",
        mode: "smart",
        accent: "#00f0ff",
        rules: {
          languages: newPlLangs,
          energy_min: newPlEnergyMin,
          energy_max: 10,
          sort_strategy: "energy_arc",
          max_tracks: 35,
        },
        is_featured: true,
      }),
    });
    if (res.ok) {
      setNewPlTitle("");
      setNewPlSub("");
      notify("Smart playlist saved");
      await Promise.all([loadPlaylists(), loadOverview()]);
    }
  };

  const toggleSetting = async (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
    const res = await fetch("/api/admin/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [key]: value }),
    });
    if (res.ok) {
      const json = (await res.json()) as { settings: AppSettings };
      setSettings(json.settings);
      notify(`Updated ${key}`);
    }
  };

  const toggleUserRole = async (u: UserProfile) => {
    const nextRole = u.role === "admin" ? "user" : "admin";
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: u.id, role: nextRole }),
    });
    if (res.ok) {
      notify(`Updated ${u.email} role -> ${nextRole}`);
      await loadUsers();
    }
  };

  if (authState === "checking") {
    return (
      <div className="chrome-root flex min-h-dvh items-center justify-center">
        <LiquidChromeCanvas energy={4} subtle />
        <p className="font-display text-3xl uppercase tracking-wide text-cyan-300">
          VERIFYING ADMIN CLEARANCE…
        </p>
      </div>
    );
  }

  if (authState === "unauthorized") {
    return (
      <div className="chrome-root min-h-dvh">
        <LiquidChromeCanvas energy={5} accentHex="#00f0ff" subtle />
        <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-6 py-12">
          <Link href="/" className="mercury-title font-display text-3xl tracking-wide">
            LIQUID CHROME
          </Link>
          <h1 className="mt-5 font-display text-5xl uppercase leading-[0.9]">
            Admin Command Console
          </h1>
          <p className="mt-2 text-base text-slate-300/80">
            Sign in with administrator credentials to manage the music catalog, hook consensus, AI
            sessions, smart playlists, and telemetry.
          </p>

          <form onSubmit={handleLogin} className="chrome-panel mt-7 space-y-4 rounded-3xl p-6">
            <div>
              <label className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                Admin Email
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter admin password"
                className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-4 py-3 text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {loginErr && <p className="text-sm text-rose-400">{loginErr}</p>}

            <button
              type="submit"
              disabled={loginBusy}
              className="chrome-cta-primary h-14 w-full rounded-2xl font-display text-2xl tracking-wide"
            >
              {loginBusy ? "AUTHENTICATING…" : "ENTER ADMIN CONSOLE →"}
            </button>

            <button
              type="button"
              onClick={() => {
                setLoginEmail("admin@liquidchrome.party");
                setLoginPassword("liquid-chrome-admin");
              }}
              className="w-full text-center font-mono text-xs text-cyan-300 underline"
            >
              Fill Local Bootstrap Admin (admin@liquidchrome.party)
            </button>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={6} accentHex="#38bdf8" subtle />
      <div className="relative z-10 mx-auto max-w-7xl px-4 pb-20 pt-5 md:px-8">
        {/* Top Admin Header */}
        <header className="studio-nav flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Link href="/" className="flex items-center gap-2.5">
                <BrandMark className="h-7 w-7" />
                <span className="mercury-title font-display text-base font-bold tracking-[0.06em]">
                  LIQUID CHROME
                </span>
              </Link>
              <span className="rounded-md border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-sky-200">
                ADMIN CONSOLE
              </span>
              {stats && (
                <span className="rounded-md border border-white/12 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                  DB: {stats.backend.toUpperCase()}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Signed in as {adminUser?.email} · Real-time catalog, hook intelligence &amp; Supabase ops
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/"
              className="rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 font-mono text-xs text-slate-200 transition hover:border-white/35 hover:text-white"
            >
              LAUNCH PARTY APP →
            </Link>
          </div>
        </header>

        {toast && (
          <div className="chrome-panel fixed bottom-6 right-6 z-50 rounded-xl border border-sky-400/50 px-4 py-3 text-sm font-medium text-sky-100 shadow-2xl">
            {toast}
          </div>
        )}

        {/* Segmented Studio Navigation Tabs */}
        <nav className="mt-5 inline-flex max-w-full flex-wrap gap-1 rounded-2xl border border-white/[0.08] bg-black/30 p-1.5 backdrop-blur-xl">
          {(
            [
              { id: "overview", label: "Overview & Telemetry" },
              { id: "songs", label: `Song Catalog (${stats?.totalSongs ?? songs.length})` },
              { id: "tuning", label: `Hook Consensus (${consensus.length})` },
              { id: "requests", label: `Song Requests (${stats?.pendingRequests ?? 0})` },
              { id: "playlists", label: `Smart Playlists (${playlists.length})` },
              { id: "users", label: "Users & Settings" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-xl px-3.5 py-2 font-display text-xs font-semibold tracking-wide transition sm:text-[13px] ${
                tab === t.id
                  ? "chrome-cta-primary"
                  : "text-slate-400 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* TAB 1: OVERVIEW */}
        {tab === "overview" && stats && (
          <div className="mt-8 space-y-8">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard label="Active Songs" value={stats.activeSongs} hint={`${stats.unsureSongs} needing hook review`} />
              <KpiCard label="Playback Events" value={stats.totalEvents} hint="Plays, skips, seeks & tuning" />
              <KpiCard label="Pending Requests" value={stats.pendingRequests} hint="Ready for 1-click fulfillment" />
              <KpiCard label="AI Party Sets" value={stats.aiSessionsCount} hint={`${stats.smartPlaylistsCount} smart playlists`} />
            </div>

            {!stats.supabaseConfigured && (
              <div className="chrome-panel rounded-3xl border border-amber-400/40 bg-amber-500/5 p-5">
                <p className="font-display text-xl uppercase text-amber-300">
                  Local Persistent SQLite Mode Active (Supabase Cloud Ready)
                </p>
                <p className="mt-1 text-sm text-slate-300">
                  All reads/writes are persisted locally in <code>data/liquid-chrome.sqlite</code>. To
                  switch to Supabase Cloud Postgres &amp; Auth, set{" "}
                  <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>,
                  and <code>SUPABASE_SERVICE_ROLE_KEY</code> in <code>.env.local</code> and apply{" "}
                  <code>supabase/migrations/001_initial_schema.sql</code> + <code>supabase/seed.sql</code>.
                </p>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-2xl uppercase">Catalog by Language</h2>
                <div className="mt-4 space-y-2.5">
                  {Object.entries(stats.songsByLanguage)
                    .sort((a, b) => b[1] - a[1])
                    .map(([lang, count]) => {
                      const pct = Math.min(100, Math.round((count / Math.max(1, stats.activeSongs)) * 100));
                      return (
                        <div key={lang}>
                          <div className="flex justify-between text-sm">
                            <span className="uppercase text-slate-200">{lang}</span>
                            <span className="font-mono text-cyan-300">{count}</span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-[#c8ff00]"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-2xl uppercase">Recent Telemetry &amp; Admin Audits</h2>
                <div className="lc-scroll mt-4 max-h-72 space-y-2 overflow-y-auto pr-2 text-sm">
                  {recentEvents.slice(0, 14).map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between border-b border-white/10 pb-2"
                    >
                      <div>
                        <span className="font-mono text-xs uppercase text-cyan-300">{ev.type}</span>
                        <span className="ml-2 text-slate-200">{ev.song_id ?? "session"}</span>
                      </div>
                      <span className="font-mono text-xs text-slate-500">
                        {new Date(ev.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                  {audits.slice(0, 8).map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between border-b border-white/10 pb-2"
                    >
                      <div>
                        <span className="font-mono text-xs uppercase text-lime-300">ADMIN: {a.action}</span>
                        <span className="ml-2 text-slate-300">{a.target_id ?? a.target_type}</span>
                      </div>
                      <span className="font-mono text-xs text-slate-500">{a.admin_email}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {aiSessions.length > 0 && (
              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-2xl uppercase">Recent AI Party Generations</h2>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {aiSessions.slice(0, 4).map((ai) => (
                    <div key={ai.id} className="rounded-2xl border border-white/10 bg-black/30 p-4">
                      <p className="font-medium text-white">{ai.prompt}</p>
                      <p className="mt-1 text-xs text-cyan-300">{ai.arc_summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SONG CATALOG MANAGER */}
        {tab === "songs" && (
          <div className="mt-8 space-y-6">
            <div className="chrome-panel flex flex-wrap items-center gap-3 rounded-3xl p-4">
              <input
                value={songQuery}
                onChange={(e) => setSongQuery(e.target.value)}
                placeholder="Filter by title or artist…"
                className="min-w-[220px] flex-1 rounded-xl border border-white/20 bg-black/50 px-4 py-2.5 text-white focus:border-cyan-400 focus:outline-none"
              />
              <select
                value={songLangFilter}
                onChange={(e) => setSongLangFilter(e.target.value)}
                className="rounded-xl border border-white/20 bg-black/60 px-3 py-2.5 text-white"
              >
                <option value="">All Languages</option>
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <input
                  type="checkbox"
                  checked={songUnsureOnly}
                  onChange={(e) => setSongUnsureOnly(e.target.checked)}
                  className="h-4 w-4 accent-cyan-400"
                />
                Unsure Hooks Only
              </label>
              <button
                onClick={() =>
                  setEditingSong({
                    title: "",
                    artist: "",
                    youtube_ids: [""],
                    duration_sec: 210,
                    entry_sec: 30,
                    exit_sec: 95,
                    play_full: false,
                    language: "hindi",
                    subtype: "dance",
                    energy: 8,
                    era: "post2020",
                    style: "film",
                    unsure: false,
                    fame: 4,
                    is_active: true,
                  })
                }
                className="chrome-cta-primary rounded-xl px-5 py-2.5 font-display text-xl tracking-wide"
              >
                ＋ ADD SONG
              </button>
            </div>

            {auditionYtId && (
              <div className="chrome-panel flex items-center justify-between gap-4 rounded-3xl p-4">
                <iframe
                  title="Admin Song Audition"
                  className="aspect-video w-72 rounded-xl"
                  src={`https://www.youtube.com/embed/${auditionYtId}?autoplay=1`}
                  allow="autoplay"
                />
                <div className="flex-1">
                  <p className="font-display text-xl uppercase text-cyan-300">
                    Auditioning YouTube ID: {auditionYtId}
                  </p>
                  <p className="text-sm text-slate-400">
                    Verify audio quality and drop timings directly inside the console.
                  </p>
                </div>
                <button
                  onClick={() => setAuditionYtId(null)}
                  className="rounded-xl border border-white/25 px-4 py-2 text-white"
                >
                  CLOSE PLAYER
                </button>
              </div>
            )}

            <div className="chrome-panel overflow-x-auto rounded-3xl">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/15 font-mono text-xs uppercase text-slate-400">
                  <tr>
                    <th className="p-4">Track / Artist</th>
                    <th className="p-4">Lang / Mood</th>
                    <th className="p-4">Hook IN → OUT</th>
                    <th className="p-4">Energy</th>
                    <th className="p-4">YouTube IDs</th>
                    <th className="p-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {songs.slice(0, 120).map((s) => (
                    <tr key={s.song_id} className="hover:bg-white/5">
                      <td className="p-4">
                        <div className="font-display text-lg uppercase text-white">{s.title}</div>
                        <div className="text-xs text-slate-400">{s.artist}</div>
                        {s.unsure && (
                          <span className="mt-1 inline-block rounded-full bg-amber-400/20 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                            UNSURE
                          </span>
                        )}
                      </td>
                      <td className="p-4 font-mono text-xs uppercase text-slate-300">
                        {s.language}:{s.subtype}
                      </td>
                      <td className="p-4 font-mono text-xs text-cyan-300">
                        {s.play_full
                          ? "FULL"
                          : `${fmtTime(s.entry_sec)} → ${s.exit_sec ? fmtTime(s.exit_sec) : "END"}`}
                      </td>
                      <td className="p-4 font-mono text-xs">E{s.energy}/10</td>
                      <td className="p-4 font-mono text-xs text-slate-400">
                        {s.youtube_ids[0] ?? "none"}
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap gap-2">
                          {s.youtube_ids[0] && (
                            <button
                              onClick={() => setAuditionYtId(s.youtube_ids[0])}
                              className="rounded-lg border border-cyan-400/40 px-2.5 py-1 text-xs text-cyan-200 hover:bg-cyan-400/20"
                            >
                              ▶ Play
                            </button>
                          )}
                          <button
                            onClick={() => setEditingSong(s)}
                            className="rounded-lg border border-white/25 px-2.5 py-1 text-xs text-white hover:border-white"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => void deleteSong(s.song_id, s.title)}
                            className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: HOOK TUNING CONSENSUS */}
        {tab === "tuning" && (
          <div className="mt-8 space-y-6">
            <div className="chrome-panel rounded-3xl p-6">
              <h2 className="font-display text-3xl uppercase">
                Pending Crowd Consensus ({consensus.length})
              </h2>
              {consensus.length === 0 ? (
                <p className="mt-3 text-slate-400">
                  No pending crowd votes yet. Listeners submitting votes on /tune or dragging
                  waveforms appear here.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {consensus.map((item) => (
                    <div
                      key={item.song_id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/35 p-4"
                    >
                      <div>
                        <div className="font-display text-2xl uppercase text-white">{item.title}</div>
                        <div className="text-sm text-slate-400">
                          {item.artist} · {item.vote_count} vote(s) · Current:{" "}
                          {fmtTime(item.current_entry_sec)}–
                          {item.current_exit_sec ? fmtTime(item.current_exit_sec) : "END"} ·
                          Suggested:{" "}
                          <span className="text-cyan-300">
                            {item.suggested_entry_sec !== null
                              ? fmtTime(item.suggested_entry_sec)
                              : "—"}{" "}
                            →{" "}
                            {item.suggested_exit_sec !== null
                              ? fmtTime(item.suggested_exit_sec)
                              : "—"}
                          </span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            void handleTuneDecision(
                              "apply",
                              item.song_id,
                              item.suggested_entry_sec ?? item.current_entry_sec,
                              item.suggested_exit_sec ?? item.current_exit_sec,
                            )
                          }
                          className="chrome-cta-primary rounded-xl px-4 py-2 font-display text-lg"
                        >
                          APPLY CONSENSUS
                        </button>
                        <button
                          onClick={() => void handleTuneDecision("dismiss", item.song_id)}
                          className="rounded-xl border border-white/25 px-4 py-2 font-display text-lg text-white/70"
                        >
                          DISMISS
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="chrome-panel rounded-3xl p-6">
              <h2 className="font-display text-2xl uppercase">
                Unsure Tracks Awaiting Verification ({unsureSongs.length})
              </h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {unsureSongs.slice(0, 18).map((s) => (
                  <div key={s.song_id} className="rounded-2xl border border-white/10 bg-black/30 p-4">
                    <div className="truncate font-display text-xl uppercase">{s.title}</div>
                    <div className="truncate text-xs text-slate-400">{s.artist}</div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="font-mono text-xs text-cyan-300">
                        {fmtTime(s.entry_sec)}–{s.exit_sec ? fmtTime(s.exit_sec) : "END"}
                      </span>
                      <button
                        onClick={() => setEditingSong(s)}
                        className="rounded-lg border border-white/25 px-2.5 py-1 text-xs"
                      >
                        Verify / Edit
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: SONG REQUESTS */}
        {tab === "requests" && (
          <div className="chrome-panel mt-8 rounded-3xl p-6">
            <h2 className="font-display text-3xl uppercase">Song Requests Queue</h2>
            <p className="mt-1 text-sm text-slate-400">
              1-click auto-fulfill discovers the track on YouTube + iTunes and inserts it live into
              the database.
            </p>
            <div className="mt-5 space-y-3">
              {requests.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/35 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-2xl uppercase text-white">{r.text}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase ${
                          r.status === "fulfilled"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : r.status === "archived"
                              ? "bg-slate-600/30 text-slate-400"
                              : "bg-amber-400/20 text-amber-300"
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-slate-400">
                      Source: {r.source} · {new Date(r.created_at).toLocaleString()}
                      {r.fulfilled_song_id ? ` · Added as ${r.fulfilled_song_id}` : ""}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {r.status === "pending" && (
                      <>
                        <button
                          onClick={() => void handleRequestAction(r.id, "fulfill-auto")}
                          className="chrome-cta-primary rounded-xl px-4 py-2 font-display text-lg"
                        >
                          ⚡ AUTO-FULFILL FROM LIVE SEARCH
                        </button>
                        <button
                          onClick={() => void handleRequestAction(r.id, "archive")}
                          className="rounded-xl border border-white/25 px-4 py-2 font-display text-lg text-white/75"
                        >
                          ARCHIVE
                        </button>
                      </>
                    )}
                    {r.status !== "pending" && (
                      <button
                        onClick={() => void handleRequestAction(r.id, "reopen")}
                        className="rounded-xl border border-white/25 px-4 py-2 font-display text-lg text-white/75"
                      >
                        REOPEN
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 5: SMART PLAYLISTS */}
        {tab === "playlists" && (
          <div className="mt-8 space-y-6">
            <form onSubmit={createPlaylistAdmin} className="chrome-panel rounded-3xl p-6 space-y-4">
              <h2 className="font-display text-2xl uppercase text-cyan-200">
                Create Featured Smart Playlist
              </h2>
              <div className="grid gap-4 md:grid-cols-3">
                <input
                  value={newPlTitle}
                  onChange={(e) => setNewPlTitle(e.target.value)}
                  required
                  placeholder="Playlist title"
                  className="rounded-xl border border-white/20 bg-black/50 px-4 py-2.5 text-white"
                />
                <input
                  value={newPlSub}
                  onChange={(e) => setNewPlSub(e.target.value)}
                  placeholder="Subtitle"
                  className="rounded-xl border border-white/20 bg-black/50 px-4 py-2.5 text-white"
                />
                <label className="flex items-center gap-3 text-sm text-slate-300">
                  Min Energy ({newPlEnergyMin})
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={newPlEnergyMin}
                    onChange={(e) => setNewPlEnergyMin(Number(e.target.value))}
                    className="flex-1 accent-cyan-400"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.slice(0, 9).map((l) => {
                  const on = newPlLangs.includes(l.id);
                  return (
                    <button
                      type="button"
                      key={l.id}
                      onClick={() =>
                        setNewPlLangs(
                          on ? newPlLangs.filter((x) => x !== l.id) : [...newPlLangs, l.id],
                        )
                      }
                      className={`rounded-full border px-3 py-1 text-xs ${
                        on ? "border-cyan-400 bg-cyan-400/20 text-cyan-100" : "border-white/20 text-slate-400"
                      }`}
                    >
                      {l.label}
                    </button>
                  );
                })}
              </div>
              <button type="submit" className="chrome-cta-primary rounded-xl px-6 py-2.5 font-display text-xl">
                SAVE PLAYLIST
              </button>
            </form>

            <div className="grid gap-4 md:grid-cols-2">
              {playlists.map((pl) => (
                <div key={pl.id} className="chrome-panel flex items-center justify-between gap-4 rounded-3xl p-5">
                  <div>
                    <div className="font-display text-2xl uppercase">{pl.title}</div>
                    <div className="text-sm text-slate-400">
                      /{pl.slug} · {pl.song_count ?? 0} tracks · {pl.mode}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await fetch(`/api/admin/playlists?id=${encodeURIComponent(pl.id)}`, {
                        method: "DELETE",
                      });
                      notify(`Deleted playlist ${pl.title}`);
                      await loadPlaylists();
                    }}
                    className="rounded-xl border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 6: USERS & SYSTEM SETTINGS */}
        {tab === "users" && (
          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <div className="chrome-panel rounded-3xl p-6">
              <h2 className="font-display text-2xl uppercase">User Accounts &amp; Roles</h2>
              <div className="mt-4 space-y-3">
                {users.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-black/35 p-4"
                  >
                    <div>
                      <div className="font-medium text-white">{u.name || u.email}</div>
                      <div className="font-mono text-xs text-slate-400">
                        {u.email} · {u.use_case ?? "host"}
                      </div>
                    </div>
                    <button
                      onClick={() => void toggleUserRole(u)}
                      className={`rounded-full px-3 py-1 font-mono text-xs uppercase ${
                        u.role === "admin"
                          ? "border border-cyan-400 bg-cyan-400/20 text-cyan-200"
                          : "border border-white/25 text-slate-300"
                      }`}
                    >
                      {u.role} (toggle)
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {settings && (
              <div className="chrome-panel space-y-4 rounded-3xl p-6">
                <h2 className="font-display text-2xl uppercase">Engine &amp; Access Settings</h2>
                <label className="flex items-center justify-between rounded-2xl border border-white/10 p-4">
                  <span>Guest Sets Allowed Before Sign-In</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={settings.free_sets_limit}
                    onChange={(e) =>
                      void toggleSetting("free_sets_limit", Number(e.target.value) || 3)
                    }
                    className="w-20 rounded-lg border border-white/20 bg-black/50 px-3 py-1 text-right font-mono"
                  />
                </label>

                <label className="flex items-center justify-between rounded-2xl border border-white/10 p-4">
                  <span>Crossfade Duration (ms)</span>
                  <input
                    type="number"
                    step={250}
                    min={500}
                    max={5000}
                    value={settings.crossfade_ms}
                    onChange={(e) =>
                      void toggleSetting("crossfade_ms", Number(e.target.value) || 1500)
                    }
                    className="w-24 rounded-lg border border-white/20 bg-black/50 px-3 py-1 text-right font-mono"
                  />
                </label>

                {(
                  [
                    ["instant_learn_enabled", "Instant-Learn Seek Telemetry"],
                    ["ai_mode_enabled", "AI Party Generation Mode"],
                    ["guest_mode_enabled", "Unlimited Guest Mode"],
                  ] as const
                ).map(([k, label]) => (
                  <label
                    key={k}
                    className="flex items-center justify-between rounded-2xl border border-white/10 p-4"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[k])}
                      onChange={(e) => void toggleSetting(k, e.target.checked)}
                      className="h-5 w-5 accent-cyan-400"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add/Edit Song Modal */}
      {editingSong && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
          onClick={() => setEditingSong(null)}
        >
          <form
            onSubmit={saveSong}
            onClick={(e) => e.stopPropagation()}
            className="chrome-panel lc-scroll max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-3xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-3xl uppercase">
                {editingSong.song_id ? "Edit Song" : "Add Song to Catalog"}
              </h2>
              <button
                type="button"
                onClick={() => setEditingSong(null)}
                className="rounded-full border border-white/25 px-3 py-1 text-white/70"
              >
                ✕
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <input
                required
                value={editingSong.title ?? ""}
                onChange={(e) => setEditingSong({ ...editingSong, title: e.target.value })}
                placeholder="Song Title"
                className="rounded-xl border border-white/20 bg-black/50 px-4 py-2.5 text-white"
              />
              <input
                required
                value={editingSong.artist ?? ""}
                onChange={(e) => setEditingSong({ ...editingSong, artist: e.target.value })}
                placeholder="Artist(s)"
                className="rounded-xl border border-white/20 bg-black/50 px-4 py-2.5 text-white"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void runLiveMusicLookup()}
                disabled={autoSearching}
                className="rounded-xl border border-cyan-400/60 bg-cyan-400/15 px-4 py-2 font-mono text-xs uppercase text-cyan-200"
              >
                {autoSearching ? "SEARCHING…" : "🔍 Auto-Find YouTube ID & iTunes Metadata"}
              </button>
            </div>

            {autoMatches.length > 0 && (
              <div className="space-y-1.5 rounded-2xl border border-white/15 bg-black/40 p-3">
                <p className="font-mono text-xs text-slate-400">Select match to populate fields:</p>
                {autoMatches.slice(0, 4).map((m) => (
                  <button
                    type="button"
                    key={m.song_id}
                    onClick={() =>
                      setEditingSong({
                        ...editingSong,
                        title: m.title,
                        artist: m.artist,
                        youtube_ids: m.youtube_ids,
                        duration_sec: m.duration_sec,
                        entry_sec: m.entry_sec,
                        exit_sec: m.exit_sec,
                        artwork_url: m.artwork_url,
                        preview_url: m.preview_url,
                      })
                    }
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm hover:bg-white/10"
                  >
                    <span>
                      {m.title} — <span className="text-slate-400">{m.artist}</span>
                    </span>
                    <span className="font-mono text-xs text-cyan-300">{m.youtube_ids[0]}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-3">
              <label className="text-xs text-slate-400">
                YouTube Video ID
                <input
                  required
                  value={editingSong.youtube_ids?.[0] ?? ""}
                  onChange={(e) =>
                    setEditingSong({
                      ...editingSong,
                      youtube_ids: e.target.value.split(",").map((x) => x.trim()).filter(Boolean),
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 font-mono text-sm text-white"
                />
              </label>
              <label className="text-xs text-slate-400">
                Language
                <select
                  value={editingSong.language ?? "hindi"}
                  onChange={(e) => setEditingSong({ ...editingSong, language: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/60 px-3 py-2 text-sm text-white"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-400">
                Subtype / Mood
                <input
                  value={editingSong.subtype ?? "dance"}
                  onChange={(e) => setEditingSong({ ...editingSong, subtype: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-4">
              <label className="text-xs text-slate-400">
                Duration (s)
                <input
                  type="number"
                  value={editingSong.duration_sec ?? 210}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, duration_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 font-mono text-sm text-white"
                />
              </label>
              <label className="text-xs text-slate-400">
                Hook IN (s)
                <input
                  type="number"
                  value={editingSong.entry_sec ?? 30}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, entry_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 font-mono text-sm text-white"
                />
              </label>
              <label className="text-xs text-slate-400">
                Hook OUT (s)
                <input
                  type="number"
                  value={editingSong.exit_sec ?? 95}
                  disabled={Boolean(editingSong.play_full)}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, exit_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 font-mono text-sm text-white disabled:opacity-40"
                />
              </label>
              <label className="text-xs text-slate-400">
                Energy (1–10)
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={editingSong.energy ?? 7}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, energy: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-xl border border-white/20 bg-black/50 px-3 py-2 font-mono text-sm text-white"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editingSong.play_full)}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, play_full: e.target.checked })
                  }
                />
                Play full song
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editingSong.unsure)}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, unsure: e.target.checked })
                  }
                />
                Flag as &ldquo;Unsure&rdquo; (send to /tune)
              </label>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingSong(null)}
                className="rounded-xl border border-white/25 px-5 py-2.5 text-white/75"
              >
                Cancel
              </button>
              <button type="submit" className="chrome-cta-primary rounded-xl px-7 py-2.5 font-display text-2xl">
                SAVE TRACK
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function KpiCard({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="chrome-panel rounded-3xl p-5">
      <p className="font-mono text-xs uppercase tracking-widest text-slate-400">{label}</p>
      <p className="mercury-title mt-2 font-display text-5xl leading-none tabular-nums">{value}</p>
      <p className="mt-2 text-xs text-cyan-300/80">{hint}</p>
    </div>
  );
}
