import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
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
  SmartPlaylistRules,
  SongCue,
  SongRequestRecord,
  TuneVoteRecord,
  UserProfile,
} from "@/lib/domain/types";
import { LANGUAGES } from "@/lib/domain/catalog-meta";
import type {
  AdminStatsSummary,
  DatabaseRepository,
  TuneConsensusItem,
} from "./repository";
import { SEED_PARTY_MODES } from "./seed-modes";
import { SEED_SMART_PLAYLISTS } from "./seed-playlists";
import { SEED_SONGS } from "./seed-songs";

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDb;
}

interface SqliteStatement {
  run: (...params: unknown[]) => { changes: number };
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Record<string, unknown>[];
}

interface SqliteDb {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
}

function getSqlite(): SqliteModule {
  const mod = (
    process as unknown as { getBuiltinModule?: (id: string) => unknown }
  ).getBuiltinModule?.("node:sqlite") as SqliteModule | undefined;
  if (!mod?.DatabaseSync) {
    throw new Error("Node 24 built-in node:sqlite module is unavailable.");
  }
  return mod;
}

function uid(prefix = "lc"): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  free_sets_limit: 3,
  crossfade_ms: 1500,
  instant_learn_enabled: true,
  ai_mode_enabled: true,
  guest_mode_enabled: true,
};

export class SqliteRepository implements DatabaseRepository {
  readonly driver = "sqlite" as const;
  private db: SqliteDb;

  constructor() {
    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const dbPath = isServerless
      ? join("/tmp", "liquid-chrome.sqlite")
      : join(process.cwd(), "data", "liquid-chrome.sqlite");
    mkdirSync(dirname(dbPath), { recursive: true });
    const { DatabaseSync } = getSqlite();
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT,
        avatar_url TEXT,
        role TEXT NOT NULL DEFAULT 'user',
        is_active INTEGER NOT NULL DEFAULT 1,
        last_seen_at TEXT,
        use_case TEXT,
        traffic_source TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        accent TEXT NOT NULL DEFAULT '#c4b5fd',
        subtypes TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 100,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS party_modes (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'preset',
        description TEXT NOT NULL DEFAULT '',
        accent TEXT NOT NULL DEFAULT '#c4b5fd',
        href TEXT,
        ai_presets TEXT NOT NULL DEFAULT '[]',
        options TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 100,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS songs (
        song_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        youtube_ids TEXT NOT NULL DEFAULT '[]',
        preview_url TEXT,
        artwork_url TEXT,
        duration_sec INTEGER NOT NULL,
        entry_sec INTEGER NOT NULL DEFAULT 0,
        exit_sec INTEGER,
        play_full INTEGER NOT NULL DEFAULT 0,
        era TEXT NOT NULL DEFAULT 'post2020',
        language TEXT NOT NULL,
        subtype TEXT NOT NULL,
        energy INTEGER NOT NULL DEFAULT 7,
        tags TEXT NOT NULL DEFAULT '[]',
        style TEXT NOT NULL DEFAULT 'film',
        unsure INTEGER NOT NULL DEFAULT 0,
        fame INTEGER NOT NULL DEFAULT 3,
        heat TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'curated',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS saved_sets (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT,
        answers TEXT NOT NULL,
        songs TEXT NOT NULL,
        city TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS smart_playlists (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        description TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'smart',
        accent TEXT NOT NULL DEFAULT '#00f0ff',
        rules TEXT NOT NULL,
        pinned_song_ids TEXT NOT NULL DEFAULT '[]',
        is_featured INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tune_votes (
        id TEXT PRIMARY KEY,
        song_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        vote_type TEXT NOT NULL,
        proposed_sec INTEGER NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS song_requests (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        session_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        status TEXT NOT NULL DEFAULT 'pending',
        fulfilled_song_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS playback_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        song_id TEXT,
        video_id TEXT,
        at_sec REAL,
        from_sec REAL,
        to_sec REAL,
        lang TEXT,
        traffic_source TEXT,
        pass_token TEXT,
        ago_sec INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ai_party_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        session_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        parsed_intent TEXT NOT NULL,
        arc_summary TEXT NOT NULL,
        cue_ids TEXT NOT NULL,
        provider TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_audit_logs (
        id TEXT PRIMARY KEY,
        admin_email TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      );
    `);

    // Safe migrations for existing SQLite databases created before v2
    const profileCols = new Set(
      this.db
        .prepare("PRAGMA table_info(profiles)")
        .all()
        .map((r) => String(r.name)),
    );
    if (!profileCols.has("is_active")) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");
    }
    if (!profileCols.has("last_seen_at")) {
      this.db.exec("ALTER TABLE profiles ADD COLUMN last_seen_at TEXT");
    }
    const catCols = new Set(
      this.db.prepare("PRAGMA table_info(categories)").all().map((r) => String(r.name)),
    );
    if (!catCols.has("is_new")) {
      this.db.exec("ALTER TABLE categories ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0");
    }
    const plCols = new Set(
      this.db.prepare("PRAGMA table_info(smart_playlists)").all().map((r) => String(r.name)),
    );
    if (!plCols.has("is_new")) {
      this.db.exec("ALTER TABLE smart_playlists ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0");
    }
    if (!plCols.has("sort_order")) {
      this.db.exec("ALTER TABLE smart_playlists ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 100");
    }
  }

  private seedIfEmpty(): void {
    const songRow = this.db.prepare("SELECT COUNT(*) as c FROM songs").get();
    const count = Number(songRow?.c ?? 0);
    const ts = nowIso();

    if (count === 0) {
      const insertSong = this.db.prepare(`
        INSERT OR IGNORE INTO songs (
          song_id, title, artist, youtube_ids, preview_url, artwork_url,
          duration_sec, entry_sec, exit_sec, play_full, era, language, subtype,
          energy, tags, style, unsure, fame, heat, source, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      this.db.exec("BEGIN");
      try {
        for (const s of SEED_SONGS) {
          insertSong.run(
            s.song_id,
            s.title,
            s.artist,
            JSON.stringify(s.youtube_ids),
            s.preview_url ?? null,
            s.artwork_url ?? null,
            s.duration_sec,
            s.entry_sec,
            s.exit_sec ?? null,
            s.play_full ? 1 : 0,
            s.era,
            s.language,
            s.subtype,
            s.energy,
            JSON.stringify(s.tags ?? []),
            s.style,
            s.unsure ? 1 : 0,
            s.fame ?? 3,
            JSON.stringify(s.heat ?? []),
            s.source ?? "curated",
            s.is_active === false ? 0 : 1,
            ts,
            ts,
          );
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }

    const catRow = this.db.prepare("SELECT COUNT(*) as c FROM categories").get();
    if (Number(catRow?.c ?? 0) === 0) {
      const insertCat = this.db.prepare(`
        INSERT OR IGNORE INTO categories (
          id, label, description, accent, subtypes, is_active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      `);
      const accentPalette = ["#c4b5fd", "#f5f0e8", "#a78bfa", "#e4c2a2", "#93c5fd", "#fda4af"];
      LANGUAGES.forEach((lang, idx) => {
        insertCat.run(
          lang.id,
          lang.label,
          `${lang.label.split(" /")[0]} hits and hooks queued for the floor.`,
          accentPalette[idx % accentPalette.length],
          JSON.stringify(lang.subtypes),
          idx * 10,
          ts,
          ts,
        );
      });
    }

    const modeRow = this.db.prepare("SELECT COUNT(*) as c FROM party_modes").get();
    if (Number(modeRow?.c ?? 0) === 0) {
      const insertMode = this.db.prepare(`
        INSERT OR IGNORE INTO party_modes (
          id, label, kind, description, accent, href, ai_presets, options,
          is_active, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of SEED_PARTY_MODES) {
        insertMode.run(
          m.id,
          m.label,
          m.kind,
          m.description,
          m.accent,
          m.href ?? null,
          JSON.stringify(m.ai_presets ?? []),
          JSON.stringify(m.options ?? []),
          m.is_active ? 1 : 0,
          m.sort_order,
          ts,
          ts,
        );
      }
    }

    const plRow = this.db.prepare("SELECT COUNT(*) as c FROM smart_playlists").get();
    if (Number(plRow?.c ?? 0) === 0) {
      const insertPl = this.db.prepare(`
        INSERT OR IGNORE INTO smart_playlists (
          id, slug, title, subtitle, description, mode, accent,
          rules, pinned_song_ids, is_featured, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const pl of SEED_SMART_PLAYLISTS) {
        insertPl.run(
          pl.id,
          pl.slug,
          pl.title,
          pl.subtitle,
          pl.description,
          pl.mode,
          pl.accent,
          JSON.stringify(pl.rules),
          JSON.stringify(pl.pinned_song_ids),
          pl.is_featured ? 1 : 0,
          pl.created_by ?? "system",
          ts,
          ts,
        );
      }
    }

    const setRow = this.db.prepare("SELECT COUNT(*) as c FROM app_settings").get();
    if (Number(setRow?.c ?? 0) === 0) {
      const insertSetting = this.db.prepare(
        "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)",
      );
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        insertSetting.run(k, JSON.stringify(v), ts);
      }
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const adminRow = this.db.prepare("SELECT id FROM profiles WHERE email = ?").get(adminEmail);
    if (!adminRow) {
      this.db
        .prepare(
          `INSERT INTO profiles (id, email, name, avatar_url, role, use_case, traffic_source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(uid("usr"), adminEmail, "Chrome Admin", null, "admin", "dj", "system", ts, ts);
    }

    // Seed initial realistic activity & a sample request so admin dashboard has live signal out of box
    const reqCount = Number(this.db.prepare("SELECT COUNT(*) as c FROM song_requests").get()?.c ?? 0);
    if (reqCount === 0) {
      this.db
        .prepare(
          "INSERT INTO song_requests (id, text, session_id, source, status, fulfilled_song_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(uid("req"), "Tauba Tauba, Karan Aujla", "seed-session", "manual", "pending", null, ts);
      this.db
        .prepare(
          "INSERT INTO song_requests (id, text, session_id, source, status, fulfilled_song_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(uid("req"), "Fred again.. - Turn On The Lights again..", "seed-session", "search", "pending", null, ts);
    }
  }

  private rowToCategory(row: Record<string, unknown>, songCounts?: Record<string, number>): CategoryRecord {
    const id = String(row.id);
    return {
      id,
      label: String(row.label),
      description: String(row.description ?? ""),
      accent: String(row.accent || "#c4b5fd"),
      subtypes: parseJson<CategorySubtype[]>(row.subtypes, []),
      is_active: Boolean(row.is_active),
      is_new: Boolean(row.is_new),
      sort_order: Number(row.sort_order ?? 100),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      song_count: songCounts ? (songCounts[id] ?? 0) : undefined,
    };
  }

  async listCategories(includeInactive = false): Promise<CategoryRecord[]> {
    const counts: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT language, COUNT(*) as c FROM songs WHERE is_active = 1 GROUP BY language").all()) {
      counts[String(r.language)] = Number(r.c);
    }
    const sql = includeInactive
      ? "SELECT * FROM categories ORDER BY sort_order ASC, label ASC"
      : "SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, label ASC";
    return this.db.prepare(sql).all().map((r) => this.rowToCategory(r, counts));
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
    const existing = this.db.prepare("SELECT * FROM categories WHERE id = ?").get(cleanId);
    const ts = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE categories SET label = ?, description = ?, accent = ?, subtypes = ?, is_active = ?, is_new = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.label.trim() || String(existing.label),
          input.description ?? String(existing.description ?? ""),
          input.accent ?? String(existing.accent || "#c4b5fd"),
          JSON.stringify(input.subtypes),
          input.is_active === undefined ? Number(existing.is_active) : input.is_active ? 1 : 0,
          input.is_new === undefined ? Number(existing.is_new ?? 0) : input.is_new ? 1 : 0,
          input.sort_order ?? Number(existing.sort_order ?? 100),
          ts,
          cleanId,
        );
    } else {
      const nextSort =
        input.sort_order ??
        Number(this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 as m FROM categories").get()?.m ?? 100);
      this.db
        .prepare(
          `INSERT INTO categories (id, label, description, accent, subtypes, is_active, is_new, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          cleanId,
          input.label.trim(),
          input.description?.trim() ?? "",
          input.accent?.trim() || "#c4b5fd",
          JSON.stringify(input.subtypes),
          input.is_active === false ? 0 : 1,
          input.is_new ? 1 : 0,
          nextSort,
          ts,
          ts,
        );
    }
    const row = this.db.prepare("SELECT * FROM categories WHERE id = ?").get(cleanId)!;
    const songCount = Number(
      this.db.prepare("SELECT COUNT(*) as c FROM songs WHERE language = ? AND is_active = 1").get(cleanId)?.c ?? 0,
    );
    return this.rowToCategory(row, { [cleanId]: songCount });
  }

  async deleteCategory(id: string): Promise<boolean> {
    const res = this.db.prepare("DELETE FROM categories WHERE id = ?").run(id);
    return res.changes > 0;
  }

  private rowToPartyMode(row: Record<string, unknown>): PartyModeRecord {
    return {
      id: String(row.id),
      label: String(row.label),
      kind: (String(row.kind) as PartyModeKind) || "preset",
      description: String(row.description ?? ""),
      accent: String(row.accent || "#c4b5fd"),
      href: row.href ? String(row.href) : null,
      ai_presets: parseJson<string[]>(row.ai_presets, []),
      options: parseJson<PartyModeOption[]>(row.options, []),
      is_active: Boolean(row.is_active),
      sort_order: Number(row.sort_order ?? 100),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async listPartyModes(includeInactive = false): Promise<PartyModeRecord[]> {
    const sql = includeInactive
      ? "SELECT * FROM party_modes ORDER BY sort_order ASC, label ASC"
      : "SELECT * FROM party_modes WHERE is_active = 1 ORDER BY sort_order ASC, label ASC";
    return this.db.prepare(sql).all().map((r) => this.rowToPartyMode(r));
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
    const existing = this.db.prepare("SELECT * FROM party_modes WHERE id = ?").get(cleanId);
    const ts = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE party_modes SET label = ?, kind = ?, description = ?, accent = ?, href = ?, ai_presets = ?, options = ?, is_active = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.label.trim() || String(existing.label),
          input.kind,
          input.description ?? String(existing.description ?? ""),
          input.accent ?? String(existing.accent || "#c4b5fd"),
          input.href !== undefined ? input.href : existing.href ?? null,
          JSON.stringify(input.ai_presets ?? parseJson<string[]>(existing.ai_presets, [])),
          JSON.stringify(input.options ?? parseJson<PartyModeOption[]>(existing.options, [])),
          input.is_active === undefined ? Number(existing.is_active) : input.is_active ? 1 : 0,
          input.sort_order ?? Number(existing.sort_order ?? 100),
          ts,
          cleanId,
        );
    } else {
      const nextSort =
        input.sort_order ??
        Number(this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 as m FROM party_modes").get()?.m ?? 100);
      this.db
        .prepare(
          `INSERT INTO party_modes (id, label, kind, description, accent, href, ai_presets, options, is_active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          cleanId,
          input.label.trim(),
          input.kind,
          input.description?.trim() ?? "",
          input.accent?.trim() || "#c4b5fd",
          input.href ?? null,
          JSON.stringify(input.ai_presets ?? []),
          JSON.stringify(input.options ?? []),
          input.is_active === false ? 0 : 1,
          nextSort,
          ts,
          ts,
        );
    }
    const row = this.db.prepare("SELECT * FROM party_modes WHERE id = ?").get(cleanId)!;
    return this.rowToPartyMode(row);
  }

  async deletePartyMode(id: string): Promise<boolean> {
    const res = this.db.prepare("DELETE FROM party_modes WHERE id = ?").run(id);
    return res.changes > 0;
  }

  private rowToSong(row: Record<string, unknown>): SongCue {
    return {
      song_id: String(row.song_id),
      title: String(row.title),
      artist: String(row.artist),
      youtube_ids: parseJson<string[]>(row.youtube_ids, []),
      preview_url: row.preview_url ? String(row.preview_url) : null,
      artwork_url: row.artwork_url ? String(row.artwork_url) : null,
      duration_sec: Number(row.duration_sec),
      entry_sec: Number(row.entry_sec),
      exit_sec: row.exit_sec === null || row.exit_sec === undefined ? null : Number(row.exit_sec),
      play_full: Boolean(row.play_full),
      era: String(row.era || "post2020"),
      language: String(row.language),
      subtype: String(row.subtype),
      energy: Number(row.energy),
      tags: parseJson<string[]>(row.tags, []),
      style: String(row.style || "film"),
      unsure: Boolean(row.unsure),
      fame: Number(row.fame ?? 3),
      heat: parseJson<number[]>(row.heat, []),
      source: String(row.source || "curated"),
      is_active: Boolean(row.is_active),
    };
  }

  async listSongs(opts?: {
    includeInactive?: boolean;
    language?: string;
    subtype?: string;
    search?: string;
    unsureOnly?: boolean;
  }): Promise<SongCue[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!opts?.includeInactive) clauses.push("is_active = 1");
    if (opts?.language) {
      clauses.push("language = ?");
      params.push(opts.language);
    }
    if (opts?.subtype) {
      clauses.push("subtype = ?");
      params.push(opts.subtype);
    }
    if (opts?.unsureOnly) clauses.push("unsure = 1");
    if (opts?.search?.trim()) {
      clauses.push("(LOWER(title) LIKE ? OR LOWER(artist) LIKE ?)");
      const q = `%${opts.search.trim().toLowerCase()}%`;
      params.push(q, q);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM songs ${where} ORDER BY fame DESC, energy DESC, title ASC`)
      .all(...params);
    return rows.map((r) => this.rowToSong(r));
  }

  async getSongById(songId: string): Promise<SongCue | null> {
    const row = this.db.prepare("SELECT * FROM songs WHERE song_id = ?").get(songId);
    return row ? this.rowToSong(row) : null;
  }

  async getSongsByIds(ids: string[]): Promise<SongCue[]> {
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .prepare(`SELECT * FROM songs WHERE song_id IN (${placeholders})`)
      .all(...ids);
    const map = new Map(rows.map((r) => {
      const s = this.rowToSong(r);
      return [s.song_id, s] as const;
    }));
    return ids.map((id) => map.get(id)).filter((s): s is SongCue => Boolean(s));
  }

  async upsertSong(song: Partial<SongCue> & { song_id: string }): Promise<SongCue> {
    const existing = await this.getSongById(song.song_id);
    const ts = nowIso();
    const merged: SongCue = {
      song_id: song.song_id,
      title: song.title ?? existing?.title ?? "Untitled Track",
      artist: song.artist ?? existing?.artist ?? "Unknown Artist",
      youtube_ids: song.youtube_ids ?? existing?.youtube_ids ?? [],
      preview_url: song.preview_url !== undefined ? song.preview_url : existing?.preview_url ?? null,
      artwork_url:
        song.artwork_url !== undefined
          ? song.artwork_url
          : existing?.artwork_url ??
            ((song.youtube_ids ?? existing?.youtube_ids)?.[0]
              ? `https://i.ytimg.com/vi/${(song.youtube_ids ?? existing?.youtube_ids)![0]}/hqdefault.jpg`
              : null),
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

    if (existing) {
      this.db
        .prepare(
          `UPDATE songs SET
            title = ?, artist = ?, youtube_ids = ?, preview_url = ?, artwork_url = ?,
            duration_sec = ?, entry_sec = ?, exit_sec = ?, play_full = ?, era = ?,
            language = ?, subtype = ?, energy = ?, tags = ?, style = ?, unsure = ?,
            fame = ?, heat = ?, source = ?, is_active = ?, updated_at = ?
           WHERE song_id = ?`,
        )
        .run(
          merged.title,
          merged.artist,
          JSON.stringify(merged.youtube_ids),
          merged.preview_url ?? null,
          merged.artwork_url ?? null,
          merged.duration_sec,
          merged.entry_sec,
          merged.exit_sec ?? null,
          merged.play_full ? 1 : 0,
          merged.era,
          merged.language,
          merged.subtype,
          merged.energy,
          JSON.stringify(merged.tags),
          merged.style,
          merged.unsure ? 1 : 0,
          merged.fame ?? 3,
          JSON.stringify(merged.heat),
          merged.source ?? "admin",
          merged.is_active === false ? 0 : 1,
          ts,
          merged.song_id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO songs (
            song_id, title, artist, youtube_ids, preview_url, artwork_url,
            duration_sec, entry_sec, exit_sec, play_full, era, language, subtype,
            energy, tags, style, unsure, fame, heat, source, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          merged.song_id,
          merged.title,
          merged.artist,
          JSON.stringify(merged.youtube_ids),
          merged.preview_url ?? null,
          merged.artwork_url ?? null,
          merged.duration_sec,
          merged.entry_sec,
          merged.exit_sec ?? null,
          merged.play_full ? 1 : 0,
          merged.era,
          merged.language,
          merged.subtype,
          merged.energy,
          JSON.stringify(merged.tags),
          merged.style,
          merged.unsure ? 1 : 0,
          merged.fame ?? 3,
          JSON.stringify(merged.heat),
          merged.source ?? "admin",
          merged.is_active === false ? 0 : 1,
          ts,
          ts,
        );
    }
    return merged;
  }

  async deleteSong(songId: string): Promise<boolean> {
    const res = this.db.prepare("DELETE FROM songs WHERE song_id = ?").run(songId);
    return res.changes > 0;
  }

  private rowToProfile(row: Record<string, unknown>): UserProfile {
    return {
      id: String(row.id),
      email: String(row.email),
      name: row.name ? String(row.name) : null,
      avatar_url: row.avatar_url ? String(row.avatar_url) : null,
      role: row.role === "admin" ? "admin" : "user",
      is_active: row.is_active === undefined || row.is_active === null ? true : Boolean(row.is_active),
      last_seen_at: row.last_seen_at ? String(row.last_seen_at) : null,
      use_case: row.use_case ? String(row.use_case) : null,
      traffic_source: row.traffic_source ? String(row.traffic_source) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async getProfileById(id: string): Promise<UserProfile | null> {
    const row = this.db.prepare("SELECT * FROM profiles WHERE id = ?").get(id);
    return row ? this.rowToProfile(row) : null;
  }

  async getProfileByEmail(email: string): Promise<UserProfile | null> {
    const row = this.db
      .prepare("SELECT * FROM profiles WHERE LOWER(email) = ?")
      .get(email.toLowerCase());
    return row ? this.rowToProfile(row) : null;
  }

  async listProfiles(): Promise<UserProfile[]> {
    const rows = this.db.prepare("SELECT * FROM profiles ORDER BY created_at DESC").all();
    return rows.map((r) => this.rowToProfile(r));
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
    const existing =
      (await this.getProfileById(input.id)) ??
      (await this.getProfileByEmail(input.email));
    const ts = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE profiles SET
            name = ?, avatar_url = ?, role = ?, use_case = ?, traffic_source = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.name !== undefined ? input.name : existing.name,
          input.avatar_url !== undefined ? input.avatar_url : existing.avatar_url,
          input.role ?? existing.role,
          input.use_case !== undefined ? input.use_case : existing.use_case,
          input.traffic_source !== undefined ? input.traffic_source : existing.traffic_source,
          ts,
          existing.id,
        );
      return (await this.getProfileById(existing.id))!;
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "admin@liquidchrome.party").toLowerCase();
    const role =
      input.role ?? (input.email.toLowerCase() === adminEmail ? "admin" : "user");
    this.db
      .prepare(
        `INSERT INTO profiles (id, email, name, avatar_url, role, use_case, traffic_source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.email.toLowerCase(),
        input.name ?? null,
        input.avatar_url ?? null,
        role,
        input.use_case ?? null,
        input.traffic_source ?? null,
        ts,
        ts,
      );
    return (await this.getProfileById(input.id))!;
  }

  async updateProfileRole(id: string, role: "user" | "admin"): Promise<UserProfile | null> {
    const ts = nowIso();
    const res = this.db
      .prepare("UPDATE profiles SET role = ?, updated_at = ? WHERE id = ?")
      .run(role, ts, id);
    if (res.changes === 0) return null;
    return this.getProfileById(id);
  }

  async updateProfileStatus(id: string, isActive: boolean): Promise<UserProfile | null> {
    const ts = nowIso();
    const res = this.db
      .prepare("UPDATE profiles SET is_active = ?, updated_at = ? WHERE id = ?")
      .run(isActive ? 1 : 0, ts, id);
    if (res.changes === 0) return null;
    return this.getProfileById(id);
  }

  async touchProfileSeen(id: string): Promise<void> {
    this.db.prepare("UPDATE profiles SET last_seen_at = ? WHERE id = ?").run(nowIso(), id);
  }

  async countSavedSetsByUser(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT user_id, COUNT(*) as c FROM saved_sets GROUP BY user_id").all()) {
      out[String(r.user_id)] = Number(r.c);
    }
    return out;
  }

  async listActiveSessions(windowMinutes = 15): Promise<ActiveSessionRecord[]> {
    const cutoff = Date.now() - windowMinutes * 60_000;
    const rows = this.db
      .prepare(
        `SELECT
           pe.session_id,
           COUNT(*) as events_count,
           SUM(CASE WHEN pe.type IN ('start', 'played', 'playfull', 'live') THEN 1 ELSE 0 END) as plays_count,
           SUM(CASE WHEN pe.type = 'skip' THEN 1 ELSE 0 END) as skips_count,
           MAX(pe.created_at) as last_event_at
         FROM playback_events pe
         GROUP BY pe.session_id
         ORDER BY last_event_at DESC
         LIMIT 50`,
      )
      .all();

    return rows.map((r) => {
      const sid = String(r.session_id);
      const lastRow = this.db
        .prepare(
          `SELECT pe.type, pe.song_id, pe.traffic_source, s.title as song_title
           FROM playback_events pe
           LEFT JOIN songs s ON s.song_id = pe.song_id
           WHERE pe.session_id = ?
           ORDER BY pe.created_at DESC
           LIMIT 1`,
        )
        .get(sid);
      const lastAt = String(r.last_event_at);
      return {
        session_id: sid,
        events_count: Number(r.events_count ?? 0),
        plays_count: Number(r.plays_count ?? 0),
        skips_count: Number(r.skips_count ?? 0),
        last_event_at: lastAt,
        last_song_id: lastRow?.song_id ? String(lastRow.song_id) : null,
        last_song_title: lastRow?.song_title ? String(lastRow.song_title) : null,
        last_type: lastRow?.type ? String(lastRow.type) : "event",
        traffic_source: lastRow?.traffic_source ? String(lastRow.traffic_source) : null,
        is_online: Date.parse(lastAt) >= cutoff,
      };
    });
  }

  async getRecentPlayedSongIds(sessionId: string, limit = 20): Promise<string[]> {
    if (!sessionId || sessionId === "anon") return [];
    const rows = this.db
      .prepare(
        `SELECT DISTINCT song_id
         FROM playback_events
         WHERE session_id = ?
           AND song_id IS NOT NULL
           AND type IN ('played', 'start', 'playfull', 'live')
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(sessionId, limit);
    return rows.map((r) => String(r.song_id));
  }

  private rowToSavedSet(row: Record<string, unknown>): SavedSet {
    return {
      id: String(row.id),
      user_id: String(row.user_id),
      name: row.name ? String(row.name) : null,
      answers: parseJson<PartyAnswers>(row.answers, {
        languages: ["hindi"],
        subtypes: [],
        time: "peak",
        crowd: "medium",
      }),
      songs: parseJson<SavedSongEntry[]>(row.songs, []),
      city: row.city ? String(row.city) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async listSavedSets(userId: string): Promise<SavedSet[]> {
    const rows = this.db
      .prepare("SELECT * FROM saved_sets WHERE user_id = ? ORDER BY created_at DESC")
      .all(userId);
    return rows.map((r) => this.rowToSavedSet(r));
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
    this.db
      .prepare(
        `INSERT INTO saved_sets (id, user_id, name, answers, songs, city, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.user_id,
        input.name?.trim() || null,
        JSON.stringify(input.answers),
        JSON.stringify(input.songs),
        input.city ?? null,
        ts,
        ts,
      );
    const row = this.db.prepare("SELECT * FROM saved_sets WHERE id = ?").get(id);
    return this.rowToSavedSet(row!);
  }

  async renameSavedSet(id: string, userId: string, name: string): Promise<boolean> {
    const res = this.db
      .prepare("UPDATE saved_sets SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(name.trim().slice(0, 60) || null, nowIso(), id, userId);
    return res.changes > 0;
  }

  async deleteSavedSet(id: string, userId: string): Promise<boolean> {
    const res = this.db
      .prepare("DELETE FROM saved_sets WHERE id = ? AND user_id = ?")
      .run(id, userId);
    return res.changes > 0;
  }

  private rowToPlaylist(row: Record<string, unknown>): SmartPlaylist {
    return {
      id: String(row.id),
      slug: String(row.slug),
      title: String(row.title),
      subtitle: String(row.subtitle),
      description: String(row.description),
      mode: (String(row.mode) as SmartPlaylist["mode"]) || "smart",
      accent: String(row.accent || "#00f0ff"),
      rules: parseJson<SmartPlaylistRules>(row.rules, {}),
      pinned_song_ids: parseJson<string[]>(row.pinned_song_ids, []),
      is_featured: Boolean(row.is_featured),
      is_new: Boolean(row.is_new),
      sort_order: Number(row.sort_order ?? 100),
      created_by: row.created_by ? String(row.created_by) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  async listSmartPlaylists(includeUnfeatured = false): Promise<SmartPlaylist[]> {
    const sql = includeUnfeatured
      ? "SELECT * FROM smart_playlists ORDER BY sort_order ASC, is_featured DESC, created_at ASC"
      : "SELECT * FROM smart_playlists WHERE is_featured = 1 ORDER BY sort_order ASC, created_at ASC";
    const rows = this.db.prepare(sql).all();
    return rows.map((r) => this.rowToPlaylist(r));
  }

  async getSmartPlaylistBySlug(slug: string): Promise<SmartPlaylist | null> {
    const row = this.db.prepare("SELECT * FROM smart_playlists WHERE slug = ?").get(slug);
    return row ? this.rowToPlaylist(row) : null;
  }

  async upsertSmartPlaylist(
    playlist: Omit<SmartPlaylist, "created_at" | "updated_at" | "song_count">,
  ): Promise<SmartPlaylist> {
    const existing = this.db
      .prepare("SELECT * FROM smart_playlists WHERE id = ? OR slug = ?")
      .get(playlist.id, playlist.slug);
    const ts = nowIso();
    if (existing) {
      const targetId = String(existing.id);
      this.db
        .prepare(
          `UPDATE smart_playlists SET
            slug = ?, title = ?, subtitle = ?, description = ?, mode = ?, accent = ?,
            rules = ?, pinned_song_ids = ?, is_featured = ?, is_new = ?, sort_order = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          playlist.slug,
          playlist.title,
          playlist.subtitle,
          playlist.description,
          playlist.mode,
          playlist.accent,
          JSON.stringify(playlist.rules),
          JSON.stringify(playlist.pinned_song_ids),
          playlist.is_featured ? 1 : 0,
          playlist.is_new === undefined ? Number(existing.is_new ?? 0) : playlist.is_new ? 1 : 0,
          playlist.sort_order ?? Number(existing.sort_order ?? 100),
          ts,
          targetId,
        );
      return this.rowToPlaylist(
        this.db.prepare("SELECT * FROM smart_playlists WHERE id = ?").get(targetId)!,
      );
    }

    const nextPlSort =
      playlist.sort_order ??
      Number(this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 as m FROM smart_playlists").get()?.m ?? 100);
    this.db
      .prepare(
        `INSERT INTO smart_playlists (
          id, slug, title, subtitle, description, mode, accent,
          rules, pinned_song_ids, is_featured, is_new, sort_order, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        playlist.id || uid("pl"),
        playlist.slug,
        playlist.title,
        playlist.subtitle,
        playlist.description,
        playlist.mode,
        playlist.accent,
        JSON.stringify(playlist.rules),
        JSON.stringify(playlist.pinned_song_ids),
        playlist.is_featured ? 1 : 0,
        playlist.is_new ? 1 : 0,
        nextPlSort,
        playlist.created_by ?? "admin",
        ts,
        ts,
      );
    return (await this.getSmartPlaylistBySlug(playlist.slug))!;
  }

  async deleteSmartPlaylist(id: string): Promise<boolean> {
    const res = this.db.prepare("DELETE FROM smart_playlists WHERE id = ?").run(id);
    return res.changes > 0;
  }

  async recordTuneVote(input: {
    song_id: string;
    session_id: string;
    vote_type: "start" | "end" | "seek";
    proposed_sec: number;
    confirmed: boolean;
  }): Promise<TuneVoteRecord> {
    const id = uid("tv");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO tune_votes (id, song_id, session_id, vote_type, proposed_sec, confirmed, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(id, input.song_id, input.session_id, input.vote_type, input.proposed_sec, input.confirmed ? 1 : 0, ts);

    // Auto-apply instant consensus for instant-learn or >=3 agreeing votes within 5s window
    const sameTypeVotes = this.db
      .prepare(
        "SELECT proposed_sec FROM tune_votes WHERE song_id = ? AND vote_type = ? AND status = 'pending'",
      )
      .all(input.song_id, input.vote_type)
      .map((r) => Number(r.proposed_sec));

    if (sameTypeVotes.length >= 3) {
      const sorted = [...sameTypeVotes].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      const spread = Math.max(...sorted) - Math.min(...sorted);
      if (spread <= 8) {
        const song = await this.getSongById(input.song_id);
        if (song) {
          if (input.vote_type === "start") {
            await this.applyTuneConsensus(input.song_id, median, song.exit_sec, song.play_full);
          } else if (input.vote_type === "end") {
            await this.applyTuneConsensus(input.song_id, song.entry_sec, median, false);
          }
        }
      }
    }

    return {
      id,
      song_id: input.song_id,
      session_id: input.session_id,
      vote_type: input.vote_type,
      proposed_sec: input.proposed_sec,
      confirmed: input.confirmed,
      status: "pending",
      created_at: ts,
    };
  }

  async getTuneSummary(): Promise<{
    activity: Record<string, number>;
    votes: Record<string, number>;
  }> {
    const activity: Record<string, number> = {};
    const votes: Record<string, number> = {};

    const actRows = this.db
      .prepare(
        "SELECT song_id, COUNT(*) as c FROM playback_events WHERE song_id IS NOT NULL GROUP BY song_id",
      )
      .all();
    for (const r of actRows) {
      activity[String(r.song_id)] = Number(r.c);
    }

    const voteRows = this.db
      .prepare("SELECT song_id, COUNT(*) as c FROM tune_votes GROUP BY song_id")
      .all();
    for (const r of voteRows) {
      votes[String(r.song_id)] = Number(r.c);
    }

    return { activity, votes };
  }

  async listTuneConsensus(): Promise<TuneConsensusItem[]> {
    const rows = this.db
      .prepare(
        `SELECT tv.song_id, s.title, s.artist, s.language, s.entry_sec, s.exit_sec, s.play_full, s.unsure,
                COUNT(*) as vote_count,
                MAX(tv.created_at) as last_voted_at,
                AVG(CASE WHEN tv.vote_type IN ('start','seek') THEN tv.proposed_sec END) as avg_start,
                AVG(CASE WHEN tv.vote_type = 'end' THEN tv.proposed_sec END) as avg_end
         FROM tune_votes tv
         JOIN songs s ON s.song_id = tv.song_id
         WHERE tv.status = 'pending'
         GROUP BY tv.song_id
         ORDER BY vote_count DESC, last_voted_at DESC`,
      )
      .all();

    return rows.map((r) => ({
      song_id: String(r.song_id),
      title: String(r.title),
      artist: String(r.artist),
      language: String(r.language),
      current_entry_sec: Number(r.entry_sec),
      current_exit_sec: r.exit_sec === null ? null : Number(r.exit_sec),
      play_full: Boolean(r.play_full),
      unsure: Boolean(r.unsure),
      vote_count: Number(r.vote_count),
      suggested_entry_sec: r.avg_start !== null ? Math.round(Number(r.avg_start)) : null,
      suggested_exit_sec: r.avg_end !== null ? Math.round(Number(r.avg_end)) : null,
      last_voted_at: String(r.last_voted_at),
    }));
  }

  async applyTuneConsensus(
    songId: string,
    entrySec: number,
    exitSec: number | null,
    playFull: boolean,
  ): Promise<SongCue | null> {
    const ts = nowIso();
    this.db
      .prepare(
        "UPDATE songs SET entry_sec = ?, exit_sec = ?, play_full = ?, unsure = 0, updated_at = ? WHERE song_id = ?",
      )
      .run(entrySec, exitSec, playFull ? 1 : 0, ts, songId);
    this.db
      .prepare("UPDATE tune_votes SET status = 'applied' WHERE song_id = ? AND status = 'pending'")
      .run(songId);
    return this.getSongById(songId);
  }

  async dismissTuneVotes(songId: string): Promise<void> {
    this.db
      .prepare("UPDATE tune_votes SET status = 'dismissed' WHERE song_id = ? AND status = 'pending'")
      .run(songId);
  }

  async createSongRequest(input: {
    text: string;
    session_id: string;
    source?: string;
  }): Promise<SongRequestRecord> {
    const id = uid("req");
    const ts = nowIso();
    this.db
      .prepare(
        "INSERT INTO song_requests (id, text, session_id, source, status, fulfilled_song_id, created_at) VALUES (?, ?, ?, ?, 'pending', NULL, ?)",
      )
      .run(id, input.text.trim().slice(0, 200), input.session_id, input.source ?? "manual", ts);
    return {
      id,
      text: input.text.trim().slice(0, 200),
      session_id: input.session_id,
      source: input.source ?? "manual",
      status: "pending",
      fulfilled_song_id: null,
      created_at: ts,
    };
  }

  async listSongRequests(status?: string): Promise<SongRequestRecord[]> {
    const rows = status
      ? this.db
          .prepare("SELECT * FROM song_requests WHERE status = ? ORDER BY created_at DESC")
          .all(status)
      : this.db.prepare("SELECT * FROM song_requests ORDER BY created_at DESC").all();
    return rows.map((r) => ({
      id: String(r.id),
      text: String(r.text),
      session_id: String(r.session_id),
      source: String(r.source),
      status: String(r.status) as SongRequestRecord["status"],
      fulfilled_song_id: r.fulfilled_song_id ? String(r.fulfilled_song_id) : null,
      created_at: String(r.created_at),
    }));
  }

  async updateSongRequest(
    id: string,
    patch: { status: "pending" | "fulfilled" | "archived"; fulfilled_song_id?: string | null },
  ): Promise<SongRequestRecord | null> {
    const res = this.db
      .prepare("UPDATE song_requests SET status = ?, fulfilled_song_id = ? WHERE id = ?")
      .run(patch.status, patch.fulfilled_song_id ?? null, id);
    if (res.changes === 0) return null;
    const row = this.db.prepare("SELECT * FROM song_requests WHERE id = ?").get(id);
    if (!row) return null;
    return {
      id: String(row.id),
      text: String(row.text),
      session_id: String(row.session_id),
      source: String(row.source),
      status: String(row.status) as SongRequestRecord["status"],
      fulfilled_song_id: row.fulfilled_song_id ? String(row.fulfilled_song_id) : null,
      created_at: String(row.created_at),
    };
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
    const stmt = this.db.prepare(
      `INSERT INTO playback_events (
        id, session_id, type, song_id, video_id, at_sec, from_sec, to_sec, lang,
        traffic_source, pass_token, ago_sec, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ts = nowIso();
    this.db.exec("BEGIN");
    try {
      for (const e of events) {
        stmt.run(
          uid("ev"),
          e.session_id,
          e.type,
          e.song_id ?? null,
          e.video_id ?? null,
          e.at_sec ?? null,
          e.from_sec ?? null,
          e.to_sec ?? null,
          e.lang ?? null,
          e.traffic_source ?? null,
          e.pass_token ?? null,
          e.ago_sec ?? null,
          ts,
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return events.length;
  }

  async listPlaybackEvents(limit = 100): Promise<PlaybackEventRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM playback_events ORDER BY created_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      session_id: String(r.session_id),
      type: String(r.type),
      song_id: r.song_id ? String(r.song_id) : null,
      video_id: r.video_id ? String(r.video_id) : null,
      at_sec: r.at_sec === null ? null : Number(r.at_sec),
      from_sec: r.from_sec === null ? null : Number(r.from_sec),
      to_sec: r.to_sec === null ? null : Number(r.to_sec),
      lang: r.lang ? String(r.lang) : null,
      traffic_source: r.traffic_source ? String(r.traffic_source) : null,
      pass_token: r.pass_token ? String(r.pass_token) : null,
      ago_sec: r.ago_sec === null ? null : Number(r.ago_sec),
      created_at: String(r.created_at),
    }));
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
    const id = uid("ai");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO ai_party_sessions (id, user_id, session_id, prompt, parsed_intent, arc_summary, cue_ids, provider, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.user_id ?? null,
        input.session_id,
        input.prompt,
        JSON.stringify(input.parsed_intent),
        input.arc_summary,
        JSON.stringify(input.cue_ids),
        input.provider,
        ts,
      );
    return {
      id,
      user_id: input.user_id ?? null,
      session_id: input.session_id,
      prompt: input.prompt,
      parsed_intent: input.parsed_intent,
      arc_summary: input.arc_summary,
      cue_ids: input.cue_ids,
      provider: input.provider,
      created_at: ts,
    };
  }

  async listAiPartySessions(limit = 30): Promise<AiPartySessionRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM ai_party_sessions ORDER BY created_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      user_id: r.user_id ? String(r.user_id) : null,
      session_id: String(r.session_id),
      prompt: String(r.prompt),
      parsed_intent: parseJson<Record<string, unknown>>(r.parsed_intent, {}),
      arc_summary: String(r.arc_summary),
      cue_ids: parseJson<string[]>(r.cue_ids, []),
      provider: String(r.provider),
      created_at: String(r.created_at),
    }));
  }

  async getAppSettings(): Promise<AppSettings> {
    const rows = this.db.prepare("SELECT key, value FROM app_settings").all();
    const out = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      const k = String(r.key) as keyof AppSettings;
      if (k in out) {
        (out as Record<string, unknown>)[k] = parseJson(r.value, out[k]);
      }
    }
    return out;
  }

  async updateAppSetting(
    key: keyof AppSettings,
    value: AppSettings[keyof AppSettings],
  ): Promise<AppSettings> {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), nowIso());
    return this.getAppSettings();
  }

  async logAdminAudit(input: {
    admin_email: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    details?: Record<string, unknown> | null;
  }): Promise<void> {
    this.db
      .prepare(
        "INSERT INTO admin_audit_logs (id, admin_email, action, target_type, target_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        uid("aud"),
        input.admin_email,
        input.action,
        input.target_type,
        input.target_id ?? null,
        input.details ? JSON.stringify(input.details) : null,
        nowIso(),
      );
  }

  async listAdminAudits(limit = 50): Promise<AdminAuditRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      admin_email: String(r.admin_email),
      action: String(r.action),
      target_type: String(r.target_type),
      target_id: r.target_id ? String(r.target_id) : null,
      details: r.details ? parseJson<Record<string, unknown>>(r.details, {}) : null,
      created_at: String(r.created_at),
    }));
  }

  async getAdminStats(): Promise<AdminStatsSummary> {
    const countOf = (sql: string) => Number(this.db.prepare(sql).get()?.c ?? 0);
    const eventsByType: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT type, COUNT(*) as c FROM playback_events GROUP BY type").all()) {
      eventsByType[String(r.type)] = Number(r.c);
    }
    const songsByLanguage: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT language, COUNT(*) as c FROM songs WHERE is_active = 1 GROUP BY language").all()) {
      songsByLanguage[String(r.language)] = Number(r.c);
    }
    const topSkipped = this.db
      .prepare(
        `SELECT pe.song_id, COALESCE(s.title, pe.song_id) as title, COUNT(*) as c
         FROM playback_events pe LEFT JOIN songs s ON s.song_id = pe.song_id
         WHERE pe.type = 'skip' AND pe.song_id IS NOT NULL
         GROUP BY pe.song_id ORDER BY c DESC LIMIT 8`,
      )
      .all()
      .map((r) => ({ song_id: String(r.song_id), title: String(r.title), count: Number(r.c) }));

    const topPlayed = this.db
      .prepare(
        `SELECT pe.song_id, COALESCE(s.title, pe.song_id) as title, COUNT(*) as c
         FROM playback_events pe LEFT JOIN songs s ON s.song_id = pe.song_id
         WHERE pe.type IN ('played', 'start', 'playfull') AND pe.song_id IS NOT NULL
         GROUP BY pe.song_id ORDER BY c DESC LIMIT 8`,
      )
      .all()
      .map((r) => ({ song_id: String(r.song_id), title: String(r.title), count: Number(r.c) }));

    const onlineCutoffIso = new Date(Date.now() - 15 * 60_000).toISOString();
    const onlineUsersCount = Number(
      this.db
        .prepare("SELECT COUNT(*) as c FROM profiles WHERE is_active = 1 AND last_seen_at IS NOT NULL AND last_seen_at >= ?")
        .get(onlineCutoffIso)?.c ?? 0,
    );
    const onlineSessionsCount = Number(
      this.db
        .prepare("SELECT COUNT(DISTINCT session_id) as c FROM playback_events WHERE created_at >= ?")
        .get(onlineCutoffIso)?.c ?? 0,
    );

    return {
      backend: "sqlite",
      supabaseConfigured: false,
      totalSongs: countOf("SELECT COUNT(*) as c FROM songs"),
      activeSongs: countOf("SELECT COUNT(*) as c FROM songs WHERE is_active = 1"),
      unsureSongs: countOf("SELECT COUNT(*) as c FROM songs WHERE unsure = 1 AND is_active = 1"),
      categoriesCount: countOf("SELECT COUNT(*) as c FROM categories WHERE is_active = 1"),
      totalUsers: countOf("SELECT COUNT(*) as c FROM profiles"),
      activeUsersCount: countOf("SELECT COUNT(*) as c FROM profiles WHERE is_active = 1"),
      onlineUsersCount,
      onlineSessionsCount,
      totalSavedSets: countOf("SELECT COUNT(*) as c FROM saved_sets"),
      totalEvents: countOf("SELECT COUNT(*) as c FROM playback_events"),
      pendingRequests: countOf("SELECT COUNT(*) as c FROM song_requests WHERE status = 'pending'"),
      pendingTuneVotes: countOf("SELECT COUNT(*) as c FROM tune_votes WHERE status = 'pending'"),
      aiSessionsCount: countOf("SELECT COUNT(*) as c FROM ai_party_sessions"),
      smartPlaylistsCount: countOf("SELECT COUNT(*) as c FROM smart_playlists"),
      eventsByType,
      songsByLanguage,
      topSkippedSongs: topSkipped,
      topPlayedSongs: topPlayed,
    };
  }
}
