import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export interface UserHistoryEntry {
  id: string;
  idempotency_key?: string | null;
  session_id?: string | null;
  song_id: string;
  title?: string;
  artist?: string;
  type:
    | "play"
    | "complete"
    | "skip"
    | "like"
    | "unlike"
    | "playlist_add"
    | "playlist_remove"
    | "replay"
    | "playfull"
    | "cut"
    | "save"
    | "share"
    | "search_play_next"
    | "not_interested"
    | "song_impression"
    | "source_unavailable";
  at_sec?: number | null;
  listened_sec?: number | null;
  duration_sec?: number | null;
  completion_pct?: number | null;
  skip_pos_sec?: number | null;
  mood_context?: string | null;
  language_context?: string | null;
  source?: string;
  created_at: string;
}

const KEY_PREFIX = "user_history:";
const MAX_ENTRIES_PER_USER = 500;
const RETRY_DEDUP_WINDOW_MS = 3_000; // Tight 3s retry guard so legitimate replays are NEVER dropped

function historyKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export async function readUserListeningHistory(
  userId: string | null | undefined,
): Promise<UserHistoryEntry[]> {
  if (!userId || !isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", historyKey(userId))
    .maybeSingle();
  if (!data?.value || !Array.isArray(data.value)) return [];
  return data.value as UserHistoryEntry[];
}

export async function appendUserListeningHistory(
  userId: string | null | undefined,
  incoming: Omit<UserHistoryEntry, "id" | "created_at"> & { created_at?: string },
): Promise<void> {
  if (!userId || !incoming.song_id) return;
  await appendUserListeningHistoryBatch(userId, [incoming]);
}

export async function appendUserListeningHistoryBatch(
  userId: string | null | undefined,
  incomingList: (Omit<UserHistoryEntry, "id" | "created_at"> & { created_at?: string })[],
): Promise<{ written: number; failed: boolean }> {
  if (!userId || !incomingList.length || !isSupabaseConfigured()) {
    return { written: 0, failed: false };
  }
  const sb = createSupabaseAdminClient();
  if (!sb) return { written: 0, failed: true };

  try {
    const existing = await readUserListeningHistory(userId);
    const next = [...existing];
    const seenKeys = new Set(
      existing.map((e) => e.idempotency_key).filter((k): k is string => Boolean(k)),
    );
    const nowMs = Date.now();
    let written = 0;

    for (const item of incomingList) {
      if (!item.song_id || item.song_id.includes("|")) continue;
      if (item.idempotency_key && seenKeys.has(item.idempotency_key)) continue;

      const createdAt = item.created_at || new Date(nowMs).toISOString();
      const createdMs = Date.parse(createdAt) || nowMs;

      // Only suppress tight network retries (<= 3s), NEVER drop legitimate replays
      const isRetryDup = next.slice(0, 15).some((prev) => {
        if (prev.song_id !== item.song_id || prev.type !== item.type) return false;
        const pMs = Date.parse(prev.created_at);
        return Number.isFinite(pMs) && Math.abs(createdMs - pMs) <= RETRY_DEDUP_WINDOW_MS;
      });
      if (isRetryDup) continue;

      // Upgrade repeated play > 20 min after previous play into explicit replay
      const isPlayEvent = item.type === "play" || item.type === "complete" || item.type === "playfull";
      const playedBefore =
        isPlayEvent &&
        next.some((prev) => {
          if (prev.song_id !== item.song_id) return false;
          if (prev.type !== "play" && prev.type !== "complete" && prev.type !== "playfull" && prev.type !== "replay") {
            return false;
          }
          const pMs = Date.parse(prev.created_at);
          return Number.isFinite(pMs) && createdMs - pMs > 20 * 60 * 1000;
        });

      const entry: UserHistoryEntry = {
        id: `${createdMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        idempotency_key: item.idempotency_key ?? null,
        session_id: item.session_id ?? null,
        song_id: item.song_id,
        title: item.title,
        artist: item.artist,
        type: playedBefore && item.type === "play" ? "replay" : item.type,
        at_sec: typeof item.at_sec === "number" ? Math.round(item.at_sec * 10) / 10 : null,
        listened_sec:
          typeof item.listened_sec === "number" ? Math.max(0, Math.round(item.listened_sec * 10) / 10) : null,
        duration_sec:
          typeof item.duration_sec === "number" && item.duration_sec > 0 ? Math.round(item.duration_sec) : null,
        completion_pct:
          typeof item.completion_pct === "number"
            ? Math.max(0, Math.min(100, Math.round(item.completion_pct)))
            : null,
        skip_pos_sec:
          typeof item.skip_pos_sec === "number" ? Math.max(0, Math.round(item.skip_pos_sec * 10) / 10) : null,
        mood_context: item.mood_context ?? null,
        language_context: item.language_context ?? null,
        source: item.source || "live",
        created_at: createdAt,
      };
      if (entry.idempotency_key) seenKeys.add(entry.idempotency_key);
      next.unshift(entry);
      written += 1;
    }

    if (written === 0) return { written: 0, failed: false };

    const capped = next
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, MAX_ENTRIES_PER_USER);

    const { error } = await sb.from("app_settings").upsert({
      key: historyKey(userId),
      value: capped,
    });
    if (error) return { written: 0, failed: true };
    return { written, failed: false };
  } catch {
    return { written: 0, failed: true };
  }
}
