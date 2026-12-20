import { createHmac } from "node:crypto";
import {
  deterministicHeat,
  expandLanguages,
  expandSubtypes,
  isWeddingSong,
  occasionOf,
  xmasOf,
} from "@/lib/domain/catalog-meta";
import type {
  ArtistCount,
  PartyAnswers,
  SetBuildResponse,
  SmartPlaylist,
  SongCue,
} from "@/lib/domain/types";
import { signPassToken } from "@/lib/auth/session";

const PAGE_SIZE = 30;

function withHeat(song: SongCue): SongCue {
  if (song.heat?.length) return song;
  return {
    ...song,
    heat: deterministicHeat(`${song.song_id}:${song.title}`, song.energy),
  };
}

export function splitArtists(rawArtist: string): string[] {
  return rawArtist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

export function computeCatalogCounts(songs: SongCue[]): {
  counts: Record<string, number>;
  unsure: number;
} {
  const counts: Record<string, number> = {};
  let unsure = 0;

  for (const s of songs) {
    if (s.is_active === false) continue;
    counts[s.language] = (counts[s.language] ?? 0) + 1;
    const subKey = `${s.language}:${s.subtype}`;
    counts[subKey] = (counts[subKey] ?? 0) + 1;
    if (s.unsure && !s.play_full && s.youtube_ids.length > 0) unsure += 1;
  }

  return { counts, unsure };
}

export function computeArtists(
  songs: SongCue[],
  languages: string[],
  subtypes: string[],
): ArtistCount[] {
  const langs = expandLanguages(languages);
  const subs = expandSubtypes(subtypes);
  const map = new Map<string, number>();

  for (const s of songs) {
    if (s.is_active === false) continue;
    if (langs.length && !langs.includes(s.language)) continue;
    if (subs.length) {
      const langHasSubFilter = subs.some((x) => x.startsWith(`${s.language}:`));
      if (langHasSubFilter && !subs.includes(`${s.language}:${s.subtype}`)) continue;
    }
    for (const artist of splitArtists(s.artist)) {
      map.set(artist, (map.get(artist) ?? 0) + 1);
    }
  }

  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 180);
}

export function searchArtistsInCatalog(songs: SongCue[], query: string): ArtistCount[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const map = new Map<string, number>();
  for (const s of songs) {
    if (s.is_active === false) continue;
    for (const artist of splitArtists(s.artist)) {
      if (artist.toLowerCase().includes(q)) {
        map.set(artist, (map.get(artist) ?? 0) + 1);
      }
    }
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 40);
}

export function searchSongsInCatalog(
  songs: SongCue[],
  query: string,
  excludeId?: string | null,
): SongCue[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);

  return songs
    .filter((s) => s.is_active !== false && s.song_id !== excludeId)
    .map((s) => {
      const hay = `${s.title} ${s.artist} ${s.language} ${s.subtype} ${(s.tags ?? []).join(" ")}`.toLowerCase();
      let score = 0;
      if (s.title.toLowerCase() === q) score += 100;
      if (s.title.toLowerCase().startsWith(q)) score += 45;
      if (hay.includes(q)) score += 30;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 10;
      }
      return { song: s, score: score > 0 ? score + (s.fame ?? 3) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.song.energy - a.song.energy)
    .slice(0, 30)
    .map((x) => withHeat(x.song));
}

function seededRand(seed: number): () => number {
  let state = seed >>> 0 || 1337;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface MoreCursorPayload {
  a: PartyAnswers;
  s: number;
  o: number;
  x: string[];
}

function encodeCursor(payload: MoreCursorPayload): string {
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", process.env.LIQUID_CHROME_SESSION_SECRET || "lc-secret")
    .update(b64)
    .digest("base64url")
    .slice(0, 24);
  return `${b64}.${sig}`;
}

export function decodeCursor(token: string): MoreCursorPayload | null {
  try {
    const [b64] = token.split(".");
    if (!b64) return null;
    return JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as MoreCursorPayload;
  } catch {
    return null;
  }
}

function targetEnergyForPosition(
  index: number,
  total: number,
  answers: PartyAnswers,
): number {
  const progress = total <= 1 ? 0.5 : index / (total - 1);
  const crowdAdj = answers.crowd === "small" ? -1.4 : answers.crowd === "large" ? 0.8 : 0;
  const occ = occasionOf(answers.occasion);
  if (occ) {
    return Math.max(2, Math.min(10, occ.target + crowdAdj * 0.5 + (progress - 0.5) * 1.2));
  }
  switch (answers.time) {
    case "bangers":
      return Math.max(7, Math.min(10, 9.2 + crowdAdj * 0.3));
    case "warmup":
      return Math.max(3, Math.min(9, 4.5 + progress * 3.5 + crowdAdj));
    case "winddown":
      return Math.max(2, Math.min(8, 6.8 - progress * 3.0 + crowdAdj * 0.5));
    case "peak":
    default:
      return Math.max(4, Math.min(10, 7.6 + Math.sin(progress * Math.PI) * 1.2 + crowdAdj));
  }
}

function scoreSongForAnswers(
  song: SongCue,
  answers: PartyAnswers,
  langs: string[],
  subs: string[],
  rand: () => number,
): { score: number; isFiller: boolean } {
  const inLang = langs.length === 0 || langs.includes(song.language);
  const langSubFilter = subs.filter((s) => s.startsWith(`${song.language}:`));
  const inSub = langSubFilter.length === 0 || langSubFilter.includes(`${song.language}:${song.subtype}`);

  if (!inLang) return { score: -999, isFiller: true };

  let score = (song.fame ?? 3) * 8 + rand() * 14;
  let isFiller = false;

  if (!inSub) {
    score -= 22;
    isFiller = true;
  } else {
    score += 20;
  }

  // Artist boost
  if (answers.artists?.length) {
    const songArtists = splitArtists(song.artist).map((a) => a.toLowerCase());
    const wanted = answers.artists.map((a) => a.toLowerCase());
    const matched = wanted.some((w) => songArtists.some((sa) => sa.includes(w) || w.includes(sa)));
    if (matched) score += 55;
  }

  // Occasion / Wedding boost
  if (answers.occasion) {
    if (isWeddingSong(song)) score += 26;
    if (answers.occasion === "baraat" && song.energy >= 8) score += 18;
    if (answers.occasion === "afterparty" && (song.language === "english" || song.energy >= 8)) {
      score += 14;
    }
  }

  // Christmas mode boost
  const xmas = xmasOf(answers.christmas);
  if (xmas) {
    const isHoliday =
      song.tags?.includes("christmas") ||
      /christmas|jingle|santa|snow|winter/i.test(song.title);
    if (isHoliday) score += 48;
  }

  // Chrome warehouse mode boost
  if (answers.chrome_mode) {
    if (song.tags?.includes("chrome") || song.subtype === "edm" || song.subtype === "hiphop") {
      score += 28;
    }
  }

  return { score, isFiller };
}

export function buildPartySet(
  allSongs: SongCue[],
  answers: PartyAnswers,
  excludeIds: string[] = [],
  cursorToken?: string | null,
): SetBuildResponse {
  const prevCursor = cursorToken ? decodeCursor(cursorToken) : null;
  const seed = prevCursor?.s ?? Math.floor(Math.random() * 900_000_000) + 1000;
  const offset = prevCursor?.o ?? 0;
  const excludeSet = new Set([...excludeIds, ...(prevCursor?.x ?? [])]);

  const langs = expandLanguages(answers.languages);
  const subs = expandSubtypes(answers.subtypes);
  const rand = seededRand(seed + offset);

  const activePool = allSongs.filter(
    (s) => s.is_active !== false && !excludeSet.has(s.song_id) && s.youtube_ids.length > 0,
  );

  // Score primary matches; if too few (< 12), pull close matches from adjacent genres/languages
  const primaryScored = activePool
    .map((s) => ({ song: s, ...scoreSongForAnswers(s, answers, langs, subs, rand) }))
    .filter((x) => x.score > -100);

  let pool = primaryScored;
  const fillers: string[] = [];

  if (pool.length < 18) {
    const existingIds = new Set(pool.map((x) => x.song.song_id));
    const closePool = activePool
      .filter((s) => !existingIds.has(s.song_id))
      .map((s) => ({
        song: s,
        score: (s.fame ?? 3) * 4 + rand() * 8 - 12,
        isFiller: true,
      }));
    pool = [...pool, ...closePool];
  }

  // Build ordered queue matching energy arc while spacing artists
  const remaining = [...pool];
  const selected: SongCue[] = [];
  let lastArtist = "";

  const targetCount = Math.min(PAGE_SIZE, remaining.length);
  for (let i = 0; i < targetCount; i++) {
    const targetE = targetEnergyForPosition(i, targetCount, answers);
    let bestIdx = 0;
    let bestVal = -Infinity;

    for (let j = 0; j < remaining.length; j++) {
      const cand = remaining[j];
      const eDiff = Math.abs(cand.song.energy - targetE);
      const artistNorm = splitArtists(cand.song.artist)[0]?.toLowerCase() ?? "";
      const repeatPenalty = artistNorm && artistNorm === lastArtist ? 35 : 0;
      const val = cand.score - eDiff * 5.5 - repeatPenalty;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = j;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0];
    if (chosen.isFiller) fillers.push(chosen.song.song_id);
    selected.push(withHeat(chosen.song));
    lastArtist = splitArtists(chosen.song.artist)[0]?.toLowerCase() ?? "";
  }

  const nextExclude = [...excludeSet, ...selected.map((s) => s.song_id)].slice(-600);
  const more =
    remaining.length > 0
      ? encodeCursor({
          a: answers,
          s: seed,
          o: offset + selected.length,
          x: nextExclude,
        })
      : null;

  let note: string | null = null;
  if (answers.christmas) {
    note = `${xmasOf(answers.christmas)?.label ?? "Christmas"} mix · blended straight into the drops.`;
  } else if (answers.occasion) {
    note = `${occasionOf(answers.occasion)?.label ?? "Shaadi"} mode · hooks queued for the room.`;
  } else if (answers.artists?.length) {
    note = `Front-loaded with ${answers.artists.slice(0, 3).join(", ")}${answers.artists.length > 3 ? " & more" : ""}.`;
  }

  return {
    cues: selected,
    fillers,
    note,
    more,
    pass: signPassToken(`lc_${seed.toString(36)}`),
  };
}

export function resolveSmartPlaylistSongs(
  allSongs: SongCue[],
  playlist: SmartPlaylist,
): SongCue[] {
  const rules = playlist.rules ?? {};
  const pinnedMap = new Map(allSongs.map((s) => [s.song_id, s]));
  const pinned = (playlist.pinned_song_ids ?? [])
    .map((id) => pinnedMap.get(id))
    .filter((s): s is SongCue => Boolean(s && s.is_active !== false));
  const pinnedIds = new Set(pinned.map((s) => s.song_id));

  let matched = allSongs.filter((s) => {
    if (s.is_active === false || pinnedIds.has(s.song_id)) return false;
    if (rules.languages?.length && !rules.languages.includes(s.language)) return false;
    if (rules.subtypes?.length) {
      const subKey = `${s.language}:${s.subtype}`;
      if (!rules.subtypes.includes(subKey) && !rules.subtypes.includes(s.subtype)) return false;
    }
    if (rules.energy_min !== undefined && s.energy < rules.energy_min) return false;
    if (rules.energy_max !== undefined && s.energy > rules.energy_max) return false;
    if (rules.era && s.era !== rules.era) return false;
    if (rules.tags?.length) {
      const hasTag = rules.tags.some(
        (t) => s.tags?.includes(t) || (t === "wedding" && isWeddingSong(s)),
      );
      if (!hasTag) return false;
    }
    return true;
  });

  switch (rules.sort_strategy) {
    case "bangers_first":
      matched = matched.sort((a, b) => b.energy - a.energy || (b.fame ?? 3) - (a.fame ?? 3));
      break;
    case "chill_wave":
      matched = matched.sort((a, b) => a.energy - b.energy || (b.fame ?? 3) - (a.fame ?? 3));
      break;
    case "energy_arc":
      matched = matched.sort((a, b) => (b.fame ?? 3) - (a.fame ?? 3) || b.energy - a.energy);
      break;
    default:
      matched = matched.sort((a, b) => (b.fame ?? 3) - (a.fame ?? 3));
  }

  const maxTracks = rules.max_tracks ?? 35;
  return [...pinned, ...matched].slice(0, maxTracks).map(withHeat);
}
