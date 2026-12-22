import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import {
  ALL_MOOD_TAGS,
  classifySongMetadata,
  enrichExistingCatalogueBatch,
  findCatalogueDuplicates,
  isSpotifyConfigured,
  mergeDuplicatePreservingData,
  readEnrichedProfiles,
  readImportHistory,
  readOfficialSources,
  runPopularOfficialImport,
  saveEnrichedProfiles,
  saveOfficialSources,
  type OfficialSourceRecord,
} from "@/lib/music/catalogue-pipeline";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const [allSongs, profiles, sources, history] = await Promise.all([
    db.listSongs({ includeInactive: true }),
    readEnrichedProfiles(),
    readOfficialSources(),
    readImportHistory(),
  ]);

  const activeSongs = allSongs.filter((s) => s.is_active !== false);
  const duplicates = findCatalogueDuplicates(activeSongs, profiles);

  const pendingApproval = allSongs
    .filter((s) => profiles[s.song_id]?.approval_status === "pending")
    .map((s) => ({
      song_id: s.song_id,
      title: s.title,
      artist: s.artist,
      language: s.language,
      subtype: s.subtype,
      artwork_url: s.artwork_url,
      duration_sec: s.duration_sec,
      official_channel: profiles[s.song_id]?.official_channel ?? null,
      youtube_views: profiles[s.song_id]?.youtube_views ?? null,
      isrc: profiles[s.song_id]?.isrc ?? null,
      metadata_source: profiles[s.song_id]?.metadata_source ?? "inferred",
      moods: profiles[s.song_id]?.moods ?? [],
    }));

  const sourceBreakdown: Record<string, number> = {};
  const moodBreakdown: Record<string, number> = {};
  let spotifyCount = 0;
  let isrcCount = 0;
  for (const s of activeSongs) {
    const p = profiles[s.song_id];
    const src = p?.metadata_source ?? p?.feature_source ?? "inferred";
    sourceBreakdown[src] = (sourceBreakdown[src] ?? 0) + 1;
    if (p?.spotify_id) spotifyCount++;
    if (p?.isrc) isrcCount++;
    for (const m of p?.moods ?? []) {
      moodBreakdown[m] = (moodBreakdown[m] ?? 0) + 1;
    }
  }

  return NextResponse.json(
    {
      spotifyConfigured: isSpotifyConfigured(),
      analytics: {
        totalActiveSongs: activeSongs.length,
        spotifyEnrichedCount: spotifyCount,
        isrcVerifiedCount: isrcCount,
        pendingApprovalCount: pendingApproval.length,
        duplicateGroupsCount: duplicates.length,
        sourceBreakdown,
        moodBreakdown,
      },
      sources,
      pendingApproval,
      duplicates,
      history,
      availableMoods: ALL_MOOD_TAGS,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as {
      action: string;
      sourceIds?: string[];
      maxNewImports?: number;
      minViews?: number;
      requireApproval?: boolean;
      limit?: number;
      source?: OfficialSourceRecord;
      sourceId?: string;
      songId?: string;
      keepSongId?: string;
      duplicateSongId?: string;
      language?: string;
      subtype?: string;
      moods?: string[];
    };

    const db = await getDb();

    if (body.action === "import") {
      const result = await runPopularOfficialImport({
        sourceIds: body.sourceIds,
        maxNewImports: body.maxNewImports ?? 8,
        minViews: body.minViews ?? 500_000,
        requireApproval: Boolean(body.requireApproval),
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (body.action === "enrich") {
      const run = await enrichExistingCatalogueBatch(body.limit ?? 20);
      return NextResponse.json({ ok: true, run });
    }

    if (body.action === "save_source" && body.source?.label) {
      const sources = await readOfficialSources();
      const id =
        body.source.id ||
        body.source.label
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
      const rec: OfficialSourceRecord = {
        ...body.source,
        id,
        enabled: body.source.enabled !== false,
        priority: Number(body.source.priority) || 75,
        languages: body.source.languages?.length ? body.source.languages : ["hindi"],
      };
      const next = [...sources.filter((s) => s.id !== id), rec].sort(
        (a, b) => b.priority - a.priority,
      );
      await saveOfficialSources(next);
      return NextResponse.json({ ok: true, sources: next });
    }

    if (body.action === "toggle_source" && body.sourceId) {
      const sources = await readOfficialSources();
      const next = sources.map((s) =>
        s.id === body.sourceId ? { ...s, enabled: !s.enabled } : s,
      );
      await saveOfficialSources(next);
      return NextResponse.json({ ok: true, sources: next });
    }

    if (body.action === "delete_source" && body.sourceId) {
      const sources = await readOfficialSources();
      const next = sources.filter((s) => s.id !== body.sourceId);
      await saveOfficialSources(next);
      return NextResponse.json({ ok: true, sources: next });
    }

    if ((body.action === "approve" || body.action === "reject") && body.songId) {
      const profiles = await readEnrichedProfiles();
      const songs = await db.listSongs({ includeInactive: true });
      const song = songs.find((s) => s.song_id === body.songId);
      if (!song) return NextResponse.json({ error: "Song not found" }, { status: 404 });

      const nextStatus = body.action === "approve" ? "approved" : "rejected";
      await db.upsertSong({ ...song, is_active: nextStatus === "approved" });
      profiles[song.song_id] = {
        ...(profiles[song.song_id] ?? { song_id: song.song_id }),
        approval_status: nextStatus,
        updated_at: new Date().toISOString(),
      };
      await saveEnrichedProfiles(profiles);
      return NextResponse.json({ ok: true, song_id: song.song_id, status: nextStatus });
    }

    if (body.action === "update_mood" && body.songId) {
      const songs = await db.listSongs({ includeInactive: true });
      const song = songs.find((s) => s.song_id === body.songId);
      if (!song) return NextResponse.json({ error: "Song not found" }, { status: 404 });

      const profiles = await readEnrichedProfiles();
      const nextMoods = Array.isArray(body.moods) ? body.moods : classifySongMetadata({
        title: song.title,
        artist: song.artist,
        language: body.language || song.language,
        subtype: body.subtype || song.subtype,
        energy: song.energy,
      }).moods;
      const cleanTags = (song.tags ?? []).filter((t) => !t.startsWith("mood:"));
      await db.upsertSong({
        ...song,
        language: body.language || song.language,
        subtype: body.subtype || song.subtype,
        tags: [...new Set([...cleanTags, ...nextMoods.map((m) => `mood:${m}`)])],
      });
      profiles[song.song_id] = {
        ...(profiles[song.song_id] ?? { song_id: song.song_id }),
        moods: nextMoods,
        updated_at: new Date().toISOString(),
      };
      await saveEnrichedProfiles(profiles);
      return NextResponse.json({ ok: true, song_id: song.song_id, moods: nextMoods });
    }

    if (body.action === "merge_duplicate" && body.keepSongId && body.duplicateSongId) {
      const merged = await mergeDuplicatePreservingData(body.keepSongId, body.duplicateSongId);
      return NextResponse.json({ ok: true, ...merged });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Catalogue operation failed" },
      { status: 500 },
    );
  }
}
