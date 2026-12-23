import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export interface UserHistoryEntry {
  id: string;
  song_id: string;
  title?: string;
  artist?: string;
  type: "play" | "complete" | "skip" | "like" | "unlike" | "playlist_add" | "replay" | "playfull" | "cut";
  at_sec?: number | null;
  listened_sec?: number | null;
  duration_sec?: number | null;
  completion_pct?: number | null;
  skip_pos_sec?: number | null;
  source?: string;
  created_at: string;
}

const KEY_PREFIX = "user_history:";
const MAX_ENTRIES_PER_USER = 400;
const DEDUP_WINDOW_MS = 10_000;

function historyKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export async function readUserListeningHistory(userId: string | null | undefined): Promise<UserHistoryEntry[]> {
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
): Promise<void> {
  if (!userId || !incomingList.length || !isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;

  try {
    const existing = await readUserListeningHistory(userId);
    const next = [...existing];
    const nowMs = Date.now();

    for (const item of incomingList) {
      if (!item.song_id || item.song_id.includes("|")) continue;
      const createdAt = item.created_at || new Date(nowMs).toISOString();
      const createdMs = Date.parse(createdAt) || nowMs;

      // Deduplicate identical (song_id, type) events within 10s so reloads/retries don't inflate stats
      const isDup = next.slice(0, 12).some((prev) => {
        if (prev.song_id !== item.song_id || prev.type !== item.type) return false;
        const pMs = Date.parse(prev.created_at);
        return Number.isFinite(pMs) && Math.abs(createdMs - pMs) <= DEDUP_WINDOW_MS;
      });
      if (isDup) continue;

      // Detect replay: user played this exact song previously (older than 30 min)
      const isPlayEvent = item.type === "play" || item.type === "complete" || item.type === "playfull";
      const playedBefore =
        isPlayEvent &&
        next.some((prev) => {
          if (prev.song_id !== item.song_id) return false;
          if (prev.type !== "play" && prev.type !== "complete" && prev.type !== "playfull") return false;
          const pMs = Date.parse(prev.created_at);
          return Number.isFinite(pMs) && createdMs - pMs > 30 * 60 * 1000;
        });

      const entry: UserHistoryEntry = {
        id: `${createdMs.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        song_id: item.song_id,
        title: item.title,
        artist: item.artist,
        type: playedBefore && item.type === "play" ? "replay" : item.type,
        at_sec: typeof item.at_sec === "number" ? Math.round(item.at_sec * 10) / 10 : null,
        listened_sec: typeof item.listened_sec === "number" ? Math.max(0, Math.round(item.listened_sec * 10) / 10) : null,
        duration_sec: typeof item.duration_sec === "number" && item.duration_sec > 0 ? Math.round(item.duration_sec) : null,
        completion_pct:
          typeof item.completion_pct === "number"
            ? Math.max(0, Math.min(100, Math.round(item.completion_pct)))
            : null,
        skip_pos_sec:
          typeof item.skip_pos_sec === "number" ? Math.max(0, Math.round(item.skip_pos_sec * 10) / 10) : null,
        source: item.source || "live",
        created_at: createdAt,
      };
      next.unshift(entry);
    }

    const capped = next
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, MAX_ENTRIES_PER_USER);

    await sb.from("app_settings").upsert({
      key: historyKey(userId),
      value: capped,
    });
  } catch {
    // non-fatal
  }
}
