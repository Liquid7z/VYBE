import type {
  ActiveSessionRecord,
  AdminAuditRecord,
  AiPartySessionRecord,
  AppSettings,
  CategoryRecord,
  CategorySubtype,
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
  PartyAnswers,
} from "@/lib/domain/types";
import { LANGUAGES } from "@/lib/domain/catalog-meta";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type {
  AdminStatsSummary,
  DatabaseRepository,
  TuneConsensusItem,
} from "./repository";
import { SEED_PARTY_MODES } from "./seed-modes";
import { SEED_SMART_PLAYLISTS } from "./seed-playlists";
import { SEED_SONGS } from "./seed-songs";

const DEFAULT_SETTINGS: AppSettings = {
  free_sets_limit: 3,
  crossfade_ms: 1500,
  instant_learn_enabled: true,
  ai_mode_enabled: true,
  guest_mode_enabled: true,
};

export class SupabaseRepository implements DatabaseRepository {
  readonly driver = "supabase" as const;
  private seeded = false;

  private client() {
    const sb = createSupabaseAdminClient();
    if (!sb) throw new Error("Supabase admin client is not configured.");
    return sb;
  }

  private async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;
    const sb = this.client();

    // Seed categories safely (ignores error if table isn't migrated yet)
    const { count: catCount, error: catErr } = await sb
      .from("categories")
      .select("id", { count: "exact", head: true });
    if (!catErr && (catCount ?? 0) === 0) {
      const accentPalette = ["#c4b5fd", "#f5f0e8", "#a78bfa", "#e4c2a2", "#93c5fd", "#fda4af"];
      const catRows = LANGUAGES.map((l, idx) => ({
        id: l.id,
        label: l.label,
        description: `${l.label.split(" /")[0]} hits and hooks queued for the floor.`,
        accent: accentPalette[idx % accentPalette.length],
        subtypes: l.subtypes,
        is_active: true,
        sort_order: idx * 10,
      }));
      const { error: upCatErr } = await sb.from("categories").upsert(catRows, { onConflict: "id" });
      if (upCatErr) console.warn("[SUPABASE SEED] categories upsert failed:", upCatErr.message);
    }

    // Seed songs in small batches so serverless payloads never timeout or exceed limits
    const { count, error: songCountErr } = await sb
      .from("songs")
      .select("song_id", { count: "exact", head: true });
    if (songCountErr) {
      console.warn("[SUPABASE SEED] songs count check failed:", songCountErr.message);
      this.seeded = false;
      throw new Error(songCountErr.message);
    }
    if ((count ?? 0) === 0) {
      for (let i = 0; i < SEED_SONGS.length; i += 25) {
        const chunk = SEED_SONGS.slice(i, i + 25);
        const { error: chunkErr } = await sb.from("songs").upsert(chunk, { onConflict: "song_id" });
        if (chunkErr) console.warn("[SUPABASE SEED] songs chunk failed:", chunkErr.message);
      }
    }

    // Ensure smart_playlists are seeded independently even when songs already exist
    const { count: plCount, error: plCountErr } = await sb
      .from("smart_playlists")
      .select("id", { count: "exact", head: true });
    if (!plCountErr && (plCount ?? 0) === 0) {
      const { error: plErr } = await sb
        .from("smart_playlists")
        .upsert(SEED_SMART_PLAYLISTS, { onConflict: "id" });
      if (plErr) console.warn("[SUPABASE SEED] smart_playlists upsert failed:", plErr.message);
    }
  }

  private async readMetaMap<T extends Record<string, unknown>>(key: string): Promise<Record<string, T>> {
    const { data } = await this.client()
      .from("app_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    if (data?.value && typeof data.value === "object" && !Array.isArray(data.value)) {
      return data.value as Record<string, T>;
    }
    return {};
  }

  private async writeMetaMap<T extends Record<string, unknown>>(key: string, map: Record<string, T>): Promise<void> {
    await this.client()
      .from("app_settings")
      .upsert(
        { key, value: map, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
  }

  async listCategories(includeInactive = false): Promise<CategoryRecord[]> {
    const sb = this.client();
    let q = sb.from("categories").select("*");
    if (!includeInactive) q = q.eq("is_active", true);
    const [catRes, songLangRes, metaMap] = await Promise.all([
      q.order("sort_order", { ascending: true }).order("label", { ascending: true }),
      sb.from("songs").select("language").eq("is_active", true),
      this.readMetaMap<{ is_new?: boolean }>("category_meta"),
    ]);
    const counts: Record<string, number> = {};
    for (const r of songLangRes.data ?? []) counts[r.language] = (counts[r.language] ?? 0) + 1;
    if (catRes.error || (!catRes.data?.length && includeInactive)) {
      const ts = new Date().toISOString();
      return LANGUAGES.map((l, idx) => ({
        id: l.id,
        label: l.label,
        description: `${l.label.split(" /")[0]} hits and hooks.`,
        accent: "#c4b5fd",
        subtypes: l.subtypes,
        is_active: true,
        is_new: Boolean(metaMap[l.id]?.is_new),
        sort_order: idx * 10,
        created_at: ts,
        updated_at: ts,
        song_count: counts[l.id] ?? 0,
      }));
    }
    return (catRes.data as CategoryRecord[]).map((c) => ({
      ...c,
      is_new: c.is_new !== undefined ? Boolean(c.is_new) : Boolean(metaMap[c.id]?.is_new),
      song_count: counts[c.id] ?? 0,
    }));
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
    const cleanId = input.id.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    const metaMap = await this.readMetaMap<{ is_new?: boolean }>("category_meta");
    const nextIsNew = input.is_new !== undefined ? Boolean(input.is_new) : Boolean(metaMap[cleanId]?.is_new);
    metaMap[cleanId] = { is_new: nextIsNew };
    await this.writeMetaMap("category_meta", metaMap);

    const payload = {
      id: cleanId,
      label: input.label.trim(),
      description: input.description?.trim() ?? "",
      accent: input.accent?.trim() || "#c4b5fd",
      subtypes: input.subtypes,
      is_active: input.is_active ?? true,
      sort_order: input.sort_order ?? 100,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.client().from("categories").upsert(payload, { onConflict: "id" }).select().single();
    if (error) throw new Error(error.message);
    return { ...(data as CategoryRecord), is_new: nextIsNew };
  }

  async deleteCategory(id: string): Promise<boolean> {
    const { error } = await this.client().from("categories").delete().eq("id", id);
    return !error;
  }

  private async readFallbackModes(): Promise<PartyModeRecord[]> {
    const { data } = await this.client()
      .from("app_settings")
      .select("value")
      .eq("key", "party_modes")
      .maybeSingle();
    if (Array.isArray(data?.value)) {
      return data.value as PartyModeRecord[];
    }
    return SEED_PARTY_MODES.map((m) => ({
      ...m,
      ai_presets: [...m.ai_presets],
      options: m.options.map((o) => ({ ...o, languages: [...o.languages] })),
    }));
  }

  private async writeFallbackModes(modes: PartyModeRecord[]): Promise<void> {
    await this.client()
      .from("app_settings")
      .upsert(
        { key: "party_modes", value: modes, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
  }

  async listPartyModes(includeInactive = false): Promise<PartyModeRecord[]> {
    const sb = this.client();
    let q = sb.from("party_modes").select("*");
    if (!includeInactive) q = q.eq("is_active", true);
    const { data, error } = await q.order("sort_order", { ascending: true }).order("label", { ascending: true });
    if (!error) {
      if (!data?.length && !includeInactive) {
        const { count } = await sb.from("party_modes").select("id", { count: "exact", head: true });
        if ((count ?? 0) === 0) {
          await sb.from("party_modes").upsert(SEED_PARTY_MODES, { onConflict: "id" });
          return SEED_PARTY_MODES.filter((m) => m.is_active);
        }
      }
      return (data ?? []) as PartyModeRecord[];
    }
    // Zero-migration persistence fallback using existing app_settings table
    const fallback = await this.readFallbackModes();
    return fallback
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
    const ts = new Date().toISOString();
    const payload = {
      id: cleanId,
      label: input.label.trim(),
      kind: input.kind,
      description: input.description?.trim() ?? "",
      accent: input.accent?.trim() || "#c4b5fd",
      href: input.href ?? null,
      ai_presets: input.ai_presets ?? [],
      options: input.options ?? [],
      is_active: input.is_active ?? true,
      sort_order: input.sort_order ?? 100,
      updated_at: ts,
    };
    const { data, error } = await this.client()
      .from("party_modes")
      .upsert(payload, { onConflict: "id" })
      .select()
      .single();
    if (!error && data) return data as PartyModeRecord;

    const list = await this.readFallbackModes();
    const idx = list.findIndex((m) => m.id === cleanId);
    const saved: PartyModeRecord = {
      ...payload,
      created_at: idx >= 0 ? list[idx].created_at : ts,
    };
    if (idx >= 0) list[idx] = saved;
    else list.push(saved);
    await this.writeFallbackModes(list);
    return saved;
  }

  async deletePartyMode(id: string): Promise<boolean> {
    const { error } = await this.client().from("party_modes").delete().eq("id", id);
    if (!error) return true;
    const list = await this.readFallbackModes();
    const next = list.filter((m) => m.id !== id);
    if (next.length === list.length) return false;
    await this.writeFallbackModes(next);
    return true;
  }

  async listSongs(opts?: {
    includeInactive?: boolean;
    language?: string;
    subtype?: string;
    search?: string;
    unsureOnly?: boolean;
  }): Promise<SongCue[]> {
    await this.ensureSeeded();
    const sb = this.client();
    let q = sb.from("songs").select("*");
    if (!opts?.includeInactive) q = q.eq("is_active", true);
    if (opts?.language) q = q.eq("language", opts.language);
    if (opts?.subtype) q = q.eq("subtype", opts.subtype);
    if (opts?.unsureOnly) q = q.eq("unsure", true);
    if (opts?.search?.trim()) {
      const s = opts.search.trim();
      q = q.or(`title.ilike.%${s}%,artist.ilike.%${s}%`);
    }
    const { data, error } = await q.order("fame", { ascending: false }).order("energy", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as SongCue[];
  }

  async getSongById(songId: string): Promise<SongCue | null> {
    await this.ensureSeeded();
    const { data } = await this.client().from("songs").select("*").eq("song_id", songId).maybeSingle();
    return (data as SongCue) ?? null;
  }

  async getSongsByIds(ids: string[]): Promise<SongCue[]> {
    if (!ids.length) return [];
    await this.ensureSeeded();
    const { data } = await this.client().from("songs").select("*").in("song_id", ids);
    const map = new Map(((data ?? []) as SongCue[]).map((s) => [s.song_id, s]));
    return ids.map((id) => map.get(id)).filter((s): s is SongCue => Boolean(s));
  }

  async upsertSong(song: Partial<SongCue> & { song_id: string }): Promise<SongCue> {
    const existing = await this.getSongById(song.song_id);
    const merged: SongCue = {
      song_id: song.song_id,
      title: song.title ?? existing?.title ?? "Untitled Track",
      artist: song.artist ?? existing?.artist ?? "Unknown Artist",
      youtube_ids: song.youtube_ids ?? existing?.youtube_ids ?? [],
      preview_url: song.preview_url !== undefined ? song.preview_url : existing?.preview_url ?? null,
      artwork_url: song.artwork_url !== undefined ? song.artwork_url : existing?.artwork_url ?? null,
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
    const { data, error } = await this.client()
      .from("songs")
      .upsert({ ...merged, updated_at: new Date().toISOString() }, { onConflict: "song_id" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as SongCue;
  }

  async deleteSong(songId: string): Promise<boolean> {
    const { error } = await this.client().from("songs").delete().eq("song_id", songId);
    return !error;
  }

  async getProfileById(id: string): Promise<UserProfile | null> {
    const { data } = await this.client().from("profiles").select("*").eq("id", id).maybeSingle();
    return (data as UserProfile) ?? null;
  }

  async getProfileByEmail(email: string): Promise<UserProfile | null> {
    const { data } = await this.client()
      .from("profiles")
      .select("*")
      .ilike("email", email)
      .maybeSingle();
    return (data as UserProfile) ?? null;
  }

  async listProfiles(): Promise<UserProfile[]> {
    const { data } = await this.client().from("profiles").select("*").order("created_at", { ascending: false });
    return (data ?? []) as UserProfile[];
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
    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const payload = {
      id: existing?.id ?? input.id,
      email: input.email.toLowerCase(),
      name: input.name !== undefined ? input.name : existing?.name ?? null,
      avatar_url: input.avatar_url !== undefined ? input.avatar_url : existing?.avatar_url ?? null,
      role: input.role ?? existing?.role ?? (input.email.toLowerCase() === adminEmail ? "admin" : "user"),
      use_case: input.use_case !== undefined ? input.use_case : existing?.use_case ?? null,
      traffic_source: input.traffic_source !== undefined ? input.traffic_source : existing?.traffic_source ?? null,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.client()
      .from("profiles")
      .upsert(payload, { onConflict: "id" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as UserProfile;
  }

  async updateProfileRole(id: string, role: "user" | "admin"): Promise<UserProfile | null> {
    const { data, error } = await this.client()
      .from("profiles")
      .update({ role, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .maybeSingle();
    if (error) return null;
    return (data as UserProfile) ?? null;
  }

  async updateProfileStatus(id: string, isActive: boolean): Promise<UserProfile | null> {
    const { data, error } = await this.client()
      .from("profiles")
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .maybeSingle();
    if (error) return null;
    return (data as UserProfile) ?? null;
  }

  async touchProfileSeen(id: string): Promise<void> {
    await this.client()
      .from("profiles")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", id);
  }

  async countSavedSetsByUser(): Promise<Record<string, number>> {
    const { data } = await this.client().from("saved_sets").select("user_id").limit(2000);
    const out: Record<string, number> = {};
    for (const r of data ?? []) out[r.user_id] = (out[r.user_id] ?? 0) + 1;
    return out;
  }

  async listActiveSessions(windowMinutes = 15): Promise<ActiveSessionRecord[]> {
    const cutoff = Date.now() - windowMinutes * 60_000;
    const { data } = await this.client()
      .from("playback_events")
      .select("session_id, type, song_id, traffic_source, created_at")
      .order("created_at", { ascending: false })
      .limit(1000);
    const map = new Map<string, ActiveSessionRecord>();
    const songIds = new Set<string>();
    for (const e of data ?? []) {
      if (e.song_id) songIds.add(e.song_id);
      const prev = map.get(e.session_id);
      const isPlay = ["start", "played", "playfull", "live"].includes(e.type);
      const isSkip = e.type === "skip";
      if (!prev) {
        map.set(e.session_id, {
          session_id: e.session_id,
          events_count: 1,
          plays_count: isPlay ? 1 : 0,
          skips_count: isSkip ? 1 : 0,
          last_event_at: e.created_at,
          last_song_id: e.song_id ?? null,
          last_song_title: null,
          last_type: e.type,
          traffic_source: e.traffic_source ?? null,
          is_online: Date.parse(e.created_at) >= cutoff,
        });
      } else {
        prev.events_count += 1;
        if (isPlay) prev.plays_count += 1;
        if (isSkip) prev.skips_count += 1;
      }
    }
    const songs = await this.getSongsByIds([...songIds]);
    const titleById = new Map(songs.map((s) => [s.song_id, s.title]));
    return [...map.values()].slice(0, 50).map((s) => ({
      ...s,
      last_song_title: s.last_song_id ? (titleById.get(s.last_song_id) ?? null) : null,
    }));
  }

  async getRecentPlayedSongIds(sessionId: string, limit = 20): Promise<string[]> {
    if (!sessionId || sessionId === "anon") return [];
    const { data } = await this.client()
      .from("playback_events")
      .select("song_id")
      .eq("session_id", sessionId)
      .not("song_id", "is", null)
      .in("type", ["played", "start", "playfull", "live"])
      .order("created_at", { ascending: false })
      .limit(limit * 2);
    return [...new Set((data ?? []).map((r) => String(r.song_id)))].slice(0, limit);
  }

  async listSavedSets(userId: string): Promise<SavedSet[]> {
    const { data } = await this.client()
      .from("saved_sets")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    return (data ?? []) as SavedSet[];
  }

  async createSavedSet(input: {
    user_id: string;
    name?: string | null;
    answers: PartyAnswers;
    songs: SavedSongEntry[];
    city?: string | null;
  }): Promise<SavedSet> {
    const { data, error } = await this.client()
      .from("saved_sets")
      .insert({
        user_id: input.user_id,
        name: input.name?.trim() || null,
        answers: input.answers,
        songs: input.songs,
        city: input.city ?? null,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as SavedSet;
  }

  async renameSavedSet(id: string, userId: string, name: string): Promise<boolean> {
    const { error } = await this.client()
      .from("saved_sets")
      .update({ name: name.trim().slice(0, 60) || null, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", userId);
    return !error;
  }

  async deleteSavedSet(id: string, userId: string): Promise<boolean> {
    const { error } = await this.client()
      .from("saved_sets")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    return !error;
  }

  async listSmartPlaylists(includeUnfeatured = false): Promise<SmartPlaylist[]> {
    await this.ensureSeeded();
    let q = this.client().from("smart_playlists").select("*");
    if (!includeUnfeatured) q = q.eq("is_featured", true);
    const [{ data }, metaMap] = await Promise.all([
      q.order("created_at", { ascending: true }),
      this.readMetaMap<{ is_new?: boolean; sort_order?: number }>("playlist_meta"),
    ]);
    return ((data ?? []) as SmartPlaylist[])
      .map((pl, idx) => ({
        ...pl,
        is_new: pl.is_new !== undefined ? Boolean(pl.is_new) : Boolean(metaMap[pl.id]?.is_new),
        sort_order:
          metaMap[pl.id]?.sort_order !== undefined
            ? Number(metaMap[pl.id].sort_order)
            : pl.sort_order !== undefined
              ? Number(pl.sort_order)
              : (idx + 1) * 10,
      }))
      .sort((a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100) || Date.parse(a.created_at) - Date.parse(b.created_at));
  }

  async getSmartPlaylistBySlug(slug: string): Promise<SmartPlaylist | null> {
    await this.ensureSeeded();
    const [{ data }, metaMap] = await Promise.all([
      this.client().from("smart_playlists").select("*").eq("slug", slug).maybeSingle(),
      this.readMetaMap<{ is_new?: boolean; sort_order?: number }>("playlist_meta"),
    ]);
    if (!data) return null;
    const pl = data as SmartPlaylist;
    return {
      ...pl,
      is_new: pl.is_new !== undefined ? Boolean(pl.is_new) : Boolean(metaMap[pl.id]?.is_new),
      sort_order: metaMap[pl.id]?.sort_order ?? pl.sort_order ?? 100,
    };
  }

  async upsertSmartPlaylist(
    playlist: Omit<SmartPlaylist, "created_at" | "updated_at" | "song_count">,
  ): Promise<SmartPlaylist> {
    const metaMap = await this.readMetaMap<{ is_new?: boolean; sort_order?: number }>("playlist_meta");
    const nextIsNew = playlist.is_new !== undefined ? Boolean(playlist.is_new) : Boolean(metaMap[playlist.id]?.is_new);
    const nextOrder =
      playlist.sort_order !== undefined
        ? Number(playlist.sort_order)
        : metaMap[playlist.id]?.sort_order !== undefined
          ? Number(metaMap[playlist.id].sort_order)
          : (Object.keys(metaMap).length + 1) * 10;

    // Strip optional extension columns so upsert succeeds even on older Supabase schemas
    const { is_new: _dropNew, sort_order: _dropOrder, ...corePlaylist } = playlist;
    void _dropNew;
    void _dropOrder;

    const { data, error } = await this.client()
      .from("smart_playlists")
      .upsert({ ...corePlaylist, updated_at: new Date().toISOString() }, { onConflict: "slug" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    const saved = data as SmartPlaylist;
    metaMap[saved.id] = { is_new: nextIsNew, sort_order: nextOrder };
    await this.writeMetaMap("playlist_meta", metaMap);
    return { ...saved, is_new: nextIsNew, sort_order: nextOrder };
  }

  async deleteSmartPlaylist(id: string): Promise<boolean> {
    const { error } = await this.client().from("smart_playlists").delete().eq("id", id);
    return !error;
  }

  async recordTuneVote(input: {
    song_id: string;
    session_id: string;
    vote_type: "start" | "end" | "seek";
    proposed_sec: number;
    confirmed: boolean;
  }): Promise<TuneVoteRecord> {
    const { data, error } = await this.client()
      .from("tune_votes")
      .insert({ ...input, status: "pending" })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as TuneVoteRecord;
  }

  async getTuneSummary(): Promise<{ activity: Record<string, number>; votes: Record<string, number> }> {
    const [evRes, vRes] = await Promise.all([
      this.client().from("playback_events").select("song_id").not("song_id", "is", null).limit(2000),
      this.client().from("tune_votes").select("song_id").limit(2000),
    ]);
    const activity: Record<string, number> = {};
    for (const r of evRes.data ?? []) {
      if (r.song_id) activity[r.song_id] = (activity[r.song_id] ?? 0) + 1;
    }
    const votes: Record<string, number> = {};
    for (const r of vRes.data ?? []) {
      if (r.song_id) votes[r.song_id] = (votes[r.song_id] ?? 0) + 1;
    }
    return { activity, votes };
  }

  async listTuneConsensus(): Promise<TuneConsensusItem[]> {
    const { data: votes } = await this.client()
      .from("tune_votes")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(500);
    if (!votes?.length) return [];
    const songIds = [...new Set(votes.map((v) => v.song_id))];
    const songs = await this.getSongsByIds(songIds);
    const songMap = new Map(songs.map((s) => [s.song_id, s]));

    const grouped = new Map<string, TuneVoteRecord[]>();
    for (const v of votes as TuneVoteRecord[]) {
      const list = grouped.get(v.song_id) ?? [];
      list.push(v);
      grouped.set(v.song_id, list);
    }

    const out: TuneConsensusItem[] = [];
    for (const [songId, list] of grouped.entries()) {
      const s = songMap.get(songId);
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
    const sb = this.client();
    const { data } = await sb
      .from("songs")
      .update({ entry_sec: entrySec, exit_sec: exitSec, play_full: playFull, unsure: false, updated_at: new Date().toISOString() })
      .eq("song_id", songId)
      .select()
      .maybeSingle();
    await sb.from("tune_votes").update({ status: "applied" }).eq("song_id", songId).eq("status", "pending");
    return (data as SongCue) ?? null;
  }

  async dismissTuneVotes(songId: string): Promise<void> {
    await this.client().from("tune_votes").update({ status: "dismissed" }).eq("song_id", songId).eq("status", "pending");
  }

  async createSongRequest(input: { text: string; session_id: string; source?: string }): Promise<SongRequestRecord> {
    const { data, error } = await this.client()
      .from("song_requests")
      .insert({
        text: input.text.trim().slice(0, 200),
        session_id: input.session_id,
        source: input.source ?? "manual",
        status: "pending",
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as SongRequestRecord;
  }

  async listSongRequests(status?: string): Promise<SongRequestRecord[]> {
    let q = this.client().from("song_requests").select("*");
    if (status) q = q.eq("status", status);
    const { data } = await q.order("created_at", { ascending: false });
    return (data ?? []) as SongRequestRecord[];
  }

  async updateSongRequest(
    id: string,
    patch: { status: "pending" | "fulfilled" | "archived"; fulfilled_song_id?: string | null },
  ): Promise<SongRequestRecord | null> {
    const { data } = await this.client()
      .from("song_requests")
      .update(patch)
      .eq("id", id)
      .select()
      .maybeSingle();
    return (data as SongRequestRecord) ?? null;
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
    if (!events.length) return 0;
    const { error } = await this.client().from("playback_events").insert(events);
    if (error) throw new Error(error.message);
    return events.length;
  }

  async listPlaybackEvents(limit = 100): Promise<PlaybackEventRecord[]> {
    const { data } = await this.client()
      .from("playback_events")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    return (data ?? []) as PlaybackEventRecord[];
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
    const { data, error } = await this.client()
      .from("ai_party_sessions")
      .insert(input)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as AiPartySessionRecord;
  }

  async listAiPartySessions(limit = 30): Promise<AiPartySessionRecord[]> {
    const { data } = await this.client()
      .from("ai_party_sessions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    return (data ?? []) as AiPartySessionRecord[];
  }

  async getAppSettings(): Promise<AppSettings> {
    const { data } = await this.client().from("app_settings").select("key, value");
    const out = { ...DEFAULT_SETTINGS };
    for (const row of data ?? []) {
      const k = row.key as keyof AppSettings;
      if (k in out) (out as Record<string, unknown>)[k] = row.value;
    }
    return out;
  }

  async updateAppSetting(key: keyof AppSettings, value: AppSettings[keyof AppSettings]): Promise<AppSettings> {
    await this.client()
      .from("app_settings")
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
    return this.getAppSettings();
  }

  async logAdminAudit(input: {
    admin_email: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<void> {
    await this.client().from("admin_audit_logs").insert(input);
  }

  async listAdminAudits(limit = 50): Promise<AdminAuditRecord[]> {
    const { data } = await this.client()
      .from("admin_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    return (data ?? []) as AdminAuditRecord[];
  }

  async getAdminStats(): Promise<AdminStatsSummary> {
    const sb = this.client();
    const [songs, profiles, sets, reqs, votes, events, aiSessions, playlists, cats] = await Promise.all([
      sb.from("songs").select("song_id, title, language, is_active, unsure"),
      sb.from("profiles").select("id, is_active, last_seen_at"),
      sb.from("saved_sets").select("id", { count: "exact", head: true }),
      sb.from("song_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      sb.from("tune_votes").select("id", { count: "exact", head: true }).eq("status", "pending"),
      sb.from("playback_events").select("type, song_id, session_id, created_at").limit(2000),
      sb.from("ai_party_sessions").select("id", { count: "exact", head: true }),
      sb.from("smart_playlists").select("id", { count: "exact", head: true }),
      sb.from("categories").select("id", { count: "exact", head: true }).eq("is_active", true),
    ]);

    const songList = (songs.data ?? []) as { song_id: string; title: string; language: string; is_active: boolean; unsure: boolean }[];
    const profileList = (profiles.data ?? []) as { id: string; is_active?: boolean; last_seen_at?: string | null }[];
    const onlineCutoff = Date.now() - 15 * 60_000;
    const onlineSessions = new Set<string>();
    const songTitle = new Map(songList.map((s) => [s.song_id, s.title]));
    const songsByLanguage: Record<string, number> = {};
    for (const s of songList) {
      if (s.is_active) songsByLanguage[s.language] = (songsByLanguage[s.language] ?? 0) + 1;
    }

    const eventsByType: Record<string, number> = {};
    const skipCounts = new Map<string, number>();
    const playCounts = new Map<string, number>();
    for (const e of events.data ?? []) {
      eventsByType[e.type] = (eventsByType[e.type] ?? 0) + 1;
      if (e.session_id && e.created_at && Date.parse(e.created_at) >= onlineCutoff) {
        onlineSessions.add(e.session_id);
      }
      if (e.song_id && e.type === "skip") skipCounts.set(e.song_id, (skipCounts.get(e.song_id) ?? 0) + 1);
      if (e.song_id && (e.type === "played" || e.type === "start" || e.type === "playfull")) {
        playCounts.set(e.song_id, (playCounts.get(e.song_id) ?? 0) + 1);
      }
    }

    return {
      backend: "supabase",
      supabaseConfigured: true,
      totalSongs: songList.length,
      activeSongs: songList.filter((s) => s.is_active).length,
      unsureSongs: songList.filter((s) => s.is_active && s.unsure).length,
      categoriesCount: cats.count ?? LANGUAGES.length,
      totalUsers: profileList.length,
      activeUsersCount: profileList.filter((p) => p.is_active !== false).length,
      onlineUsersCount: profileList.filter((p) => p.is_active !== false && p.last_seen_at && Date.parse(p.last_seen_at) >= onlineCutoff).length,
      onlineSessionsCount: onlineSessions.size,
      totalSavedSets: sets.count ?? 0,
      totalEvents: (events.data ?? []).length,
      pendingRequests: reqs.count ?? 0,
      pendingTuneVotes: votes.count ?? 0,
      aiSessionsCount: aiSessions.count ?? 0,
      smartPlaylistsCount: playlists.count ?? 0,
      eventsByType,
      songsByLanguage,
      topSkippedSongs: [...skipCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id, count]) => ({ song_id: id, title: songTitle.get(id) ?? id, count })),
      topPlayedSongs: [...playCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id, count]) => ({ song_id: id, title: songTitle.get(id) ?? id, count })),
    };
  }
}
