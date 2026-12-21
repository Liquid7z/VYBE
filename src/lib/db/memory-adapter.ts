import { randomBytes } from "node:crypto";
import { LANGUAGES } from "@/lib/domain/catalog-meta";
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
import type {
  AdminStatsSummary,
  DatabaseRepository,
  TuneConsensusItem,
} from "./repository";
import { SEED_PARTY_MODES } from "./seed-modes";
import { SEED_SMART_PLAYLISTS } from "./seed-playlists";
import { SEED_SONGS } from "./seed-songs";

function uid(prefix = "mem"): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

const DEFAULT_SETTINGS: AppSettings = {
  free_sets_limit: 3,
  crossfade_ms: 1500,
  instant_learn_enabled: true,
  ai_mode_enabled: true,
  guest_mode_enabled: true,
};

/**
 * Zero-dependency serverless-safe repository fallback (used automatically on Vercel
 * when Supabase keys are missing or SQLite/filesystem is unavailable).
 * Pre-seeded with all catalog songs, categories, and smart playlists so the app never shows 0 tracks.
 */
export class MemoryRepository implements DatabaseRepository {
  readonly driver = "memory" as const;
  private categories = new Map<string, CategoryRecord>();
  private partyModes = new Map<string, PartyModeRecord>();
  private songs = new Map<string, SongCue>();
  private profiles = new Map<string, UserProfile>();
  private savedSets = new Map<string, SavedSet>();
  private playlists = new Map<string, SmartPlaylist>();
  private tuneVotes: TuneVoteRecord[] = [];
  private songRequests = new Map<string, SongRequestRecord>();
  private events: PlaybackEventRecord[] = [];
  private aiSessions: AiPartySessionRecord[] = [];
  private audits: AdminAuditRecord[] = [];
  private settings: AppSettings = { ...DEFAULT_SETTINGS };

  constructor() {
    const ts = nowIso();
    const accentPalette = ["#c4b5fd", "#f5f0e8", "#a78bfa", "#e4c2a2", "#93c5fd", "#fda4af"];
    LANGUAGES.forEach((lang, idx) => {
      this.categories.set(lang.id, {
        id: lang.id,
        label: lang.label,
        description: `${lang.label.split(" /")[0]} hits and hooks queued for the floor.`,
        accent: accentPalette[idx % accentPalette.length],
        subtypes: lang.subtypes,
        is_active: true,
        sort_order: idx * 10,
        created_at: ts,
        updated_at: ts,
      });
    });

    for (const s of SEED_SONGS) {
      this.songs.set(s.song_id, {
        ...s,
        youtube_ids: [...s.youtube_ids],
        tags: [...(s.tags ?? [])],
        heat: [...(s.heat ?? [])],
        is_active: s.is_active !== false,
      });
    }

    for (const pl of SEED_SMART_PLAYLISTS) {
      this.playlists.set(pl.id, { ...pl, created_at: ts, updated_at: ts });
    }

    for (const m of SEED_PARTY_MODES) {
      this.partyModes.set(m.id, {
        ...m,
        ai_presets: [...m.ai_presets],
        options: m.options.map((o) => ({ ...o, languages: [...o.languages] })),
        created_at: ts,
        updated_at: ts,
      });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const adminId = uid("usr");
    this.profiles.set(adminId, {
      id: adminId,
      email: adminEmail,
      name: "Chrome Admin",
      avatar_url: null,
      role: "admin",
      is_active: true,
      last_seen_at: null,
      use_case: "dj",
      traffic_source: "system",
      created_at: ts,
      updated_at: ts,
    });

    const req1 = uid("req");
    this.songRequests.set(req1, {
      id: req1,
      text: "Tauba Tauba, Karan Aujla",
      session_id: "seed-session",
      source: "manual",
      status: "pending",
      fulfilled_song_id: null,
      created_at: ts,
    });
  }

  async listCategories(includeInactive = false): Promise<CategoryRecord[]> {
    const counts: Record<string, number> = {};
    for (const s of this.songs.values()) {
      if (s.is_active !== false) {
        counts[s.language] = (counts[s.language] ?? 0) + 1;
      }
    }
    return [...this.categories.values()]
      .filter((c) => includeInactive || c.is_active)
      .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label))
      .map((c) => ({ ...c, song_count: counts[c.id] ?? 0 }));
  }

  async upsertCategory(input: {
    id: string;
    label: string;
    description?: string;
    accent?: string;
    subtypes: CategorySubtype[];
    is_active?: boolean;
    is_new?: boolean;
    sort_order?: number;
  }): Promise<CategoryRecord> {
    const cleanId = input.id
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    if (!cleanId) throw new Error("Category ID cannot be empty.");
    const existing = this.categories.get(cleanId);
    const ts = nowIso();
    const record: CategoryRecord = {
      id: cleanId,
      label: input.label.trim() || existing?.label || cleanId,
      description: input.description ?? existing?.description ?? "",
      accent: input.accent?.trim() || existing?.accent || "#c4b5fd",
      subtypes: input.subtypes,
      is_active: input.is_active ?? existing?.is_active ?? true,
      is_new: input.is_new ?? existing?.is_new ?? false,
      sort_order: input.sort_order ?? existing?.sort_order ?? (this.categories.size + 1) * 10,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
    };
    this.categories.set(cleanId, record);
    const songCount = [...this.songs.values()].filter(
      (s) => s.language === cleanId && s.is_active !== false,
    ).length;
    return { ...record, song_count: songCount };
  }

  async deleteCategory(id: string): Promise<boolean> {
    return this.categories.delete(id);
  }

  async listPartyModes(includeInactive = false): Promise<PartyModeRecord[]> {
    return [...this.partyModes.values()]
      .filter((m) => includeInactive || m.is_active)
      .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
  }

  async upsertPartyMode(input: {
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
  }): Promise<PartyModeRecord> {
    const cleanId = input.id
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    if (!cleanId) throw new Error("Mode ID cannot be empty.");
    const existing = this.partyModes.get(cleanId);
    const ts = nowIso();
    const record: PartyModeRecord = {
      id: cleanId,
      label: input.label.trim() || existing?.label || cleanId,
      kind: input.kind,
      description: input.description ?? existing?.description ?? "",
      accent: input.accent?.trim() || existing?.accent || "#c4b5fd",
      href: input.href !== undefined ? input.href : existing?.href ?? null,
      ai_presets: input.ai_presets ?? existing?.ai_presets ?? [],
      options: input.options ?? existing?.options ?? [],
      is_active: input.is_active ?? existing?.is_active ?? true,
      sort_order: input.sort_order ?? existing?.sort_order ?? (this.partyModes.size + 1) * 10,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
    };
    this.partyModes.set(cleanId, record);
    return record;
  }

  async deletePartyMode(id: string): Promise<boolean> {
    return this.partyModes.delete(id);
  }

  async listSongs(opts?: {
    includeInactive?: boolean;
    language?: string;
    subtype?: string;
    search?: string;
    unsureOnly?: boolean;
  }): Promise<SongCue[]> {
    const q = opts?.search?.trim().toLowerCase() ?? "";
    return [...this.songs.values()]
      .filter((s) => {
        if (!opts?.includeInactive && s.is_active === false) return false;
        if (opts?.language && s.language !== opts.language) return false;
        if (opts?.subtype && s.subtype !== opts.subtype) return false;
        if (opts?.unsureOnly && !s.unsure) return false;
        if (q && !`${s.title} ${s.artist}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (b.fame ?? 3) - (a.fame ?? 3) || b.energy - a.energy || a.title.localeCompare(b.title));
  }

  async getSongById(songId: string): Promise<SongCue | null> {
    return this.songs.get(songId) ?? null;
  }

  async getSongsByIds(ids: string[]): Promise<SongCue[]> {
    return ids.map((id) => this.songs.get(id)).filter((s): s is SongCue => Boolean(s));
  }

  async upsertSong(song: Partial<SongCue> & { song_id: string }): Promise<SongCue> {
    const existing = this.songs.get(song.song_id);
    const ytIds = song.youtube_ids ?? existing?.youtube_ids ?? [];
    const merged: SongCue = {
      song_id: song.song_id,
      title: song.title ?? existing?.title ?? "Untitled Track",
      artist: song.artist ?? existing?.artist ?? "Unknown Artist",
      youtube_ids: ytIds,
      preview_url: song.preview_url !== undefined ? song.preview_url : existing?.preview_url ?? null,
      artwork_url:
        song.artwork_url !== undefined
          ? song.artwork_url
          : existing?.artwork_url ?? (ytIds[0] ? `https://i.ytimg.com/vi/${ytIds[0]}/hqdefault.jpg` : null),
      duration_sec: song.duration_sec ?? existing?.duration_sec ?? 200,
      entry_sec: song.entry_sec ?? existing?.entry_sec ?? 30,
      exit_sec: song.exit_sec !== undefined ? song.exit_sec : existing?.exit_sec ?? 110,
      play_full: song.play_full ?? existing?.play_full ?? false,
      era: song.era ?? existing?.era ?? "post2020",
      language: song.language ?? existing?.language ?? "hindi",
      subtype: song.subtype ?? existing?.subtype ?? "dance",
      energy: song.energy ?? existing?.energy ?? 7,
      tags: song.tags ?? existing?.tags ?? [],
      style: song.style ?? existing?.style ?? "film",
      unsure: song.unsure ?? existing?.unsure ?? false,
      fame: song.fame ?? existing?.fame ?? 3,
      heat: song.heat ?? existing?.heat ?? [],
      source: song.source ?? existing?.source ?? "admin",
      is_active: song.is_active ?? existing?.is_active ?? true,
    };
    this.songs.set(merged.song_id, merged);
    return merged;
  }

  async deleteSong(songId: string): Promise<boolean> {
    return this.songs.delete(songId);
  }

  async getProfileById(id: string): Promise<UserProfile | null> {
    return this.profiles.get(id) ?? null;
  }

  async getProfileByEmail(email: string): Promise<UserProfile | null> {
    const low = email.toLowerCase();
    return [...this.profiles.values()].find((p) => p.email.toLowerCase() === low) ?? null;
  }

  async listProfiles(): Promise<UserProfile[]> {
    return [...this.profiles.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async upsertProfile(input: {
    id: string;
    email: string;
    name?: string | null;
    avatar_url?: string | null;
    role?: "user" | "admin";
    use_case?: string | null;
    traffic_source?: string | null;
  }): Promise<UserProfile> {
    const existing = (await this.getProfileById(input.id)) ?? (await this.getProfileByEmail(input.email));
    const ts = nowIso();
    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const profile: UserProfile = {
      id: existing?.id ?? input.id,
      email: input.email.toLowerCase(),
      name: input.name !== undefined ? input.name : existing?.name ?? null,
      avatar_url: input.avatar_url !== undefined ? input.avatar_url : existing?.avatar_url ?? null,
      role: input.role ?? existing?.role ?? (input.email.toLowerCase() === adminEmail ? "admin" : "user"),
      is_active: existing?.is_active !== false,
      last_seen_at: existing?.last_seen_at ?? null,
      use_case: input.use_case !== undefined ? input.use_case : existing?.use_case ?? null,
      traffic_source: input.traffic_source !== undefined ? input.traffic_source : existing?.traffic_source ?? null,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
    };
    this.profiles.set(profile.id, profile);
    return profile;
  }

  async updateProfileRole(id: string, role: "user" | "admin"): Promise<UserProfile | null> {
    const p = this.profiles.get(id);
    if (!p) return null;
    p.role = role;
    p.updated_at = nowIso();
    return p;
  }

  async updateProfileStatus(id: string, isActive: boolean): Promise<UserProfile | null> {
    const p = this.profiles.get(id);
    if (!p) return null;
    p.is_active = isActive;
    p.updated_at = nowIso();
    return p;
  }

  async touchProfileSeen(id: string): Promise<void> {
    const p = this.profiles.get(id);
    if (p) p.last_seen_at = nowIso();
  }

  async countSavedSetsByUser(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const s of this.savedSets.values()) {
      out[s.user_id] = (out[s.user_id] ?? 0) + 1;
    }
    return out;
  }

  async listActiveSessions(windowMinutes = 15): Promise<ActiveSessionRecord[]> {
    const cutoff = Date.now() - windowMinutes * 60_000;
    const map = new Map<string, ActiveSessionRecord>();
    for (const e of this.events) {
      const isPlay = ["start", "played", "playfull", "live"].includes(e.type);
      const isSkip = e.type === "skip";
      const prev = map.get(e.session_id);
      if (!prev) {
        map.set(e.session_id, {
          session_id: e.session_id,
          events_count: 1,
          plays_count: isPlay ? 1 : 0,
          skips_count: isSkip ? 1 : 0,
          last_event_at: e.created_at,
          last_song_id: e.song_id,
          last_song_title: e.song_id ? (this.songs.get(e.song_id)?.title ?? null) : null,
          last_type: e.type,
          traffic_source: e.traffic_source,
          is_online: Date.parse(e.created_at) >= cutoff,
        });
      } else {
        prev.events_count += 1;
        if (isPlay) prev.plays_count += 1;
        if (isSkip) prev.skips_count += 1;
      }
    }
    return [...map.values()].slice(0, 50);
  }

  async getRecentPlayedSongIds(sessionId: string, limit = 20): Promise<string[]> {
    if (!sessionId || sessionId === "anon") return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const e of this.events) {
      if (e.session_id !== sessionId || !e.song_id) continue;
      if (!["played", "start", "playfull", "live"].includes(e.type)) continue;
      if (seen.has(e.song_id)) continue;
      seen.add(e.song_id);
      out.push(e.song_id);
      if (out.length >= limit) break;
    }
    return out;
  }

  async listSavedSets(userId: string): Promise<SavedSet[]> {
    return [...this.savedSets.values()]
      .filter((s) => s.user_id === userId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async createSavedSet(input: {
    user_id: string;
    name?: string | null;
    answers: PartyAnswers;
    songs: SavedSongEntry[];
    city?: string | null;
  }): Promise<SavedSet> {
    const id = uid("set");
    const ts = nowIso();
    const row: SavedSet = {
      id,
      user_id: input.user_id,
      name: input.name?.trim() || null,
      answers: input.answers,
      songs: input.songs,
      city: input.city ?? null,
      created_at: ts,
      updated_at: ts,
    };
    this.savedSets.set(id, row);
    return row;
  }

  async renameSavedSet(id: string, userId: string, name: string): Promise<boolean> {
    const s = this.savedSets.get(id);
    if (!s || s.user_id !== userId) return false;
    s.name = name.trim().slice(0, 60) || null;
    s.updated_at = nowIso();
    return true;
  }

  async deleteSavedSet(id: string, userId: string): Promise<boolean> {
    const s = this.savedSets.get(id);
    if (!s || s.user_id !== userId) return false;
    return this.savedSets.delete(id);
  }

  async listSmartPlaylists(includeUnfeatured = false): Promise<SmartPlaylist[]> {
    return [...this.playlists.values()]
      .filter((p) => includeUnfeatured || p.is_featured)
      .sort((a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100) || Date.parse(a.created_at) - Date.parse(b.created_at));
  }

  async getSmartPlaylistBySlug(slug: string): Promise<SmartPlaylist | null> {
    return [...this.playlists.values()].find((p) => p.slug === slug) ?? null;
  }

  async upsertSmartPlaylist(
    playlist: Omit<SmartPlaylist, "created_at" | "updated_at" | "song_count">,
  ): Promise<SmartPlaylist> {
    const existing =
      this.playlists.get(playlist.id) ??
      [...this.playlists.values()].find((p) => p.slug === playlist.slug);
    const ts = nowIso();
    const id = existing?.id ?? playlist.id ?? uid("pl");
    const row: SmartPlaylist = {
      ...playlist,
      id,
      is_new: playlist.is_new ?? existing?.is_new ?? false,
      sort_order: playlist.sort_order ?? existing?.sort_order ?? (this.playlists.size + 1) * 10,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
    };
    this.playlists.set(id, row);
    return row;
  }

  async deleteSmartPlaylist(id: string): Promise<boolean> {
    return this.playlists.delete(id);
  }

  async recordTuneVote(input: {
    song_id: string;
    session_id: string;
    vote_type: "start" | "end" | "seek";
    proposed_sec: number;
    confirmed: boolean;
  }): Promise<TuneVoteRecord> {
    const vote: TuneVoteRecord = {
      id: uid("tv"),
      song_id: input.song_id,
      session_id: input.session_id,
      vote_type: input.vote_type,
      proposed_sec: input.proposed_sec,
      confirmed: input.confirmed,
      status: "pending",
      created_at: nowIso(),
    };
    this.tuneVotes.unshift(vote);
    return vote;
  }

  async getTuneSummary(): Promise<{ activity: Record<string, number>; votes: Record<string, number> }> {
    const activity: Record<string, number> = {};
    const votes: Record<string, number> = {};
    for (const e of this.events) if (e.song_id) activity[e.song_id] = (activity[e.song_id] ?? 0) + 1;
    for (const v of this.tuneVotes) votes[v.song_id] = (votes[v.song_id] ?? 0) + 1;
    return { activity, votes };
  }

  async listTuneConsensus(): Promise<TuneConsensusItem[]> {
    const pending = this.tuneVotes.filter((v) => v.status === "pending");
    const grouped = new Map<string, TuneVoteRecord[]>();
    for (const v of pending) {
      const list = grouped.get(v.song_id) ?? [];
      list.push(v);
      grouped.set(v.song_id, list);
    }
    const out: TuneConsensusItem[] = [];
    for (const [songId, list] of grouped.entries()) {
      const s = this.songs.get(songId);
      if (!s) continue;
      const starts = list.filter((v) => v.vote_type !== "end").map((v) => v.proposed_sec);
      const ends = list.filter((v) => v.vote_type === "end").map((v) => v.proposed_sec);
      out.push({
        song_id: songId,
        title: s.title,
        artist: s.artist,
        language: s.language,
        current_entry_sec: s.entry_sec,
        current_exit_sec: s.exit_sec,
        play_full: s.play_full,
        unsure: Boolean(s.unsure),
        vote_count: list.length,
        suggested_entry_sec: starts.length ? Math.round(starts.reduce((a, b) => a + b, 0) / starts.length) : null,
        suggested_exit_sec: ends.length ? Math.round(ends.reduce((a, b) => a + b, 0) / ends.length) : null,
        last_voted_at: list[0].created_at,
      });
    }
    return out.sort((a, b) => b.vote_count - a.vote_count);
  }

  async applyTuneConsensus(
    songId: string,
    entrySec: number,
    exitSec: number | null,
    playFull: boolean,
  ): Promise<SongCue | null> {
    const s = this.songs.get(songId);
    if (!s) return null;
    s.entry_sec = entrySec;
    s.exit_sec = exitSec;
    s.play_full = playFull;
    s.unsure = false;
    for (const v of this.tuneVotes) {
      if (v.song_id === songId && v.status === "pending") v.status = "applied";
    }
    return s;
  }

  async dismissTuneVotes(songId: string): Promise<void> {
    for (const v of this.tuneVotes) {
      if (v.song_id === songId && v.status === "pending") v.status = "dismissed";
    }
  }

  async createSongRequest(input: { text: string; session_id: string; source?: string }): Promise<SongRequestRecord> {
    const id = uid("req");
    const row: SongRequestRecord = {
      id,
      text: input.text.trim().slice(0, 200),
      session_id: input.session_id,
      source: input.source ?? "manual",
      status: "pending",
      fulfilled_song_id: null,
      created_at: nowIso(),
    };
    this.songRequests.set(id, row);
    return row;
  }

  async listSongRequests(status?: string): Promise<SongRequestRecord[]> {
    return [...this.songRequests.values()]
      .filter((r) => !status || r.status === status)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async updateSongRequest(
    id: string,
    patch: { status: "pending" | "fulfilled" | "archived"; fulfilled_song_id?: string | null },
  ): Promise<SongRequestRecord | null> {
    const r = this.songRequests.get(id);
    if (!r) return null;
    r.status = patch.status;
    r.fulfilled_song_id = patch.fulfilled_song_id ?? null;
    return r;
  }

  async insertPlaybackEvents(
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
  ): Promise<number> {
    const ts = nowIso();
    for (const e of events) {
      this.events.unshift({
        id: uid("ev"),
        session_id: e.session_id,
        type: e.type,
        song_id: e.song_id ?? null,
        video_id: e.video_id ?? null,
        at_sec: e.at_sec ?? null,
        from_sec: e.from_sec ?? null,
        to_sec: e.to_sec ?? null,
        lang: e.lang ?? null,
        traffic_source: e.traffic_source ?? null,
        pass_token: e.pass_token ?? null,
        ago_sec: e.ago_sec ?? null,
        created_at: ts,
      });
    }
    if (this.events.length > 2000) this.events.length = 2000;
    return events.length;
  }

  async listPlaybackEvents(limit = 100): Promise<PlaybackEventRecord[]> {
    return this.events.slice(0, limit);
  }

  async createAiPartySession(input: {
    user_id?: string | null;
    session_id: string;
    prompt: string;
    parsed_intent: Record<string, unknown>;
    arc_summary: string;
    cue_ids: string[];
    provider: string;
  }): Promise<AiPartySessionRecord> {
    const row: AiPartySessionRecord = {
      id: uid("ai"),
      user_id: input.user_id ?? null,
      session_id: input.session_id,
      prompt: input.prompt,
      parsed_intent: input.parsed_intent,
      arc_summary: input.arc_summary,
      cue_ids: input.cue_ids,
      provider: input.provider,
      created_at: nowIso(),
    };
    this.aiSessions.unshift(row);
    return row;
  }

  async listAiPartySessions(limit = 30): Promise<AiPartySessionRecord[]> {
    return this.aiSessions.slice(0, limit);
  }

  async getAppSettings(): Promise<AppSettings> {
    return { ...this.settings };
  }

  async updateAppSetting(
    key: keyof AppSettings,
    value: AppSettings[keyof AppSettings],
  ): Promise<AppSettings> {
    (this.settings as unknown as Record<string, unknown>)[key] = value;
    return { ...this.settings };
  }

  async logAdminAudit(input: {
    admin_email: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<void> {
    this.audits.unshift({
      id: uid("aud"),
      admin_email: input.admin_email,
      action: input.action,
      target_type: input.target_type,
      target_id: input.target_id ?? null,
      details: input.details ?? null,
      created_at: nowIso(),
    });
    if (this.audits.length > 500) this.audits.length = 500;
  }

  async listAdminAudits(limit = 50): Promise<AdminAuditRecord[]> {
    return this.audits.slice(0, limit);
  }

  async getAdminStats(): Promise<AdminStatsSummary> {
    const allSongs = [...this.songs.values()];
    const activeSongs = allSongs.filter((s) => s.is_active !== false);
    const songsByLanguage: Record<string, number> = {};
    for (const s of activeSongs) {
      songsByLanguage[s.language] = (songsByLanguage[s.language] ?? 0) + 1;
    }

    const eventsByType: Record<string, number> = {};
    const skipCounts = new Map<string, number>();
    const playCounts = new Map<string, number>();
    const onlineCutoff = Date.now() - 15 * 60_000;
    const onlineSessions = new Set<string>();

    for (const e of this.events) {
      eventsByType[e.type] = (eventsByType[e.type] ?? 0) + 1;
      if (Date.parse(e.created_at) >= onlineCutoff) onlineSessions.add(e.session_id);
      if (e.song_id && e.type === "skip") skipCounts.set(e.song_id, (skipCounts.get(e.song_id) ?? 0) + 1);
      if (e.song_id && ["played", "start", "playfull", "live"].includes(e.type)) {
        playCounts.set(e.song_id, (playCounts.get(e.song_id) ?? 0) + 1);
      }
    }

    const allProfiles = [...this.profiles.values()];
    const activeUsersCount = allProfiles.filter((p) => p.is_active !== false).length;
    const onlineUsersCount = allProfiles.filter(
      (p) => p.is_active !== false && p.last_seen_at && Date.parse(p.last_seen_at) >= onlineCutoff,
    ).length;

    return {
      backend: "memory",
      supabaseConfigured: false,
      totalSongs: allSongs.length,
      activeSongs: activeSongs.length,
      unsureSongs: activeSongs.filter((s) => s.unsure).length,
      categoriesCount: [...this.categories.values()].filter((c) => c.is_active).length,
      totalUsers: allProfiles.length,
      activeUsersCount,
      onlineUsersCount,
      onlineSessionsCount: onlineSessions.size,
      totalSavedSets: this.savedSets.size,
      totalEvents: this.events.length,
      pendingRequests: [...this.songRequests.values()].filter((r) => r.status === "pending").length,
      pendingTuneVotes: this.tuneVotes.filter((v) => v.status === "pending").length,
      aiSessionsCount: this.aiSessions.length,
      smartPlaylistsCount: this.playlists.size,
      eventsByType,
      songsByLanguage,
      topSkippedSongs: [...skipCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id, count]) => ({ song_id: id, title: this.songs.get(id)?.title ?? id, count })),
      topPlayedSongs: [...playCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id, count]) => ({ song_id: id, title: this.songs.get(id)?.title ?? id, count })),
    };
  }
}
