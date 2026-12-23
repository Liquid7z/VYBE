import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/repository";
import {
  buildPartySet,
  computeArtists,
  computeCatalogCounts,
  decodeCursor,
  searchArtistsInCatalog,
  searchSongsInCatalog,
} from "@/lib/db/party-engine";
import { searchLiveMusic } from "@/lib/music/search-provider";
import { isTrackApprovedForPublic } from "@/lib/music/discover-approval";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import type { PartyAnswers } from "@/lib/domain/types";

const answersSchema = z.object({
  languages: z.array(z.string()).default(["hindi"]),
  subtypes: z.array(z.string()).default([]),
  time: z.enum(["bangers", "warmup", "peak", "winddown"]).default("peak"),
  crowd: z.enum(["small", "medium", "large"]).default("medium"),
  artists: z.array(z.string()).optional(),
  occasion: z
    .enum(["mehendi", "haldi", "sangeet", "cocktail", "baraat", "afterparty"])
    .nullable()
    .optional(),
  christmas: z.union([z.string(), z.boolean()]).nullable().optional(),
  chrome_mode: z.enum(["warehouse", "afterhours", "sunset", "cyber"]).nullable().optional(),
  ai_prompt: z.string().nullable().optional(),
  recent_played: z.array(z.string()).optional(),
});

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const songs = await db.listSongs();
    return NextResponse.json(computeCatalogCounts(songs), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load catalog" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const db = await getDb();
    const [allSongsRaw, profiles] = await Promise.all([db.listSongs(), readTrackAudioProfiles()]);
    const allSongs = allSongsRaw.filter((s) =>
      isTrackApprovedForPublic(
        s.song_id,
        profiles as Record<string, { approval_status?: string | null; official_verified?: boolean | null }>,
      ),
    );

    // 1. Artist search
    if (typeof body.artistSearch === "string") {
      return NextResponse.json({
        artists: searchArtistsInCatalog(allSongs, body.artistSearch),
      });
    }

    // 2. Artists for selected languages + subtypes
    if (body.artists && typeof body.artists === "object") {
      const a = body.artists as { languages?: string[]; subtypes?: string[] };
      return NextResponse.json({
        artists: computeArtists(allSongs, a.languages ?? [], a.subtypes ?? []),
      });
    }

    // 3. Song search (local + optional external discovery when local matches < 5)
    if (typeof body.q === "string") {
      const excludeId = typeof body.exclude === "string" ? body.exclude : null;
      const localMatches = searchSongsInCatalog(allSongs, body.q, excludeId);
      let combined = localMatches;
      if (localMatches.length < 5 && body.q.trim().length >= 2) {
        const external = await searchLiveMusic(body.q, 6);
        const existingIds = new Set(localMatches.map((m) => m.song_id));
        const extra = external.filter((e) => !existingIds.has(e.song_id) && e.song_id !== excludeId);
        combined = [...localMatches, ...extra].slice(0, 20);
      }
      return NextResponse.json({ cues: combined });
    }

    // 4. Fetch songs by exact IDs (for Set Replay)
    if (Array.isArray(body.ids)) {
      const ids = body.ids.filter((x): x is string => typeof x === "string").slice(0, 300);
      const cues = await db.getSongsByIds(ids);
      return NextResponse.json({ cues });
    }

    // 5. Cut fixes polling
    if (Array.isArray(body.cutFixes)) {
      const ids = body.cutFixes.filter((x): x is string => typeof x === "string").slice(0, 40);
      const songs = await db.getSongsByIds(ids);
      const fixes: Record<
        string,
        { entry_sec: number; exit_sec: number | null; play_full: boolean }
      > = {};
      for (const s of songs) {
        fixes[s.song_id] = {
          entry_sec: s.entry_sec,
          exit_sec: s.exit_sec,
          play_full: s.play_full,
        };
      }
      return NextResponse.json({ fixes });
    }

    // 6. Tune mode queue
    if (body.tune === true) {
      const done = new Set(
        Array.isArray(body.done)
          ? body.done.filter((x): x is string => typeof x === "string")
          : [],
      );
      const unsureAll = allSongs.filter(
        (s) => s.unsure && !s.play_full && s.youtube_ids.length > 0,
      );
      const remaining = unsureAll.filter((s) => !done.has(s.song_id));
      return NextResponse.json({
        cues: remaining.slice(0, 60),
        waiting: unsureAll.length,
        pass: "tune_pass",
      });
    }

    // 7. Pagination cursor ("more")
    if (typeof body.more === "string") {
      const parsed = decodeCursor(body.more);
      if (!parsed) {
        return NextResponse.json({ cues: [], more: null });
      }
      const have = Array.isArray(body.have)
        ? body.have.filter((x): x is string => typeof x === "string")
        : [];
      const clientRecent = Array.isArray(body.recentPlayed)
        ? body.recentPlayed.filter((x): x is string => typeof x === "string").slice(0, 120)
        : [];
      const clientSkipped = Array.isArray(body.skippedIds)
        ? body.skippedIds.filter((x): x is string => typeof x === "string").slice(0, 100)
        : [];
      const sessionKey = typeof body.session === "string" ? body.session : "anon";
      const [serverRecent, recentEvents] = await Promise.all([
        db.getRecentPlayedSongIds(sessionKey, 60).catch(() => []),
        db.listPlaybackEvents(250).catch(() => []),
      ]);
      const serverSkipped = recentEvents
        .filter((e) => e.type === "skip" && e.song_id && (e.session_id === sessionKey || sessionKey === "anon"))
        .map((e) => e.song_id!);
      const recentIds = [...new Set([...clientRecent, ...serverRecent])].slice(0, 120);
      const skippedIds = [...new Set([...clientSkipped, ...serverSkipped])].slice(0, 100);
      const res = buildPartySet(allSongs, parsed.a, have, body.more, recentIds, skippedIds);
      return NextResponse.json({ cues: res.cues, more: res.more });
    }

    // 8. Build party set from wizard answers
    if (body.answers) {
      const parsed = answersSchema.safeParse(body.answers);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid party answers" }, { status: 400 });
      }
      const exclude = Array.isArray(body.exclude)
        ? body.exclude.filter((x): x is string => typeof x === "string")
        : [];
      const from = typeof body.from === "string" ? body.from : null;
      const clientRecent = Array.isArray(body.recentPlayed)
        ? body.recentPlayed.filter((x): x is string => typeof x === "string").slice(0, 120)
        : [];
      const clientSkipped = Array.isArray(body.skippedIds)
        ? body.skippedIds.filter((x): x is string => typeof x === "string").slice(0, 100)
        : [];
      const sessionKey = typeof body.session === "string" ? body.session : "anon";
      const [serverRecent, recentEvents] = await Promise.all([
        db.getRecentPlayedSongIds(sessionKey, 60).catch(() => []),
        db.listPlaybackEvents(250).catch(() => []),
      ]);
      const serverSkipped = recentEvents
        .filter((e) => e.type === "skip" && e.song_id && (e.session_id === sessionKey || sessionKey === "anon"))
        .map((e) => e.song_id!);
      const recentIds = [...new Set([...clientRecent, ...serverRecent, ...(parsed.data.recent_played ?? [])])].slice(0, 120);
      const skippedIds = [...new Set([...clientSkipped, ...serverSkipped])].slice(0, 100);
      const result = buildPartySet(allSongs, parsed.data as PartyAnswers, exclude, from, recentIds, skippedIds);
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Unsupported /api/set request" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to build set" },
      { status: 500 },
    );
  }
}
