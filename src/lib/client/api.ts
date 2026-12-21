"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AppSettings,
  ArtistCount,
  CategoryRecord,
  NavItemRecord,
  PartyAnswers,
  PartyModeRecord,
  SavedSongEntry,
  SetBuildResponse,
  SongCue,
  UserProfile,
} from "@/lib/domain/types";
import type { LiveMusicSearchResult } from "@/lib/music/search-provider";
import type { AiPartyGenerationResult } from "@/lib/ai/party-architect";
import { getRecentlyPlayedIds, getRecentlySkippedIds, savePass, sessionId } from "./telemetry";

export const REPLAY_STORAGE_KEY = "lc.replay";
const PENDING_SET_KEY = "lc.pendingSet";
const FREE_SETS_KEY = "lc.freeSetsUsed";

const cueCache = new Map<string, SongCue>();
const artistCache = new Map<string, Promise<ArtistCount[]>>();

function cacheCues(cues: SongCue[]): SongCue[] {
  for (const c of cues) cueCache.set(c.song_id, c);
  return cues;
}

export function knownCue(songId: string): SongCue | undefined {
  return cueCache.get(songId);
}

async function postSet(payload: Record<string, unknown>) {
  const res = await fetch("/api/set", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Set service unavailable (${res.status})`);
  return res.json();
}

export async function fetchCatalog(): Promise<{
  counts: Record<string, number>;
  unsure: number;
}> {
  const res = await fetch("/api/set", { cache: "no-store" });
  if (!res.ok) throw new Error(`Catalog unavailable (${res.status})`);
  return res.json();
}

export async function fetchCategories(): Promise<CategoryRecord[]> {
  const res = await fetch("/api/categories", { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as { categories?: CategoryRecord[] };
  return data.categories ?? [];
}

export async function fetchPartyModes(): Promise<PartyModeRecord[]> {
  const res = await fetch("/api/modes", { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as { modes?: PartyModeRecord[] };
  return data.modes ?? [];
}

export async function fetchNavItems(): Promise<NavItemRecord[] | null> {
  try {
    const res = await fetch("/api/nav", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: NavItemRecord[] };
    return Array.isArray(data.items) ? data.items : null;
  } catch {
    return null;
  }
}

export async function fetchSet(
  answers: PartyAnswers,
  exclude: string[] = [],
  from: string | null = null,
): Promise<SetBuildResponse & { fillersSet: Set<string> }> {
  const recentPlayed = getRecentlyPlayedIds();
  const skippedIds = getRecentlySkippedIds();
  const data = (await postSet({
    answers,
    exclude,
    from,
    recentPlayed,
    skippedIds,
    session: sessionId(),
  })) as SetBuildResponse;
  if (data.pass) savePass(data.pass);
  return {
    ...data,
    cues: cacheCues(data.cues ?? []),
    fillersSet: new Set(data.fillers ?? []),
  };
}

export async function fetchMore(more: string): Promise<{ cues: SongCue[]; more: string | null }> {
  const data = (await postSet({
    more,
    have: [...cueCache.keys()].slice(-2000),
    recentPlayed: getRecentlyPlayedIds(),
    skippedIds: getRecentlySkippedIds(),
    session: sessionId(),
  })) as { cues?: SongCue[]; more: string | null };
  return {
    cues: cacheCues(data.cues ?? []),
    more: data.more ?? null,
  };
}

export async function fetchArtists(languages: string[], subtypes: string[]): Promise<ArtistCount[]> {
  const key = `${[...languages].sort().join("+")}|${[...subtypes].sort().join(",")}`;
  let pending = artistCache.get(key);
  if (!pending) {
    pending = postSet({ artists: { languages, subtypes } })
      .then((d) => (d as { artists: ArtistCount[] }).artists)
      .catch((err) => {
        artistCache.delete(key);
        throw err;
      });
    artistCache.set(key, pending);
  }
  return pending;
}

export async function searchArtists(q: string): Promise<ArtistCount[]> {
  const data = (await postSet({ artistSearch: q })) as { artists: ArtistCount[] };
  return data.artists ?? [];
}

export async function searchSongs(q: string, exclude: string | null = null): Promise<SongCue[]> {
  const data = (await postSet({ q, exclude })) as { cues: SongCue[] };
  return cacheCues(data.cues ?? []);
}

export async function searchLiveMusicClient(
  q: string,
  exclude: string | null = null,
): Promise<{
  local: LiveMusicSearchResult[];
  external: LiveMusicSearchResult[];
  combined: LiveMusicSearchResult[];
}> {
  const url = `/api/music/search?q=${encodeURIComponent(q)}${
    exclude ? `&exclude=${encodeURIComponent(exclude)}` : ""
  }`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Live music search unavailable");
  const data = (await res.json()) as {
    local: LiveMusicSearchResult[];
    external: LiveMusicSearchResult[];
    combined: LiveMusicSearchResult[];
  };
  cacheCues(data.combined ?? []);
  return data;
}

export async function fetchSongsByIds(ids: string[]): Promise<SongCue[]> {
  const data = (await postSet({ ids })) as { cues: SongCue[] };
  return cacheCues(data.cues ?? []);
}

export async function fetchCutFixes(
  ids: string[],
): Promise<Record<string, { entry_sec: number; exit_sec: number | null; play_full: boolean }>> {
  if (!ids.length) return {};
  const data = (await postSet({ cutFixes: ids.slice(0, 40) })) as {
    fixes?: Record<string, { entry_sec: number; exit_sec: number | null; play_full: boolean }>;
  };
  const fixes = data.fixes ?? {};
  for (const [id, patch] of Object.entries(fixes)) {
    const existing = cueCache.get(id);
    if (existing) cueCache.set(id, { ...existing, ...patch });
  }
  return fixes;
}

export async function fetchTuneSongs(
  done: string[],
): Promise<{ cues: SongCue[]; waiting: number; pass?: string }> {
  const data = (await postSet({ tune: true, done: done.slice(-2000) })) as {
    cues: SongCue[];
    waiting: number;
    pass?: string;
  };
  if (data.pass) savePass(data.pass);
  cacheCues(data.cues ?? []);
  return data;
}

export async function generateAiPartyClient(
  prompt: string,
): Promise<AiPartyGenerationResult & { session: { id: string } }> {
  const res = await fetch("/api/ai/party", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, session: sessionId() }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "AI Party generation failed");
  cacheCues(json.cues ?? []);
  return json;
}

export function freeSetsUsed(): number {
  try {
    return Number(localStorage.getItem(FREE_SETS_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markFreeSetUsed(): void {
  try {
    localStorage.setItem(FREE_SETS_KEY, String(freeSetsUsed() + 1));
  } catch {
    // ignore
  }
}

export async function saveSet(input: {
  name?: string;
  answers: PartyAnswers;
  songs: SavedSongEntry[];
}): Promise<string | null> {
  try {
    const res = await fetch("/api/sets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { id?: string };
    return json.id ?? null;
  } catch {
    return null;
  }
}

export async function renameSet(id: string, name: string): Promise<boolean> {
  try {
    const res = await fetch("/api/sets", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, name }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function savePendingSet(): Promise<boolean> {
  let pending: { name?: string; answers: PartyAnswers; songs: SavedSongEntry[] } | null = null;
  try {
    pending = JSON.parse(localStorage.getItem(PENDING_SET_KEY) ?? "null");
  } catch {
    pending = null;
  }
  if (!pending?.songs?.length) return false;
  const id = await saveSet(pending);
  if (id) {
    try {
      localStorage.removeItem(PENDING_SET_KEY);
    } catch {
      // ignore
    }
    return true;
  }
  return false;
}

export function signIn(
  pendingSet?: {
    name?: string;
    answers: PartyAnswers | null;
    songs: SavedSongEntry[];
  },
  nextPath?: string,
): void {
  try {
    if (pendingSet && pendingSet.answers) {
      localStorage.setItem(PENDING_SET_KEY, JSON.stringify(pendingSet));
    }
  } catch {
    // ignore
  }
  const dest =
    nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//")
      ? `/auth?next=${encodeURIComponent(nextPath)}`
      : "/auth";
  window.location.href = dest;
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.href = "/";
}

export function useMe() {
  const [state, setState] = useState<{
    loaded: boolean;
    enabled: boolean;
    user: UserProfile | null;
    settings?: AppSettings;
  }>({
    loaded: false,
    enabled: true,
    user: null,
  });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/me", { cache: "no-store" });
      const data = (await res.json()) as {
        enabled: boolean;
        user: UserProfile | null;
        settings?: AppSettings;
      };
      setState({
        loaded: true,
        enabled: Boolean(data.enabled),
        user: data.user ?? null,
        settings: data.settings,
      });
    } catch {
      setState({ loaded: true, enabled: false, user: null });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { ...state, refresh };
}
