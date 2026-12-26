"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { AdminDiscoverPanel } from "@/components/admin/AdminDiscoverPanel";
import { AdminDuplicatesPanel } from "@/components/admin/AdminDuplicatesPanel";
import { AdminTrendingPanel } from "@/components/admin/AdminTrendingPanel";
import type { AdminStatsSummary, TuneConsensusItem } from "@/lib/db/repository";
import { fmtTime, LANGUAGES } from "@/lib/domain/catalog-meta";
import { MOOD_SELECTOR_OPTIONS } from "@/lib/music/audio-profile";
import type {
  ActiveSessionRecord,
  AdminAuditRecord,
  AiPartySessionRecord,
  AppSettings,
  CategoryRecord,
  NavItemRecord,
  PartyModeKind,
  PartyModeOption,
  PartyModeRecord,
  PlaybackEventRecord,
  SmartPlaylist,
  SongCue,
  SongRequestRecord,
  TimeVibe,
  UserProfile,
} from "@/lib/domain/types";
import type { LiveMusicSearchResult } from "@/lib/music/search-provider";

type AdminTab =
  | "overview"
  | "discover"
  | "trending"
  | "duplicates"
  | "analytics"
  | "topcard"
  | "catalogue"
  | "reports"
  | "nav"
  | "modes"
  | "categories"
  | "songs"
  | "tuning"
  | "requests"
  | "searches"
  | "likes"
  | "playlists"
  | "users";

interface AdminAnalyticsPayload {
  summary: {
    totalPlays: number;
    totalCompletions: number;
    totalSkips: number;
    totalLikes: number;
    completionRate: number;
    skipRate: number;
  };
  mostPlayed: {
    song_id: string;
    title: string;
    artist: string;
    plays: number;
    completions: number;
    skips: number;
    likes: number;
    skipRate: number;
    completionRate: number;
  }[];
  mostLiked: {
    song_id: string;
    title: string;
    artist: string;
    likes: number;
    plays: number;
  }[];
  mostSkipped: {
    song_id: string;
    title: string;
    artist: string;
    skips: number;
    plays: number;
    skipRate: number;
  }[];
  artists: {
    artist: string;
    plays: number;
    completions: number;
    skips: number;
    likes: number;
    skipRate: number;
    completionRate: number;
  }[];
  daily: { label: string; plays: number; skips: number; completions: number }[];
  weekly: { label: string; plays: number; skips: number; completions: number }[];
}

interface AdminUserSearchItem {
  song_id: string;
  title: string;
  artist: string;
  youtube_id: string;
  artwork_url?: string | null;
  platform_label?: string | null;
  query?: string | null;
  session_id?: string | null;
  count: number;
  last_queued_at: string;
}

function relativeTime(iso?: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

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

  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [partyModes, setPartyModes] = useState<PartyModeRecord[]>([]);
  const [ctxModesCfg, setCtxModesCfg] = useState<{ riders: boolean; room: boolean; party: boolean }>({
    riders: true,
    room: true,
    party: true,
  });
  const [ctxModesBusy, setCtxModesBusy] = useState<"riders" | "room" | "party" | null>(null);
  const [navItems, setNavItems] = useState<NavItemRecord[]>([]);
  const [navEditingId, setNavEditingId] = useState<string | null>(null);
  const [navLabel, setNavLabel] = useState("");
  const [navHref, setNavHref] = useState("");
  const [navIcon, setNavIcon] = useState("");
  const [navKind, setNavKind] = useState<"discover" | "link">("link");
  const [navActive, setNavActive] = useState(true);
  const [syncState, setSyncState] = useState<{
    last_synced_at: string | null;
    sources: string[];
    fetched_count: number;
    imported_count: number;
    updated_count: number;
    skipped_short: number;
    skipped_unofficial: number;
    spotify_configured: boolean;
  } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [dailyArtistsData, setDailyArtistsData] = useState<{
    date: string;
    artists: { id: string; name: string; role: "male" | "female" | "band" }[];
    admin_override?: Partial<Record<"male" | "female" | "band", string | null>>;
    roster: { id: string; name: string; role: "male" | "female" | "band"; track_count: number }[];
  } | null>(null);
  const [artistBusy, setArtistBusy] = useState(false);
  const [adminLikes, setAdminLikes] = useState<{
    summary: { totalLikes: number; usersWithLikes: number; uniqueSongsLiked: number };
    users: {
      user_id: string;
      email: string;
      name: string | null;
      liked_count: number;
      updated_at: string;
      songs: { song_id: string; title: string; artist: string }[];
    }[];
    topSongs: {
      song_id: string;
      title: string;
      artist: string;
      likes_count: number;
      liked_by: string[];
    }[];
  } | null>(null);
  const [expandedLikeUser, setExpandedLikeUser] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalyticsPayload | null>(null);
  const [analyticsBusy, setAnalyticsBusy] = useState(false);
  const [catData, setCatData] = useState<{
    spotifyConfigured: boolean;
    analytics: {
      totalActiveSongs: number;
      spotifyEnrichedCount: number;
      isrcVerifiedCount: number;
      pendingApprovalCount: number;
      duplicateGroupsCount: number;
      sourceBreakdown: Record<string, number>;
      moodBreakdown: Record<string, number>;
    };
    sources: {
      id: string;
      label: string;
      queryHint: string;
      languages: string[];
      enabled: boolean;
      priority: number;
      kind: "label" | "artist" | "platform";
    }[];
    pendingApproval: {
      song_id: string;
      title: string;
      artist: string;
      language: string;
      subtype: string;
      artwork_url?: string | null;
      duration_sec: number;
      official_channel?: string | null;
      youtube_views?: number | null;
      isrc?: string | null;
      metadata_source: string;
      moods: string[];
    }[];
    duplicates: {
      reason: "isrc" | "youtube_id" | "metadata";
      key: string;
      keepSong: { song_id: string; title: string; artist: string; isrc?: string | null; fame: number };
      duplicates: { song_id: string; title: string; artist: string; isrc?: string | null; fame: number }[];
    }[];
    history: {
      id: string;
      ran_at: string;
      mode: string;
      sources_used: string[];
      spotify_configured: boolean;
      fetched: number;
      imported: number;
      enriched: number;
      skipped_short: number;
      skipped_unofficial: number;
      duplicates_found: number;
    }[];
    availableMoods: string[];
  } | null>(null);
  const [catBusy, setCatBusy] = useState(false);
  const [catImportMax, setCatImportMax] = useState(8);
  const [catMinViews, setCatMinViews] = useState(500000);
  const [catRequireApproval, setCatRequireApproval] = useState(true);
  const [newSrcLabel, setNewSrcLabel] = useState("");
  const [newSrcQuery, setNewSrcQuery] = useState("");
  const [newSrcLang, setNewSrcLang] = useState("hindi");
  const [moodEditSongId, setMoodEditSongId] = useState("");
  const [moodEditLang, setMoodEditLang] = useState("hindi");
  const [moodEditSubtype, setMoodEditSubtype] = useState("pop");
  const [moodEditTags, setMoodEditTags] = useState<string[]>([]);
  const [bugReports, setBugReports] = useState<
    {
      id: string;
      category: string;
      message: string;
      page_url: string | null;
      user_email: string | null;
      user_agent: string | null;
      status: "open" | "resolved";
      created_at: string;
    }[]
  >([]);
  const [topCardCfg, setTopCardCfg] = useState<{
    enabled: boolean;
    title: string;
    limit: number;
    useCustomValues: boolean;
    customEntries: { song_id: string; rank: number; plays: number; likes: number }[];
  }>({
    enabled: true,
    title: "Most Played Songs",
    limit: 5,
    useCustomValues: false,
    customEntries: [],
  });
  const [topCardBusy, setTopCardBusy] = useState(false);
  const [tcSongId, setTcSongId] = useState("");
  const [tcRank, setTcRank] = useState(1);
  const [tcPlays, setTcPlays] = useState(100);
  const [tcLikes, setTcLikes] = useState(25);
  const [mixUrl, setMixUrl] = useState("");
  const [mixContext, setMixContext] = useState<"riders" | "room" | "party">("riders");
  const [mixCreatePl, setMixCreatePl] = useState(true);
  const [mixBusy, setMixBusy] = useState(false);
  const [mixResult, setMixResult] = useState<{
    preview: boolean;
    video: { ytId: string; title: string; channel: string; lengthSec: number };
    context: string;
    usedLlm: boolean;
    summary: string;
    extracted?: { title: string; artist?: string; timestamp?: string }[];
    imported?: { song_id: string; title: string; artist: string; channel: string; status: string }[];
    skipped?: { title: string; reason: string }[];
    createdPlaylist?: { slug: string; title: string } | null;
  } | null>(null);
  const [songs, setSongs] = useState<SongCue[]>([]);
  const [allSongs, setAllSongs] = useState<SongCue[]>([]);
  const [songQuery, setSongQuery] = useState("");
  const [songLangFilter, setSongLangFilter] = useState("");
  const [songTagFilter, setSongTagFilter] = useState("");
  const [songStatusFilter, setSongStatusFilter] = useState<"all" | "active" | "hidden" | "unsure">("all");
  const [songVisibleLimit, setSongVisibleLimit] = useState(100);
  const [songUnsureOnly, setSongUnsureOnly] = useState(false);

  const [consensus, setConsensus] = useState<TuneConsensusItem[]>([]);
  const [unsureSongs, setUnsureSongs] = useState<SongCue[]>([]);
  const [requests, setRequests] = useState<SongRequestRecord[]>([]);
  const [userSearches, setUserSearches] = useState<AdminUserSearchItem[]>([]);
  const [playlists, setPlaylists] = useState<SmartPlaylist[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [dupCount, setDupCount] = useState<number>(0);
  const [activeSessions, setActiveSessions] = useState<ActiveSessionRecord[]>([]);
  const [userMetrics, setUserMetrics] = useState({
    onlineUsersCount: 0,
    onlineSessionsCount: 0,
    totalActiveUsers: 0,
  });

  // Party Modes Form State (AI Architect, Christmas, Shaadi, Custom)
  const [modeEditingId, setModeEditingId] = useState<string | null>(null);
  const [modeId, setModeId] = useState("");
  const [modeLabel, setModeLabel] = useState("");
  const [modeKind, setModeKind] = useState<PartyModeKind>("preset");
  const [modeDesc, setModeDesc] = useState("");
  const [modeAccent, setModeAccent] = useState("#c4b5fd");
  const [modeHref, setModeHref] = useState("");
  const [modeAiPresetsText, setModeAiPresetsText] = useState("");
  const [modeOptions, setModeOptions] = useState<PartyModeOption[]>([]);
  const [modeSortOrder, setModeSortOrder] = useState(50);
  // Inline sub-option builder inside Mode form
  const [optLabel, setOptLabel] = useState("");
  const [optHint, setOptHint] = useState("");
  const [optTime, setOptTime] = useState<TimeVibe>("peak");
  const [optLangs, setOptLangs] = useState("hindi, punjabi");
  const [optAccent, setOptAccent] = useState("#c4b5fd");

  // Category Form State
  const [catEditingId, setCatEditingId] = useState<string | null>(null);
  const [catLabel, setCatLabel] = useState("");
  const [catId, setCatId] = useState("");
  const [catDesc, setCatDesc] = useState("");
  const [catAccent, setCatAccent] = useState("#c4b5fd");
  const [catSubtypesText, setCatSubtypesText] = useState("party, dance, chill");
  const [catIsNew, setCatIsNew] = useState(false);

  // Song Add/Edit modal
  const [editingSong, setEditingSong] = useState<Partial<SongCue> | null>(null);
  const [autoQuery, setAutoQuery] = useState("");
  const [autoSearching, setAutoSearching] = useState(false);
  const [autoMatches, setAutoMatches] = useState<LiveMusicSearchResult[]>([]);
  const [autoSearchMsg, setAutoSearchMsg] = useState<string | null>(null);
  const [auditionTrack, setAuditionTrack] = useState<{ ytId: string; title: string; artist: string } | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [playingMatchId, setPlayingMatchId] = useState<string | null>(null);
  const [customCatOpen, setCustomCatOpen] = useState(false);
  const [customCatName, setCustomCatName] = useState("");
  const [targetPlaylistId, setTargetPlaylistId] = useState("");

  // Playlist Add/Edit & Song Manager
  const [editingPlId, setEditingPlId] = useState<string | null>(null);
  const [newPlTitle, setNewPlTitle] = useState("");
  const [newPlSub, setNewPlSub] = useState("");
  const [newPlDesc, setNewPlDesc] = useState("");
  const [newPlMode, setNewPlMode] = useState<"smart" | "curated" | "ai">("curated");
  const [newPlAccent, setNewPlAccent] = useState("#c4b5fd");
  const [newPlLangs, setNewPlLangs] = useState<string[]>(["hindi", "punjabi"]);
  const [newPlEnergyMin, setNewPlEnergyMin] = useState(6);
  const [newPlIsNew, setNewPlIsNew] = useState(false);
  const [newPlIsFeatured, setNewPlIsFeatured] = useState(true);
  const [managingPlaylist, setManagingPlaylist] = useState<SmartPlaylist | null>(null);
  const [plSongSearch, setPlSongSearch] = useState("");
  const [aiPlFocus, setAiPlFocus] = useState("");
  const [aiPlAvoidDups, setAiPlAvoidDups] = useState(true);
  const [aiPlBusy, setAiPlBusy] = useState(false);
  const [aiPlReport, setAiPlReport] = useState<{
    draft: SmartPlaylist;
    analysis: {
      used_llm: boolean;
      summary: string;
      events_analyzed: number;
      top_languages: string[];
      avg_energy: number;
      top_vybe_songs: { song_id: string; title: string; artist: string; plays: number }[];
      chart_hits: { title: string; artist: string; source: string }[];
      external_trending: LiveMusicSearchResult[];
    };
  } | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const categoryOptions = categories.length
    ? categories
    : LANGUAGES.map((l, i) => ({
        id: l.id,
        label: l.label,
        description: "",
        accent: "#c4b5fd",
        subtypes: l.subtypes,
        is_active: true,
        sort_order: i * 10,
        created_at: "",
        updated_at: "",
        song_count: stats?.songsByLanguage[l.id] ?? 0,
      }));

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
      activeSessions?: ActiveSessionRecord[];
    };
    setAdminUser(data.admin);
    setStats(data.stats);
    setRecentEvents(data.recentEvents);
    setAiSessions(data.aiSessions);
    setAudits(data.audits);
    setSettings(data.settings);
    if (data.activeSessions) setActiveSessions(data.activeSessions);
    setAuthState("ready");
    return true;
  }, []);

  const loadCategories = useCallback(async () => {
    const res = await fetch("/api/admin/categories", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { categories: CategoryRecord[] };
      setCategories(data.categories ?? []);
    }
  }, []);

  const loadPartyModes = useCallback(async () => {
    const [res, ctxRes] = await Promise.all([
      fetch("/api/admin/modes", { cache: "no-store" }),
      fetch("/api/admin/context-modes", { cache: "no-store" }),
    ]);
    if (res.ok) {
      const data = (await res.json()) as { modes: PartyModeRecord[] };
      setPartyModes(data.modes ?? []);
    }
    if (ctxRes.ok) {
      const ctxData = (await ctxRes.json()) as { config?: { riders: boolean; room: boolean; party: boolean } };
      if (ctxData.config) setCtxModesCfg(ctxData.config);
    }
  }, []);

  const toggleCtxMode = async (key: "riders" | "room" | "party") => {
    setCtxModesBusy(key);
    try {
      const next = { ...ctxModesCfg, [key]: !ctxModesCfg[key] };
      const res = await fetch("/api/admin/context-modes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [key]: next[key] }),
      });
      if (res.ok) {
        const data = (await res.json()) as { config?: { riders: boolean; room: boolean; party: boolean } };
        if (data.config) setCtxModesCfg(data.config);
        notify(`${key[0].toUpperCase() + key.slice(1)} mode turned ${next[key] ? "ON" : "OFF"}`);
      } else {
        notify(`Failed to toggle ${key} mode`);
      }
    } finally {
      setCtxModesBusy(null);
    }
  };

  const loadNavItems = useCallback(async () => {
    const res = await fetch("/api/admin/nav", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { items?: NavItemRecord[] };
      setNavItems(data.items ?? []);
    }
  }, []);

  const loadSyncState = useCallback(async () => {
    const res = await fetch("/api/admin/discover/sync", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { state?: typeof syncState };
      if (data.state) setSyncState(data.state);
    }
  }, []);

  const loadDailyArtists = useCallback(async () => {
    const res = await fetch("/api/admin/playlists/artists", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        state?: {
          date: string;
          artists: { id: string; name: string; role: "male" | "female" | "band" }[];
          admin_override?: Partial<Record<"male" | "female" | "band", string | null>>;
        };
        roster?: { id: string; name: string; role: "male" | "female" | "band"; track_count: number }[];
      };
      if (data.state) {
        setDailyArtistsData({
          date: data.state.date,
          artists: data.state.artists ?? [],
          admin_override: data.state.admin_override,
          roster: data.roster ?? [],
        });
      }
    }
  }, []);

  const rotateDailyArtists = async () => {
    setArtistBusy(true);
    try {
      const res = await fetch("/api/admin/playlists/artists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ forceRotate: true }),
      });
      if (res.ok) {
        notify("Rotated daily featured artists for all users!");
        await loadDailyArtists();
      }
    } finally {
      setArtistBusy(false);
    }
  };

  const overrideDailyArtist = async (role: "male" | "female" | "band", artistId: string | null) => {
    setArtistBusy(true);
    try {
      const nextOv = { ...(dailyArtistsData?.admin_override ?? {}), [role]: artistId };
      const res = await fetch("/api/admin/playlists/artists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminOverride: nextOv }),
      });
      if (res.ok) {
        notify(artistId ? `Pinned ${role} spotlight artist` : `Reset ${role} spotlight to auto`);
        await loadDailyArtists();
      }
    } finally {
      setArtistBusy(false);
    }
  };

  const triggerTrendingSync = async () => {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      const res = await fetch("/api/admin/discover/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ maxNewImports: 14 }),
      });
      const data = (await res.json()) as {
        state?: typeof syncState;
        error?: string;
      };
      if (!res.ok) {
        notify(data.error || "Trending sync failed");
      } else if (data.state) {
        setSyncState(data.state);
        notify(
          `Synced ${data.state.imported_count} new & updated ${data.state.updated_count} trending tracks`,
        );
        void Promise.all([loadOverview(), loadSongs(), loadAllSongs()]);
      }
    } catch {
      notify("Couldn't reach trending sync service");
    } finally {
      setSyncBusy(false);
    }
  };

  const resetNavForm = () => {
    setNavEditingId(null);
    setNavLabel("");
    setNavHref("");
    setNavIcon("");
    setNavKind("link");
    setNavActive(true);
  };

  const saveNavItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!navLabel.trim()) return;
    const res = await fetch("/api/admin/nav", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...(navEditingId ? { id: navEditingId } : {}),
        label: navLabel.trim(),
        href: navKind === "discover" ? "#discover" : navHref.trim() || "/",
        icon: navIcon.trim(),
        kind: navKind,
        is_active: navActive,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; items?: NavItemRecord[]; error?: string };
    if (!res.ok) {
      notify(data.error || "Failed to save nav item");
      return;
    }
    if (data.items) setNavItems(data.items);
    notify(navEditingId ? `Updated "${navLabel.trim()}"` : `Created "${navLabel.trim()}"`);
    resetNavForm();
  };

  const toggleNavActive = async (item: NavItemRecord) => {
    const res = await fetch("/api/admin/nav", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: item.id, is_active: !item.is_active }),
    });
    const data = (await res.json()) as { items?: NavItemRecord[] };
    if (res.ok && data.items) {
      setNavItems(data.items);
      notify(`${item.label} ${item.is_active ? "hidden" : "visible"} on site`);
    }
  };

  const moveNavItem = async (item: NavItemRecord, dir: "up" | "down") => {
    const res = await fetch("/api/admin/nav", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: item.id, move: dir }),
    });
    const data = (await res.json()) as { items?: NavItemRecord[] };
    if (res.ok && data.items) setNavItems(data.items);
  };

  const deleteNavItem = async (item: NavItemRecord) => {
    const res = await fetch(`/api/admin/nav?id=${encodeURIComponent(item.id)}`, {
      method: "DELETE",
    });
    const data = (await res.json()) as { items?: NavItemRecord[] };
    if (res.ok && data.items) {
      setNavItems(data.items);
      notify(`Deleted "${item.label}"`);
      if (navEditingId === item.id) resetNavForm();
    }
  };

  const restoreDefaultNav = async () => {
    const res = await fetch("/api/admin/nav", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ restoreDefaults: true }),
    });
    const data = (await res.json()) as { items?: NavItemRecord[] };
    if (res.ok && data.items) {
      setNavItems(data.items);
      notify("Restored default navbar items");
    }
  };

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

  const loadAllSongs = useCallback(async () => {
    const res = await fetch("/api/admin/songs", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { songs: SongCue[] };
      setAllSongs(data.songs);
    }
  }, []);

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
      const data = (await res.json()) as {
        users: UserProfile[];
        activeSessions: ActiveSessionRecord[];
        onlineUsersCount: number;
        onlineSessionsCount: number;
        totalActiveUsers: number;
      };
      setUsers(data.users ?? []);
      setActiveSessions(data.activeSessions ?? []);
      setUserMetrics({
        onlineUsersCount: data.onlineUsersCount ?? 0,
        onlineSessionsCount: data.onlineSessionsCount ?? 0,
        totalActiveUsers: data.totalActiveUsers ?? 0,
      });
    }
  }, []);

  const loadUserSearches = useCallback(async () => {
    const res = await fetch("/api/admin/user-searches", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { searches?: AdminUserSearchItem[] };
      setUserSearches(data.searches ?? []);
    }
  }, []);

  const loadAdminLikes = useCallback(async () => {
    const res = await fetch("/api/admin/likes", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as typeof adminLikes;
      if (data) setAdminLikes(data);
    }
  }, []);

  const loadAnalytics = useCallback(async () => {
    setAnalyticsBusy(true);
    try {
      const res = await fetch("/api/admin/analytics", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as AdminAnalyticsPayload;
        setAnalytics(data);
      }
    } finally {
      setAnalyticsBusy(false);
    }
  }, []);

  const loadCatalogue = useCallback(async () => {
    const res = await fetch("/api/admin/catalogue", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCatData(data);
    }
  }, []);

  const loadBugReports = useCallback(async () => {
    const res = await fetch("/api/admin/reports", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { reports?: typeof bugReports };
      setBugReports(data.reports ?? []);
    }
  }, []);

  const loadTopCardCfg = useCallback(async () => {
    const res = await fetch("/api/admin/most-played-card", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { config?: typeof topCardCfg };
      if (data.config) setTopCardCfg(data.config);
    }
  }, []);

  const saveTopCardCfg = async (nextCfg: typeof topCardCfg, msg = "Saved Most Played card settings!") => {
    setTopCardBusy(true);
    try {
      const res = await fetch("/api/admin/most-played-card", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(nextCfg),
      });
      if (res.ok) {
        const data = (await res.json()) as { config?: typeof topCardCfg };
        if (data.config) setTopCardCfg(data.config);
        notify(msg);
      } else {
        notify("Failed to save Top Card settings");
      }
    } finally {
      setTopCardBusy(false);
    }
  };

  const callCatalogueAction = async (payload: Record<string, unknown>, okMsg: string) => {
    setCatBusy(true);
    try {
      const res = await fetch("/api/admin/catalogue", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string; run?: { imported?: number; enriched?: number; duplicates_found?: number } };
      if (!res.ok) {
        notify(json.error || "Catalogue action failed");
      } else {
        notify(okMsg);
        await Promise.all([loadCatalogue(), loadSongs(), loadAllSongs(), loadOverview()]);
      }
    } finally {
      setCatBusy(false);
    }
  };

  const runMixAnalyzer = async (importTracks: boolean) => {
    if (!mixUrl.trim() || mixBusy) return;
    setMixBusy(true);
    try {
      const res = await fetch("/api/admin/playlists/analyze-mix", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: mixUrl.trim(),
          context: mixContext,
          importTracks,
          createPlaylist: mixCreatePl,
          maxTracks: 18,
        }),
      });
      const data = (await res.json()) as typeof mixResult & { error?: string };
      if (!res.ok) {
        notify(data?.error || "Failed to analyze YouTube mix");
      } else {
        setMixResult(data);
        if (importTracks) {
          notify(
            `Imported ${data?.imported?.length ?? 0} verified official songs for ${mixContext}!`,
          );
          void Promise.all([loadOverview(), loadSongs(), loadAllSongs(), loadPlaylists()]);
        } else {
          notify(`Extracted ${data?.extracted?.length ?? 0} tracks from mix`);
        }
      }
    } catch {
      notify("Couldn't analyze YouTube mix right now");
    } finally {
      setMixBusy(false);
    }
  };

  useEffect(() => {
    void loadOverview().then((ok) => {
      if (ok) {
        void Promise.all([
          loadNavItems(),
          loadSyncState(),
          loadDailyArtists(),
          loadPartyModes(),
          loadCategories(),
          loadSongs(),
          loadAllSongs(),
          loadTuning(),
          loadRequests(),
          loadUserSearches(),
          loadAdminLikes(),
          loadAnalytics(),
          loadCatalogue(),
          loadBugReports(),
          loadTopCardCfg(),
          loadPlaylists(),
          loadUsers(),
        ]);
      }
    });
  }, [loadOverview, loadNavItems, loadSyncState, loadDailyArtists, loadPartyModes, loadCategories, loadSongs, loadAllSongs, loadTuning, loadRequests, loadUserSearches, loadAdminLikes, loadAnalytics, loadCatalogue, loadBugReports, loadTopCardCfg, loadPlaylists, loadUsers]);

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
      await Promise.all([
        loadPartyModes(),
        loadCategories(),
        loadSongs(),
        loadAllSongs(),
        loadTuning(),
        loadRequests(),
        loadPlaylists(),
        loadAnalytics(),
        loadCatalogue(),
        loadBugReports(),
        loadTopCardCfg(),
        loadAdminLikes(),
        loadUsers(),
      ]);
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoginBusy(false);
    }
  };

  // Party Modes CRUD
  const resetModeForm = () => {
    setModeEditingId(null);
    setModeId("");
    setModeLabel("");
    setModeKind("preset");
    setModeDesc("");
    setModeAccent("#c4b5fd");
    setModeHref("");
    setModeAiPresetsText("");
    setModeOptions([]);
    setModeSortOrder((partyModes.length + 1) * 10);
    setOptLabel("");
    setOptHint("");
    setOptTime("peak");
    setOptLangs("hindi, punjabi");
    setOptAccent("#c4b5fd");
  };

  const addModeOption = () => {
    if (!optLabel.trim()) return;
    const slug = optLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || `opt-${modeOptions.length + 1}`;
    const languages = optLangs
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    setModeOptions((prev) => [
      ...prev.filter((o) => o.id !== slug),
      {
        id: slug,
        label: optLabel.trim(),
        hint: optHint.trim() || "Curated hooks queued for the room.",
        time: optTime,
        languages: languages.length ? languages : ["hindi", "punjabi"],
        accent: optAccent,
      },
    ]);
    setOptLabel("");
    setOptHint("");
  };

  const savePartyMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modeLabel.trim()) return;
    const aiPresets = modeAiPresetsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const res = await fetch("/api/admin/modes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: (modeEditingId || modeId || modeLabel).trim(),
        label: modeLabel.trim(),
        kind: modeKind,
        description: modeDesc.trim(),
        accent: modeAccent,
        href: modeKind === "link" ? modeHref.trim() || "/playlists" : modeKind === "ai" ? "/ai" : null,
        ai_presets: modeKind === "ai" ? aiPresets : [],
        options: modeKind === "preset" || modeKind === "occasion" ? modeOptions : [],
        sort_order: Number(modeSortOrder) || 50,
        is_active: true,
      }),
    });
    if (res.ok) {
      notify(modeEditingId ? `Updated mode "${modeLabel.trim()}"` : `Created mode "${modeLabel.trim()}"`);
      resetModeForm();
      await loadPartyModes();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(`Error: ${err.error ?? "Could not save party mode"}`);
    }
  };

  const togglePartyModeActive = async (m: PartyModeRecord) => {
    const res = await fetch("/api/admin/modes", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: m.id, is_active: !m.is_active }),
    });
    if (res.ok) {
      notify(`${m.label} is now ${!m.is_active ? "visible" : "hidden"}`);
      await loadPartyModes();
    }
  };

  const movePartyMode = async (m: PartyModeRecord, direction: "up" | "down") => {
    const res = await fetch("/api/admin/modes", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: m.id, move: direction }),
    });
    if (res.ok) {
      const data = (await res.json()) as { modes?: PartyModeRecord[] };
      if (data.modes) setPartyModes(data.modes);
      else await loadPartyModes();
      notify(`Moved "${m.label}" ${direction}`);
    }
  };

  const deletePartyMode = async (m: PartyModeRecord) => {
    const res = await fetch(`/api/admin/modes?id=${encodeURIComponent(m.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      notify(`Deleted mode "${m.label}"`);
      if (modeEditingId === m.id) resetModeForm();
      await loadPartyModes();
    }
  };

  // Categories CRUD
  const resetCategoryForm = () => {
    setCatEditingId(null);
    setCatLabel("");
    setCatId("");
    setCatDesc("");
    setCatAccent("#c4b5fd");
    setCatSubtypesText("party, dance, chill");
    setCatIsNew(false);
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catLabel.trim()) return;
    const subtypes = catSubtypesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label) => ({
        id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "party",
        label,
      }));
    if (!subtypes.length) {
      notify("Add at least one subtype (comma-separated).");
      return;
    }

    const res = await fetch("/api/admin/categories", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: (catEditingId || catId || catLabel).trim(),
        label: catLabel.trim(),
        description: catDesc.trim(),
        accent: catAccent,
        subtypes,
        is_active: true,
        is_new: catIsNew,
      }),
    });
    if (res.ok) {
      notify(catEditingId ? `Updated category "${catLabel.trim()}"` : `Created category "${catLabel.trim()}"`);
      resetCategoryForm();
      await Promise.all([loadCategories(), loadOverview()]);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(`Error: ${err.error ?? "Could not save category"}`);
    }
  };

  const moveCategory = async (cat: CategoryRecord, direction: "up" | "down") => {
    const res = await fetch("/api/admin/categories", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: cat.id, move: direction }),
    });
    if (res.ok) {
      const data = (await res.json()) as { categories?: CategoryRecord[] };
      if (data.categories) setCategories(data.categories);
      else await loadCategories();
      notify(`Moved category "${cat.label}" ${direction}`);
    }
  };

  const toggleCategoryNew = async (cat: CategoryRecord) => {
    const next = !cat.is_new;
    const res = await fetch("/api/admin/categories", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: cat.id, is_new: next }),
    });
    if (res.ok) {
      notify(`${cat.label} ${next ? "marked as New" : "removed New badge"}`);
      await loadCategories();
    }
  };

  const toggleCategoryActive = async (cat: CategoryRecord) => {
    const res = await fetch("/api/admin/categories", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: cat.id, is_active: !cat.is_active }),
    });
    if (res.ok) {
      notify(`${cat.label} is now ${!cat.is_active ? "active" : "hidden"}`);
      await Promise.all([loadCategories(), loadOverview()]);
    }
  };

  const deleteCategory = async (cat: CategoryRecord) => {
    const res = await fetch(`/api/admin/categories?id=${encodeURIComponent(cat.id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      notify(`Removed category "${cat.label}"`);
      if (catEditingId === cat.id) resetCategoryForm();
      await Promise.all([loadCategories(), loadOverview()]);
    }
  };

  // Songs CRUD
  const runLiveMusicLookup = async (overrideQuery?: string) => {
    const q = (
      overrideQuery ??
      autoQuery.trim() ??
      `${editingSong?.title ?? ""} ${editingSong?.artist ?? ""}`.trim()
    ).trim();
    const effectiveQ = q || `${editingSong?.title ?? ""} ${editingSong?.artist ?? ""}`.trim();
    if (effectiveQ.length < 2) {
      setAutoSearchMsg("Enter a song name, artist, or paste a YouTube / Spotify / Apple / Deezer link.");
      return;
    }
    setAutoSearching(true);
    setAutoSearchMsg(null);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(effectiveQ)}&live=1`);
      const data = (await res.json()) as {
        combined?: LiveMusicSearchResult[];
        external?: LiveMusicSearchResult[];
      };
      const results = data.external?.length ? data.external : data.combined ?? [];
      setAutoMatches(results);
      if (!results.length) {
        setAutoSearchMsg("No matches found across YouTube, Spotify, Apple Music, or Deezer.");
      }
    } catch {
      setAutoSearchMsg("Search failed. Please try again.");
    } finally {
      setAutoSearching(false);
    }
  };

  const togglePreviewMatch = (m: LiveMusicSearchResult) => {
    if (playingMatchId === m.song_id) {
      setPlayingMatchId(null);
      setPreviewAudioUrl(null);
      setAuditionTrack(null);
      return;
    }
    const ytId = m.youtube_ids[0];
    const preferYt = Boolean(ytId && m.platform !== "itunes" && m.platform !== "deezer");
    if (preferYt && ytId) {
      setPreviewAudioUrl(null);
      setAuditionTrack({ ytId, title: m.title, artist: m.artist });
      setPlayingMatchId(m.song_id);
      return;
    }
    if (m.preview_url) {
      setAuditionTrack(null);
      setPreviewAudioUrl(m.preview_url);
      setPlayingMatchId(m.song_id);
      return;
    }
    if (ytId) {
      setPreviewAudioUrl(null);
      setAuditionTrack({ ytId, title: m.title, artist: m.artist });
      setPlayingMatchId(m.song_id);
    }
  };

  const closeSongModal = () => {
    setEditingSong(null);
    setAutoMatches([]);
    setAutoQuery("");
    setAutoSearchMsg(null);
    setPreviewAudioUrl(null);
    setAuditionTrack(null);
    setPlayingMatchId(null);
    setCustomCatOpen(false);
    setCustomCatName("");
    setTargetPlaylistId("");
  };

  const ensureCategoryAndSubtype = async (rawCategory: string, rawSubtype: string): Promise<{ language: string; subtype: string }> => {
    const cleanSubLabel = rawSubtype.trim() || "party";
    const cleanSubId =
      cleanSubLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "party";

    if (customCatOpen && customCatName.trim()) {
      const catLabelTrim = customCatName.trim();
      const res = await fetch("/api/admin/categories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: catLabelTrim,
          description: "Custom admin category",
          accent: "#c4b5fd",
          subtypes: [{ id: cleanSubId, label: cleanSubLabel }],
          is_active: true,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { category?: CategoryRecord };
        if (data.category) {
          return { language: data.category.id, subtype: cleanSubId };
        }
      }
    }

    const existingCat = categoryOptions.find((c) => c.id === rawCategory);
    if (existingCat && !existingCat.subtypes.some((s) => s.id === cleanSubId)) {
      await fetch("/api/admin/categories", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: existingCat.id,
          subtypes: [...existingCat.subtypes, { id: cleanSubId, label: cleanSubLabel }],
        }),
      });
    }
    return { language: rawCategory || "hindi", subtype: cleanSubId };
  };

  const persistSongPayload = async (songInput: Partial<SongCue>, closeOnSuccess: boolean) => {
    if (!songInput.title || !songInput.artist) return;
    const ytId = songInput.youtube_ids?.[0]?.trim();
    if (!ytId) {
      setAutoSearchMsg("This result has no YouTube Audio ID yet — click Use and paste a YouTube ID.");
      return;
    }

    const { language, subtype } = await ensureCategoryAndSubtype(
      songInput.language || "hindi",
      songInput.subtype || "dance",
    );

    const slug =
      songInput.song_id ||
      `${songInput.title}-${songInput.artist}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);

    const payload = {
      song_id: slug,
      title: songInput.title,
      artist: songInput.artist,
      youtube_ids: songInput.youtube_ids?.length ? songInput.youtube_ids : [ytId],
      preview_url: songInput.preview_url ?? null,
      artwork_url: songInput.artwork_url ?? null,
      duration_sec: Number(songInput.duration_sec) || 210,
      entry_sec: Number(songInput.entry_sec) || 0,
      exit_sec: songInput.play_full
        ? null
        : songInput.exit_sec !== undefined && songInput.exit_sec !== null
          ? Number(songInput.exit_sec)
          : 110,
      play_full: Boolean(songInput.play_full),
      era: songInput.era || "post2020",
      language,
      subtype,
      energy: Number(songInput.energy) || 7,
      tags: songInput.tags ?? [],
      style: songInput.style || "film",
      unsure: Boolean(songInput.unsure),
      fame: Number(songInput.fame) || 3,
      is_active: songInput.is_active !== false,
    };

    const res = await fetch("/api/admin/songs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const savedData = (await res.json().catch(() => ({}))) as { song?: SongCue };
      const savedId = savedData.song?.song_id ?? payload.song_id;
      let plNote = "";
      if (targetPlaylistId) {
        const plRes = await fetch("/api/admin/playlists", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: targetPlaylistId, add_song_id: savedId }),
        });
        if (plRes.ok) {
          const plTitle = playlists.find((p) => p.id === targetPlaylistId)?.title ?? "playlist";
          plNote = ` & added to "${plTitle}"`;
        }
      }
      if (closeOnSuccess) {
        closeSongModal();
      }
      notify(`Saved "${payload.title}"${plNote}`);
      await Promise.all([loadSongs(), loadAllSongs(), loadCategories(), loadPlaylists(), loadOverview(), loadTuning()]);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(`Error: ${err.error ?? "Failed to save"}`);
    }
  };

  const saveSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSong) return;
    await persistSongPayload(editingSong, true);
  };

  const toggleSongActive = async (song: SongCue) => {
    const res = await fetch("/api/admin/songs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...song, is_active: song.is_active === false }),
    });
    if (res.ok) {
      notify(`${song.title} ${song.is_active === false ? "enabled" : "disabled"}`);
      await Promise.all([loadSongs(), loadAllSongs(), loadCategories(), loadOverview()]);
    }
  };

  const toggleSongNew = async (song: SongCue) => {
    const hasNew = Boolean(song.tags?.includes("new"));
    const nextTags = hasNew
      ? (song.tags ?? []).filter((t) => t !== "new")
      : [...(song.tags ?? []), "new"];
    const res = await fetch("/api/admin/songs", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ song_id: song.song_id, tags: nextTags }),
    });
    if (res.ok) {
      notify(`${song.title} ${!hasNew ? "marked as Newly Dropped" : "removed Newly Dropped badge"}`);
      await Promise.all([loadSongs(), loadAllSongs()]);
    } else {
      notify("Could not update song badge");
    }
  };

  const mutateSongTag = async (song: SongCue, action: "add" | "remove", rawTag: string) => {
    const tag = rawTag.trim().toLowerCase();
    if (!tag) return;
    const prevTags = song.tags ?? [];
    const nextLocal =
      action === "remove"
        ? prevTags.filter((t) => t.trim().toLowerCase() !== tag)
        : prevTags.some((t) => t.trim().toLowerCase() === tag)
          ? prevTags
          : [...prevTags, tag];
    if (action === "add" && tag.startsWith("mood:") && !nextLocal.includes("curator-tagged")) {
      nextLocal.push("curator-tagged");
    }
    if (action === "remove" && tag.startsWith("mood:") && !nextLocal.includes("curator-tagged")) {
      nextLocal.push("curator-tagged");
    }

    // Optimistic instant update in both lists
    const applyLocal = (list: SongCue[]) =>
      list.map((item) => (item.song_id === song.song_id ? { ...item, tags: nextLocal } : item));
    setAllSongs(applyLocal);
    setSongs(applyLocal);

    const res = await fetch("/api/admin/songs", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        action === "remove"
          ? { song_id: song.song_id, remove_tag: tag }
          : { song_id: song.song_id, add_tag: tag },
      ),
    });
    if (res.ok) {
      const json = (await res.json()) as { song?: SongCue };
      if (json.song) {
        const updated = json.song;
        const syncExact = (list: SongCue[]) =>
          list.map((item) => (item.song_id === updated.song_id ? updated : item));
        setAllSongs(syncExact);
        setSongs(syncExact);
      }
      const nice = tag.startsWith("mood:") ? tag.slice(5) : tag;
      notify(
        action === "remove"
          ? `Removed "${song.title}" from #${nice}`
          : `Added #${nice} to "${song.title}"`,
      );
    } else {
      // Revert on failure
      const revert = (list: SongCue[]) =>
        list.map((item) => (item.song_id === song.song_id ? { ...item, tags: prevTags } : item));
      setAllSongs(revert);
      setSongs(revert);
      notify("Could not update tag on song");
    }
  };

  const INTERNAL_HIDDEN_TAGS = useMemo(
    () => new Set(["official-verified", "admin-approved", "curator-tagged"]),
    [],
  );

  const adminMoodTagOptions = useMemo(
    () => [
      ...MOOD_SELECTOR_OPTIONS.filter((m) => m.id !== "all").map((m) => ({
        tag: `mood:${m.id}`,
        label: m.label,
        emoji: m.emoji,
      })),
      { tag: "mood:sufi", label: "Sufi", emoji: "🪔" },
    ],
    [],
  );

  const songBaseList = useMemo(() => (allSongs.length ? allSongs : songs), [allSongs, songs]);

  const songLangCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of songBaseList) {
      const l = (s.language || "unknown").toLowerCase();
      counts.set(l, (counts.get(l) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [songBaseList]);

  const songsInSelectedLang = useMemo(() => {
    const q = songQuery.trim().toLowerCase();
    return songBaseList.filter((s) => {
      if (songLangFilter && (s.language || "").toLowerCase() !== songLangFilter.toLowerCase()) return false;
      if (songStatusFilter === "active" && s.is_active === false) return false;
      if (songStatusFilter === "hidden" && s.is_active !== false) return false;
      if (songStatusFilter === "unsure" && !s.unsure) return false;
      if (songUnsureOnly && !s.unsure) return false;
      if (q) {
        const hay = `${s.title} ${s.artist} ${s.song_id} ${s.subtype} ${(s.tags ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [songBaseList, songLangFilter, songStatusFilter, songUnsureOnly, songQuery]);

  const songTagTabs = useMemo(() => {
    const counts = new Map<string, number>();
    let untaggedCount = 0;
    for (const s of songsInSelectedLang) {
      const visibleTags = (s.tags ?? [])
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t && !INTERNAL_HIDDEN_TAGS.has(t));
      const moodTags = visibleTags.filter((t) => t.startsWith("mood:"));
      if (moodTags.length === 0) untaggedCount++;
      for (const t of new Set(visibleTags)) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    // Sort mood:* tags first (by count desc), then custom tags (by count desc)
    const entries = [...counts.entries()].sort((a, b) => {
      const aMood = a[0].startsWith("mood:") ? 0 : 1;
      const bMood = b[0].startsWith("mood:") ? 0 : 1;
      if (aMood !== bMood) return aMood - bMood;
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
    return { entries, untaggedCount };
  }, [songsInSelectedLang, INTERNAL_HIDDEN_TAGS]);

  const filteredSongsView = useMemo(() => {
    if (!songTagFilter) return songsInSelectedLang;
    if (songTagFilter === "__untagged__") {
      return songsInSelectedLang.filter(
        (s) => !(s.tags ?? []).some((t) => t.trim().toLowerCase().startsWith("mood:")),
      );
    }
    const target = songTagFilter.toLowerCase();
    return songsInSelectedLang.filter((s) =>
      (s.tags ?? []).some((t) => t.trim().toLowerCase() === target),
    );
  }, [songsInSelectedLang, songTagFilter]);

  const formatTagLabel = (rawTag: string) => {
    if (rawTag.startsWith("mood:")) {
      const id = rawTag.slice(5);
      const found = adminMoodTagOptions.find((m) => m.tag === rawTag);
      return found ? `${found.emoji} ${found.label}` : id;
    }
    return rawTag;
  };

  const quickAddSongToPlaylist = async (song: SongCue, playlistId: string) => {
    if (!playlistId) return;
    const pl = playlists.find((p) => p.id === playlistId);
    const res = await fetch("/api/admin/playlists", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: playlistId, add_song_id: song.song_id }),
    });
    if (res.ok) {
      const data = (await res.json()) as { playlist?: SmartPlaylist };
      if (data.playlist) {
        setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? data.playlist! : p)));
        if (managingPlaylist?.id === playlistId) setManagingPlaylist(data.playlist);
      } else {
        await loadPlaylists();
      }
      notify(`Added "${song.title}" to "${pl?.title ?? "playlist"}"`);
    } else {
      notify("Failed to add song to playlist");
    }
  };

  const deleteSong = async (songId: string, title: string) => {
    const res = await fetch(`/api/admin/songs?song_id=${encodeURIComponent(songId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      if (auditionTrack && songs.find((s) => s.song_id === songId)?.youtube_ids[0] === auditionTrack.ytId) {
        setAuditionTrack(null);
      }
      notify(`Deleted "${title}"`);
      await Promise.all([loadSongs(), loadAllSongs(), loadCategories(), loadOverview()]);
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
      await Promise.all([loadRequests(), loadSongs(), loadAllSongs(), loadCategories(), loadOverview()]);
    } else {
      notify(json.error ?? "Failed to update request");
    }
  };

  const resetPlaylistForm = () => {
    setEditingPlId(null);
    setNewPlTitle("");
    setNewPlSub("");
    setNewPlDesc("");
    setNewPlMode("curated");
    setNewPlAccent("#c4b5fd");
    setNewPlLangs(["hindi", "punjabi"]);
    setNewPlEnergyMin(6);
    setNewPlIsNew(false);
    setNewPlIsFeatured(true);
  };

  const createPlaylistAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlTitle.trim()) return;
    const existingPl = editingPlId ? playlists.find((p) => p.id === editingPlId) : null;
    const rules =
      newPlMode === "curated"
        ? {}
        : {
            ...(existingPl?.rules ?? {}),
            languages: newPlLangs,
            energy_min: newPlEnergyMin,
            energy_max: existingPl?.rules?.energy_max ?? 10,
            sort_strategy: existingPl?.rules?.sort_strategy ?? "energy_arc",
            max_tracks: existingPl?.rules?.max_tracks ?? 35,
          };
    const payload = {
      id: existingPl?.id,
      slug: existingPl?.slug,
      title: newPlTitle.trim(),
      subtitle: newPlSub.trim() || (newPlMode === "curated" ? "Curated Playlist" : "Admin Smart Rotation"),
      description: newPlDesc.trim(),
      mode: newPlMode,
      accent: newPlAccent,
      rules,
      pinned_song_ids: existingPl?.pinned_song_ids ?? [],
      is_featured: newPlIsFeatured,
      is_new: newPlIsNew,
      sort_order: existingPl?.sort_order,
    };
    const res = await fetch("/api/admin/playlists", {
      method: editingPlId ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      notify(editingPlId ? `Updated playlist "${newPlTitle.trim()}"` : "Smart playlist saved");
      resetPlaylistForm();
      await Promise.all([loadPlaylists(), loadOverview()]);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(`Error: ${err.error ?? "Could not save playlist"}`);
    }
  };

  const movePlaylist = async (pl: SmartPlaylist, direction: "up" | "down") => {
    const res = await fetch("/api/admin/playlists", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: pl.id, move: direction }),
    });
    if (res.ok) {
      const data = (await res.json()) as { playlists?: SmartPlaylist[] };
      if (data.playlists) setPlaylists(data.playlists);
      else await loadPlaylists();
      notify(`Moved "${pl.title}" ${direction}`);
    }
  };

  const togglePlaylistNew = async (pl: SmartPlaylist) => {
    const next = !pl.is_new;
    const res = await fetch("/api/admin/playlists", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: pl.id, is_new: next }),
    });
    if (res.ok) {
      const data = (await res.json()) as { playlist?: SmartPlaylist };
      if (data.playlist) {
        setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? data.playlist! : p)));
        if (managingPlaylist?.id === pl.id) setManagingPlaylist(data.playlist);
      } else {
        await loadPlaylists();
      }
      notify(`${pl.title} ${next ? "marked as Newly Dropped" : "removed Newly Dropped badge"}`);
    }
  };

  const togglePlaylistFeatured = async (pl: SmartPlaylist) => {
    const next = pl.is_featured === false;
    const res = await fetch("/api/admin/playlists", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: pl.id, is_featured: next }),
    });
    if (res.ok) {
      const data = (await res.json()) as { playlist?: SmartPlaylist };
      if (data.playlist) {
        setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? data.playlist! : p)));
        if (managingPlaylist?.id === pl.id) setManagingPlaylist(data.playlist);
      } else {
        await loadPlaylists();
      }
      notify(`${pl.title} is now ${next ? "visible on /playlists" : "hidden from /playlists"}`);
    }
  };

  const mutatePlaylistSong = async (
    playlistId: string,
    patch: {
      add_song_id?: string;
      remove_song_id?: string;
      move_song?: { song_id: string; direction: "up" | "down" };
    },
    msg: string,
  ) => {
    const res = await fetch("/api/admin/playlists", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: playlistId, ...patch }),
    });
    if (res.ok) {
      const data = (await res.json()) as { playlist?: SmartPlaylist };
      if (data.playlist) {
        setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? data.playlist! : p)));
        setManagingPlaylist(data.playlist);
      } else {
        await loadPlaylists();
      }
      notify(msg);
    } else {
      notify("Failed to update playlist songs");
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
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(err.error ?? "Role update failed");
    }
  };

  const toggleUserCurator = async (u: UserProfile) => {
    const nextCurator = !u.is_curator;
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: u.id, is_curator: nextCurator }),
    });
    if (res.ok) {
      notify(
        nextCurator
          ? `${u.email} is now Low-Admin (Curator) — can tag moods, flag fixes & reject in /discover`
          : `Removed Low-Admin (Curator) access from ${u.email}`,
      );
      await loadUsers();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(err.error ?? "Curator update failed");
    }
  };

  const toggleUserActive = async (u: UserProfile) => {
    const nextActive = u.is_active === false;
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: u.id, is_active: nextActive }),
    });
    if (res.ok) {
      notify(`${u.email} is now ${nextActive ? "active" : "suspended"}`);
      await Promise.all([loadUsers(), loadOverview()]);
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(err.error ?? "Status update failed");
    }
  };

  const toggleUserSubscription = async (u: UserProfile) => {
    const nextTier = u.subscription_tier === "pro" ? "free" : "pro";
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: u.id, subscription_tier: nextTier }),
    });
    if (res.ok) {
      notify(`Updated ${u.email} plan -> ${nextTier.toUpperCase()}`);
      await loadUsers();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      notify(err.error ?? "Subscription update failed");
    }
  };

  if (authState === "checking") {
    return (
      <div className="chrome-root flex min-h-dvh items-center justify-center">
        <LiquidChromeCanvas energy={4} accentHex="#c4b5fd" subtle />
        <p className="relative z-10 font-display text-2xl font-bold uppercase tracking-wide text-[#c4b5fd]">
          Verifying Admin Clearance…
        </p>
      </div>
    );
  }

  if (authState === "unauthorized") {
    return (
      <div className="chrome-root min-h-dvh">
        <LiquidChromeCanvas energy={5} accentHex="#c4b5fd" subtle />
        <main className="relative z-10 mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8 rounded-full" />
            <span className="mercury-title font-display text-xl font-bold tracking-wide">
              VYBE
            </span>
          </Link>
          <h1 className="mt-6 font-display text-4xl font-bold leading-tight text-[#f5f0e8]">
            Admin Console
          </h1>
          <p className="mt-2 text-sm text-[#a19e99]">
            Manage categories, audio-only song catalog, hook tuning, smart playlists, and active
            users.
          </p>

          <form onSubmit={handleLogin} className="chrome-panel mt-7 space-y-4 rounded-3xl p-6">
            <div>
              <label className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">
                Admin Email
              </label>
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                className="mt-1.5 w-full rounded-full border border-[#f5f0e8]/15 bg-black/50 px-5 py-3 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
              />
            </div>
            <div>
              <label className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">
                Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter admin password"
                className="mt-1.5 w-full rounded-full border border-[#f5f0e8]/15 bg-black/50 px-5 py-3 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
              />
            </div>

            {loginErr && <p className="text-xs text-rose-400">{loginErr}</p>}

            <button
              type="submit"
              disabled={loginBusy}
              className="chrome-cta-primary h-12 w-full rounded-full font-display text-xs font-bold uppercase tracking-wider"
            >
              {loginBusy ? "Authenticating…" : "Enter Admin Console →"}
            </button>
          </form>
        </main>
      </div>
    );
  }

  const selectedCatForModal = categoryOptions.find((c) => c.id === (editingSong?.language ?? "hindi"));

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={6} accentHex="#c4b5fd" subtle />
      <div className="relative z-10 mx-auto max-w-7xl px-4 pb-20 pt-5 md:px-8">
        {/* Top Floating Island Header */}
        <header className="studio-nav flex flex-wrap items-center justify-between gap-4 rounded-full px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5">
              <BrandMark className="h-7 w-7 rounded-full" />
              <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
                VYBE
              </span>
            </Link>
            <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
              ADMIN
            </span>
            {stats && (
              <span className="rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-2.5 py-0.5 font-mono text-[10px] uppercase text-[#d6d0c7]">
                DB: {stats.backend.toUpperCase()}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-[#a19e99] md:inline">{adminUser?.email}</span>
            <Link
              href="/"
              className="rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.05] px-4 py-1.5 font-mono text-[11px] text-[#f5f0e8] transition hover:border-[#c4b5fd]/55"
            >
              Launch App →
            </Link>
          </div>
        </header>

        {toast && (
          <div className="chrome-panel fixed bottom-6 right-6 z-50 rounded-full border border-[#c4b5fd]/55 px-5 py-3 text-sm font-medium text-[#ede9fe] shadow-2xl">
            {toast}
          </div>
        )}

        {/* Hidden Off-Screen Audio-Only Audition Engine */}
        {auditionTrack && (
          <div aria-hidden="true" className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-[200px] w-[200px] opacity-0">
            <iframe
              key={auditionTrack.ytId}
              title="Admin Audio Audition"
              width={200}
              height={200}
              src={`https://www.youtube.com/embed/${auditionTrack.ytId}?autoplay=1`}
              allow="autoplay"
            />
          </div>
        )}

        {/* Pill Navigation Tabs */}
        <nav className="mt-5 inline-flex max-w-full flex-wrap gap-1 rounded-full border border-[#f5f0e8]/10 bg-[#121116]/80 p-1.5 backdrop-blur-xl">
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "discover", label: "Discover" },
              { id: "trending", label: "Trending AI" },
              { id: "duplicates", label: `Duplicates${dupCount ? ` (${dupCount})` : ""}` },
              { id: "analytics", label: "Analytics" },
              { id: "topcard", label: `Top Card (${topCardCfg.enabled ? "ON" : "OFF"})` },
              { id: "catalogue", label: `Catalogue${catData?.analytics.pendingApprovalCount ? ` (${catData.analytics.pendingApprovalCount})` : ""}` },
              { id: "reports", label: `Reports (${bugReports.filter((r) => r.status === "open").length})` },
              { id: "nav", label: `Nav (${navItems.filter((n) => n.is_active).length}/${navItems.length})` },
              { id: "modes", label: `Modes (${partyModes.length})` },
              { id: "categories", label: `Categories (${categoryOptions.length})` },
              { id: "songs", label: `Songs (${stats?.totalSongs ?? songs.length})` },
              { id: "users", label: `Active Users (${userMetrics.onlineUsersCount + userMetrics.onlineSessionsCount})` },
              { id: "tuning", label: `Hook Tuning (${consensus.length})` },
              { id: "requests", label: `Requests (${stats?.pendingRequests ?? 0})` },
              { id: "searches", label: `User Searches (${userSearches.length})` },
              { id: "likes", label: `Liked Songs (${adminLikes?.summary.totalLikes ?? 0})` },
              { id: "playlists", label: `Playlists (${playlists.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-full px-4 py-2 font-display text-xs font-semibold tracking-wide transition ${
                tab === t.id
                  ? "chrome-cta-primary"
                  : "text-[#a19e99] hover:bg-[#f5f0e8]/[0.05] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* TAB 1: OVERVIEW */}
        {tab === "discover" && <AdminDiscoverPanel onNotify={notify} />}
        {tab === "trending" && (
          <AdminTrendingPanel
            onNotify={notify}
            onCatalogMutated={() => {
              void Promise.all([loadSongs(), loadAllSongs(), loadPlaylists(), loadOverview()]);
            }}
          />
        )}
        {tab === "duplicates" && (
          <AdminDuplicatesPanel
            onNotify={notify}
            onCountChange={setDupCount}
            onAudition={(ytId, title) => {
              if (!ytId) return;
              if (auditionTrack?.ytId === ytId) {
                setAuditionTrack(null);
              } else {
                setAuditionTrack({ ytId, title: title || "Preview", artist: "Duplicate Check" });
              }
            }}
            onCatalogMutated={() => {
              void Promise.all([loadSongs(), loadAllSongs(), loadOverview()]);
            }}
          />
        )}

        {tab === "overview" && stats && (
          <div className="mt-7 space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <KpiCard label="Active Songs" value={stats.activeSongs} hint={`${stats.unsureSongs} unsure hooks`} />
              <KpiCard label="Categories" value={stats.categoriesCount} hint="Dynamic wizard genres" />
              <KpiCard
                label="Online Listeners"
                value={stats.onlineUsersCount + stats.onlineSessionsCount}
                hint={`${stats.onlineUsersCount} users · ${stats.onlineSessionsCount} live sessions`}
              />
              <KpiCard label="Pending Requests" value={stats.pendingRequests} hint="1-click auto-fulfill" />
              <KpiCard label="Playback Events" value={stats.totalEvents} hint={`${stats.activeUsersCount}/${stats.totalUsers} active accounts`} />
            </div>

            {/* Discover Trending Sync Status Card */}
            <div className="chrome-panel flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[#c4b5fd]/25 p-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#f5f0e8]">
                    Discover Trending Sync
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                      syncState?.spotify_configured
                        ? "bg-emerald-400/15 text-emerald-300"
                        : "bg-white/10 text-[#a19e99]"
                    }`}
                  >
                    {syncState?.spotify_configured ? "Spotify Connected" : "Spotify Optional (Unset)"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#a19e99]">
                  {syncState?.last_synced_at
                    ? `Last synced ${relativeTime(syncState.last_synced_at)} · Sources: ${syncState.sources.join(", ") || "Apple/Deezer"} · +${syncState.imported_count} new · ${syncState.updated_count} refreshed · filtered ${syncState.skipped_short} short / ${syncState.skipped_unofficial} unofficial`
                    : "Auto-syncs every 6 hours from Apple Charts, Deezer Charts & Spotify (when configured)."}
                </p>
              </div>
              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void triggerTrendingSync()}
                className="chrome-cta-primary rounded-full px-5 py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
              >
                {syncBusy ? "Syncing…" : "↻ Sync Trending Now"}
              </button>
            </div>

            {!stats.supabaseConfigured && (
              <div className="chrome-panel rounded-3xl border border-[#c4b5fd]/30 p-5">
                <p className="font-display text-base font-bold text-[#ede9fe]">
                  {stats.backend === "memory"
                    ? "Vercel Serverless Memory Mode Active (Add Supabase Keys for Persistence)"
                    : "Local Persistent SQLite Mode Active (Supabase Postgres Ready)"}
                </p>
                <p className="mt-1 text-xs text-[#a19e99]">
                  {stats.backend === "memory"
                    ? "All 167 songs and 13 categories are seeded in memory. Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in Vercel Environment Variables and run supabase/migrations/001_initial_schema.sql + supabase/seed.sql to persist edits permanently."
                    : "Persisting all categories, songs, sessions, audits, and user states in local SQLite. Set Supabase env keys to switch directly to cloud Postgres with supabase/migrations/001_initial_schema.sql."}
                </p>
              </div>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">Catalog by Category</h2>
                <div className="mt-4 space-y-2.5">
                  {Object.entries(stats.songsByLanguage)
                    .sort((a, b) => b[1] - a[1])
                    .map(([lang, count]) => {
                      const pct = Math.min(100, Math.round((count / Math.max(1, stats.activeSongs)) * 100));
                      return (
                        <div key={lang}>
                          <div className="flex justify-between text-xs">
                            <span className="uppercase text-[#e8e3dc]">{lang}</span>
                            <span className="font-mono text-[#c4b5fd]">{count}</span>
                          </div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#c4b5fd] to-[#f5f0e8]"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">Recent Activity &amp; Audits</h2>
                <div className="lc-scroll mt-4 max-h-72 space-y-2 overflow-y-auto pr-2 text-xs">
                  {audits.slice(0, 8).map((a) => (
                    <div key={a.id} className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div>
                        <span className="font-mono uppercase text-[#c4b5fd]">ADMIN: {a.action}</span>
                        <span className="ml-2 text-[#d6d0c7]">{a.target_id ?? a.target_type}</span>
                      </div>
                      <span className="font-mono text-[#7c7873]">{relativeTime(a.created_at)}</span>
                    </div>
                  ))}
                  {recentEvents.slice(0, 12).map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between border-b border-white/10 pb-2">
                      <div>
                        <span className="font-mono uppercase text-[#f5f0e8]">{ev.type}</span>
                        <span className="ml-2 text-[#a19e99]">{ev.song_id ?? "session"}</span>
                      </div>
                      <span className="font-mono text-[#7c7873]">{relativeTime(ev.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB: NAVIGATION CRUD (∞ Discover, AI Studio, Playlists, Catalog, Tune, Custom) */}
        {tab === "nav" && (
          <div className="mt-7 grid gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
            <form onSubmit={saveNavItem} className="chrome-panel h-fit space-y-4 rounded-3xl p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  {navEditingId ? "Edit Nav Item" : "Create Nav Item"}
                </h2>
                {navEditingId && (
                  <button
                    type="button"
                    onClick={resetNavForm}
                    className="font-mono text-xs text-[#a19e99] hover:text-white"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Label
                </label>
                <input
                  required
                  value={navLabel}
                  onChange={(e) => setNavLabel(e.target.value)}
                  placeholder="e.g. Discover, AI Studio, Events"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    Type
                  </label>
                  <select
                    value={navKind}
                    onChange={(e) => setNavKind(e.target.value as "discover" | "link")}
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-[#121116] px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                  >
                    <option value="link">Page / URL Link</option>
                    <option value="discover">Discover Radio</option>
                  </select>
                </div>
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    Icon (optional)
                  </label>
                  <input
                    value={navIcon}
                    onChange={(e) => setNavIcon(e.target.value)}
                    placeholder="∞, ✦, ♫"
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                  />
                </div>
              </div>

              {navKind === "link" && (
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    URL / Path
                  </label>
                  <input
                    required
                    value={navHref}
                    onChange={(e) => setNavHref(e.target.value)}
                    placeholder="/playlists or https://..."
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 font-mono text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-[#d6d0c7]">
                <input
                  type="checkbox"
                  checked={navActive}
                  onChange={(e) => setNavActive(e.target.checked)}
                  className="h-4 w-4 accent-[#c4b5fd]"
                />
                Visible in top navigation bar
              </label>

              <button
                type="submit"
                className="chrome-cta-primary h-11 w-full rounded-full font-display text-xs font-bold uppercase tracking-wider"
              >
                {navEditingId ? "Update Nav Item" : "＋ Add Nav Item"}
              </button>

              <button
                type="button"
                onClick={() => void restoreDefaultNav()}
                className="h-9 w-full rounded-full border border-[#f5f0e8]/14 text-xs text-[#a19e99] transition hover:border-[#c4b5fd]/50 hover:text-white"
              >
                Restore Defaults
              </button>
            </form>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                    Top Navbar Items
                  </h2>
                  <p className="text-xs text-[#a19e99]">
                    Hide, disable, reorder, or create items shown on the main VYBE navbar.
                    Hiding Discover also hides the Discover Radio hero pill.
                  </p>
                </div>
              </div>

              <div className="grid gap-3">
                {navItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="chrome-panel flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:p-5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base font-bold text-[#f5f0e8]">
                          {item.icon ? `${item.icon} ` : ""}
                          {item.label}
                        </span>
                        <span className="rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] uppercase text-[#a19e99]">
                          {item.kind}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                            item.is_active
                              ? "bg-emerald-400/15 text-emerald-300"
                              : "bg-white/10 text-[#a19e99]"
                          }`}
                        >
                          {item.is_active ? "Visible" : "Hidden"}
                        </span>
                      </div>
                      <p className="mt-1 truncate font-mono text-xs text-[#7c7873]">
                        {item.kind === "discover" ? "Launches Unlimited Discover Radio" : item.href}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void moveNavItem(item, "up")}
                        aria-label={`Move ${item.label} up`}
                        className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === navItems.length - 1}
                        onClick={() => void moveNavItem(item, "down")}
                        aria-label={`Move ${item.label} down`}
                        className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleNavActive(item)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                          item.is_active
                            ? "border-amber-400/40 text-amber-200 hover:bg-amber-400/10"
                            : "border-emerald-400/40 text-emerald-200 hover:bg-emerald-400/10"
                        }`}
                      >
                        {item.is_active ? "Hide" : "Show"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNavEditingId(item.id);
                          setNavLabel(item.label);
                          setNavHref(item.kind === "discover" ? "#discover" : item.href);
                          setNavIcon(item.icon || "");
                          setNavKind(item.kind);
                          setNavActive(item.is_active);
                        }}
                        className="rounded-full border border-white/20 px-3 py-1 text-xs text-[#f5f0e8] hover:border-[#c4b5fd]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteNavItem(item)}
                        className="rounded-full border border-rose-500/35 px-3 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB: PARTY MODES CRUD (AI Architect, Christmas, Shaadi, Smart Lists, Custom) */}
        {tab === "modes" && (
          <div className="mt-7 space-y-6">
            <div className="chrome-panel rounded-3xl p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#f5f0e8]">
                    Listening Context Toggles
                  </h2>
                  <p className="mt-1 text-xs text-[#a19e99]">
                    Turn Riders, Room, and Party pills ON or OFF live across the homepage and player dock.
                  </p>
                </div>
                <span className="rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-[#ddd6fe]">
                  Live Control
                </span>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {(
                  [
                    { key: "riders", icon: "🏍", label: "Riders", desc: "Road trip & highway cruising mode" },
                    { key: "room", icon: "🛏", label: "Room", desc: "Chilling in room & late-night vibe" },
                    { key: "party", icon: "🎉", label: "Party", desc: "High-energy dance & party floor" },
                  ] as const
                ).map((item) => {
                  const on = ctxModesCfg[item.key];
                  const busy = ctxModesBusy === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={busy}
                      aria-pressed={on}
                      onClick={() => void toggleCtxMode(item.key)}
                      className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition active:scale-[0.98] disabled:opacity-60 ${
                        on
                          ? "border-[#c4b5fd]/55 bg-[#c4b5fd]/12 text-[#f5f0e8]"
                          : "border-white/10 bg-black/35 text-[#a19e99] hover:border-white/25"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-display text-sm font-bold">
                          <span>{item.icon}</span>
                          <span>{item.label}</span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#a19e99]">{item.desc}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                          on
                            ? "bg-[#c4b5fd] text-[#09090d]"
                            : "border border-white/15 bg-white/5 text-[#7c7873]"
                        }`}
                      >
                        {busy ? "..." : on ? "ON" : "OFF"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[410px_minmax(0,1fr)]">
            <form onSubmit={savePartyMode} className="chrome-panel h-fit space-y-4 rounded-3xl p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  {modeEditingId ? "Edit Mode" : "Create Mode"}
                </h2>
                {modeEditingId && (
                  <button
                    type="button"
                    onClick={resetModeForm}
                    className="font-mono text-xs text-[#a19e99] hover:text-white"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Button Label
                </label>
                <input
                  required
                  value={modeLabel}
                  onChange={(e) => {
                    setModeLabel(e.target.value);
                    if (!modeEditingId) {
                      setModeId(
                        e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-+|-+$/g, "")
                          .slice(0, 40),
                      );
                    }
                  }}
                  placeholder="e.g. New Year's Eve"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    Slug ID
                  </label>
                  <input
                    required
                    disabled={Boolean(modeEditingId)}
                    value={modeId}
                    onChange={(e) => setModeId(e.target.value)}
                    placeholder="new-years-eve"
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 font-mono text-xs text-white disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    Order
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={modeSortOrder}
                    onChange={(e) => setModeSortOrder(Number(e.target.value))}
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 font-mono text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Mode Type
                </label>
                <select
                  value={modeKind}
                  onChange={(e) => setModeKind(e.target.value as PartyModeKind)}
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/60 px-4 py-2.5 text-sm text-white"
                >
                  <option value="preset">1-Step Preset (e.g. Christmas)</option>
                  <option value="occasion">Multi-Step Occasion (e.g. Shaadi)</option>
                  <option value="ai">AI Prompt Drawer (e.g. AI Architect)</option>
                  <option value="link">Navigation Link (e.g. Smart Lists)</option>
                </select>
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Description
                </label>
                <input
                  value={modeDesc}
                  onChange={(e) => setModeDesc(e.target.value)}
                  placeholder="Shown as the subtitle when this mode opens"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Pill Accent Color
                </label>
                <div className="mt-1 flex items-center gap-3">
                  <input
                    type="color"
                    value={modeAccent}
                    onChange={(e) => setModeAccent(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-white/15 bg-transparent"
                  />
                  <span className="font-mono text-xs text-[#d6d0c7]">{modeAccent}</span>
                </div>
              </div>

              {modeKind === "link" && (
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    Target URL
                  </label>
                  <input
                    value={modeHref}
                    onChange={(e) => setModeHref(e.target.value)}
                    placeholder="/playlists"
                    className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 font-mono text-xs text-white"
                  />
                </div>
              )}

              {modeKind === "ai" && (
                <div>
                  <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                    AI Prompt Presets (one per line)
                  </label>
                  <textarea
                    rows={5}
                    value={modeAiPresetsText}
                    onChange={(e) => setModeAiPresetsText(e.target.value)}
                    placeholder="Rooftop sunset into peak Bollywood bangers"
                    className="mt-1 w-full rounded-2xl border border-[#f5f0e8]/15 bg-black/45 p-3.5 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                  />
                </div>
              )}

              {(modeKind === "preset" || modeKind === "occasion") && (
                <div className="space-y-3 rounded-2xl border border-white/10 bg-black/30 p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]">
                    Sub-Options ({modeOptions.length})
                  </p>
                  {modeOptions.length > 0 && (
                    <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                      {modeOptions.map((o) => (
                        <div
                          key={o.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="inline-block h-2 w-2 rounded-full mr-2" style={{ background: o.accent }} />
                            <span className="font-semibold text-[#f5f0e8]">{o.label}</span>
                            <span className="ml-2 font-mono text-[10px] text-[#7c7873]">
                              {o.time} · {o.languages.join(", ")}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setModeOptions((prev) => prev.filter((x) => x.id !== o.id))}
                            className="shrink-0 text-rose-300 hover:text-rose-200"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid gap-2 border-t border-white/10 pt-3">
                    <input
                      value={optLabel}
                      onChange={(e) => setOptLabel(e.target.value)}
                      placeholder="Option name (e.g. Reception)"
                      className="w-full rounded-full border border-white/15 bg-black/50 px-3.5 py-2 text-xs text-white"
                    />
                    <input
                      value={optHint}
                      onChange={(e) => setOptHint(e.target.value)}
                      placeholder="Short hint (optional)"
                      className="w-full rounded-full border border-white/15 bg-black/50 px-3.5 py-2 text-xs text-white"
                    />
                    <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                      <select
                        value={optTime}
                        onChange={(e) => setOptTime(e.target.value as TimeVibe)}
                        className="rounded-full border border-white/15 bg-black/60 px-3 py-2 text-xs text-white"
                      >
                        <option value="bangers">Bangers</option>
                        <option value="warmup">Warmup</option>
                        <option value="peak">Peak</option>
                        <option value="winddown">Winddown</option>
                      </select>
                      <input
                        value={optLangs}
                        onChange={(e) => setOptLangs(e.target.value)}
                        placeholder="hindi, punjabi"
                        className="rounded-full border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="color"
                        value={optAccent}
                        onChange={(e) => setOptAccent(e.target.value)}
                        className="h-8 w-10 cursor-pointer rounded-lg border border-white/15 bg-transparent"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addModeOption}
                      className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/12 py-1.5 font-mono text-[11px] text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                    >
                      ＋ Add Sub-Option
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                className="chrome-cta-primary h-11 w-full rounded-full font-display text-xs font-bold uppercase tracking-wider"
              >
                {modeEditingId ? "Update Mode" : "＋ Create Mode"}
              </button>
            </form>

            <div className="grid gap-3 sm:grid-cols-2">
              {partyModes.map((m, idx) => (
                <div key={m.id} className="chrome-panel flex flex-col justify-between rounded-3xl p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-3 w-3 rounded-full" style={{ background: m.accent }} />
                        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">{m.label}</h3>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                          m.is_active
                            ? "bg-emerald-400/15 text-emerald-300"
                            : "bg-white/10 text-[#a19e99]"
                        }`}
                      >
                        {m.is_active ? "Visible" : "Hidden"}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#7c7873]">
                      /{m.id} · {m.kind} · order {m.sort_order}
                    </p>
                    {m.description && (
                      <p className="mt-2 text-xs text-[#a19e99]">{m.description}</p>
                    )}
                    {m.kind === "ai" && (
                      <p className="mt-2 font-mono text-[10px] text-[#c4b5fd]">
                        {m.ai_presets.length} prompt preset(s)
                      </p>
                    )}
                    {m.kind === "link" && (
                      <p className="mt-2 font-mono text-[10px] text-[#c4b5fd]">
                        Links to {m.href || "/playlists"}
                      </p>
                    )}
                    {m.options.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {m.options.map((opt) => (
                          <span
                            key={opt.id}
                            className="rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-[#d6d0c7]"
                          >
                            {opt.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void movePartyMode(m, "up")}
                      title="Move up"
                      aria-label={`Move ${m.label} up`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === partyModes.length - 1}
                      onClick={() => void movePartyMode(m, "down")}
                      title="Move down"
                      aria-label={`Move ${m.label} down`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      onClick={() => {
                        setModeEditingId(m.id);
                        setModeId(m.id);
                        setModeLabel(m.label);
                        setModeKind(m.kind);
                        setModeDesc(m.description);
                        setModeAccent(m.accent);
                        setModeHref(m.href ?? "");
                        setModeAiPresetsText((m.ai_presets ?? []).join("\n"));
                        setModeOptions(m.options ?? []);
                        setModeSortOrder(m.sort_order);
                      }}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-white hover:border-[#c4b5fd]"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => void togglePartyModeActive(m)}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-[#d6d0c7] hover:text-white"
                    >
                      {m.is_active ? "Hide" : "Show"}
                    </button>
                    <button
                      onClick={() => void deletePartyMode(m)}
                      className="rounded-full border border-rose-500/40 px-3 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
            </div>
          </div>
        )}

        {/* TAB 2: CATEGORIES CRUD */}
        {tab === "categories" && (
          <div className="mt-7 grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            <form onSubmit={saveCategory} className="chrome-panel h-fit space-y-4 rounded-3xl p-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  {catEditingId ? "Edit Category" : "Create Category"}
                </h2>
                {catEditingId && (
                  <button
                    type="button"
                    onClick={resetCategoryForm}
                    className="font-mono text-xs text-[#a19e99] hover:text-white"
                  >
                    Cancel
                  </button>
                )}
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Category Name
                </label>
                <input
                  required
                  value={catLabel}
                  onChange={(e) => {
                    setCatLabel(e.target.value);
                    if (!catEditingId) {
                      setCatId(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""));
                    }
                  }}
                  placeholder="e.g. Afro Beats"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Slug ID
                </label>
                <input
                  required
                  disabled={Boolean(catEditingId)}
                  value={catId}
                  onChange={(e) => setCatId(e.target.value)}
                  placeholder="afro-beats"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 font-mono text-xs text-white disabled:opacity-50 focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Description
                </label>
                <input
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Warm rhythms and percussive drops"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Subtypes / Moods (comma-separated)
                </label>
                <input
                  required
                  value={catSubtypesText}
                  onChange={(e) => setCatSubtypesText(e.target.value)}
                  placeholder="party, chill, dance"
                  className="mt-1 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-4 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  Accent Color
                </label>
                <div className="mt-1 flex items-center gap-3">
                  <input
                    type="color"
                    value={catAccent}
                    onChange={(e) => setCatAccent(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-white/15 bg-transparent"
                  />
                  <span className="font-mono text-xs text-[#d6d0c7]">{catAccent}</span>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#d6d0c7]">
                <input
                  type="checkbox"
                  checked={catIsNew}
                  onChange={(e) => setCatIsNew(e.target.checked)}
                  className="h-4 w-4 accent-[#c4b5fd]"
                />
                Mark as Newly Dropped (shows &ldquo;NEW&rdquo; badge)
              </label>

              <button
                type="submit"
                className="chrome-cta-primary h-11 w-full rounded-full font-display text-xs font-bold uppercase tracking-wider"
              >
                {catEditingId ? "Update Category" : "＋ Create Category"}
              </button>
            </form>

            <div className="grid gap-3 sm:grid-cols-2">
              {categories.map((cat, idx) => (
                <div key={cat.id} className="chrome-panel flex flex-col justify-between rounded-3xl p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ background: cat.accent }}
                        />
                        <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
                          {cat.label}
                        </h3>
                        {cat.is_new && (
                          <span className="new-sticker uppercase">NEW</span>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                          cat.is_active
                            ? "bg-emerald-400/15 text-emerald-300"
                            : "bg-white/10 text-[#a19e99]"
                        }`}
                      >
                        {cat.is_active ? "Active" : "Hidden"}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[#7c7873]">
                      /{cat.id} · {cat.song_count ?? 0} song(s)
                    </p>
                    {cat.description && (
                      <p className="mt-2 text-xs text-[#a19e99]">{cat.description}</p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {cat.subtypes.map((sub) => (
                        <span
                          key={sub.id}
                          className="rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-[#d6d0c7]"
                        >
                          {sub.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void moveCategory(cat, "up")}
                      title="Move up"
                      aria-label={`Move ${cat.label} up`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === categories.length - 1}
                      onClick={() => void moveCategory(cat, "down")}
                      title="Move down"
                      aria-label={`Move ${cat.label} down`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleCategoryNew(cat)}
                      className={`rounded-full border px-2.5 py-1 text-xs transition ${
                        cat.is_new
                          ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/20 text-[#ede9fe]"
                          : "border-white/20 text-[#d6d0c7] hover:border-[#c4b5fd]"
                      }`}
                    >
                      {cat.is_new ? "★ New" : "Mark New"}
                    </button>
                    <button
                      onClick={() => {
                        setCatEditingId(cat.id);
                        setCatId(cat.id);
                        setCatLabel(cat.label);
                        setCatDesc(cat.description);
                        setCatAccent(cat.accent);
                        setCatSubtypesText(cat.subtypes.map((s) => s.label).join(", "));
                        setCatIsNew(Boolean(cat.is_new));
                      }}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-white hover:border-[#c4b5fd]"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => void toggleCategoryActive(cat)}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-[#d6d0c7] hover:text-white"
                    >
                      {cat.is_active ? "Hide" : "Show"}
                    </button>
                    <button
                      onClick={() => void deleteCategory(cat)}
                      className="rounded-full border border-rose-500/40 px-3 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: SONG CATALOG MANAGER */}
        {tab === "songs" && (
          <div className="mt-7 space-y-4">
            {/* Search + Status + Add Song */}
            <div className="chrome-panel flex flex-wrap items-center gap-3 rounded-3xl p-4">
              <input
                value={songQuery}
                onChange={(e) => {
                  setSongQuery(e.target.value);
                  setSongVisibleLimit(100);
                }}
                placeholder="Search title, artist, tag, or ID…"
                className="min-w-[220px] flex-1 rounded-full border border-[#f5f0e8]/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
              />
              <div className="flex flex-wrap gap-1 rounded-full border border-white/10 bg-black/40 p-1">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "active", label: "Active" },
                    { id: "hidden", label: "Hidden" },
                    { id: "unsure", label: "Unsure" },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setSongStatusFilter(st.id);
                      setSongUnsureOnly(st.id === "unsure");
                      setSongVisibleLimit(100);
                    }}
                    className={`rounded-full px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider transition ${
                      songStatusFilter === st.id
                        ? "chrome-cta-primary"
                        : "text-[#a19e99] hover:text-white"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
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
                    language: songLangFilter || categoryOptions[0]?.id || "hindi",
                    subtype: songTagFilter.startsWith("mood:")
                      ? songTagFilter.slice(5)
                      : categoryOptions[0]?.subtypes[0]?.id ?? "dance",
                    energy: 8,
                    era: "post2020",
                    style: "film",
                    unsure: false,
                    fame: 4,
                    is_active: true,
                    tags: songTagFilter.startsWith("mood:") ? [songTagFilter] : [],
                  })
                }
                className="chrome-cta-primary rounded-full px-5 py-2.5 font-display text-xs font-bold uppercase tracking-wider"
              >
                ＋ Add Song
              </button>
            </div>

            {/* Specific Language Tabs */}
            <div className="chrome-panel rounded-3xl p-4 space-y-3">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a19e99]">
                    Languages
                  </span>
                  <span className="font-mono text-[10px] text-[#7c7873]">
                    {filteredSongsView.length} song{filteredSongsView.length === 1 ? "" : "s"} shown
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSongLangFilter("");
                      setSongVisibleLimit(100);
                    }}
                    className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                      songLangFilter === ""
                        ? "chrome-cta-primary border-transparent"
                        : "border-white/15 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
                    }`}
                  >
                    All ({songBaseList.length})
                  </button>
                  {songLangCounts.map(([lang, count]) => {
                    const active = songLangFilter.toLowerCase() === lang;
                    const label =
                      categoryOptions.find((c) => c.id.toLowerCase() === lang)?.label ??
                      lang.charAt(0).toUpperCase() + lang.slice(1);
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => {
                          setSongLangFilter(active ? "" : lang);
                          setSongVisibleLimit(100);
                        }}
                        className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                          active
                            ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                            : "border-white/15 bg-black/35 text-[#d6d0c7] hover:border-[#c4b5fd]/55 hover:text-white"
                        }`}
                      >
                        {label} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tags / Moods Tabs scoped to the selected language */}
              <div className="border-t border-white/[0.08] pt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a19e99]">
                    Tags{songLangFilter ? ` in ${songLangFilter.toUpperCase()}` : ""} — click a tag to filter, click × on any song to remove it
                  </span>
                  {songTagFilter && (
                    <button
                      type="button"
                      onClick={() => setSongTagFilter("")}
                      className="font-mono text-[10px] text-[#c4b5fd] hover:underline"
                    >
                      Clear tag filter ✕
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSongTagFilter("");
                      setSongVisibleLimit(100);
                    }}
                    className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                      songTagFilter === ""
                        ? "border-[#f5f0e8]/70 bg-[#f5f0e8]/15 font-semibold text-white"
                        : "border-white/12 bg-black/35 text-[#a19e99] hover:border-white/35 hover:text-white"
                    }`}
                  >
                    All Tags ({songsInSelectedLang.length})
                  </button>
                  {songTagTabs.untaggedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSongTagFilter(songTagFilter === "__untagged__" ? "" : "__untagged__");
                        setSongVisibleLimit(100);
                      }}
                      className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                        songTagFilter === "__untagged__"
                          ? "border-amber-400 bg-amber-500/25 font-bold text-amber-100"
                          : "border-amber-400/35 bg-amber-500/10 text-amber-200 hover:border-amber-300"
                      }`}
                    >
                      Untagged ({songTagTabs.untaggedCount})
                    </button>
                  )}
                  {songTagTabs.entries.map(([tag, count]) => {
                    const active = songTagFilter === tag;
                    const isMood = tag.startsWith("mood:");
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setSongTagFilter(active ? "" : tag);
                          setSongVisibleLimit(100);
                        }}
                        className={`rounded-full border px-3 py-1 font-mono text-[11px] transition ${
                          active
                            ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                            : isMood
                              ? "border-[#c4b5fd]/30 bg-[#c4b5fd]/[0.07] text-[#ede9fe] hover:border-[#c4b5fd]/70"
                              : "border-white/15 bg-black/35 text-[#a19e99] hover:border-white/40 hover:text-white"
                        }`}
                      >
                        {formatTagLabel(tag)} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Audio-Only Audition Bar (Zero Video Displayed!) */}
            {auditionTrack && (
              <div className="chrome-panel flex flex-wrap items-center justify-between gap-4 rounded-full border border-[#c4b5fd]/40 px-5 py-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-6 items-end gap-1" aria-hidden="true">
                    {[0.5, 1.0, 0.7, 0.9, 0.6].map((h, i) => (
                      <span
                        key={i}
                        className="lc-eq-bar w-1 rounded-full bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8]"
                        style={
                          {
                            height: `${h * 20}px`,
                            "--eq-dur": `${0.68 + i * 0.13}s`,
                            "--eq-delay": `${i * 0.08}s`,
                          } as React.CSSProperties
                        }
                      />
                    ))}
                  </div>
                  <div>
                    <p className="font-display text-sm font-bold text-[#f5f0e8]">
                      Audio Preview · {auditionTrack.title}
                    </p>
                    <p className="font-mono text-[10px] text-[#c4b5fd]">
                      {auditionTrack.artist} · Audio-Only Stream ({auditionTrack.ytId})
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setAuditionTrack(null)}
                  className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-xs text-white hover:border-[#c4b5fd]"
                >
                  Stop Audio
                </button>
              </div>
            )}

            <div className="chrome-panel overflow-x-auto rounded-3xl">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/12 font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  <tr>
                    <th className="p-4">Track / Artist</th>
                    <th className="p-4">Language</th>
                    <th className="p-4">Tags (click × to remove)</th>
                    <th className="p-4">Hook IN → OUT</th>
                    <th className="p-4">Status</th>
                    <th className="p-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {filteredSongsView.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center font-mono text-xs text-[#a19e99]">
                        No songs match this language &amp; tag filter.
                      </td>
                    </tr>
                  ) : (
                    filteredSongsView.slice(0, songVisibleLimit).map((s) => {
                      const isNewSong = Boolean(s.tags?.includes("new"));
                      const visibleTags = (s.tags ?? [])
                        .map((t) => t.trim().toLowerCase())
                        .filter((t) => t && !INTERNAL_HIDDEN_TAGS.has(t));
                      const activeTagFilterNorm =
                        songTagFilter && songTagFilter !== "__untagged__"
                          ? songTagFilter.toLowerCase()
                          : null;
                      return (
                        <tr key={s.song_id} className="hover:bg-[#f5f0e8]/[0.03]">
                          <td className="p-4 max-w-[260px]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                                {s.title}
                              </span>
                              {isNewSong && (
                                <span className="new-sticker !px-2 !py-0.5 !text-[8px] uppercase">
                                  NEW
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs text-[#a19e99]">{s.artist}</div>
                          </td>
                          <td className="p-4 font-mono text-xs uppercase text-[#d6d0c7]">
                            <div>{s.language}</div>
                            <div className="text-[10px] text-[#7c7873]">{s.subtype} · E{s.energy}</div>
                          </td>
                          <td className="p-4 min-w-[220px]">
                            <div className="flex flex-wrap items-center gap-1">
                              {visibleTags.length === 0 && (
                                <span className="font-mono text-[10px] italic text-amber-300/80">
                                  untagged
                                </span>
                              )}
                              {visibleTags.map((tag) => {
                                const isFocused = activeTagFilterNorm === tag;
                                const isMood = tag.startsWith("mood:");
                                return (
                                  <span
                                    key={tag}
                                    className={`inline-flex items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 font-mono text-[10px] ${
                                      isFocused
                                        ? "border-[#c4b5fd] bg-[#c4b5fd]/25 text-white"
                                        : isMood
                                          ? "border-[#c4b5fd]/30 bg-[#c4b5fd]/10 text-[#ede9fe]"
                                          : "border-white/15 bg-white/[0.05] text-[#d6d0c7]"
                                    }`}
                                  >
                                    <span>{formatTagLabel(tag)}</span>
                                    <button
                                      type="button"
                                      title={`Remove ${formatTagLabel(tag)} from ${s.title}`}
                                      aria-label={`Remove ${formatTagLabel(tag)} tag from ${s.title}`}
                                      onClick={() => void mutateSongTag(s, "remove", tag)}
                                      className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-[10px] text-[#a19e99] transition hover:bg-rose-500/40 hover:text-white"
                                    >
                                      ×
                                    </button>
                                  </span>
                                );
                              })}
                              <select
                                aria-label={`Add tag to ${s.title}`}
                                defaultValue=""
                                onChange={(e) => {
                                  const val = e.target.value;
                                  e.target.value = "";
                                  if (val) void mutateSongTag(s, "add", val);
                                }}
                                className="rounded-full border border-dashed border-[#c4b5fd]/40 bg-black/50 px-2 py-0.5 font-mono text-[10px] text-[#c4b5fd] focus:border-[#c4b5fd] focus:outline-none"
                              >
                                <option value="">＋ Tag</option>
                                {adminMoodTagOptions
                                  .filter((m) => !visibleTags.includes(m.tag))
                                  .map((m) => (
                                    <option key={m.tag} value={m.tag}>
                                      {m.emoji} {m.label}
                                    </option>
                                  ))}
                                {!visibleTags.includes("new") && <option value="new">★ new</option>}
                              </select>
                            </div>
                          </td>
                          <td className="p-4 whitespace-nowrap font-mono text-xs text-[#c4b5fd]">
                            {s.play_full
                              ? "FULL"
                              : `${fmtTime(s.entry_sec)} → ${s.exit_sec ? fmtTime(s.exit_sec) : "END"}`}
                          </td>
                          <td className="p-4">
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                                s.is_active === false
                                  ? "bg-white/10 text-[#a19e99]"
                                  : s.unsure
                                    ? "bg-amber-400/15 text-amber-300"
                                    : "bg-emerald-400/15 text-emerald-300"
                              }`}
                            >
                              {s.is_active === false ? "Hidden" : s.unsure ? "Unsure" : "Active"}
                            </span>
                          </td>
                          <td className="p-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {activeTagFilterNorm && (
                                <button
                                  type="button"
                                  onClick={() => void mutateSongTag(s, "remove", activeTagFilterNorm)}
                                  className="rounded-full border border-rose-400/50 bg-rose-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/30"
                                >
                                  Remove from {formatTagLabel(activeTagFilterNorm)}
                                </button>
                              )}
                              {s.youtube_ids[0] && (
                                <button
                                  onClick={() =>
                                    setAuditionTrack({
                                      ytId: s.youtube_ids[0],
                                      title: s.title,
                                      artist: s.artist,
                                    })
                                  }
                                  className="rounded-full border border-[#c4b5fd]/40 px-2.5 py-1 text-[11px] text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                                >
                                  ▶ Audio
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void toggleSongNew(s)}
                                className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                                  isNewSong
                                    ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/20 text-[#ede9fe]"
                                    : "border-white/20 text-[#d6d0c7] hover:border-[#c4b5fd]"
                                }`}
                              >
                                {isNewSong ? "★ New" : "New"}
                              </button>
                              {playlists.length > 0 && (
                                <select
                                  aria-label={`Add ${s.title} to playlist`}
                                  defaultValue=""
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    e.target.value = "";
                                    if (val) void quickAddSongToPlaylist(s, val);
                                  }}
                                  className="rounded-full border border-[#c4b5fd]/35 bg-black/60 px-2.5 py-1 text-[11px] text-[#ede9fe] focus:border-[#c4b5fd] focus:outline-none"
                                >
                                  <option value="">＋ Playlist</option>
                                  {playlists.map((pl) => (
                                    <option key={pl.id} value={pl.id}>
                                      {pl.pinned_song_ids?.includes(s.song_id) ? `✓ ${pl.title}` : pl.title}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                onClick={() => setEditingSong(s)}
                                className="rounded-full border border-white/20 px-2.5 py-1 text-[11px] text-white"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => void toggleSongActive(s)}
                                className="rounded-full border border-white/20 px-2.5 py-1 text-[11px] text-[#d6d0c7]"
                              >
                                {s.is_active === false ? "Enable" : "Hide"}
                              </button>
                              <button
                                onClick={() => void deleteSong(s.song_id, s.title)}
                                className="rounded-full border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                              >
                                Remove
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              {filteredSongsView.length > songVisibleLimit && (
                <div className="flex items-center justify-center gap-3 border-t border-white/10 p-4">
                  <span className="font-mono text-[11px] text-[#a19e99]">
                    Showing {songVisibleLimit} of {filteredSongsView.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSongVisibleLimit((n) => n + 100)}
                    className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/10 px-4 py-1.5 font-mono text-[11px] text-[#ede9fe] hover:border-[#c4b5fd]"
                  >
                    Show +100
                  </button>
                  <button
                    type="button"
                    onClick={() => setSongVisibleLimit(filteredSongsView.length)}
                    className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-[11px] text-[#d6d0c7] hover:text-white"
                  >
                    Show All
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: ACTIVE USERS & LIVE SESSIONS */}
        {tab === "users" && (
          <div className="mt-7 space-y-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <KpiCard
                label="Online Registered Users"
                value={userMetrics.onlineUsersCount}
                hint="Seen within last 15 mins"
              />
              <KpiCard
                label="Live Listener Sessions"
                value={userMetrics.onlineSessionsCount}
                hint="Active streaming sessions"
              />
              <KpiCard
                label="Total Active Accounts"
                value={userMetrics.totalActiveUsers}
                hint={`of ${users.length} total accounts`}
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  Live &amp; Recent Listener Sessions ({activeSessions.length})
                </h2>
                <div className="lc-scroll mt-4 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                  {activeSessions.length === 0 ? (
                    <p className="text-sm text-[#a19e99]">No playback sessions recorded yet.</p>
                  ) : (
                    activeSessions.map((sess) => (
                      <div
                        key={sess.session_id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                sess.is_online
                                  ? "bg-emerald-400 shadow-[0_0_10px_#34d399]"
                                  : "bg-slate-500"
                              }`}
                            />
                            <span className="truncate font-mono text-xs text-[#f5f0e8]">
                              {sess.session_id.slice(0, 18)}
                            </span>
                            {sess.is_online && (
                              <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 font-mono text-[9px] uppercase text-emerald-300">
                                Online
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-xs text-[#a19e99]">
                            {sess.last_song_title
                              ? `Last: ${sess.last_song_title}`
                              : `Event: ${sess.last_type}`}{" "}
                            · {sess.plays_count} plays · {sess.skips_count} skips
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[#7c7873]">
                          {relativeTime(sess.last_event_at)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  Registered User Accounts ({users.length})
                </h2>
                <div className="lc-scroll mt-4 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                  {users.map((u) => {
                    const isOnline =
                      u.is_active !== false &&
                      Boolean(u.last_seen_at && Date.now() - Date.parse(u.last_seen_at) <= 15 * 60_000);
                    return (
                      <div
                        key={u.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                isOnline ? "bg-emerald-400" : u.is_active === false ? "bg-rose-400" : "bg-slate-500"
                              }`}
                            />
                            <span className="truncate font-medium text-sm text-[#f5f0e8]">
                              {u.name || u.email}
                            </span>
                            {u.is_active === false && (
                              <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[9px] uppercase text-rose-300">
                                Suspended
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#a19e99]">
                            {u.email} · {u.saved_sets_count ?? 0} sets · Seen {relativeTime(u.last_seen_at)}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            onClick={() => void toggleUserSubscription(u)}
                            title="Toggle Pro subscription for Music History"
                            className={`rounded-full border px-3 py-1 font-mono text-[10px] uppercase ${
                              u.subscription_tier === "pro"
                                ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/20 text-[#ede9fe]"
                                : "border-white/20 text-[#a19e99] hover:text-white"
                            }`}
                          >
                            {u.subscription_tier === "pro" ? "✦ PRO" : "FREE"}
                          </button>
                          {u.role !== "admin" && (
                            <button
                              onClick={() => void toggleUserCurator(u)}
                              title="Low-Admin (Curator): allows tagging moods (multi-select), flagging title fixes & rejecting songs right inside /discover"
                              className={`rounded-full border px-3 py-1 font-mono text-[10px] uppercase transition ${
                                u.is_curator
                                  ? "border-amber-400/65 bg-amber-500/20 font-semibold text-amber-200"
                                  : "border-white/20 text-[#a19e99] hover:border-amber-400/50 hover:text-amber-200"
                              }`}
                            >
                              {u.is_curator ? "⚑ LOW-ADMIN" : "+ LOW-ADMIN"}
                            </button>
                          )}
                          <button
                            onClick={() => void toggleUserRole(u)}
                            className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase ${
                              u.role === "admin"
                                ? "border border-[#c4b5fd]/60 bg-[#c4b5fd]/15 text-[#ede9fe]"
                                : "border border-white/20 text-[#d6d0c7]"
                            }`}
                          >
                            {u.role}
                          </button>
                          <button
                            onClick={() => void toggleUserActive(u)}
                            className={`rounded-full border px-3 py-1 font-mono text-[10px] uppercase ${
                              u.is_active === false
                                ? "border-emerald-400/50 text-emerald-300"
                                : "border-rose-500/40 text-rose-300"
                            }`}
                          >
                            {u.is_active === false ? "Activate" : "Suspend"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {settings && (
              <div className="chrome-panel grid gap-3 rounded-3xl p-6 md:grid-cols-2 lg:grid-cols-3">
                <label className="flex items-center justify-between rounded-2xl border border-white/10 p-4 text-sm">
                  <span>Guest Sets Before Sign-In</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={settings.free_sets_limit}
                    onChange={(e) => void toggleSetting("free_sets_limit", Number(e.target.value) || 3)}
                    className="w-16 rounded-full border border-white/20 bg-black/50 px-3 py-1 text-right font-mono text-xs"
                  />
                </label>
                <label className="flex items-center justify-between rounded-2xl border border-white/10 p-4 text-sm">
                  <span>Crossfade (ms)</span>
                  <input
                    type="number"
                    step={250}
                    min={500}
                    max={5000}
                    value={settings.crossfade_ms}
                    onChange={(e) => void toggleSetting("crossfade_ms", Number(e.target.value) || 1500)}
                    className="w-20 rounded-full border border-white/20 bg-black/50 px-3 py-1 text-right font-mono text-xs"
                  />
                </label>
                {(
                  [
                    ["instant_learn_enabled", "Instant-Learn Seeks"],
                    ["ai_mode_enabled", "AI Party Generator"],
                    ["guest_mode_enabled", "Guest Mode Enabled"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="flex items-center justify-between rounded-2xl border border-white/10 p-4 text-sm">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings[k])}
                      onChange={(e) => void toggleSetting(k, e.target.checked)}
                      className="h-4 w-4 accent-[#c4b5fd]"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: HOOK TUNING CONSENSUS */}
        {tab === "tuning" && (
          <div className="mt-7 space-y-6">
            <div className="chrome-panel rounded-3xl p-6">
              <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                Pending Crowd Consensus ({consensus.length})
              </h2>
              {consensus.length === 0 ? (
                <p className="mt-3 text-sm text-[#a19e99]">
                  No pending crowd votes yet. Listeners tuning tracks on /tune or dragging the
                  waveform appear here.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {consensus.map((item) => (
                    <div
                      key={item.song_id}
                      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/12 bg-black/35 p-4"
                    >
                      <div>
                        <div className="font-display text-lg font-bold text-[#f5f0e8]">{item.title}</div>
                        <div className="text-xs text-[#a19e99]">
                          {item.artist} · {item.vote_count} vote(s) · Current:{" "}
                          {fmtTime(item.current_entry_sec)}–
                          {item.current_exit_sec ? fmtTime(item.current_exit_sec) : "END"} · Suggested:{" "}
                          <span className="text-[#c4b5fd]">
                            {item.suggested_entry_sec !== null ? fmtTime(item.suggested_entry_sec) : "—"} →{" "}
                            {item.suggested_exit_sec !== null ? fmtTime(item.suggested_exit_sec) : "—"}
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
                          className="chrome-cta-primary rounded-full px-4 py-2 font-display text-xs font-bold uppercase"
                        >
                          Apply
                        </button>
                        <button
                          onClick={() => void handleTuneDecision("dismiss", item.song_id)}
                          className="rounded-full border border-white/20 px-4 py-2 text-xs text-[#d6d0c7]"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="chrome-panel rounded-3xl p-6">
              <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                Unsure Tracks ({unsureSongs.length})
              </h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {unsureSongs.slice(0, 18).map((s) => (
                  <div key={s.song_id} className="rounded-2xl border border-white/10 bg-black/30 p-4">
                    <div className="truncate font-display text-base font-bold">{s.title}</div>
                    <div className="truncate text-xs text-[#a19e99]">{s.artist}</div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="font-mono text-xs text-[#c4b5fd]">
                        {fmtTime(s.entry_sec)}–{s.exit_sec ? fmtTime(s.exit_sec) : "END"}
                      </span>
                      <button
                        onClick={() => setEditingSong(s)}
                        className="rounded-full border border-white/20 px-3 py-1 text-xs"
                      >
                        Edit Hook
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: SONG REQUESTS */}
        {tab === "requests" && (
          <div className="chrome-panel mt-7 rounded-3xl p-6">
            <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">Song Requests Queue</h2>
            <p className="mt-1 text-xs text-[#a19e99]">
              1-click auto-fulfill discovers the track and adds it directly into your audio-only
              catalog.
            </p>
            <div className="mt-5 space-y-3">
              {requests.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/12 bg-black/35 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-base font-bold text-[#f5f0e8]">{r.text}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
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
                    <div className="mt-1 font-mono text-[11px] text-[#a19e99]">
                      Source: {r.source} · {relativeTime(r.created_at)}
                      {r.fulfilled_song_id ? ` · Added as ${r.fulfilled_song_id}` : ""}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {r.status === "pending" ? (
                      <>
                        <button
                          onClick={() => void handleRequestAction(r.id, "fulfill-auto")}
                          className="chrome-cta-primary rounded-full px-4 py-2 font-display text-xs font-bold uppercase"
                        >
                          ⚡ Auto-Fulfill
                        </button>
                        <button
                          onClick={() => void handleRequestAction(r.id, "archive")}
                          className="rounded-full border border-white/20 px-4 py-2 text-xs text-[#d6d0c7]"
                        >
                          Archive
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => void handleRequestAction(r.id, "reopen")}
                        className="rounded-full border border-white/20 px-4 py-2 text-xs text-[#d6d0c7]"
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB: USER SEARCHED SONGS (FROM PLAY NEXT) */}
        {tab === "searches" && (
          <div className="chrome-panel mt-7 rounded-3xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                  User Searched &amp; Queued Music ({userSearches.length})
                </h2>
                <p className="mt-1 text-xs text-[#a19e99]">
                  Every YouTube / streaming song listeners search and queue through &ldquo;Play Next&rdquo; is saved here automatically so you can preview, organize into playlists, or remove it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadUserSearches()}
                className="rounded-full border border-white/20 px-4 py-1.5 font-mono text-xs text-[#d6d0c7] hover:text-white"
              >
                ↻ Refresh
              </button>
            </div>

            {userSearches.length === 0 ? (
              <p className="mt-6 text-sm text-[#a19e99]">
                No user-searched Play Next tracks recorded yet.
              </p>
            ) : (
              <div className="mt-5 space-y-2.5">
                {userSearches.map((item) => (
                  <div
                    key={item.song_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {item.artwork_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.artwork_url}
                          alt={item.title}
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                      ) : (
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 font-mono text-xs text-[#c4b5fd]">
                          ♪
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                            {item.title}
                          </span>
                          <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5 font-mono text-[9px] uppercase text-[#ede9fe]">
                            {item.platform_label || "YouTube"}
                          </span>
                          <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[9px] text-[#d6d0c7]">
                            {item.count}× queued
                          </span>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-[#a19e99]">
                          {item.artist} · {item.youtube_id}
                          {item.query ? ` · query: "${item.query}"` : ""} · {relativeTime(item.last_queued_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setAuditionTrack({
                            ytId: item.youtube_id,
                            title: item.title,
                            artist: item.artist,
                          })
                        }
                        className="rounded-full border border-[#c4b5fd]/40 px-3 py-1 text-[11px] text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                      >
                        ▶ Audio
                      </button>
                      {playlists.length > 0 && (
                        <select
                          aria-label={`Add ${item.title} to playlist`}
                          defaultValue=""
                          onChange={(e) => {
                            const val = e.target.value;
                            e.target.value = "";
                            if (val) {
                              void fetch("/api/admin/playlists", {
                                method: "PATCH",
                                headers: { "content-type": "application/json" },
                                body: JSON.stringify({ id: val, add_song_id: item.song_id }),
                              }).then(async (r) => {
                                if (r.ok) {
                                  const plName = playlists.find((p) => p.id === val)?.title ?? "playlist";
                                  notify(`Added "${item.title}" to "${plName}"`);
                                  await loadPlaylists();
                                }
                              });
                            }
                          }}
                          className="rounded-full border border-[#c4b5fd]/35 bg-black/60 px-2.5 py-1 text-[11px] text-[#ede9fe]"
                        >
                          <option value="">＋ Playlist</option>
                          {playlists.map((pl) => (
                            <option key={pl.id} value={pl.id}>
                              {pl.title}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(
                            `/api/admin/user-searches?song_id=${encodeURIComponent(item.song_id)}`,
                            { method: "DELETE" },
                          );
                          notify(`Removed "${item.title}" from user searches log`);
                          await loadUserSearches();
                        }}
                        className="rounded-full border border-rose-500/40 px-3 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: USERS LIKED SONGS */}
        {tab === "likes" && (
          <div className="mt-7 space-y-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <KpiCard
                label="Total Liked Saves"
                value={adminLikes?.summary.totalLikes ?? 0}
                hint="Across all registered listeners"
              />
              <KpiCard
                label="Users With Likes"
                value={adminLikes?.summary.usersWithLikes ?? 0}
                hint="Active taste profiles"
              />
              <KpiCard
                label="Unique Songs Liked"
                value={adminLikes?.summary.uniqueSongsLiked ?? 0}
                hint="Saved to VYBE Liked Songs"
              />
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  Most Liked Songs
                </h2>
                <p className="mt-1 text-xs text-[#a19e99]">
                  Tracks saved most frequently by VYBE listeners.
                </p>
                {!adminLikes?.topSongs.length ? (
                  <p className="mt-5 text-sm text-[#7c7873]">No liked songs recorded yet.</p>
                ) : (
                  <ol className="mt-4 divide-y divide-white/[0.08]">
                    {adminLikes.topSongs.slice(0, 25).map((song, idx) => (
                      <li key={song.song_id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-6 font-mono text-xs text-[#7c7873]">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-display text-sm font-bold text-[#f5f0e8]">
                              {song.title}
                            </div>
                            <div className="truncate text-xs text-[#a19e99]">
                              {song.artist} · {song.liked_by.slice(0, 2).join(", ")}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-rose-400/40 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200">
                          ♥ {song.likes_count}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="chrome-panel rounded-3xl p-6">
                <h2 className="font-display text-xl font-bold text-[#f5f0e8]">
                  Liked Songs By User
                </h2>
                <p className="mt-1 text-xs text-[#a19e99]">
                  Expand any user to inspect their saved Liked Songs library.
                </p>
                {!adminLikes?.users.length ? (
                  <p className="mt-5 text-sm text-[#7c7873]">No users have liked songs yet.</p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {adminLikes.users.map((u) => {
                      const open = expandedLikeUser === u.user_id;
                      return (
                        <div
                          key={u.user_id}
                          className="rounded-2xl border border-white/10 bg-black/35 p-4"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedLikeUser(open ? null : u.user_id)}
                            className="flex w-full items-center justify-between gap-3 text-left"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-display text-base font-bold text-[#f5f0e8]">
                                {u.name || u.email}
                              </div>
                              <div className="truncate font-mono text-[11px] text-[#a19e99]">
                                {u.email} · Updated {relativeTime(u.updated_at)}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-3 py-1 font-mono text-[11px] text-[#ede9fe]">
                              ♥ {u.liked_count} {open ? "▲" : "▼"}
                            </span>
                          </button>

                          {open && (
                            <ol className="mt-3 max-h-72 space-y-1 overflow-y-auto border-t border-white/10 pt-3 lc-scroll">
                              {u.songs.map((s, idx) => (
                                <li
                                  key={`${s.song_id}-${idx}`}
                                  className="flex items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-xs hover:bg-white/[0.04]"
                                >
                                  <span className="truncate text-[#f5f0e8]">
                                    <span className="mr-2 font-mono text-[#7c7873]">
                                      {idx + 1}.
                                    </span>
                                    {s.title}
                                  </span>
                                  <span className="shrink-0 truncate text-[#a19e99]">
                                    {s.artist}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB: MOST PLAYED RANK CARD CONTROLS */}
        {tab === "topcard" && (
          <div className="mt-7 space-y-6">
            <div className="chrome-panel space-y-5 rounded-3xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                    Most Played Songs Card (Main Frontend)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#a19e99]">
                    Show or hide the ranked Most Played card on the home page, and switch between real live Supabase stats or custom admin values.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={topCardBusy}
                  onClick={() =>
                    void saveTopCardCfg(
                      { ...topCardCfg, enabled: !topCardCfg.enabled },
                      !topCardCfg.enabled ? "Most Played card turned ON" : "Most Played card hidden from homepage",
                    )
                  }
                  className={`rounded-full border px-5 py-2 font-display text-xs font-bold uppercase tracking-wider transition ${
                    topCardCfg.enabled
                      ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-200"
                      : "border-white/20 bg-white/10 text-[#a19e99]"
                  }`}
                >
                  {topCardCfg.enabled ? "● Visible (ON)" : "○ Hidden (OFF)"}
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-xs text-[#a19e99] sm:col-span-2">
                  Card Title
                  <input
                    value={topCardCfg.title}
                    onChange={(e) => setTopCardCfg((p) => ({ ...p, title: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2 text-sm text-white"
                  />
                </label>
                <label className="text-xs text-[#a19e99]">
                  Max Songs (1–10)
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={topCardCfg.limit}
                    onChange={(e) => setTopCardCfg((p) => ({ ...p, limit: Math.min(10, Math.max(1, Number(e.target.value) || 5)) }))}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2 text-sm text-white"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setTopCardCfg((p) => ({ ...p, useCustomValues: false }))}
                  className={`rounded-full border px-4 py-1.5 font-mono text-xs transition ${
                    !topCardCfg.useCustomValues
                      ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                      : "border-white/15 text-[#a19e99]"
                  }`}
                >
                  Use Real Live Data
                </button>
                <button
                  type="button"
                  onClick={() => setTopCardCfg((p) => ({ ...p, useCustomValues: true }))}
                  className={`rounded-full border px-4 py-1.5 font-mono text-xs transition ${
                    topCardCfg.useCustomValues
                      ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]"
                      : "border-white/15 text-[#a19e99]"
                  }`}
                >
                  Use Custom Admin Values
                </button>
                <button
                  type="button"
                  disabled={topCardBusy}
                  onClick={() => void saveTopCardCfg(topCardCfg)}
                  className="chrome-cta-primary ml-auto rounded-full px-6 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                >
                  {topCardBusy ? "Saving…" : "Save Settings"}
                </button>
              </div>
            </div>

            {/* Custom Entries Builder */}
            <div className="chrome-panel space-y-4 rounded-3xl p-6">
              <div>
                <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Custom Ranked Entries</h3>
                <p className="text-xs text-[#a19e99]">
                  Used when &ldquo;Use Custom Admin Values&rdquo; is selected.
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-5">
                <select
                  value={tcSongId}
                  onChange={(e) => setTcSongId(e.target.value)}
                  className="rounded-xl border border-white/15 bg-black/55 px-3 py-2 text-xs text-white sm:col-span-2"
                >
                  <option value="">Select song…</option>
                  {allSongs.map((s) => (
                    <option key={s.song_id} value={s.song_id}>
                      {s.title} — {s.artist}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={tcRank}
                  onChange={(e) => setTcRank(Number(e.target.value) || 1)}
                  placeholder="Rank #"
                  className="rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={tcPlays}
                  onChange={(e) => setTcPlays(Number(e.target.value) || 0)}
                  placeholder="Plays"
                  className="rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    value={tcLikes}
                    onChange={(e) => setTcLikes(Number(e.target.value) || 0)}
                    placeholder="Likes"
                    className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={!tcSongId}
                    onClick={() => {
                      const nextEntries = [
                        ...topCardCfg.customEntries.filter((x) => x.song_id !== tcSongId),
                        { song_id: tcSongId, rank: tcRank, plays: tcPlays, likes: tcLikes },
                      ].sort((a, b) => a.rank - b.rank);
                      const nextCfg = { ...topCardCfg, customEntries: nextEntries };
                      setTopCardCfg(nextCfg);
                      setTcSongId("");
                      setTcRank(nextEntries.length + 1);
                      void saveTopCardCfg(nextCfg, "Added custom ranked song!");
                    }}
                    className="shrink-0 rounded-xl bg-[#c4b5fd] px-3 py-2 font-display text-xs font-bold text-[#0a0a0c] disabled:opacity-40"
                  >
                    + Add
                  </button>
                </div>
              </div>

              {topCardCfg.customEntries.length === 0 ? (
                <p className="text-xs text-[#7c7873]">No custom entries added yet.</p>
              ) : (
                <ol className="divide-y divide-white/[0.06] text-xs">
                  {topCardCfg.customEntries.map((entry) => {
                    const s = allSongs.find((x) => x.song_id === entry.song_id);
                    return (
                      <li key={entry.song_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <span className="mr-2 font-mono font-bold text-[#c4b5fd]">#{entry.rank}</span>
                          <span className="font-bold text-[#f5f0e8]">{s?.title || entry.song_id}</span>
                          <span className="ml-2 text-[#7c7873]">{s?.artist || ""}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px]">
                          <span className="text-[#d6d0c7]">▶ {entry.plays.toLocaleString()}</span>
                          <span className="text-rose-300">♥ {entry.likes.toLocaleString()}</span>
                          <button
                            type="button"
                            onClick={() => {
                              const nextCfg = {
                                ...topCardCfg,
                                customEntries: topCardCfg.customEntries.filter((x) => x.song_id !== entry.song_id),
                              };
                              setTopCardCfg(nextCfg);
                              void saveTopCardCfg(nextCfg, "Removed custom entry");
                            }}
                            className="rounded-full border border-white/15 px-2.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/15"
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        )}

        {/* TAB: USER BUG REPORTS */}
        {tab === "reports" && (
          <div className="mt-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                  User Bug &amp; Malfunction Reports
                </h2>
                <p className="mt-0.5 text-xs text-[#a19e99]">
                  Reports submitted directly from users&apos; Profile pages.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadBugReports()}
                className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-4 py-2 font-mono text-xs text-[#ede9fe]"
              >
                Refresh Reports
              </button>
            </div>

            {bugReports.length === 0 ? (
              <div className="chrome-panel rounded-3xl p-8 text-center text-sm text-[#7c7873]">
                No error reports submitted yet.
              </div>
            ) : (
              <ul className="space-y-3">
                {bugReports.map((r) => (
                  <li key={r.id} className="chrome-panel flex flex-wrap items-start justify-between gap-4 rounded-3xl p-5">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          r.status === "open" ? "bg-amber-400/20 text-amber-200" : "bg-emerald-400/20 text-emerald-300"
                        }`}>
                          {r.status}
                        </span>
                        <span className="rounded-full border border-white/15 px-2.5 py-0.5 font-mono text-[10px] uppercase text-[#c4b5fd]">
                          {r.category}
                        </span>
                        <span className="font-mono text-[10px] text-[#7c7873]">
                          {r.user_email || "Guest"} · {relativeTime(r.created_at)}
                        </span>
                      </div>
                      <p className="text-sm text-[#f5f0e8]">{r.message}</p>
                      {r.page_url && (
                        <p className="truncate font-mono text-[10px] text-[#7c7873]">{r.page_url}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const nextStatus = r.status === "open" ? "resolved" : "open";
                          const res = await fetch("/api/admin/reports", {
                            method: "PATCH",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ id: r.id, status: nextStatus }),
                          });
                          if (res.ok) {
                            const j = (await res.json()) as { reports?: typeof bugReports };
                            if (j.reports) setBugReports(j.reports);
                            notify(`Marked report ${nextStatus}`);
                          }
                        }}
                        className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-3 py-1.5 font-mono text-[10px] text-[#ede9fe]"
                      >
                        {r.status === "open" ? "Mark Resolved" : "Reopen"}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/admin/reports?id=${encodeURIComponent(r.id)}`, {
                            method: "DELETE",
                          });
                          if (res.ok) {
                            const j = (await res.json()) as { reports?: typeof bugReports };
                            if (j.reports) setBugReports(j.reports);
                            notify("Deleted report");
                          }
                        }}
                        className="rounded-full border border-white/15 px-3 py-1.5 font-mono text-[10px] text-rose-300 hover:bg-rose-500/15"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* TAB: CATALOGUE INGESTION, SOURCES, APPROVAL, DEDUPE & MOODS */}
        {tab === "catalogue" && (
          <div className="mt-7 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                  Catalogue Research &amp; Metadata Console
                </h2>
                <p className="mt-0.5 text-xs text-[#a19e99]">
                  Spotify primary metadata (when credentials are set) + Deezer/iTunes &amp; official YouTube label channels. Preserves all playlists, likes &amp; listening history.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadCatalogue()}
                disabled={catBusy}
                className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-4 py-2 font-mono text-xs text-[#ede9fe] hover:bg-[#c4b5fd]/25 disabled:opacity-50"
              >
                {catBusy ? "Working…" : "Refresh Console"}
              </button>
            </div>

            {catData && (
              <>
                {!catData.spotifyConfigured && (
                  <div className="rounded-2xl border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-xs text-amber-200">
                    Spotify credentials (<code>SPOTIFY_CLIENT_ID</code> / <code>SPOTIFY_CLIENT_SECRET</code>) are not configured yet. Pipeline is using permitted Deezer/iTunes metadata &amp; official YouTube labels with zero invented data. Add Spotify keys in Vercel / <code>.env.local</code> to enable Spotify as primary metadata reference.
                  </div>
                )}

                {/* Import Analytics KPIs */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <KpiCard label="Active Official" value={catData.analytics.totalActiveSongs} hint="Verified >=60s" />
                  <KpiCard label="Spotify Enriched" value={catData.analytics.spotifyEnrichedCount} hint={catData.spotifyConfigured ? "Connected" : "Keys not set"} />
                  <KpiCard label="ISRC Verified" value={catData.analytics.isrcVerifiedCount} hint="Exact track IDs" />
                  <KpiCard label="Pending Approval" value={catData.analytics.pendingApprovalCount} hint="Review queue" />
                  <KpiCard label="Duplicate Groups" value={catData.analytics.duplicateGroupsCount} hint="ISRC + metadata" />
                </div>

                {/* Popular Official Import & Metadata Enrichment Controls */}
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="chrome-panel space-y-4 rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Run Popular Official Import</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-xs text-[#a19e99]">
                        Max new tracks
                        <input
                          type="number"
                          min={2}
                          max={25}
                          value={catImportMax}
                          onChange={(e) => setCatImportMax(Number(e.target.value) || 8)}
                          className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="text-xs text-[#a19e99]">
                        Min YouTube views
                        <input
                          type="number"
                          min={100000}
                          step={100000}
                          value={catMinViews}
                          onChange={(e) => setCatMinViews(Number(e.target.value) || 500000)}
                          className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white"
                        />
                      </label>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#d6d0c7]">
                      <input
                        type="checkbox"
                        checked={catRequireApproval}
                        onChange={(e) => setCatRequireApproval(e.target.checked)}
                      />
                      Send newly imported songs to Approval Queue first
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={catBusy}
                        onClick={() =>
                          void callCatalogueAction(
                            { action: "import", maxNewImports: catImportMax, minViews: catMinViews, requireApproval: catRequireApproval },
                            "Completed official popular import run!",
                          )
                        }
                        className="chrome-cta-primary rounded-full px-5 py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                      >
                        {catBusy ? "Importing…" : "Import Popular Official Songs"}
                      </button>
                      <button
                        type="button"
                        disabled={catBusy}
                        onClick={() =>
                          void callCatalogueAction(
                            { action: "enrich", limit: 20 },
                            "Enriched metadata & moods for 20 catalog songs!",
                          )
                        }
                        className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/15 px-5 py-2.5 font-display text-xs font-bold uppercase tracking-wider text-[#ede9fe] hover:bg-[#c4b5fd]/25 disabled:opacity-50"
                      >
                        Enrich Next 20 Songs
                      </button>
                    </div>
                  </div>

                  {/* Source & Mood Breakdown */}
                  <div className="chrome-panel space-y-4 rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Metadata Sources &amp; Moods</h3>
                    <div>
                      <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">By Metadata Source</p>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(catData.analytics.sourceBreakdown).map(([k, v]) => (
                          <span key={k} className="rounded-full border border-white/12 bg-black/35 px-2.5 py-1 font-mono text-[11px] text-[#d6d0c7]">
                            {k}: <strong className="text-[#c4b5fd]">{v}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">By Mood Tag</p>
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(catData.analytics.moodBreakdown)
                          .sort((a, b) => b[1] - a[1])
                          .map(([k, v]) => (
                            <span key={k} className="rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/10 px-2.5 py-1 font-mono text-[11px] text-[#ede9fe]">
                              {k}: <strong>{v}</strong>
                            </span>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Official Source Management */}
                <div className="chrome-panel space-y-4 rounded-3xl p-6">
                  <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Official Source Management</h3>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {catData.sources.map((src) => (
                      <div key={src.id} className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/35 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-[#f5f0e8]">{src.label}</div>
                          <div className="truncate font-mono text-[10px] text-[#7c7873]">{src.languages.join(", ")} · {src.kind}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void callCatalogueAction({ action: "toggle_source", sourceId: src.id }, `Toggled ${src.label}`)}
                            className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-bold ${
                              src.enabled ? "bg-emerald-400/20 text-emerald-300" : "bg-white/10 text-[#7c7873]"
                            }`}
                          >
                            {src.enabled ? "ON" : "OFF"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void callCatalogueAction({ action: "delete_source", sourceId: src.id }, `Removed ${src.label}`)}
                            className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/15"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                    <input value={newSrcLabel} onChange={(e) => setNewSrcLabel(e.target.value)} placeholder="New label / artist channel" className="flex-1 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs text-white" />
                    <input value={newSrcQuery} onChange={(e) => setNewSrcQuery(e.target.value)} placeholder="Search query hint" className="flex-1 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs text-white" />
                    <input value={newSrcLang} onChange={(e) => setNewSrcLang(e.target.value)} placeholder="hindi" className="w-28 rounded-full border border-white/15 bg-black/45 px-4 py-2 text-xs text-white" />
                    <button
                      type="button"
                      disabled={!newSrcLabel.trim() || catBusy}
                      onClick={() => {
                        void callCatalogueAction(
                          {
                            action: "save_source",
                            source: {
                              label: newSrcLabel.trim(),
                              queryHint: newSrcQuery.trim() || `${newSrcLabel.trim()} official song`,
                              languages: [newSrcLang.trim().toLowerCase() || "hindi"],
                              enabled: true,
                              priority: 78,
                              kind: "label",
                            },
                          },
                          `Added official source "${newSrcLabel.trim()}"`,
                        );
                        setNewSrcLabel("");
                        setNewSrcQuery("");
                      }}
                      className="rounded-full bg-[#c4b5fd] px-4 py-2 font-display text-xs font-bold text-[#0a0a0c] disabled:opacity-40"
                    >
                      + Add Source
                    </button>
                  </div>
                </div>

                {/* Song Approval Queue & Duplicate Detection */}
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
                      Song Approval Queue ({catData.pendingApproval.length})
                    </h3>
                    {catData.pendingApproval.length === 0 ? (
                      <p className="mt-3 text-xs text-[#7c7873]">No pending songs waiting for approval.</p>
                    ) : (
                      <ul className="mt-3 space-y-2.5">
                        {catData.pendingApproval.map((s) => (
                          <li key={s.song_id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 p-3">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold text-[#f5f0e8]">{s.title}</div>
                              <div className="truncate text-[11px] text-[#a19e99]">
                                {s.artist} · {s.official_channel || s.metadata_source}
                                {s.youtube_views ? ` · ${s.youtube_views.toLocaleString()} views` : ""}
                              </div>
                            </div>
                            <div className="flex shrink-0 gap-1.5">
                              <button
                                type="button"
                                onClick={() => void callCatalogueAction({ action: "approve", songId: s.song_id }, `Approved "${s.title}"`)}
                                className="rounded-full bg-emerald-400/20 px-3 py-1 font-mono text-[10px] font-bold text-emerald-300"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void callCatalogueAction({ action: "reject", songId: s.song_id }, `Rejected "${s.title}"`)}
                                className="rounded-full bg-rose-500/20 px-3 py-1 font-mono text-[10px] font-bold text-rose-300"
                              >
                                Reject
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">
                      Duplicate Detection ({catData.duplicates.length})
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#a19e99]">
                      Matches ISRC first, then YouTube ID, then normalized title/artist (preserves remixes &amp; live versions). Merging preserves all user playlists &amp; likes.
                    </p>
                    {catData.duplicates.length === 0 ? (
                      <p className="mt-3 text-xs text-emerald-300">Clean — zero duplicates detected!</p>
                    ) : (
                      <ul className="mt-3 space-y-2.5">
                        {catData.duplicates.slice(0, 12).map((g) => (
                          <li key={`${g.reason}-${g.key}`} className="rounded-2xl border border-amber-400/25 bg-black/35 p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#f5f0e8]">{g.keepSong.title}</span>
                              <span className="rounded-full bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] text-amber-200">{g.reason}</span>
                            </div>
                            {g.duplicates.map((d) => (
                              <div key={d.song_id} className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                                <span className="truncate text-[11px] text-[#a19e99]">dup: {d.title} — {d.artist}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void callCatalogueAction(
                                      { action: "merge_duplicate", keepSongId: g.keepSong.song_id, duplicateSongId: d.song_id },
                                      `Merged "${d.title}" safely (playlists & likes preserved)`,
                                    )
                                  }
                                  className="shrink-0 rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-2.5 py-1 font-mono text-[10px] text-[#ede9fe]"
                                >
                                  Merge Safely
                                </button>
                              </div>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Inline Category & Mood Correction */}
                <div className="chrome-panel space-y-3 rounded-3xl p-6">
                  <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Quick Category &amp; Mood Correction</h3>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <select
                      value={moodEditSongId}
                      onChange={(e) => {
                        const id = e.target.value;
                        setMoodEditSongId(id);
                        const s = allSongs.find((x) => x.song_id === id);
                        if (s) {
                          setMoodEditLang(s.language);
                          setMoodEditSubtype(s.subtype);
                          setMoodEditTags((s.tags ?? []).filter((t) => t.startsWith("mood:")).map((t) => t.slice(5)));
                        }
                      }}
                      className="rounded-xl border border-white/15 bg-black/55 px-3 py-2 text-xs text-white"
                    >
                      <option value="">Select a song to edit…</option>
                      {allSongs.map((s) => (
                        <option key={s.song_id} value={s.song_id}>
                          {s.title} — {s.artist}
                        </option>
                      ))}
                    </select>
                    <input value={moodEditLang} onChange={(e) => setMoodEditLang(e.target.value)} placeholder="Language (hindi, english, assamese…)" className="rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white" />
                    <input value={moodEditSubtype} onChange={(e) => setMoodEditSubtype(e.target.value)} placeholder="Subtype (pop, chill, romantic, hiphop…)" className="rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white" />
                  </div>
                  {moodEditSongId && (
                    <div className="space-y-3 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        {catData.availableMoods.map((m) => {
                          const on = moodEditTags.includes(m);
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setMoodEditTags((prev) => (on ? prev.filter((x) => x !== m) : [...prev, m]))}
                              className={`rounded-full border px-3 py-1 font-mono text-[10px] transition ${
                                on ? "border-[#c4b5fd] bg-[#c4b5fd] font-bold text-[#0a0a0c]" : "border-white/15 text-[#a19e99]"
                              }`}
                            >
                              {m}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        disabled={catBusy}
                        onClick={() =>
                          void callCatalogueAction(
                            { action: "update_mood", songId: moodEditSongId, language: moodEditLang, subtype: moodEditSubtype, moods: moodEditTags },
                            "Updated song category & mood tags!",
                          )
                        }
                        className="rounded-full bg-[#c4b5fd] px-5 py-2 font-display text-xs font-bold text-[#0a0a0c]"
                      >
                        Save Category &amp; Moods
                      </button>
                    </div>
                  )}
                </div>

                {/* Import Run Analytics History */}
                {catData.history.length > 0 && (
                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Recent Import &amp; Enrichment Runs</h3>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 font-mono text-[10px] uppercase text-[#7c7873]">
                          <tr>
                            <th className="py-2 pr-3">When</th>
                            <th className="py-2 pr-3">Mode</th>
                            <th className="py-2 pr-3">Sources</th>
                            <th className="py-2 pr-2 text-right">Imported</th>
                            <th className="py-2 pr-2 text-right">Enriched</th>
                            <th className="py-2 text-right">Filtered</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {catData.history.slice(0, 8).map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 pr-3 font-mono text-[10px] text-[#a19e99]">{relativeTime(r.ran_at)}</td>
                              <td className="py-2 pr-3 font-mono uppercase text-[#c4b5fd]">{r.mode}</td>
                              <td className="py-2 pr-3 text-[#d6d0c7]">{r.sources_used.join(", ")}</td>
                              <td className="py-2 pr-2 text-right font-mono text-emerald-300">{r.imported}</td>
                              <td className="py-2 pr-2 text-right font-mono text-[#ede9fe]">{r.enriched}</td>
                              <td className="py-2 text-right font-mono text-[#7c7873]">{r.skipped_short + r.skipped_unofficial + r.duplicates_found}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB: REAL ANALYTICS */}
        {tab === "analytics" && (
          <div className="mt-7 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                  Real Listening Analytics (Last 30 Days)
                </h2>
                <p className="mt-0.5 text-xs text-[#a19e99]">
                  Live data from Supabase playback events &amp; saved liked sets. Songs with skip rate &ge;45% automatically drop in recommendation priority for 7 days.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAnalytics()}
                disabled={analyticsBusy}
                className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-4 py-2 font-mono text-xs text-[#ede9fe] transition hover:bg-[#c4b5fd]/25 disabled:opacity-50"
              >
                {analyticsBusy ? "Refreshing…" : "Refresh Analytics"}
              </button>
            </div>

            {!analytics ? (
              <div className="chrome-panel rounded-3xl p-8 text-center text-sm text-[#a19e99]">
                {analyticsBusy ? "Loading live analytics from Supabase…" : "No analytics loaded yet."}
              </div>
            ) : (
              <>
                {/* 6 KPI Summary Cards */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
                  <KpiCard label="Total Plays" value={analytics.summary.totalPlays} hint="30d plays" />
                  <KpiCard label="Completions" value={analytics.summary.totalCompletions} hint="Finished naturally" />
                  <KpiCard label="Total Skips" value={analytics.summary.totalSkips} hint="30d skips" />
                  <KpiCard label="Total Likes" value={analytics.summary.totalLikes} hint="Saved likes" />
                  <KpiCard label="Completion Rate" value={`${analytics.summary.completionRate}%`} hint="Completions / plays" />
                  <KpiCard label="Skip Rate" value={`${analytics.summary.skipRate}%`} hint="Skips / attempts" />
                </div>

                {/* Daily (7d) & Weekly (4w) Bar Charts */}
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Daily Stats (Last 7 Days)</h3>
                    <div className="mt-5 flex h-44 items-end gap-2.5">
                      {analytics.daily.map((d) => {
                        const maxV = Math.max(1, ...analytics.daily.map((x) => Math.max(x.plays, x.skips)));
                        const playH = Math.round((d.plays / maxV) * 100);
                        const skipH = Math.round((d.skips / maxV) * 100);
                        return (
                          <div key={d.label} className="flex flex-1 flex-col items-center gap-1.5">
                            <div className="flex h-32 w-full items-end justify-center gap-1">
                              <div
                                title={`${d.plays} plays`}
                                className="w-2.5 rounded-t-full bg-[#c4b5fd] transition-all"
                                style={{ height: `${Math.max(d.plays ? 6 : 2, playH)}%` }}
                              />
                              <div
                                title={`${d.skips} skips`}
                                className="w-2.5 rounded-t-full bg-rose-400/75 transition-all"
                                style={{ height: `${Math.max(d.skips ? 6 : 2, skipH)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[10px] text-[#a19e99]">{d.label}</span>
                            <span className="font-mono text-[9px] text-[#7c7873]">{d.plays}/{d.skips}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 flex gap-4 font-mono text-[10px] text-[#a19e99]">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#c4b5fd]" /> Plays</span>
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400/75" /> Skips</span>
                    </div>
                  </div>

                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Weekly Stats (Last 4 Weeks)</h3>
                    <div className="mt-5 flex h-44 items-end gap-4">
                      {analytics.weekly.map((w) => {
                        const maxV = Math.max(1, ...analytics.weekly.map((x) => Math.max(x.plays, x.skips)));
                        const playH = Math.round((w.plays / maxV) * 100);
                        const skipH = Math.round((w.skips / maxV) * 100);
                        const compH = Math.round((w.completions / maxV) * 100);
                        return (
                          <div key={w.label} className="flex flex-1 flex-col items-center gap-1.5">
                            <div className="flex h-32 w-full items-end justify-center gap-1.5">
                              <div
                                title={`${w.plays} plays`}
                                className="w-4 rounded-t-full bg-[#c4b5fd] transition-all"
                                style={{ height: `${Math.max(w.plays ? 6 : 2, playH)}%` }}
                              />
                              <div
                                title={`${w.completions} completions`}
                                className="w-4 rounded-t-full bg-emerald-400/80 transition-all"
                                style={{ height: `${Math.max(w.completions ? 6 : 2, compH)}%` }}
                              />
                              <div
                                title={`${w.skips} skips`}
                                className="w-4 rounded-t-full bg-rose-400/75 transition-all"
                                style={{ height: `${Math.max(w.skips ? 6 : 2, skipH)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[10px] text-[#a19e99]">{w.label}</span>
                            <span className="font-mono text-[9px] text-[#7c7873]">
                              {w.plays}p · {w.completions}c · {w.skips}s
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 flex gap-4 font-mono text-[10px] text-[#a19e99]">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#c4b5fd]" /> Plays</span>
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-400/80" /> Completed</span>
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400/75" /> Skips</span>
                    </div>
                  </div>
                </div>

                {/* Most Played & Most Liked */}
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Most Played Songs</h3>
                    {analytics.mostPlayed.length === 0 ? (
                      <p className="mt-4 text-xs text-[#7c7873]">No play events recorded yet.</p>
                    ) : (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-white/10 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                            <tr>
                              <th className="py-2 pr-3">Song</th>
                              <th className="py-2 pr-2 text-right">Plays</th>
                              <th className="py-2 pr-2 text-right">Comp%</th>
                              <th className="py-2 text-right">Skip%</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {analytics.mostPlayed.map((s) => (
                              <tr key={s.song_id}>
                                <td className="py-2 pr-3">
                                  <div className="font-medium text-[#f5f0e8]">{s.title}</div>
                                  <div className="text-[11px] text-[#7c7873]">{s.artist}</div>
                                </td>
                                <td className="py-2 pr-2 text-right font-mono text-[#c4b5fd]">{s.plays}</td>
                                <td className="py-2 pr-2 text-right font-mono text-emerald-300">{s.completionRate}%</td>
                                <td className="py-2 text-right font-mono text-rose-300">{s.skipRate}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Most Liked Songs</h3>
                    {analytics.mostLiked.length === 0 ? (
                      <p className="mt-4 text-xs text-[#7c7873]">No liked songs saved yet.</p>
                    ) : (
                      <ul className="mt-4 divide-y divide-white/[0.06] text-xs">
                        {analytics.mostLiked.map((s) => (
                          <li key={s.song_id} className="flex items-center justify-between gap-3 py-2.5">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[#f5f0e8]">{s.title}</div>
                              <div className="truncate text-[11px] text-[#7c7873]">{s.artist}</div>
                            </div>
                            <span className="shrink-0 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/15 px-2.5 py-0.5 font-mono text-[11px] text-[#ede9fe]">
                              ♥ {s.likes}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Most Skipped & Artist Analytics */}
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Most Skipped Songs</h3>
                    <p className="mt-0.5 text-[11px] text-[#a19e99]">
                      Tracks flagged &ldquo;Lower Priority&rdquo; (&ge;45% skip rate) are automatically down-ranked for 7 days.
                    </p>
                    {analytics.mostSkipped.length === 0 ? (
                      <p className="mt-4 text-xs text-[#7c7873]">No skip events recorded yet.</p>
                    ) : (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-white/10 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                            <tr>
                              <th className="py-2 pr-3">Song</th>
                              <th className="py-2 pr-2 text-right">Skips</th>
                              <th className="py-2 pr-2 text-right">Rate</th>
                              <th className="py-2 text-right">Priority</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {analytics.mostSkipped.map((s) => (
                              <tr key={s.song_id}>
                                <td className="py-2 pr-3">
                                  <div className="font-medium text-[#f5f0e8]">{s.title}</div>
                                  <div className="text-[11px] text-[#7c7873]">{s.artist}</div>
                                </td>
                                <td className="py-2 pr-2 text-right font-mono text-rose-300">{s.skips}</td>
                                <td className="py-2 pr-2 text-right font-mono text-[#d6d0c7]">{s.skipRate}%</td>
                                <td className="py-2 text-right">
                                  {s.skipRate >= 45 ? (
                                    <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                                      Lower Priority
                                    </span>
                                  ) : (
                                    <span className="font-mono text-[10px] text-[#7c7873]">Normal</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="chrome-panel rounded-3xl p-6">
                    <h3 className="font-display text-lg font-bold text-[#f5f0e8]">Artist Analytics</h3>
                    {analytics.artists.length === 0 ? (
                      <p className="mt-4 text-xs text-[#7c7873]">No artist statistics yet.</p>
                    ) : (
                      <div className="mt-4 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-white/10 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                            <tr>
                              <th className="py-2 pr-3">Artist</th>
                              <th className="py-2 pr-2 text-right">Plays</th>
                              <th className="py-2 pr-2 text-right">Likes</th>
                              <th className="py-2 pr-2 text-right">Skips</th>
                              <th className="py-2 text-right">Comp%</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/[0.06]">
                            {analytics.artists.map((a) => (
                              <tr key={a.artist}>
                                <td className="py-2 pr-3 font-medium text-[#f5f0e8]">{a.artist}</td>
                                <td className="py-2 pr-2 text-right font-mono text-[#c4b5fd]">{a.plays}</td>
                                <td className="py-2 pr-2 text-right font-mono text-pink-300">{a.likes}</td>
                                <td className="py-2 pr-2 text-right font-mono text-rose-300">{a.skips}</td>
                                <td className="py-2 text-right font-mono text-emerald-300">{a.completionRate}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 7: SMART PLAYLISTS */}
        {tab === "playlists" && (
          <div className="mt-7 space-y-6">
            {/* AI YouTube Merge / Album Analyzer */}
            <div className="chrome-panel space-y-4 rounded-3xl border border-[#c4b5fd]/35 p-6">
              <div>
                <span className="rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
                  ✦ AI Mix &amp; Album Analyzer
                </span>
                <h2 className="mt-2 font-display text-xl font-bold text-[#f5f0e8]">
                  Analyze YouTube Merge / Album Link
                </h2>
                <p className="mt-0.5 text-xs text-[#a19e99]">
                  Paste any YouTube compilation or album link (e.g. Zee Music Road Trip Album). AI
                  extracts every song, finds its verified official single-track upload, removes
                  (OG)/unofficial versions, and trains the selected VYBE AI mode.
                </p>
              </div>

              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  value={mixUrl}
                  onChange={(e) => setMixUrl(e.target.value)}
                  placeholder="https://youtu.be/nO2um5nQmAA"
                  className="flex-1 rounded-full border border-white/15 bg-black/50 px-5 py-2.5 font-mono text-xs text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
                />
                <select
                  value={mixContext}
                  onChange={(e) => setMixContext(e.target.value as "riders" | "room" | "party")}
                  className="rounded-full border border-white/15 bg-[#121116] px-4 py-2.5 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                >
                  <option value="riders">🏍 Train: Riders</option>
                  <option value="room">🛏 Train: Chilling in Room</option>
                  <option value="party">🎉 Train: Party</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-[#d6d0c7]">
                  <input
                    type="checkbox"
                    checked={mixCreatePl}
                    onChange={(e) => setMixCreatePl(e.target.checked)}
                    className="h-4 w-4 accent-[#c4b5fd]"
                  />
                  Also save extracted single tracks as a curated playlist
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={mixBusy || !mixUrl.trim()}
                    onClick={() => void runMixAnalyzer(false)}
                    className="rounded-full border border-[#c4b5fd]/45 px-5 py-2 font-display text-xs font-bold uppercase tracking-wider text-[#ede9fe] transition hover:bg-[#c4b5fd]/15 disabled:opacity-40"
                  >
                    {mixBusy ? "Analyzing…" : "Preview Tracklist"}
                  </button>
                  <button
                    type="button"
                    disabled={mixBusy || !mixUrl.trim()}
                    onClick={() => void runMixAnalyzer(true)}
                    className="chrome-cta-primary rounded-full px-5 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-40"
                  >
                    {mixBusy ? "Importing…" : "Import Official & Train AI →"}
                  </button>
                </div>
              </div>

              {mixResult && (
                <div className="rounded-2xl border border-white/10 bg-black/40 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-[#f5f0e8]">
                      {mixResult.video.title}
                    </span>
                    <span className="font-mono text-[10px] text-[#c4b5fd]">
                      {mixResult.video.channel} · {mixResult.usedLlm ? "LLM Assisted" : "Smart Parser"}
                    </span>
                  </div>
                  <p className="mt-1 text-[#a19e99]">{mixResult.summary}</p>
                  {mixResult.preview && mixResult.extracted && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {mixResult.extracted.slice(0, 20).map((t, idx) => (
                        <span
                          key={idx}
                          className="rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#d6d0c7]"
                        >
                          {t.title}
                        </span>
                      ))}
                    </div>
                  )}
                  {!mixResult.preview && mixResult.imported && (
                    <div className="mt-3 space-y-1">
                      <p className="font-mono text-[10px] uppercase text-emerald-300">
                        Imported / Tagged {mixResult.imported.length} official single tracks
                        {mixResult.skipped?.length ? ` · Skipped ${mixResult.skipped.length}` : ""}
                        {mixResult.createdPlaylist ? ` · Saved playlist "${mixResult.createdPlaylist.title}"` : ""}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {mixResult.imported.slice(0, 14).map((t) => (
                          <span
                            key={t.song_id}
                            className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200"
                          >
                            {t.title} · {t.channel.replace(/\s*-\s*Topic$/i, "")}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            {/* Daily Featured Artists Control (Male, Female, Band — synced via Supabase) */}
            <div className="chrome-panel space-y-4 rounded-3xl border border-[#c4b5fd]/30 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
                    Daily 24h Rotation · {dailyArtistsData?.date ?? "Loading…"}
                  </span>
                  <h2 className="mt-2 font-display text-xl font-bold text-[#f5f0e8]">
                    Artist Top Bangers Spotlight (Male · Female · Band)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#a19e99]">
                    Rotates automatically every 24h IST and stays consistent for all users. Pin any artist manually or force a fresh rotation.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={artistBusy}
                  onClick={() => void rotateDailyArtists()}
                  className="chrome-cta-primary rounded-full px-5 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                >
                  {artistBusy ? "Updating…" : "↻ Rotate Today's Artists"}
                </button>
              </div>

              {dailyArtistsData && (
                <div className="grid gap-3 md:grid-cols-3">
                  {(["male", "female", "band"] as const).map((role) => {
                    const current = dailyArtistsData.artists.find((a) => a.role === role);
                    const pinned = dailyArtistsData.admin_override?.[role] ?? "";
                    const options = dailyArtistsData.roster.filter((r) => r.role === role);
                    return (
                      <div key={role} className="rounded-2xl border border-white/10 bg-black/35 p-4">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]">
                            {role} spotlight
                          </span>
                          {pinned && (
                            <span className="rounded-full bg-amber-400/20 px-2 py-0.5 font-mono text-[9px] uppercase text-amber-200">
                              Pinned
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-display text-base font-bold text-[#f5f0e8]">
                          {current?.name ?? "Auto"}
                        </div>
                        <select
                          disabled={artistBusy}
                          value={pinned}
                          onChange={(e) => void overrideDailyArtist(role, e.target.value || null)}
                          className="mt-3 w-full rounded-full border border-white/15 bg-[#121116] px-3 py-1.5 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                        >
                          <option value="">Auto 24h Rotation</option>
                          {options.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              Pin: {opt.name} ({opt.track_count} songs)
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* AI Trend & VYBE Listener Playlist Drafter */}
            <div className="chrome-panel space-y-4 rounded-3xl border border-[#c4b5fd]/35 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
                    ✦ AI Music Director
                  </span>
                  <h2 className="mt-2 font-display text-xl font-bold text-[#f5f0e8]">
                    AI Trend &amp; Listener Playlist Drafter
                  </h2>
                  <p className="mt-1 text-xs text-[#a19e99]">
                    Scans live YouTube, Spotify/Apple/Deezer charts + VYBE user listening history and creates a private draft playlist for you to review, edit, and publish.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  "Pop Hits",
                  "Hard Bass & Drops",
                  "Chill & Lo-Fi",
                  "Friends & Roadtrip",
                  "Workout & Gym",
                  "Retro 90s/2000s",
                  "Late Night Sad",
                  "Global Viral",
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAiPlFocus(preset)}
                    className="rounded-full border border-[#f5f0e8]/15 bg-black/35 px-3 py-1 font-mono text-[10px] text-[#d6d0c7] transition hover:border-[#c4b5fd]/55 hover:text-white"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs text-[#d6d0c7]">
                <input
                  type="checkbox"
                  checked={aiPlAvoidDups}
                  onChange={(e) => setAiPlAvoidDups(e.target.checked)}
                  className="h-4 w-4 accent-[#c4b5fd]"
                />
                Avoid songs already used in other playlists
              </label>

              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  value={aiPlFocus}
                  onChange={(e) => setAiPlFocus(e.target.value)}
                  placeholder="Optional focus (e.g. Pop, Hard Bass, Chill, Friends roadtrip, Gym…)"
                  className="flex-1 rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={aiPlBusy}
                  onClick={async () => {
                    setAiPlBusy(true);
                    try {
                      const res = await fetch("/api/admin/playlists/ai-draft", {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                          focus: aiPlFocus.trim(),
                          avoid_duplicates: aiPlAvoidDups,
                        }),
                      });
                      const data = (await res.json()) as {
                        ok?: boolean;
                        draft?: SmartPlaylist;
                        analysis?: NonNullable<typeof aiPlReport>["analysis"];
                        error?: string;
                      };
                      if (!res.ok || !data.draft || !data.analysis) {
                        throw new Error(data.error || "Failed to generate AI draft");
                      }
                      setAiPlReport({ draft: data.draft, analysis: data.analysis });
                      notify(`Created private draft "${data.draft.title}" — review & make public when ready`);
                      await loadPlaylists();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : "AI draft failed");
                    } finally {
                      setAiPlBusy(false);
                    }
                  }}
                  className="chrome-cta-primary shrink-0 rounded-full px-6 py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                >
                  {aiPlBusy ? "Analyzing & Drafting…" : "✦ Generate Private Draft"}
                </button>
              </div>

              {aiPlReport && (() => {
                const currentDraft = playlists.find((p) => p.id === aiPlReport.draft.id) ?? aiPlReport.draft;
                return (
                  <div className="space-y-4 rounded-2xl border border-white/12 bg-black/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-lg font-bold text-[#f5f0e8]">
                            Draft: {currentDraft.title}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                              currentDraft.is_featured === false
                                ? "bg-amber-400/20 text-amber-200"
                                : "bg-emerald-400/15 text-emerald-300"
                            }`}
                          >
                            {currentDraft.is_featured === false ? "Private Draft" : "Public on /playlists"}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#d6d0c7]">{aiPlReport.analysis.summary}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setManagingPlaylist(currentDraft);
                            setPlSongSearch("");
                          }}
                          className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/15 px-3.5 py-1.5 font-mono text-[11px] text-[#ede9fe]"
                        >
                          Manage Songs ({currentDraft.pinned_song_ids?.length ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => void togglePlaylistFeatured(currentDraft)}
                          className="chrome-cta-primary rounded-full px-4 py-1.5 font-display text-[11px] font-bold uppercase"
                        >
                          {currentDraft.is_featured === false ? "Make Public →" : "Set Private"}
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]">
                          VYBE Most Listened ({aiPlReport.analysis.top_vybe_songs.length})
                        </p>
                        {aiPlReport.analysis.top_vybe_songs.length === 0 ? (
                          <p className="mt-1.5 text-xs text-[#a19e99]">
                            No playback history recorded yet — used catalog fame &amp; energy affinity.
                          </p>
                        ) : (
                          <ul className="mt-1.5 space-y-1 text-xs text-[#d6d0c7]">
                            {aiPlReport.analysis.top_vybe_songs.map((t) => (
                              <li key={t.song_id} className="flex justify-between gap-2">
                                <span className="truncate">{t.title} — {t.artist}</span>
                                <span className="shrink-0 font-mono text-[#c4b5fd]">{t.plays}x</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <p className="font-mono text-[10px] uppercase tracking-wider text-[#f5f0e8]">
                          Live Charts &amp; Trending ({aiPlReport.analysis.chart_hits.length})
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs text-[#a19e99]">
                          {aiPlReport.analysis.chart_hits.slice(0, 6).map((c, i) => (
                            <li key={i} className="flex justify-between gap-2">
                              <span className="truncate text-[#d6d0c7]">{c.title} — {c.artist}</span>
                              <span className="shrink-0 font-mono text-[10px] text-[#7c7873]">{c.source}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {aiPlReport.analysis.external_trending.length > 0 && (
                      <div className="border-t border-white/10 pt-3">
                        <p className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]">
                          YouTube / Streaming Trending Not Yet in Catalog — 1-Click Import &amp; Pin to Draft
                        </p>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {aiPlReport.analysis.external_trending.map((ext) => (
                            <div
                              key={ext.song_id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-display font-bold text-[#f5f0e8]">{ext.title}</div>
                                <div className="truncate text-[11px] text-[#a19e99]">
                                  {ext.artist} · {ext.platform_label || "YouTube"}
                                </div>
                              </div>
                              <div className="flex shrink-0 gap-1.5">
                                {ext.youtube_ids[0] && (
                                  <button
                                    type="button"
                                    onClick={() => togglePreviewMatch(ext)}
                                    className="rounded-full border border-[#c4b5fd]/40 px-2.5 py-1 font-mono text-[10px] text-[#ede9fe]"
                                  >
                                    {playingMatchId === ext.song_id ? "■" : "▶"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const saveRes = await fetch("/api/admin/songs", {
                                      method: "POST",
                                      headers: { "content-type": "application/json" },
                                      body: JSON.stringify({
                                        song_id: ext.song_id,
                                        title: ext.title,
                                        artist: ext.artist,
                                        youtube_ids: ext.youtube_ids,
                                        preview_url: ext.preview_url ?? null,
                                        artwork_url: ext.artwork_url ?? null,
                                        duration_sec: ext.duration_sec,
                                        entry_sec: ext.entry_sec,
                                        exit_sec: ext.exit_sec,
                                        play_full: false,
                                        language: ext.language || "hindi",
                                        subtype: ext.subtype || "dance",
                                        energy: ext.energy || 8,
                                        tags: ["new", "trending"],
                                        is_active: true,
                                      }),
                                    });
                                    if (saveRes.ok) {
                                      await mutatePlaylistSong(
                                        currentDraft.id,
                                        { add_song_id: ext.song_id },
                                        `Imported & pinned "${ext.title}" to "${currentDraft.title}"`,
                                      );
                                      await Promise.all([loadSongs(), loadAllSongs()]);
                                    }
                                  }}
                                  className="chrome-cta-primary rounded-full px-3 py-1 font-mono text-[10px] font-bold uppercase"
                                >
                                  ＋ Import &amp; Pin
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <form onSubmit={createPlaylistAdmin} className="chrome-panel space-y-4 rounded-3xl p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-xl font-bold text-[#ede9fe]">
                  {editingPlId ? "Edit Smart Playlist" : "Create Featured Smart Playlist"}
                </h2>
                {editingPlId && (
                  <button
                    type="button"
                    onClick={resetPlaylistForm}
                    className="font-mono text-xs text-[#a19e99] hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                <input
                  value={newPlTitle}
                  onChange={(e) => setNewPlTitle(e.target.value)}
                  required
                  placeholder="Playlist title"
                  className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
                <input
                  value={newPlSub}
                  onChange={(e) => setNewPlSub(e.target.value)}
                  placeholder="Subtitle"
                  className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
                <input
                  value={newPlDesc}
                  onChange={(e) => setNewPlDesc(e.target.value)}
                  placeholder="Description (optional)"
                  className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white focus:border-[#c4b5fd] focus:outline-none"
                />
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                <select
                  value={newPlMode}
                  onChange={(e) => setNewPlMode(e.target.value as "smart" | "curated" | "ai")}
                  className="rounded-full border border-white/15 bg-black/60 px-4 py-2.5 text-xs text-white"
                >
                  <option value="curated">Mode: Curated (Only Songs You Add)</option>
                  <option value="smart">Mode: Smart Rules (Auto-Fill)</option>
                  <option value="ai">Mode: AI Rotation</option>
                </select>
                <div className="flex items-center gap-3 rounded-full border border-white/15 bg-black/40 px-4 py-1.5">
                  <span className="font-mono text-[10px] uppercase text-[#a19e99]">Accent</span>
                  <input
                    type="color"
                    value={newPlAccent}
                    onChange={(e) => setNewPlAccent(e.target.value)}
                    className="h-7 w-10 cursor-pointer rounded border border-white/15 bg-transparent"
                  />
                  <span className="font-mono text-xs text-[#d6d0c7]">{newPlAccent}</span>
                </div>
                {newPlMode !== "curated" ? (
                  <label className="flex items-center gap-3 text-xs text-[#d6d0c7]">
                    Min Energy ({newPlEnergyMin})
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={newPlEnergyMin}
                      onChange={(e) => setNewPlEnergyMin(Number(e.target.value))}
                      className="flex-1 accent-[#c4b5fd]"
                    />
                  </label>
                ) : (
                  <div className="flex items-center rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/10 px-4 py-2 font-mono text-[10px] text-[#ede9fe]">
                    Plays only the exact tracks you add
                  </div>
                )}
              </div>

              {newPlMode !== "curated" && (
              <div className="flex flex-wrap gap-2">
                {categoryOptions.slice(0, 14).map((c) => {
                  const on = newPlLangs.includes(c.id);
                  return (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() =>
                        setNewPlLangs(
                          on ? newPlLangs.filter((x) => x !== c.id) : [...newPlLangs, c.id],
                        )
                      }
                      className={`rounded-full border px-3.5 py-1 text-xs ${
                        on
                          ? "chrome-panel-active"
                          : "border-white/15 text-[#a19e99] hover:text-white"
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
              )}

              <div className="flex flex-wrap items-center gap-6 text-xs text-[#d6d0c7]">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newPlIsNew}
                    onChange={(e) => setNewPlIsNew(e.target.checked)}
                    className="h-4 w-4 accent-[#c4b5fd]"
                  />
                  Mark as Newly Dropped
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newPlIsFeatured}
                    onChange={(e) => setNewPlIsFeatured(e.target.checked)}
                    className="h-4 w-4 accent-[#c4b5fd]"
                  />
                  Visible on /playlists
                </label>
              </div>

              <button type="submit" className="chrome-cta-primary rounded-full px-6 py-2.5 font-display text-xs font-bold uppercase tracking-wider">
                {editingPlId ? "Update Playlist" : "Save Playlist"}
              </button>
            </form>

            <div className="grid gap-4 md:grid-cols-2">
              {playlists.map((pl, idx) => (
                <div key={pl.id} className="chrome-panel flex flex-col justify-between gap-4 rounded-3xl p-5">
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ background: pl.accent || "#c4b5fd" }}
                        />
                        <div className="font-display text-lg font-bold text-[#f5f0e8]">{pl.title}</div>
                        {pl.is_new && (
                          <span className="new-sticker uppercase">Newly Dropped</span>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] uppercase ${
                          pl.is_featured === false
                            ? "bg-white/10 text-[#a19e99]"
                            : "bg-emerald-400/15 text-emerald-300"
                        }`}
                      >
                        {pl.is_featured === false ? "Hidden" : "Live"}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#7c7873]">
                      /{pl.slug} · {pl.song_count ?? 0} tracks · {pl.pinned_song_ids?.length ?? 0} pinned · {pl.mode}
                    </div>
                    {pl.subtitle && (
                      <p className="mt-2 text-xs text-[#a19e99]">{pl.subtitle}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void movePlaylist(pl, "up")}
                      title="Move playlist up"
                      aria-label={`Move ${pl.title} up`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === playlists.length - 1}
                      onClick={() => void movePlaylist(pl, "down")}
                      title="Move playlist down"
                      aria-label={`Move ${pl.title} down`}
                      className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-[#d6d0c7] hover:border-[#c4b5fd] hover:text-white disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePlaylistNew(pl)}
                      className={`rounded-full border px-2.5 py-1 text-xs transition ${
                        pl.is_new
                          ? "border-[#c4b5fd]/60 bg-[#c4b5fd]/20 text-[#ede9fe]"
                          : "border-white/20 text-[#d6d0c7] hover:border-[#c4b5fd]"
                      }`}
                    >
                      {pl.is_new ? "★ New" : "Mark New"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePlaylistFeatured(pl)}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-[#d6d0c7] hover:text-white"
                    >
                      {pl.is_featured === false ? "Show" : "Hide"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setManagingPlaylist(pl);
                        setPlSongSearch("");
                      }}
                      className="rounded-full border border-[#c4b5fd]/45 bg-[#c4b5fd]/12 px-3 py-1 text-xs text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                    >
                      Manage Songs
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPlId(pl.id);
                        setNewPlTitle(pl.title);
                        setNewPlSub(pl.subtitle ?? "");
                        setNewPlDesc(pl.description ?? "");
                        setNewPlMode(pl.mode);
                        setNewPlAccent(pl.accent || "#c4b5fd");
                        setNewPlLangs(pl.rules?.languages ?? ["hindi", "punjabi"]);
                        setNewPlEnergyMin(pl.rules?.energy_min ?? 6);
                        setNewPlIsNew(Boolean(pl.is_new));
                        setNewPlIsFeatured(pl.is_featured !== false);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="rounded-full border border-white/20 px-3 py-1 text-xs text-white hover:border-[#c4b5fd]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/admin/playlists?id=${encodeURIComponent(pl.id)}`, {
                          method: "DELETE",
                        });
                        if (editingPlId === pl.id) resetPlaylistForm();
                        if (managingPlaylist?.id === pl.id) setManagingPlaylist(null);
                        notify(`Deleted playlist ${pl.title}`);
                        await loadPlaylists();
                      }}
                      className="rounded-full border border-rose-500/40 px-3 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Song Modal */}
      {editingSong && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-md"
          onClick={closeSongModal}
        >
          <form
            onSubmit={saveSong}
            onClick={(e) => e.stopPropagation()}
            className="chrome-panel lc-scroll max-h-[90dvh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-3xl p-6"
          >
            {previewAudioUrl && (
              <audio
                key={previewAudioUrl}
                src={previewAudioUrl}
                autoPlay
                onEnded={() => setPreviewAudioUrl(null)}
                className="hidden"
              />
            )}
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                {editingSong.song_id ? "Edit Song" : "Add Song to Catalog"}
              </h2>
              <button
                type="button"
                onClick={closeSongModal}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/70"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 rounded-2xl border border-[#c4b5fd]/30 bg-[#c4b5fd]/[0.06] p-3.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#ede9fe]">
                Search Any Platform or Paste Track Link
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={autoQuery}
                  onChange={(e) => setAutoQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void runLiveMusicLookup();
                    }
                  }}
                  placeholder="Song name, artist, or YouTube / Spotify / Apple / Deezer URL…"
                  className="flex-1 rounded-full border border-white/15 bg-black/55 px-4 py-2 text-xs text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void runLiveMusicLookup()}
                  disabled={autoSearching}
                  className="chrome-cta-primary shrink-0 rounded-full px-5 py-2 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                >
                  {autoSearching ? "Searching…" : "🔍 Search All"}
                </button>
              </div>
              <p className="font-mono text-[10px] text-[#a19e99]">
                Searches YouTube, Apple / iTunes, Deezer, and resolves Spotify / SoundCloud links automatically.
              </p>
              {autoSearchMsg && (
                <p className="text-xs text-amber-300">{autoSearchMsg}</p>
              )}
            </div>

            {autoMatches.length > 0 && (
              <div className="lc-scroll max-h-64 space-y-2 overflow-y-auto rounded-2xl border border-white/15 bg-black/45 p-3">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[#a19e99]">
                  {autoMatches.length} result(s) across platforms — play to preview or click Use
                </p>
                {autoMatches.map((m) => {
                  const isPlaying = playingMatchId === m.song_id;
                  const canPlay = Boolean(m.preview_url || m.youtube_ids[0]);
                  return (
                    <div
                      key={m.song_id}
                      className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-black/40 p-2 text-xs"
                    >
                      {m.artwork_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={m.artwork_url}
                          alt={m.title}
                          className="h-10 w-10 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10 font-mono text-[10px] text-[#a19e99]">
                          ♪
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-display text-xs font-bold text-[#f5f0e8]">
                          {m.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#a19e99]">
                          <span className="truncate">{m.artist}</span>
                          <span>· {fmtTime(m.duration_sec)}</span>
                          <span className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-2 py-0.5 font-mono text-[9px] text-[#ede9fe]">
                            {m.platform_label || (m.external ? "Live" : "Catalog")}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {canPlay && (
                          <button
                            type="button"
                            onClick={() => togglePreviewMatch(m)}
                            className={`rounded-full border px-3 py-1 font-mono text-[10px] transition ${
                              isPlaying
                                ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                                : "border-[#c4b5fd]/45 text-[#ede9fe] hover:bg-[#c4b5fd]/20"
                            }`}
                          >
                            {isPlaying ? "■ Stop" : "▶ Play"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSong({
                              ...editingSong,
                              title: m.title,
                              artist: m.artist,
                              youtube_ids: m.youtube_ids.length
                                ? m.youtube_ids
                                : editingSong.youtube_ids ?? [""],
                              duration_sec: m.duration_sec,
                              entry_sec: m.entry_sec,
                              exit_sec: m.exit_sec,
                              artwork_url: m.artwork_url,
                              preview_url: m.preview_url,
                              language: m.language || editingSong.language || "hindi",
                              subtype: m.subtype || editingSong.subtype || "dance",
                            });
                            if (!m.youtube_ids.length) {
                              setAutoSearchMsg("Filled metadata & preview. Add a YouTube ID below if needed.");
                            }
                          }}
                          className="rounded-full border border-white/20 px-3 py-1 font-mono text-[10px] text-[#f5f0e8] hover:border-[#c4b5fd]"
                        >
                          Use
                        </button>
                        {m.youtube_ids[0] && (
                          <button
                            type="button"
                            onClick={() =>
                              void persistSongPayload(
                                {
                                  ...editingSong,
                                  title: m.title,
                                  artist: m.artist,
                                  youtube_ids: m.youtube_ids,
                                  duration_sec: m.duration_sec,
                                  entry_sec: m.entry_sec,
                                  exit_sec: m.exit_sec,
                                  artwork_url: m.artwork_url,
                                  preview_url: m.preview_url,
                                  language: customCatOpen
                                    ? editingSong.language
                                    : editingSong.language || m.language || "hindi",
                                  subtype: editingSong.subtype || m.subtype || "dance",
                                },
                                false,
                              )
                            }
                            className="chrome-cta-primary rounded-full px-3 py-1 font-mono text-[10px] font-bold uppercase"
                          >
                            ＋ Add
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2">
              <input
                required
                value={editingSong.title ?? ""}
                onChange={(e) => setEditingSong({ ...editingSong, title: e.target.value })}
                placeholder="Song Title"
                className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white"
              />
              <input
                required
                value={editingSong.artist ?? ""}
                onChange={(e) => setEditingSong({ ...editingSong, artist: e.target.value })}
                placeholder="Artist(s)"
                className="rounded-full border border-white/15 bg-black/50 px-5 py-2.5 text-sm text-white"
              />
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <label className="text-xs text-[#a19e99]">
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
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 font-mono text-xs text-white"
                />
              </label>

              <div className="text-xs text-[#a19e99]">
                <div className="flex items-center justify-between">
                  <span>Category</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomCatOpen((v) => !v);
                      setCustomCatName("");
                    }}
                    className="font-mono text-[10px] text-[#c4b5fd] hover:underline"
                  >
                    {customCatOpen ? "Use Existing" : "＋ Custom"}
                  </button>
                </div>
                {customCatOpen ? (
                  <input
                    required
                    value={customCatName}
                    onChange={(e) => setCustomCatName(e.target.value)}
                    placeholder="New category (e.g. Rock)"
                    className="mt-1 w-full rounded-full border border-[#c4b5fd]/50 bg-black/60 px-4 py-2 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                  />
                ) : (
                  <select
                    value={editingSong.language ?? "hindi"}
                    onChange={(e) => {
                      if (e.target.value === "__custom__") {
                        setCustomCatOpen(true);
                        return;
                      }
                      const nextCat = categoryOptions.find((c) => c.id === e.target.value);
                      setEditingSong({
                        ...editingSong,
                        language: e.target.value,
                        subtype: nextCat?.subtypes[0]?.id ?? "party",
                      });
                    }}
                    className="mt-1 w-full rounded-full border border-white/15 bg-black/60 px-4 py-2 text-xs text-white"
                  >
                    {categoryOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                    <option value="__custom__">＋ Create Custom Category…</option>
                  </select>
                )}
              </div>

              <div className="text-xs text-[#a19e99]">
                <span>Subtype / Mood (type any custom)</span>
                <input
                  list="lc-subtypes-list"
                  value={editingSong.subtype ?? "dance"}
                  onChange={(e) => setEditingSong({ ...editingSong, subtype: e.target.value })}
                  placeholder="e.g. acoustic, riffs, gym"
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                />
                <datalist id="lc-subtypes-list">
                  {(selectedCatForModal?.subtypes ?? []).map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.label}
                    </option>
                  ))}
                </datalist>
                {!customCatOpen && selectedCatForModal?.subtypes?.length ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {selectedCatForModal.subtypes.slice(0, 5).map((sub) => (
                      <button
                        type="button"
                        key={sub.id}
                        onClick={() => setEditingSong({ ...editingSong, subtype: sub.id })}
                        className={`rounded-full px-2 py-0.5 font-mono text-[9px] transition ${
                          editingSong.subtype === sub.id
                            ? "bg-[#c4b5fd] text-[#0a0a0c]"
                            : "bg-white/10 text-[#d6d0c7] hover:bg-white/20"
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {playlists.length > 0 && (
              <label className="block text-xs text-[#a19e99]">
                Also Add to Playlist (optional)
                <select
                  value={targetPlaylistId}
                  onChange={(e) => setTargetPlaylistId(e.target.value)}
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/60 px-4 py-2 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                >
                  <option value="">Catalog only (don&apos;t pin to a playlist)</option>
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.title} ({pl.mode})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="grid gap-3 md:grid-cols-4">
              <label className="text-xs text-[#a19e99]">
                Duration (s)
                <input
                  type="number"
                  value={editingSong.duration_sec ?? 210}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, duration_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="text-xs text-[#a19e99]">
                Hook IN (s)
                <input
                  type="number"
                  value={editingSong.entry_sec ?? 30}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, entry_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="text-xs text-[#a19e99]">
                Hook OUT (s)
                <input
                  type="number"
                  value={editingSong.exit_sec ?? 95}
                  disabled={Boolean(editingSong.play_full)}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, exit_sec: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 font-mono text-xs text-white disabled:opacity-40"
                />
              </label>
              <label className="text-xs text-[#a19e99]">
                Energy (1–10)
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={editingSong.energy ?? 7}
                  onChange={(e) =>
                    setEditingSong({ ...editingSong, energy: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-6 text-xs text-[#d6d0c7]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editingSong.play_full)}
                  onChange={(e) => setEditingSong({ ...editingSong, play_full: e.target.checked })}
                  className="accent-[#c4b5fd]"
                />
                Play full song
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editingSong.tags?.includes("new"))}
                  onChange={(e) => {
                    const prevTags = editingSong.tags ?? [];
                    const nextTags = e.target.checked
                      ? prevTags.includes("new")
                        ? prevTags
                        : [...prevTags, "new"]
                      : prevTags.filter((t) => t !== "new");
                    setEditingSong({ ...editingSong, tags: nextTags });
                  }}
                  className="accent-[#c4b5fd]"
                />
                Mark as Newly Dropped
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(editingSong.unsure)}
                  onChange={(e) => setEditingSong({ ...editingSong, unsure: e.target.checked })}
                  className="accent-[#c4b5fd]"
                />
                Flag as &ldquo;Unsure&rdquo; (send to /tune)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editingSong.is_active !== false}
                  onChange={(e) => setEditingSong({ ...editingSong, is_active: e.target.checked })}
                  className="accent-[#c4b5fd]"
                />
                Active in catalog
              </label>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditingSong(null)}
                className="rounded-full border border-white/20 px-5 py-2.5 text-xs text-[#d6d0c7]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="chrome-cta-primary rounded-full px-7 py-2.5 font-display text-xs font-bold uppercase tracking-wider"
              >
                Save Track
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manage Playlist Songs Modal */}
      {managingPlaylist && (() => {
        const pinnedIds = managingPlaylist.pinned_song_ids ?? [];
        const catalogPool = allSongs.length ? allSongs : songs;
        const catalogMap = new Map(catalogPool.map((s) => [s.song_id, s]));
        const q = plSongSearch.trim().toLowerCase();
        const searchHits = catalogPool
          .filter((s) =>
            !q
              ? true
              : s.title.toLowerCase().includes(q) ||
                s.artist.toLowerCase().includes(q) ||
                s.language.toLowerCase().includes(q),
          )
          .slice(0, 20);

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-md"
            onClick={() => setManagingPlaylist(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="chrome-panel lc-scroll max-h-[90dvh] w-full max-w-4xl space-y-5 overflow-y-auto rounded-3xl p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ background: managingPlaylist.accent || "#c4b5fd" }}
                    />
                    <h2 className="font-display text-2xl font-bold text-[#f5f0e8]">
                      {managingPlaylist.title}
                    </h2>
                    {managingPlaylist.is_new && (
                      <span className="new-sticker uppercase">Newly Dropped</span>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-xs text-[#a19e99]">
                    {pinnedIds.length} pinned track(s) play first in exact order · {managingPlaylist.song_count ?? 0} total resolved
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingPlaylist(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/70 hover:text-white"
                >
                  ✕
                </button>
              </div>

              <div className="grid gap-5 md:grid-cols-2">
                {/* Pinned Ordered List */}
                <div className="space-y-3 rounded-2xl border border-white/10 bg-black/35 p-4">
                  <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#c4b5fd]">
                    Pinned Songs ({pinnedIds.length})
                  </h3>
                  {pinnedIds.length === 0 ? (
                    <p className="text-xs text-[#a19e99]">
                      No pinned songs yet. Add tracks from the catalog on the right to lock them at
                      the top of this playlist.
                    </p>
                  ) : (
                    <div className="lc-scroll max-h-96 space-y-2 overflow-y-auto pr-1">
                      {pinnedIds.map((sid, idx) => {
                        const track = catalogMap.get(sid);
                        return (
                          <div
                            key={sid}
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/45 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[10px] text-[#7c7873]">
                                  {idx + 1}.
                                </span>
                                <span className="truncate font-display text-xs font-bold text-[#f5f0e8]">
                                  {track?.title ?? sid}
                                </span>
                                {track?.tags?.includes("new") && (
                                  <span className="new-sticker !px-1.5 !py-0 !text-[8px] uppercase">
                                    NEW
                                  </span>
                                )}
                              </div>
                              <p className="truncate pl-4 text-[11px] text-[#a19e99]">
                                {track ? `${track.artist} · E${track.energy}` : "Missing catalog entry"}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() =>
                                  void mutatePlaylistSong(
                                    managingPlaylist.id,
                                    { move_song: { song_id: sid, direction: "up" } },
                                    `Moved "${track?.title ?? sid}" up`,
                                  )
                                }
                                className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] text-[#d6d0c7] disabled:opacity-30"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={idx === pinnedIds.length - 1}
                                onClick={() =>
                                  void mutatePlaylistSong(
                                    managingPlaylist.id,
                                    { move_song: { song_id: sid, direction: "down" } },
                                    `Moved "${track?.title ?? sid}" down`,
                                  )
                                }
                                className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] text-[#d6d0c7] disabled:opacity-30"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void mutatePlaylistSong(
                                    managingPlaylist.id,
                                    { remove_song_id: sid },
                                    `Removed "${track?.title ?? sid}"`,
                                  )
                                }
                                className="rounded-full border border-rose-500/40 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/20"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Add from Full Catalog */}
                <div className="space-y-3 rounded-2xl border border-white/10 bg-black/35 p-4">
                  <h3 className="font-mono text-[11px] uppercase tracking-wider text-[#f5f0e8]">
                    Add from Catalog ({catalogPool.length})
                  </h3>
                  <input
                    value={plSongSearch}
                    onChange={(e) => setPlSongSearch(e.target.value)}
                    placeholder="Search title, artist, or category…"
                    className="w-full rounded-full border border-white/15 bg-black/50 px-4 py-2 text-xs text-white focus:border-[#c4b5fd] focus:outline-none"
                  />
                  <div className="lc-scroll max-h-80 space-y-1.5 overflow-y-auto pr-1">
                    {searchHits.map((s) => {
                      const alreadyPinned = pinnedIds.includes(s.song_id);
                      return (
                        <div
                          key={s.song_id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/45 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-display text-xs font-bold text-[#f5f0e8]">
                                {s.title}
                              </span>
                              {s.tags?.includes("new") && (
                                <span className="new-sticker !px-1.5 !py-0 !text-[8px] uppercase">
                                  NEW
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[11px] text-[#a19e99]">
                              {s.artist} · {s.language} · E{s.energy}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={alreadyPinned}
                            onClick={() =>
                              void mutatePlaylistSong(
                                managingPlaylist.id,
                                { add_song_id: s.song_id },
                                `Added "${s.title}" to "${managingPlaylist.title}"`,
                              )
                            }
                            className={`shrink-0 rounded-full px-3 py-1 font-mono text-[10px] uppercase transition ${
                              alreadyPinned
                                ? "border border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                                : "border border-[#c4b5fd]/50 bg-[#c4b5fd]/15 text-[#ede9fe] hover:bg-[#c4b5fd]/25"
                            }`}
                          >
                            {alreadyPinned ? "Pinned" : "＋ Add"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function KpiCard({ label, value, hint }: { label: string; value: number | string; hint: string }) {
  return (
    <div className="chrome-panel rounded-3xl p-5">
      <p className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">{label}</p>
      <p className="mercury-title mt-2 font-display text-4xl font-bold leading-none tabular-nums">
        {value}
      </p>
      <p className="mt-2 text-xs text-[#c4b5fd]">{hint}</p>
    </div>
  );
}
