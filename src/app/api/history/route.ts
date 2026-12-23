import { NextResponse } from "next/server";
import { getActiveSessionIdentity } from "@/lib/auth/session";
import { getDb } from "@/lib/db/repository";
import { readUserListeningHistory } from "@/lib/music/user-history";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function getUserSubscriptionsMap(): Promise<Record<string, "pro" | "free">> {
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", "user_subscriptions")
        .maybeSingle();
      if (data?.value && typeof data.value === "object") {
        return data.value as Record<string, "pro" | "free">;
      }
      return {};
    }
  }
  return {};
}

export async function GET() {
  const identity = await getActiveSessionIdentity();
  if (!identity) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }

  const db = await getDb();
  // STRICT per-user isolation: ONLY this user's own sets + user_history:<uid> (NEVER global events!)
  const [subs, sets, userHistory, allSongs] = await Promise.all([
    getUserSubscriptionsMap(),
    db.listSavedSets(identity.uid),
    readUserListeningHistory(identity.uid),
    db.listSongs({ includeInactive: true }),
  ]);

  const isPro =
    identity.role === "admin" ||
    subs[identity.uid] === "pro" ||
    subs[identity.email.toLowerCase()] === "pro";

  const songMap = new Map(allSongs.map((s) => [s.song_id, s]));
  const historyFromSets = sets
    .filter((s) => s.answers?.ai_prompt !== "VYBE_LIKED_SONGS")
    .flatMap((s) =>
      s.songs.map((song, idx) => ({
        id: `${s.id}-${song.song_id}-${idx}`,
        song_id: song.song_id,
        title: song.title,
        artist: song.artist,
        action: song.skipped ? "skip" : "played",
        listened_sec: null as number | null,
        completion_pct: null as number | null,
        skip_pos_sec: null as number | null,
        source: s.name || "Saved Set",
        played_at: s.created_at,
      })),
    );

  const historyFromPersonalLog = userHistory.map((e) => {
    const s = songMap.get(e.song_id);
    return {
      id: e.id,
      song_id: e.song_id,
      title: e.title ?? s?.title ?? e.song_id,
      artist: e.artist ?? s?.artist ?? "VYBE Catalog",
      action: e.type === "play" ? "played" : e.type,
      listened_sec: e.listened_sec ?? null,
      completion_pct: e.completion_pct ?? null,
      skip_pos_sec: e.skip_pos_sec ?? null,
      source: e.source || "Live Session",
      played_at: e.created_at,
    };
  });

  const combined = [...historyFromPersonalLog, ...historyFromSets].sort(
    (a, b) => Date.parse(b.played_at) - Date.parse(a.played_at),
  );

  // Deduplicate adjacent identical entries
  const deduped: typeof combined = [];
  for (const item of combined) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.song_id === item.song_id && prev.action === item.action) continue;
    deduped.push(item);
    if (deduped.length >= 120) break;
  }

  return NextResponse.json(
    {
      subscription: isPro ? "pro" : "free",
      requiresSubscription: !isPro,
      totalCount: deduped.length,
      history: isPro ? deduped : [],
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
