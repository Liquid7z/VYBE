import { deterministicHeat } from "@/lib/domain/catalog-meta";
import { isUnofficialTrackVersion } from "@/lib/domain/track-filter";
import type { SongCue } from "@/lib/domain/types";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "needs_review";

export interface StagedDiscoverTrack {
  id: string;
  import_id: string | null;
  song_id: string | null; // populated when promoted to songs table
  youtube_id: string | null;
  source_url: string;
  source_label: string;
  release_url: string | null;
  isrc: string | null;
  title: string;
  artist: string;
  featured_artists: string[];
  album: string | null;
  release_year: number | null;
  duration_sec: number;
  language: string;
  genre: string;
  moods: string[];
  tags: string[];
  energy: number;
  bpm: number | null;
  official_channel: string | null;
  artwork_url: string | null;
  artwork_verified: boolean;
  is_duplicate: boolean;
  duplicate_of_song_id: string | null;
  duplicate_reason: string | null;
  validation_errors: string[];
  approval_status: ApprovalStatus;
  metadata_source: string;
  is_alt_version: boolean;
  version_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface DiscoverImportRecord {
  id: string;
  source_url: string;
  source_type: "youtube_playlist" | "youtube_rd_mix_seed" | "youtube_watch" | "spotify" | "itunes" | "manual";
  source_label: string;
  accessible: boolean;
  limitation_note: string | null;
  tracks_discovered: number;
  tracks_staged: number;
  tracks_duplicates: number;
  imported_by: string | null;
  created_at: string;
}

export const STAGED_TRACKS_KEY = "discover_staged_tracks";
export const DISCOVER_IMPORTS_KEY = "discover_imports";

/**
 * Server-side approval guard used by /api/discover, /api/autoplay, /api/set,
 * /api/playlists, and /api/cues.
 * Existing approved catalogue entries without an explicit status remain allowed;
 * ANY track marked pending, rejected, or needs_review is strictly BLOCKED.
 */
export function isTrackApprovedForPublic(
  songId: string,
  profiles: Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
): boolean {
  const meta = profiles[songId];
  if (!meta) return true;
  if (meta.official_verified === false) return false;
  const st = (meta.approval_status ?? "").toLowerCase();
  if (st === "pending" || st === "rejected" || st === "needs_review") return false;
  return true;
}

export function normMeta(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectAltVersion(title: string): { isAlt: boolean; note: string | null } {
  const m = (title || "").match(/\b(remix|rework|unplugged|acoustic|live|extended\s*mix|radio\s*edit|remaster(?:ed)?|vip)\b/i);
  if (!m) return { isAlt: false, note: null };
  return { isAlt: true, note: m[1] };
}

export function extractYtIdsFromUrlOrText(input: string): {
  kind: "rd_mix" | "static_playlist" | "watch" | "text";
  playlistId?: string;
  videoId?: string;
  raw: string;
} {
  const raw = input.trim();
  if (!raw) return { kind: "text", raw };
  try {
    const u = new URL(raw);
    const list = u.searchParams.get("list");
    const v = u.searchParams.get("v");
    if (list && list.startsWith("RD")) {
      return { kind: "rd_mix", playlistId: list, videoId: v || list.slice(2), raw };
    }
    if (list) {
      return { kind: "static_playlist", playlistId: list, videoId: v || undefined, raw };
    }
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) {
      return { kind: "watch", videoId: v, raw };
    }
    if (u.hostname.includes("youtu.be")) {
      const id = u.pathname.replace("/", "").slice(0, 11);
      if (/^[A-Za-z0-9_-]{11}$/.test(id)) return { kind: "watch", videoId: id, raw };
    }
  } catch {
    if (/^RD[A-Za-z0-9_-]{11}$/.test(raw)) {
      return { kind: "rd_mix", playlistId: raw, videoId: raw.slice(2), raw };
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
      return { kind: "watch", videoId: raw, raw };
    }
  }
  return { kind: "text", raw };
}

export function validateStagedTrack(
  track: Partial<StagedDiscoverTrack>,
  existingSongs: SongCue[],
): {
  errors: string[];
  isDuplicate: boolean;
  duplicateOf: string | null;
  duplicateReason: string | null;
} {
  const errors: string[] = [];
  if (!track.title || track.title.trim().length < 2) errors.push("Missing valid title");
  if (!track.artist || track.artist.trim().length < 2) errors.push("Missing valid artist");
  if (!track.youtube_id || !/^[A-Za-z0-9_-]{11}$/.test(track.youtube_id)) {
    errors.push("Missing verified YouTube ID");
  }
  if (!track.duration_sec || track.duration_sec < 60) {
    errors.push("Duration must be >= 60s");
  }
  if (!track.artwork_url) errors.push("Missing artwork");
  if (!track.language) errors.push("Missing language");
  if (!track.moods?.length) errors.push("Missing mood tag");
  if (track.title && track.artist && isUnofficialTrackVersion(track.title, track.artist)) {
    errors.push("Detected unofficial version keywords (slowed/reverb/mashup/cover)");
  }

  let isDuplicate = false;
  let duplicateOf: string | null = null;
  let duplicateReason: string | null = null;

  const alt = detectAltVersion(track.title || "");
  const nt = normMeta(track.title || "");
  const na = normMeta((track.artist || "").split(/,|&/)[0] || "");

  for (const s of existingSongs) {
    if (track.youtube_id && (s.youtube_ids ?? []).includes(track.youtube_id)) {
      isDuplicate = true;
      duplicateOf = s.song_id;
      duplicateReason = "youtube_id";
      break;
    }
    const sAlt = detectAltVersion(s.title);
    // Preserve legitimate remixes/live versions as distinct tracks
    if (alt.isAlt !== sAlt.isAlt) continue;
    if (nt && normMeta(s.title) === nt && na && normMeta(s.artist.split(/,|&/)[0] || "") === na) {
      isDuplicate = true;
      duplicateOf = s.song_id;
      duplicateReason = "title+artist";
      break;
    }
  }

  return { errors, isDuplicate, duplicateOf, duplicateReason };
}

export function inferLanguage(text: string): string {
  const t = text.toLowerCase();
  if (/assamese|zubeen|papon|bihu|shankuraj|deeplina|neel akash/.test(t)) return "assamese";
  if (/bengali|bangla|svf|anupam roy|fossils|rabindra/.test(t)) return "bengali";
  if (/odia|oriya|humane sagar|mantu chhuria|odia song/.test(t)) return "odia";
  if (/haryanvi|haryanavi|khasa aala|dhanda|renuka panwar|sapna/.test(t)) return "haryanvi";
  if (/punjabi|saregama punjabi|aujla|diljit|shubh|sidhu|surinder kaur|asa singh/.test(t)) return "punjabi";
  if (/tamil|anirudh|kollywood|think music/.test(t)) return "tamil";
  if (/telugu|tollywood|aditya music|sid sriram|thaman/.test(t)) return "telugu";
  if (/malayalam|mollywood|sushin|premalu/.test(t)) return "malayalam";
  if (/kannada|sandalwood|anand audio|kgf|kantara/.test(t)) return "kannada";
  if (/marathi|ajay-atul|zingaat|lavani/.test(t)) return "marathi";
  if (/bhojpuri|pawan singh|khesari|shilpi raj/.test(t)) return "bhojpuri";
  if (/gujarati|garba|dandiya|falguni/.test(t)) return "gujarati";
  if (/bollywood|hindi|t-series|yrf|sony music india|zee music|arijit|sonu nigam|alka yagnik|pritam|k3g/.test(t)) {
    return "hindi";
  }
  return "english";
}

export function inferMoodsAndEnergy(text: string, genre: string): { moods: string[]; energy: number; subtype: string } {
  const h = `${text} ${genre}`.toLowerCase();
  if (/sad|heartbreak|dard|judai|bewafa|emotional/.test(h)) {
    return { moods: ["sad", "chill", "late-night"], energy: 3, subtype: "sad" };
  }
  if (/suraj hua maddham|romantic|love|pyaar|ishq|dil|mohabbat/.test(h)) {
    return { moods: ["romantic", "love", "chill"], energy: 4, subtype: "romantic" };
  }
  if (/hip[\s-]?hop|rap|trap|drill|gangsta|khasa|dhanda|loot liya/.test(h)) {
    return { moods: ["hiphop", "gangsta", "party"], energy: 7, subtype: "hiphop" };
  }
  if (/remix|party|dance|club|dj|bhangra|bihu|do pall/.test(h)) {
    return { moods: ["party", "dance", "feel-good"], energy: 8, subtype: "dance" };
  }
  if (/chill|acoustic|indie|lofi|ambient|focus/.test(h)) {
    return { moods: ["chill", "focus"], energy: 4, subtype: "chill" };
  }
  return { moods: ["feel-good", "romantic"], energy: 5, subtype: "romantic" };
}

export async function readStagedTracks(): Promise<StagedDiscoverTrack[]> {
  if (!isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", STAGED_TRACKS_KEY)
    .maybeSingle();
  return Array.isArray(data?.value) ? (data.value as StagedDiscoverTrack[]) : [];
}

export async function writeStagedTracks(tracks: StagedDiscoverTrack[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert({
    key: STAGED_TRACKS_KEY,
    value: tracks.slice(0, 600),
  });
}

export async function readDiscoverImports(): Promise<DiscoverImportRecord[]> {
  if (!isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", DISCOVER_IMPORTS_KEY)
    .maybeSingle();
  return Array.isArray(data?.value) ? (data.value as DiscoverImportRecord[]) : [];
}

export async function writeDiscoverImports(imports: DiscoverImportRecord[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert({
    key: DISCOVER_IMPORTS_KEY,
    value: imports.slice(0, 200),
  });
}

export function buildPromotedSongCue(staged: StagedDiscoverTrack): SongCue {
  const safeId =
    staged.song_id ||
    `${staged.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)}-${(staged.youtube_id || "trk").slice(0, 6)}`;
  const dur = Math.max(60, staged.duration_sec || 210);
  const entry = Math.round(Math.max(10, Math.min(dur * 0.30, dur * 0.22)));
  const exit = Math.min(dur - 10, entry + 64);
  const genreSubtype = staged.genre || staged.moods[0] || "romantic";
  return {
    song_id: safeId,
    title: staged.title.trim(),
    artist: staged.artist.trim(),
    youtube_ids: staged.youtube_id ? [staged.youtube_id] : [],
    artwork_url: staged.artwork_url,
    preview_url: null,
    duration_sec: dur,
    entry_sec: entry,
    exit_sec: exit,
    play_full: false,
    era: staged.release_year && staged.release_year < 2010 ? "2000s" : "post2020",
    language: staged.language.toLowerCase(),
    subtype: genreSubtype.toLowerCase(),
    energy: Math.min(10, Math.max(1, staged.energy || 5)),
    tags: [
      ...new Set([
        ...staged.tags,
        ...staged.moods.map((m) => `mood:${m.toLowerCase()}`),
        "official-verified",
        "admin-approved",
      ]),
    ],
    style: genreSubtype.toLowerCase(),
    unsure: false,
    fame: 3,
    heat: deterministicHeat(`${safeId}:${staged.title}`, staged.energy || 5, 64),
    source: "admin-discover-approved",
    is_active: true,
  };
}
