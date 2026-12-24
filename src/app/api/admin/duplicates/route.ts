import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import type { SongCue } from "@/lib/domain/types";
import { mergeDuplicatePreservingData } from "@/lib/music/catalogue-pipeline";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseAdminDbConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DISMISSED_KEY = "dismissed_duplicate_keys";

export type DuplicateMatchKind = "youtube_id" | "isrc" | "exact_title_artist" | "similar_title";

export interface DuplicateTrackItem {
  song_id: string;
  title: string;
  artist: string;
  language: string;
  subtype: string;
  duration_sec: number;
  entry_sec: number;
  exit_sec: number | null;
  youtube_id: string | null;
  artwork_url: string | null;
  is_active: boolean;
  fame: number;
  isrc: string | null;
  source: string;
}

export interface DuplicateGroupPayload {
  group_key: string;
  match_kind: DuplicateMatchKind;
  match_label: string;
  similarity: number;
  suggested_keep_id: string;
  dismissed: boolean;
  songs: DuplicateTrackItem[];
}

function stripBoilerplateTitle(raw: string): string {
  let s = (raw || "").trim();
  // Remove parentheticals like (Official Video), (Lyrical), (From "...")
  s = s.replace(/\([^)]*(official|video|audio|lyrical|lyrics|full|4k|8k|hd|from |version|remaster|music)[^)]*\)/gi, " ");
  s = s.replace(/\[[^\]]*(official|video|audio|lyrical|lyrics|full|4k|8k|hd|from |version|remaster|music)[^\]]*\]/gi, " ");

  // Handle pipe-separated YouTube titles like "8K Video | Munjya | Sharvari | ... "
  // Pick the first non-boilerplate segment with >= 3 letters when pipes are present
  if (s.includes("|")) {
    const parts = s.split("|").map((p) => p.trim()).filter(Boolean);
    const junkRe = /^(official(\s+music)?\s+video|official\s+audio|lyrical(\s+video)?|lyrics|full\s+(video|audio|song)|4k(\s+video)?|8k(\s+video)?|hd(\s+video)?|video\s+song|song|teaser|promo|visualizer|audio)$/i;
    const meaningful = parts.filter((p) => !junkRe.test(p) && p.replace(/[^a-zA-Z0-9]/g, "").length >= 3);
    if (meaningful.length > 0) {
      s = meaningful[0];
    }
  }
  // Remove ": Artist..." suffix only if preceded by a meaningful title
  const colonIdx = s.indexOf(":");
  if (colonIdx >= 4) {
    s = s.slice(0, colonIdx);
  }
  // Remove common trailing keywords
  s = s
    .replace(/\b(official music video|official video|official audio|lyrical video|full video|full audio|full song|video song|music video|lyric video|8k video|4k video|hd video|lyrical|lyrics)\b/gi, " ")
    .replace(/[^a-z0-9\s]+/gi, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function normArtistPrimary(raw: string): string {
  return (raw || "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\band\b/i)[0]
    ?.toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "";
}

function versionTag(title: string): string {
  const t = (title || "").toLowerCase();
  if (/\bremix\b/.test(t)) return "remix";
  if (/\blive\b/.test(t)) return "live";
  if (/\bunplugged\b/.test(t)) return "unplugged";
  if (/\bacoustic\b/.test(t)) return "acoustic";
  if (/\breprise\b/.test(t)) return "reprise";
  if (/\bmale\b/.test(t)) return "male";
  if (/\bfemale\b/.test(t)) return "female";
  return "orig";
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[b.length];
}

function titleSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < 5) return 0;
  if (Math.abs(a.length - b.length) > 3) return 0;
  const dist = levenshtein(a, b);
  return 1 - dist / maxLen;
}

const GENERIC_SKIP_TITLES = new Set([
  "official video",
  "official audio",
  "full video",
  "full song",
  "lyrical",
  "8k video",
  "4k video",
  "new song",
  "latest song",
  "video song",
  "audio",
  "song",
]);

async function readDismissedKeys(): Promise<Set<string>> {
  if (!isSupabaseAdminDbConfigured()) return new Set();
  const sb = createSupabaseAdminClient();
  if (!sb) return new Set();
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", DISMISSED_KEY)
    .maybeSingle();
  const arr = Array.isArray(data?.value) ? data.value : [];
  return new Set(arr.filter((x): x is string => typeof x === "string" && x.length > 0));
}

async function writeDismissedKeys(keys: Set<string>): Promise<void> {
  if (!isSupabaseAdminDbConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    {
      key: DISMISSED_KEY,
      value: [...keys].sort(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
}

async function writeProfiles(profiles: Record<string, unknown>) {
  if (!isSupabaseAdminDbConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert(
    {
      key: "track_audio_profiles",
      value: profiles,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" },
  );
}

function pickSuggestedKeep(items: DuplicateTrackItem[]): string {
  const scored = [...items].sort((a, b) => {
    const score = (x: DuplicateTrackItem) => {
      let s = 0;
      if (x.is_active) s += 100;
      if (x.isrc) s += 20;
      if (x.artwork_url) s += 10;
      if (x.youtube_id) s += 10;
      if (!/[|]/.test(x.title)) s += 8; // Prefer clean official title over YouTube pipe title
      if (x.entry_sec > 0 && x.exit_sec) s += 5;
      s += (x.fame ?? 0) * 2;
      s -= Math.min(8, Math.floor(x.title.length / 25));
      return s;
    };
    return score(b) - score(a);
  });
  return scored[0]?.song_id ?? items[0].song_id;
}

function toItem(song: SongCue, profile?: Record<string, unknown>): DuplicateTrackItem {
  return {
    song_id: song.song_id,
    title: song.title,
    artist: song.artist,
    language: (song.language || "hindi").toLowerCase(),
    subtype: (song.subtype || "pop").toLowerCase(),
    duration_sec: Number(song.duration_sec) || 0,
    entry_sec: Number(song.entry_sec) || 0,
    exit_sec: typeof song.exit_sec === "number" ? song.exit_sec : null,
    youtube_id: song.youtube_ids?.[0] ?? null,
    artwork_url: song.artwork_url ?? null,
    is_active: song.is_active !== false,
    fame: Number(song.fame) || 3,
    isrc: typeof profile?.isrc === "string" ? profile.isrc : null,
    source: song.source || "catalogue",
  };
}

function buildDuplicateGroups(
  songs: SongCue[],
  profiles: Record<string, Record<string, unknown>>,
  dismissedKeys: Set<string>,
): DuplicateGroupPayload[] {
  const groups: DuplicateGroupPayload[] = [];
  const pairedKeys = new Set<string>();
  const itemById = new Map<string, DuplicateTrackItem>();
  for (const s of songs) {
    itemById.set(s.song_id, toItem(s, profiles[s.song_id]));
  }

  const recordPairs = (ids: string[]) => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const pair = ids[i] < ids[j] ? `${ids[i]}::${ids[j]}` : `${ids[j]}::${ids[i]}`;
        pairedKeys.add(pair);
      }
    }
  };
  const alreadyFullyPaired = (ids: string[]) => {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const pair = ids[i] < ids[j] ? `${ids[i]}::${ids[j]}` : `${ids[j]}::${ids[i]}`;
        if (!pairedKeys.has(pair)) return false;
      }
    }
    return true;
  };

  // 1. Exact YouTube ID duplicates
  const byYt = new Map<string, DuplicateTrackItem[]>();
  for (const s of songs) {
    const it = itemById.get(s.song_id)!;
    for (const yt of new Set(s.youtube_ids ?? [])) {
      if (!yt) continue;
      const list = byYt.get(yt) ?? [];
      list.push(it);
      byYt.set(yt, list);
    }
  }
  for (const [yt, items] of byYt.entries()) {
    const unique = [...new Map(items.map((x) => [x.song_id, x])).values()];
    if (unique.length < 2) continue;
    const key = `yt:${yt}`;
    recordPairs(unique.map((x) => x.song_id));
    groups.push({
      group_key: key,
      match_kind: "youtube_id",
      match_label: `Same YouTube ID (${yt})`,
      similarity: 1,
      suggested_keep_id: pickSuggestedKeep(unique),
      dismissed: dismissedKeys.has(key),
      songs: unique,
    });
  }

  // 2. Exact ISRC duplicates
  const byIsrc = new Map<string, DuplicateTrackItem[]>();
  for (const it of itemById.values()) {
    if (!it.isrc) continue;
    const code = it.isrc.toUpperCase().trim();
    const list = byIsrc.get(code) ?? [];
    list.push(it);
    byIsrc.set(code, list);
  }
  for (const [isrc, items] of byIsrc.entries()) {
    if (items.length < 2 || alreadyFullyPaired(items.map((x) => x.song_id))) continue;
    const key = `isrc:${isrc}`;
    recordPairs(items.map((x) => x.song_id));
    groups.push({
      group_key: key,
      match_kind: "isrc",
      match_label: `Same ISRC (${isrc})`,
      similarity: 1,
      suggested_keep_id: pickSuggestedKeep(items),
      dismissed: dismissedKeys.has(key),
      songs: items,
    });
  }

  // 3. Exact cleaned title + primary artist (same version)
  const byMeta = new Map<string, DuplicateTrackItem[]>();
  const cleanedMeta = new Map<string, { ct: string; ca: string; ver: string }>();
  for (const it of itemById.values()) {
    const ct = stripBoilerplateTitle(it.title);
    const ca = normArtistPrimary(it.artist);
    const ver = versionTag(it.title);
    cleanedMeta.set(it.song_id, { ct, ca, ver });
    if (ct.length < 3 || GENERIC_SKIP_TITLES.has(ct) || !ca) continue;
    const k = `${ct}::${ca}::${ver}`;
    const list = byMeta.get(k) ?? [];
    list.push(it);
    byMeta.set(k, list);
  }
  for (const [mk, items] of byMeta.entries()) {
    if (items.length < 2 || alreadyFullyPaired(items.map((x) => x.song_id))) continue;
    const key = `meta:${mk}`;
    recordPairs(items.map((x) => x.song_id));
    groups.push({
      group_key: key,
      match_kind: "exact_title_artist",
      match_label: "Same Title & Artist",
      similarity: 1,
      suggested_keep_id: pickSuggestedKeep(items),
      dismissed: dismissedKeys.has(key),
      songs: items,
    });
  }

  // 4. Same or fuzzy-similar title (e.g. "Luka Chippi" vs "Luka Chuppi", "Sahiba | T-Series" vs "Sahiba")
  const byTitle = new Map<string, DuplicateTrackItem[]>();
  for (const it of itemById.values()) {
    const cm = cleanedMeta.get(it.song_id);
    if (!cm || cm.ct.length < 4 || GENERIC_SKIP_TITLES.has(cm.ct)) continue;
    const list = byTitle.get(cm.ct) ?? [];
    list.push(it);
    byTitle.set(cm.ct, list);
  }
  for (const [ct, items] of byTitle.entries()) {
    if (items.length < 2 || alreadyFullyPaired(items.map((x) => x.song_id))) continue;
    const key = `title:${ct}`;
    recordPairs(items.map((x) => x.song_id));
    groups.push({
      group_key: key,
      match_kind: "similar_title",
      match_label: `Same Title ("${ct}")`,
      similarity: 1,
      suggested_keep_id: pickSuggestedKeep(items),
      dismissed: dismissedKeys.has(key),
      songs: items,
    });
  }

  // Fuzzy near-matches across distinct cleaned titles (bounded O(n^2) for ~650-2000 songs is instant)
  const titleKeys = [...byTitle.keys()].sort();
  if (titleKeys.length <= 2500) {
    for (let i = 0; i < titleKeys.length; i++) {
      const a = titleKeys[i];
      if (a.length < 6) continue;
      for (let j = i + 1; j < titleKeys.length; j++) {
        const b = titleKeys[j];
        if (b.length < 6) continue;
        if (a[0] !== b[0] || Math.abs(a.length - b.length) > 2) continue;
        const sim = titleSimilarity(a, b);
        if (sim < 0.84) continue;
        const listA = byTitle.get(a) ?? [];
        const listB = byTitle.get(b) ?? [];
        const combined = [...new Map([...listA, ...listB].map((x) => [x.song_id, x])).values()];
        if (combined.length < 2 || alreadyFullyPaired(combined.map((x) => x.song_id))) continue;
        const key = `fuzzy:${a}~${b}`;
        recordPairs(combined.map((x) => x.song_id));
        groups.push({
          group_key: key,
          match_kind: "similar_title",
          match_label: `Similar Title (${Math.round(sim * 100)}% match)`,
          similarity: Number(sim.toFixed(2)),
          suggested_keep_id: pickSuggestedKeep(combined),
          dismissed: dismissedKeys.has(key),
          songs: combined,
        });
      }
    }
  }

  const order: Record<DuplicateMatchKind, number> = {
    youtube_id: 0,
    isrc: 1,
    exact_title_artist: 2,
    similar_title: 3,
  };
  groups.sort((a, b) => {
    if (a.dismissed !== b.dismissed) return a.dismissed ? 1 : -1;
    if (order[a.match_kind] !== order[b.match_kind]) return order[a.match_kind] - order[b.match_kind];
    return b.similarity - a.similarity;
  });

  return groups;
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const includeInactive = req.nextUrl.searchParams.get("includeInactive") === "1";
  const showDismissed = req.nextUrl.searchParams.get("showDismissed") === "1";
  const kindFilter = (req.nextUrl.searchParams.get("kind") ?? "all").toLowerCase();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();

  const db = await getDb();
  const [allSongs, rawProfiles, dismissedKeys] = await Promise.all([
    db.listSongs({ includeInactive: true }),
    readTrackAudioProfiles(),
    readDismissedKeys(),
  ]);
  const profiles = rawProfiles as unknown as Record<string, Record<string, unknown>>;
  const pool = includeInactive ? allSongs : allSongs.filter((s) => s.is_active !== false);

  const allGroups = buildDuplicateGroups(pool, profiles, dismissedKeys);
  const activeGroups = allGroups.filter((g) => !g.dismissed);

  const counts = {
    total: activeGroups.length,
    youtube_id: activeGroups.filter((g) => g.match_kind === "youtube_id").length,
    isrc: activeGroups.filter((g) => g.match_kind === "isrc").length,
    exact_title_artist: activeGroups.filter((g) => g.match_kind === "exact_title_artist").length,
    similar_title: activeGroups.filter((g) => g.match_kind === "similar_title").length,
    dismissed: allGroups.filter((g) => g.dismissed).length,
  };

  const filtered = allGroups.filter((g) => {
    if (!showDismissed && g.dismissed) return false;
    if (kindFilter !== "all" && g.match_kind !== kindFilter) return false;
    if (q) {
      const hay = `${g.match_label} ${g.songs.map((s) => `${s.title} ${s.artist} ${s.song_id} ${s.youtube_id ?? ""}`).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return NextResponse.json(
    { groups: filtered, counts, scanned_songs: pool.length },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const DupActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("keep_remove_others"),
    keepSongId: z.string().min(1).max(160),
    removeSongIds: z.array(z.string().min(1).max(160)).min(1).max(25),
    hardDelete: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("deactivate"),
    songId: z.string().min(1).max(160),
  }),
  z.object({
    action: z.literal("delete"),
    songId: z.string().min(1).max(160),
  }),
  z.object({
    action: z.literal("dismiss"),
    groupKey: z.string().min(1).max(260),
  }),
  z.object({
    action: z.literal("restore_dismissed"),
    groupKey: z.string().min(1).max(260),
  }),
]);

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rawBody = await req.json().catch(() => null);
  const parsed = DupActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid duplicate action payload" }, { status: 400 });
  }

  const body = parsed.data;
  const db = await getDb();

  if (body.action === "dismiss") {
    const keys = await readDismissedKeys();
    keys.add(body.groupKey);
    await writeDismissedKeys(keys);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "dismiss_duplicate_group",
      target_type: "duplicate",
      target_id: body.groupKey,
      details: null,
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "restore_dismissed") {
    const keys = await readDismissedKeys();
    keys.delete(body.groupKey);
    await writeDismissedKeys(keys);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "deactivate") {
    const songs = await db.listSongs({ includeInactive: true });
    const song = songs.find((s) => s.song_id === body.songId);
    if (!song) return NextResponse.json({ error: "Song not found" }, { status: 404 });
    await db.upsertSong({ ...song, is_active: false });
    const rawProfiles = await readTrackAudioProfiles();
    const profiles = rawProfiles as unknown as Record<string, Record<string, unknown>>;
    profiles[song.song_id] = {
      ...(profiles[song.song_id] ?? { song_id: song.song_id }),
      approval_status: "rejected",
      rejected_reason: "Deactivated as duplicate by admin",
      updated_at: new Date().toISOString(),
    };
    await writeProfiles(profiles);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "deactivate_duplicate_song",
      target_type: "song",
      target_id: song.song_id,
      details: { title: song.title },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "delete") {
    const ok = await db.deleteSong(body.songId);
    if (!ok) return NextResponse.json({ error: "Song not found" }, { status: 404 });
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "delete_duplicate_song",
      target_type: "song",
      target_id: body.songId,
      details: null,
    });
    return NextResponse.json({ ok: true });
  }

  // keep_remove_others
  const toRemove = [...new Set(body.removeSongIds.filter((id) => id !== body.keepSongId))];
  let removed = 0;
  for (const dupId of toRemove) {
    try {
      await mergeDuplicatePreservingData(body.keepSongId, dupId);
    } catch {
      // Fall back to direct soft deactivation below
      const songs = await db.listSongs({ includeInactive: true });
      const target = songs.find((s) => s.song_id === dupId);
      if (target) await db.upsertSong({ ...target, is_active: false });
    }
    if (body.hardDelete) {
      await db.deleteSong(dupId);
    }
    removed++;
  }

  await db.logAdminAudit({
    admin_email: auth.admin.email,
    action: body.hardDelete ? "dedupe_keep_and_delete" : "dedupe_keep_and_deactivate",
    target_type: "song",
    target_id: body.keepSongId,
    details: { removed_ids: toRemove, hard_delete: Boolean(body.hardDelete) },
  });

  return NextResponse.json({ ok: true, kept: body.keepSongId, removed });
}
