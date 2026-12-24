import type {
  ActiveSessionRecord,
  AdminAuditRecord,
  AiPartySessionRecord,
  AppSettings,
  CategoryRecord,
  CategorySubtype,
  PartyAnswers,
  PartyModeKind,
  PartyModeOption,
  PartyModeRecord,
  PlaybackEventRecord,
  SavedSet,
  SavedSongEntry,
  SmartPlaylist,
  SongCue,
  SongRequestRecord,
  TuneVoteRecord,
  UserProfile,
} from "@/lib/domain/types";

export interface TuneConsensusItem {
  song_id: string;
  title: string;
  artist: string;
  language: string;
  current_entry_sec: number;
  current_exit_sec: number | null;
  play_full: boolean;
  unsure: boolean;
  vote_count: number;
  suggested_entry_sec: number | null;
  suggested_exit_sec: number | null;
  last_voted_at: string;
}

export interface AdminStatsSummary {
  backend: "supabase" | "sqlite" | "memory";
  supabaseConfigured: boolean;
  totalSongs: number;
  activeSongs: number;
  unsureSongs: number;
  categoriesCount: number;
  totalUsers: number;
  activeUsersCount: number;
  onlineUsersCount: number;
  onlineSessionsCount: number;
  totalSavedSets: number;
  totalEvents: number;
  pendingRequests: number;
  pendingTuneVotes: number;
  aiSessionsCount: number;
  smartPlaylistsCount: number;
  eventsByType: Record<string, number>;
  songsByLanguage: Record<string, number>;
  topSkippedSongs: { song_id: string; title: string; count: number }[];
  topPlayedSongs: { song_id: string; title: string; count: number }[];
}

export interface DatabaseRepository {
  readonly driver: "supabase" | "sqlite" | "memory";

  // Categories
  listCategories(includeInactive?: boolean): Promise<CategoryRecord[]>;
  upsertCategory(input: {
    id: string;
    label: string;
    description?: string;
    accent?: string;
    subtypes: CategorySubtype[];
    is_active?: boolean;
    is_new?: boolean;
    sort_order?: number;
  }): Promise<CategoryRecord>;
  deleteCategory(id: string): Promise<boolean>;

  // Party Modes (AI Architect, Christmas, Shaadi, Smart Lists, Custom)
  listPartyModes(includeInactive?: boolean): Promise<PartyModeRecord[]>;
  upsertPartyMode(input: {
    id: string;
    label: string;
    kind: PartyModeKind;
    description?: string;
    accent?: string;
    href?: string | null;
    ai_presets?: string[];
    options?: PartyModeOption[];
    is_active?: boolean;
    sort_order?: number;
  }): Promise<PartyModeRecord>;
  deletePartyMode(id: string): Promise<boolean>;

  // Songs
  listSongs(opts?: {
    includeInactive?: boolean;
    language?: string;
    subtype?: string;
    search?: string;
    unsureOnly?: boolean;
  }): Promise<SongCue[]>;
  getSongById(songId: string): Promise<SongCue | null>;
  getSongsByIds(ids: string[]): Promise<SongCue[]>;
  upsertSong(song: Partial<SongCue> & { song_id: string }): Promise<SongCue>;
  deleteSong(songId: string): Promise<boolean>;

  // Profiles & Auth
  getProfileById(id: string): Promise<UserProfile | null>;
  getProfileByEmail(email: string): Promise<UserProfile | null>;
  listProfiles(): Promise<UserProfile[]>;
  upsertProfile(input: {
    id: string;
    email: string;
    name?: string | null;
    avatar_url?: string | null;
    role?: "user" | "admin";
    use_case?: string | null;
    traffic_source?: string | null;
  }): Promise<UserProfile>;
  updateProfileRole(id: string, role: "user" | "admin"): Promise<UserProfile | null>;
  updateProfileStatus(id: string, isActive: boolean): Promise<UserProfile | null>;
  touchProfileSeen(id: string): Promise<void>;
  countSavedSetsByUser(): Promise<Record<string, number>>;
  listActiveSessions(windowMinutes?: number): Promise<ActiveSessionRecord[]>;
  getRecentPlayedSongIds(sessionId: string, limit?: number): Promise<string[]>;

  // Saved Sets
  listSavedSets(userId: string): Promise<SavedSet[]>;
  createSavedSet(input: {
    user_id: string;
    name?: string | null;
    answers: PartyAnswers;
    songs: SavedSongEntry[];
    city?: string | null;
  }): Promise<SavedSet>;
  renameSavedSet(id: string, userId: string, name: string): Promise<boolean>;
  deleteSavedSet(id: string, userId: string): Promise<boolean>;

  // Smart Playlists
  listSmartPlaylists(includeUnfeatured?: boolean): Promise<SmartPlaylist[]>;
  getSmartPlaylistBySlug(slug: string): Promise<SmartPlaylist | null>;
  upsertSmartPlaylist(
    playlist: Omit<SmartPlaylist, "created_at" | "updated_at" | "song_count">,
  ): Promise<SmartPlaylist>;
  deleteSmartPlaylist(id: string): Promise<boolean>;

  // Crowd Tuning
  recordTuneVote(input: {
    song_id: string;
    session_id: string;
    vote_type: "start" | "end" | "seek";
    proposed_sec: number;
    confirmed: boolean;
  }): Promise<TuneVoteRecord>;
  getTuneSummary(): Promise<{
    activity: Record<string, number>;
    votes: Record<string, number>;
  }>;
  listTuneConsensus(): Promise<TuneConsensusItem[]>;
  applyTuneConsensus(
    songId: string,
    entrySec: number,
    exitSec: number | null,
    playFull: boolean,
  ): Promise<SongCue | null>;
  dismissTuneVotes(songId: string): Promise<void>;

  // Song Requests
  createSongRequest(input: {
    text: string;
    session_id: string;
    source?: string;
  }): Promise<SongRequestRecord>;
  listSongRequests(status?: string): Promise<SongRequestRecord[]>;
  updateSongRequest(
    id: string,
    patch: { status: "pending" | "fulfilled" | "archived"; fulfilled_song_id?: string | null },
  ): Promise<SongRequestRecord | null>;

  // Playback Events
  insertPlaybackEvents(
    events: {
      session_id: string;
      type: string;
      song_id?: string | null;
      video_id?: string | null;
      at_sec?: number | null;
      from_sec?: number | null;
      to_sec?: number | null;
      lang?: string | null;
      traffic_source?: string | null;
      pass_token?: string | null;
      ago_sec?: number | null;
    }[],
  ): Promise<number>;
  listPlaybackEvents(limit?: number): Promise<PlaybackEventRecord[]>;

  // AI Party Sessions
  createAiPartySession(input: {
    user_id?: string | null;
    session_id: string;
    prompt: string;
    parsed_intent: Record<string, unknown>;
    arc_summary: string;
    cue_ids: string[];
    provider: string;
  }): Promise<AiPartySessionRecord>;
  listAiPartySessions(limit?: number): Promise<AiPartySessionRecord[]>;

  // Settings & Audit
  getAppSettings(): Promise<AppSettings>;
  updateAppSetting(key: keyof AppSettings, value: AppSettings[keyof AppSettings]): Promise<AppSettings>;
  logAdminAudit(input: {
    admin_email: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<void>;
  listAdminAudits(limit?: number): Promise<AdminAuditRecord[]>;
  getAdminStats(): Promise<AdminStatsSummary>;
}

let cachedRepo: DatabaseRepository | null = null;

/**
 * Resolves the authoritative database repository.
 * SECURITY & RELIABILITY RULE:
 * - In PRODUCTION (`NODE_ENV === "production"`), NEVER silently fall back to
 *   SQLite or ephemeral in-memory storage! Fail loudly with an explicit error so
 *   production writes are never quietly discarded or served from stale seed data.
 * - Local development may fall back to SQLite / Memory when Supabase is unconfigured.
 */
export async function getDb(): Promise<DatabaseRepository> {
  if (cachedRepo) return cachedRepo;

  const isProd = process.env.NODE_ENV === "production";
  const { isSupabaseAdminDbConfigured } = await import("@/lib/supabase/server");

  if (isSupabaseAdminDbConfigured()) {
    try {
      const { SupabaseRepository } = await import("./supabase-adapter");
      const sbRepo = new SupabaseRepository();
      // Probe connectivity once before caching
      const songs = await sbRepo.listSongs();
      if (songs.length > 0 || isProd) {
        cachedRepo = sbRepo;
        return cachedRepo;
      }
      console.warn("[VYBE] Supabase returned 0 songs in dev; falling back to local store.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown_supabase_error";
      console.error("[VYBE] Supabase initialization failed:", msg);
      if (isProd) {
        throw new Error(`Production database unavailable: ${msg}`);
      }
    }
  } else if (isProd) {
    throw new Error(
      "Production database is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  try {
    const { SqliteRepository } = await import("./sqlite-adapter");
    cachedRepo = new SqliteRepository();
    return cachedRepo;
  } catch (err) {
    console.warn(
      "[VYBE] SQLite unavailable in local dev; using ephemeral memory store:",
      err instanceof Error ? err.message : err,
    );
    const { MemoryRepository } = await import("./memory-adapter");
    cachedRepo = new MemoryRepository();
    return cachedRepo;
  }
}
