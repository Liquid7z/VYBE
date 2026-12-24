import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import {
  buildPromotedSongCue,
  detectAltVersion,
  extractYtIdsFromUrlOrText,
  inferLanguage,
  inferMoodsAndEnergy,
  normMeta,
  readDiscoverImports,
  readStagedTracks,
  validateStagedTrack,
  writeDiscoverImports,
  writeStagedTracks,
  type ApprovalStatus,
  type DiscoverImportRecord,
  type StagedDiscoverTrack,
} from "@/lib/music/discover-approval";
import { isOfficialYouTubeChannel } from "@/lib/domain/track-filter";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";
import type { SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

interface UnifiedDiscoverTrack extends StagedDiscoverTrack {
  entry_sec: number;
  exit_sec: number | null;
  play_full: boolean;
  record_origin: "staged" | "catalog";
  is_active?: boolean;
  official_verified?: boolean;
  review_note?: string | null;
  suggested_title?: string | null;
  suggested_artist?: string | null;
  flagged_by?: string | null;
  rejected_reason?: string | null;
  rejected_by?: string | null;
}

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(normMeta(a).split(" ").filter((t) => t.length >= 2));
  const tb = new Set(normMeta(b).split(" ").filter((t) => t.length >= 2));
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / Math.min(ta.size, tb.size);
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ac.signal, cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function writeProfiles(profiles: Record<string, unknown>) {
  if (!isSupabaseConfigured()) return;
  const sb = createSupabaseAdminClient();
  if (!sb) return;
  await sb.from("app_settings").upsert({ key: "track_audio_profiles", value: profiles });
}

function computeDefaultHook(durationSec: number): { entry: number; exit: number } {
  const dur = Math.max(60, Math.round(durationSec || 210));
  const entry = Math.round(Math.max(12, Math.min(dur * 0.34, dur * 0.22)));
  const exit = Math.min(dur - 8, entry + 64);
  return { entry, exit };
}

function resolveCatalogStatus(
  song: SongCue,
  profile?: Record<string, unknown>,
): ApprovalStatus {
  const raw = String(profile?.approval_status ?? "").toLowerCase();
  if (raw === "rejected" || raw === "pending" || raw === "needs_review") {
    return raw;
  }
  if (song.is_active === false) return "rejected";
  if (profile?.official_verified === false) return "needs_review";
  if (song.unsure) return "needs_review";
  return "approved";
}

function mapCatalogSongToUnified(
  song: SongCue,
  profile?: Record<string, unknown>,
): UnifiedDiscoverTrack {
  const dur = Math.max(30, Number(song.duration_sec) || 210);
  const fallback = computeDefaultHook(dur);
  const hasEntry = typeof song.entry_sec === "number" && song.entry_sec > 0;
  const hasExit = typeof song.exit_sec === "number" && song.exit_sec > (hasEntry ? song.entry_sec : fallback.entry) + 10;
  const entrySec = hasEntry ? Math.round(song.entry_sec) : fallback.entry;
  const exitSec = hasExit ? Math.round(song.exit_sec!) : Math.min(dur - 4, entrySec + 64);

  const moodsFromTags = (song.tags ?? [])
    .filter((t) => t.startsWith("mood:"))
    .map((t) => t.slice(5).trim().toLowerCase())
    .filter(Boolean);
  const profileMoods = Array.isArray(profile?.moods)
    ? (profile!.moods as string[]).map((m) => String(m).toLowerCase()).filter(Boolean)
    : [];
  const moods = [...new Set(moodsFromTags.length ? moodsFromTags : profileMoods.length ? profileMoods : [song.subtype || "pop"])];

  const alt = detectAltVersion(song.title);
  const ytId = song.youtube_ids?.[0] ?? null;
  const status = resolveCatalogStatus(song, profile);
  const channel = typeof profile?.official_channel === "string" ? profile.official_channel : null;
  const relDate = typeof profile?.release_date === "string" ? profile.release_date : null;
  const parsedYear = relDate ? Number(relDate.slice(0, 4)) : null;

  return {
    id: `cat:${song.song_id}`,
    import_id: null,
    song_id: song.song_id,
    youtube_id: ytId,
    source_url: ytId ? `https://www.youtube.com/watch?v=${ytId}` : "",
    source_label: song.source || "catalogue",
    release_url: null,
    isrc: typeof profile?.isrc === "string" ? profile.isrc : null,
    title: song.title,
    artist: song.artist,
    featured_artists: [],
    album: typeof profile?.album === "string" ? profile.album : null,
    release_year: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
    duration_sec: dur,
    language: (song.language || "hindi").toLowerCase(),
    genre: (song.subtype || song.style || "pop").toLowerCase(),
    moods,
    tags: song.tags ?? [],
    energy: Math.max(1, Math.min(10, Number(song.energy) || 5)),
    bpm: typeof profile?.bpm === "number" ? Math.round(profile.bpm) : null,
    official_channel: channel,
    artwork_url: song.artwork_url ?? null,
    artwork_verified: Boolean(profile?.artwork_verified ?? Boolean(song.artwork_url)),
    is_duplicate: false,
    duplicate_of_song_id: null,
    duplicate_reason: null,
    validation_errors: dur < 60 ? ["Duration is below 60s"] : !ytId ? ["Missing YouTube ID"] : [],
    approval_status: status,
    metadata_source: typeof profile?.metadata_source === "string" ? profile.metadata_source : (song.source || "catalogue"),
    is_alt_version: alt.isAlt,
    version_note: alt.note,
    created_at: typeof profile?.created_at === "string"
      ? profile.created_at
      : typeof profile?.verified_at === "string"
        ? profile.verified_at
        : new Date(0).toISOString(),
    updated_at: typeof profile?.updated_at === "string"
      ? profile.updated_at
      : typeof profile?.verified_at === "string"
        ? profile.verified_at
        : new Date(0).toISOString(),
    entry_sec: entrySec,
    exit_sec: exitSec,
    play_full: Boolean(song.play_full),
    record_origin: "catalog",
    is_active: song.is_active !== false,
    official_verified: profile?.official_verified !== false,
    review_note: typeof profile?.review_note === "string" ? profile.review_note : null,
    suggested_title: typeof profile?.suggested_title === "string" ? profile.suggested_title : null,
    suggested_artist: typeof profile?.suggested_artist === "string" ? profile.suggested_artist : null,
    flagged_by: typeof profile?.flagged_by === "string" ? profile.flagged_by : null,
    rejected_reason: typeof profile?.rejected_reason === "string" ? profile.rejected_reason : null,
    rejected_by: typeof profile?.rejected_by === "string" ? profile.rejected_by : null,
  };
}

const STATUS_SORT_ORDER: Record<ApprovalStatus, number> = {
  pending: 0,
  needs_review: 1,
  approved: 2,
  rejected: 3,
};

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const statusFilter = (req.nextUrl.searchParams.get("status") ?? "all").toLowerCase();
  const langFilter = (req.nextUrl.searchParams.get("language") ?? "all").toLowerCase();
  const moodFilter = (req.nextUrl.searchParams.get("mood") ?? "all").toLowerCase();
  const sourceFilter = (req.nextUrl.searchParams.get("source") ?? "all").toLowerCase();
  const originFilter = (req.nextUrl.searchParams.get("origin") ?? "all").toLowerCase();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();

  const db = await getDb();
  const [stagedTracks, imports, allCatalogSongs, rawProfiles] = await Promise.all([
    readStagedTracks(),
    readDiscoverImports(),
    db.listSongs({ includeInactive: true }),
    readTrackAudioProfiles(),
  ]);
  const profiles = rawProfiles as unknown as Record<string, Record<string, unknown>>;
  const songById = new Map(allCatalogSongs.map((s) => [s.song_id, s]));
  const ytToSong = new Map<string, SongCue>();
  for (const s of allCatalogSongs) {
    for (const yt of s.youtube_ids ?? []) {
      if (!ytToSong.has(yt)) ytToSong.set(yt, s);
    }
  }

  // Merge staged tracks (with real hook timing when matched) + ALL remaining catalog songs
  const representedSongIds = new Set<string>();
  const representedYtIds = new Set<string>();

  const unifiedStaged: UnifiedDiscoverTrack[] = stagedTracks.map((t) => {
    const matchedSong = (t.song_id ? songById.get(t.song_id) : undefined) ?? (t.youtube_id ? ytToSong.get(t.youtube_id) : undefined);
    if (matchedSong) representedSongIds.add(matchedSong.song_id);
    if (t.youtube_id) representedYtIds.add(t.youtube_id);

    const dur = Math.max(30, Number(matchedSong?.duration_sec || t.duration_sec) || 210);
    const fallback = computeDefaultHook(dur);
    const entrySec = matchedSong && matchedSong.entry_sec > 0 ? Math.round(matchedSong.entry_sec) : fallback.entry;
    const exitSec =
      matchedSong && typeof matchedSong.exit_sec === "number" && matchedSong.exit_sec > entrySec + 10
        ? Math.round(matchedSong.exit_sec)
        : Math.min(dur - 4, entrySec + 64);

    return {
      ...t,
      duration_sec: dur,
      entry_sec: entrySec,
      exit_sec: exitSec,
      play_full: Boolean(matchedSong?.play_full),
      record_origin: "staged",
      is_active: matchedSong ? matchedSong.is_active !== false : t.approval_status === "approved",
      official_verified: t.approval_status === "approved",
    };
  });

  const unifiedCatalog: UnifiedDiscoverTrack[] = [];
  for (const song of allCatalogSongs) {
    if (representedSongIds.has(song.song_id)) continue;
    const primaryYt = song.youtube_ids?.[0];
    if (primaryYt && representedYtIds.has(primaryYt)) continue;
    unifiedCatalog.push(mapCatalogSongToUnified(song, profiles[song.song_id]));
  }

  const allTracks: UnifiedDiscoverTrack[] = [...unifiedStaged, ...unifiedCatalog].sort((a, b) => {
    const sd = STATUS_SORT_ORDER[a.approval_status] - STATUS_SORT_ORDER[b.approval_status];
    if (sd !== 0) return sd;
    if (a.record_origin !== b.record_origin) return a.record_origin === "staged" ? -1 : 1;
    return Date.parse(b.updated_at || "") - Date.parse(a.updated_at || "");
  });

  const counts = {
    total: allTracks.length,
    pending: 0,
    approved: 0,
    rejected: 0,
    needs_review: 0,
    duplicates: 0,
    staged: unifiedStaged.length,
    catalog: unifiedCatalog.length,
  };
  for (const t of allTracks) {
    counts[t.approval_status] = (counts[t.approval_status] ?? 0) + 1;
    if (t.is_duplicate) counts.duplicates += 1;
  }

  const filtered = allTracks.filter((t) => {
    if (statusFilter !== "all" && t.approval_status !== statusFilter) return false;
    if (originFilter !== "all" && t.record_origin !== originFilter) return false;
    if (langFilter !== "all" && t.language.toLowerCase() !== langFilter) return false;
    if (moodFilter !== "all" && !t.moods.some((m) => m.toLowerCase() === moodFilter)) return false;
    if (sourceFilter !== "all" && !t.source_label.toLowerCase().includes(sourceFilter)) return false;
    if (q) {
      const hay = `${t.title} ${t.artist} ${t.album ?? ""} ${t.official_channel ?? ""} ${t.source_label} ${t.language} ${t.genre}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return NextResponse.json(
    { tracks: filtered, imports, counts },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const db = await getDb();
  const body = (await req.json()) as {
    action?: string;
    inputs?: string[];
    id?: string;
    ids?: string[];
    status?: ApprovalStatus;
    patch?: Partial<UnifiedDiscoverTrack>;
    reason?: string;
  };
  const action = body.action ?? "";

  const [tracks, imports, existingSongs, profiles] = await Promise.all([
    readStagedTracks(),
    readDiscoverImports(),
    db.listSongs({ includeInactive: true }),
    readTrackAudioProfiles() as unknown as Promise<Record<string, Record<string, unknown>>>,
  ]);
  const existingById = new Map(existingSongs.map((s) => [s.song_id, s]));

  if (action === "import_seeds") {
    const rawInputs = (body.inputs ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 25);
    if (!rawInputs.length) {
      return NextResponse.json({ error: "Provide at least one YouTube URL or track ID" }, { status: 400 });
    }

    const newTracks: StagedDiscoverTrack[] = [];
    const newImports: DiscoverImportRecord[] = [];
    const nowIso = new Date().toISOString();

    for (const raw of rawInputs) {
      const parsed = extractYtIdsFromUrlOrText(raw);
      const importId = randomUUID();
      let limitation: string | null = null;
      if (parsed.kind === "rd_mix") {
        limitation =
          "YouTube RD* auto-generated Radio Mixes are personalized and return 404 via static playlist APIs. Only the verified seed video was extracted via permitted YouTube oEmbed (no scraping).";
      } else if (parsed.kind === "static_playlist" && !process.env.YOUTUBE_API_KEY) {
        limitation =
          "YOUTUBE_API_KEY is not configured in server env; static playlist expansion requires YouTube Data API v3. Only the watch seed video (if present) was checked.";
      }

      let staged: StagedDiscoverTrack | null = null;
      if (parsed.videoId) {
        const oe = await fetchJsonSafe<{
          title?: string;
          author_name?: string;
          author_url?: string;
          thumbnail_url?: string;
        }>(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${parsed.videoId}`)}&format=json`);

        if (oe?.title) {
          const cleanSearch = oe.title
            .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
            .split("|")[0]
            .replace(/\b(official|video|audio|lyrical|lyrics|full\s*song|4k|8k|hd|music\s*video|remix)\b/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
          const it = await fetchJsonSafe<{
            results?: {
              trackName?: string;
              artistName?: string;
              collectionName?: string;
              releaseDate?: string;
              trackTimeMillis?: number;
              primaryGenreName?: string;
              artworkUrl100?: string;
              trackViewUrl?: string;
            }[];
          }>(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanSearch)}&country=IN&media=music&entity=song&limit=5`);

          const hit = (it?.results ?? []).find(
            (r) => r.trackName && tokenOverlap(cleanSearch, r.trackName) >= 0.6,
          );
          const title = hit?.trackName ?? cleanSearch;
          const artist = hit?.artistName ?? (oe.author_name ?? "Unknown Artist").replace(/\s*-\s*Topic$/i, "");
          const durationSec = hit?.trackTimeMillis ? Math.round(hit.trackTimeMillis / 1000) : 210;
          const channel = oe.author_name ?? null;
          const artwork = hit?.artworkUrl100
            ? hit.artworkUrl100.replace("100x100bb", "600x600bb")
            : oe.thumbnail_url ?? null;
          const lang = inferLanguage(`${title} ${artist} ${channel ?? ""}`);
          const { moods, energy, subtype } = inferMoodsAndEnergy(`${title} ${artist}`, hit?.primaryGenreName ?? "");
          const alt = detectAltVersion(oe.title);

          staged = {
            id: randomUUID(),
            import_id: importId,
            song_id: null,
            youtube_id: parsed.videoId,
            source_url: `https://www.youtube.com/watch?v=${parsed.videoId}`,
            source_label: parsed.playlistId ?? parsed.videoId,
            release_url: hit?.trackViewUrl ?? null,
            isrc: null,
            title,
            artist,
            featured_artists: [],
            album: hit?.collectionName ?? null,
            release_year: hit?.releaseDate ? Number(hit.releaseDate.slice(0, 4)) : null,
            duration_sec: durationSec,
            language: lang,
            genre: hit?.primaryGenreName?.toLowerCase() ?? subtype,
            moods,
            tags: moods.map((m) => `mood:${m}`),
            energy,
            bpm: null,
            official_channel: channel,
            artwork_url: artwork,
            artwork_verified: Boolean(hit?.artworkUrl100),
            is_duplicate: false,
            duplicate_of_song_id: null,
            duplicate_reason: null,
            validation_errors: [],
            approval_status: isOfficialYouTubeChannel(channel ?? "", artist) ? "pending" : "needs_review",
            metadata_source: hit ? "youtube_oembed+itunes" : "youtube_oembed",
            is_alt_version: alt.isAlt,
            version_note: alt.note,
            created_at: nowIso,
            updated_at: nowIso,
          };

          const check = validateStagedTrack(staged, existingSongs);
          staged.is_duplicate = check.isDuplicate;
          staged.duplicate_of_song_id = check.duplicateOf;
          staged.duplicate_reason = check.duplicateReason;
          staged.validation_errors = check.errors;
          if (check.errors.length > 0 || check.isDuplicate) {
            staged.approval_status = "needs_review";
          }
        }
      }

      newImports.push({
        id: importId,
        source_url: raw,
        source_type: parsed.kind === "rd_mix" ? "youtube_rd_mix_seed" : parsed.kind === "static_playlist" ? "youtube_playlist" : "youtube_watch",
        source_label: parsed.playlistId ?? parsed.videoId ?? "Manual Input",
        accessible: Boolean(staged),
        limitation_note: limitation ?? (staged ? null : "Could not verify track via permitted YouTube oEmbed API."),
        tracks_discovered: staged ? 1 : 0,
        tracks_staged: staged ? 1 : 0,
        tracks_duplicates: staged?.is_duplicate ? 1 : 0,
        imported_by: auth.admin.id,
        created_at: nowIso,
      });

      if (staged && !tracks.some((t) => t.youtube_id && t.youtube_id === staged!.youtube_id)) {
        newTracks.push(staged);
      }
    }

    await Promise.all([
      writeStagedTracks([...newTracks, ...tracks]),
      writeDiscoverImports([...newImports, ...imports]),
      db.logAdminAudit({
        admin_email: auth.admin.email,
        action: "discover_import_seeds",
        target_type: "discover_import",
        target_id: `${newTracks.length}_staged_${newImports.length}_sources`,
        details: { rawCount: rawInputs.length },
      }),
    ]);

    return NextResponse.json({ ok: true, stagedCount: newTracks.length, imports: newImports, tracks: newTracks });
  }

  // Update metadata OR hook timing (supports BOTH catalog songs `cat:<id>` and staged tracks!)
  if (action === "update" && body.id && body.patch) {
    if (body.id.startsWith("cat:")) {
      const songId = body.id.slice(4);
      const existing = existingById.get(songId);
      if (!existing) return NextResponse.json({ error: "Catalog song not found" }, { status: 404 });

      const nextMoods = body.patch.moods?.length
        ? [...new Set(body.patch.moods.map((m) => m.trim().toLowerCase()).filter(Boolean))]
        : null;
      const nonMoodTags = (existing.tags ?? []).filter((t) => !t.startsWith("mood:"));
      const nextTags = nextMoods
        ? [...new Set([...nonMoodTags, ...nextMoods.map((m) => `mood:${m}`)])]
        : existing.tags;

      const dur = Math.max(30, Number(existing.duration_sec) || 210);
      const nextEntry =
        typeof body.patch.entry_sec === "number" && Number.isFinite(body.patch.entry_sec)
          ? Math.max(0, Math.min(dur - 10, Math.round(body.patch.entry_sec)))
          : existing.entry_sec;
      const nextPlayFull =
        typeof body.patch.play_full === "boolean" ? body.patch.play_full : existing.play_full;
      const nextExit =
        nextPlayFull
          ? null
          : typeof body.patch.exit_sec === "number" && Number.isFinite(body.patch.exit_sec)
            ? Math.max(nextEntry + 10, Math.min(dur, Math.round(body.patch.exit_sec)))
            : existing.exit_sec;

      const updated = await db.upsertSong({
        ...existing,
        song_id: existing.song_id,
        title: body.patch.title?.trim() || existing.title,
        artist: body.patch.artist?.trim() || existing.artist,
        language: body.patch.language?.trim().toLowerCase() || existing.language,
        subtype: body.patch.genre?.trim().toLowerCase() || existing.subtype,
        artwork_url: body.patch.artwork_url !== undefined ? body.patch.artwork_url : existing.artwork_url,
        entry_sec: nextEntry,
        exit_sec: nextExit,
        play_full: nextPlayFull,
        tags: nextTags,
        unsure: false,
      });

      profiles[songId] = {
        ...(profiles[songId] ?? {}),
        song_id: songId,
        artwork_verified: body.patch.artwork_verified ?? profiles[songId]?.artwork_verified ?? true,
        album: body.patch.album !== undefined ? body.patch.album : profiles[songId]?.album,
        ...(nextMoods ? { moods: nextMoods } : {}),
      };
      await Promise.all([
        writeProfiles(profiles),
        db.logAdminAudit({
          admin_email: auth.admin.email,
          action: "discover_edit_catalog_song",
          target_type: "song",
          target_id: songId,
          details: { entry_sec: nextEntry, exit_sec: nextExit, play_full: nextPlayFull },
        }),
      ]);
      return NextResponse.json({ ok: true, track: mapCatalogSongToUnified(updated, profiles[songId]) });
    }

    const idx = tracks.findIndex((t) => t.id === body.id);
    if (idx < 0) return NextResponse.json({ error: "Track not found" }, { status: 404 });
    const merged: StagedDiscoverTrack = {
      ...tracks[idx],
      ...body.patch,
      id: tracks[idx].id,
      updated_at: new Date().toISOString(),
    };
    const check = validateStagedTrack(merged, existingSongs);
    merged.is_duplicate = check.isDuplicate;
    merged.duplicate_of_song_id = check.duplicateOf;
    merged.duplicate_reason = check.duplicateReason;
    merged.validation_errors = check.errors;
    tracks[idx] = merged;

    // Also persist hook edits if this staged track already links to a catalog song
    if (merged.song_id && existingById.has(merged.song_id) && (typeof body.patch.entry_sec === "number" || typeof body.patch.exit_sec === "number")) {
      const cat = existingById.get(merged.song_id)!;
      await db.upsertSong({
        ...cat,
        entry_sec: typeof body.patch.entry_sec === "number" ? Math.max(0, Math.round(body.patch.entry_sec)) : cat.entry_sec,
        exit_sec: typeof body.patch.exit_sec === "number" ? Math.round(body.patch.exit_sec) : cat.exit_sec,
        play_full: typeof body.patch.play_full === "boolean" ? body.patch.play_full : cat.play_full,
      });
    }

    await writeStagedTracks(tracks);
    return NextResponse.json({ ok: true, track: merged });
  }

  // Status transitions (supports BOTH catalog songs `cat:<id>` and staged tracks!)
  if (action === "set_status" && body.id && body.status) {
    const nextStatus = body.status;

    if (body.id.startsWith("cat:")) {
      const songId = body.id.slice(4);
      const existing = existingById.get(songId);
      if (!existing) return NextResponse.json({ error: "Catalog song not found" }, { status: 404 });

      const updated = await db.upsertSong({
        ...existing,
        song_id: songId,
        is_active: nextStatus === "approved",
        unsure: nextStatus === "needs_review",
      });
      profiles[songId] = {
        ...(profiles[songId] ?? {}),
        song_id: songId,
        approval_status: nextStatus,
        official_verified: nextStatus === "approved",
      };
      await Promise.all([
        writeProfiles(profiles),
        db.logAdminAudit({
          admin_email: auth.admin.email,
          action: `discover_catalog_${nextStatus}`,
          target_type: "song",
          target_id: `${existing.title} — ${existing.artist}`,
          details: { song_id: songId, reason: body.reason ?? null },
        }),
      ]);
      return NextResponse.json({ ok: true, track: mapCatalogSongToUnified(updated, profiles[songId]) });
    }

    const idx = tracks.findIndex((t) => t.id === body.id);
    if (idx < 0) return NextResponse.json({ error: "Track not found" }, { status: 404 });
    const item = tracks[idx];

    if (nextStatus === "approved") {
      const check = validateStagedTrack(item, existingSongs);
      if (check.errors.length > 0) {
        return NextResponse.json(
          { error: `Cannot approve: ${check.errors.join("; ")}` },
          { status: 400 },
        );
      }
      const cue = buildPromotedSongCue(item);
      await db.upsertSong(cue);
      item.song_id = cue.song_id;
      profiles[cue.song_id] = {
        ...(profiles[cue.song_id] ?? {}),
        song_id: cue.song_id,
        official_channel: item.official_channel ?? item.artist,
        official_verified: true,
        approval_status: "approved",
        artwork_verified: item.artwork_verified,
        album: item.album ?? undefined,
        release_date: item.release_year ? `${item.release_year}-01-01` : undefined,
        moods: item.moods,
      };
      await writeProfiles(profiles);
    } else if (item.song_id) {
      profiles[item.song_id] = {
        ...(profiles[item.song_id] ?? {}),
        song_id: item.song_id,
        approval_status: nextStatus,
      };
      await writeProfiles(profiles);
    }

    item.approval_status = nextStatus;
    item.updated_at = new Date().toISOString();
    tracks[idx] = item;
    await Promise.all([
      writeStagedTracks(tracks),
      db.logAdminAudit({
        admin_email: auth.admin.email,
        action: `discover_status_${nextStatus}`,
        target_type: "discover_track",
        target_id: `${item.title} — ${item.artist}`,
        details: { id: item.id, reason: body.reason ?? null },
      }),
    ]);

    return NextResponse.json({ ok: true, track: item });
  }

  if (action === "bulk_approve") {
    const targetIds = new Set(body.ids ?? []);
    let approved = 0;
    const skipped: { id: string; title: string; reasons: string[] }[] = [];

    for (let i = 0; i < tracks.length; i++) {
      const item = tracks[i];
      if (targetIds.size > 0 && !targetIds.has(item.id)) continue;
      if (item.approval_status === "approved") continue;
      const check = validateStagedTrack(item, existingSongs);
      const reasons = [...check.errors];
      if (check.isDuplicate) reasons.push(`Duplicate of ${check.duplicateOf} (${check.duplicateReason})`);
      if (reasons.length > 0) {
        item.validation_errors = check.errors;
        item.is_duplicate = check.isDuplicate;
        item.approval_status = "needs_review";
        skipped.push({ id: item.id, title: item.title, reasons });
        continue;
      }
      const cue = buildPromotedSongCue(item);
      await db.upsertSong(cue);
      item.song_id = cue.song_id;
      item.approval_status = "approved";
      item.updated_at = new Date().toISOString();
      profiles[cue.song_id] = {
        ...(profiles[cue.song_id] ?? {}),
        song_id: cue.song_id,
        official_channel: item.official_channel ?? item.artist,
        official_verified: true,
        approval_status: "approved",
        artwork_verified: item.artwork_verified,
        moods: item.moods,
      };
      approved++;
    }

    // Also allow bulk-approving selected catalog songs (`cat:<id>`)
    for (const tid of targetIds) {
      if (!tid.startsWith("cat:")) continue;
      const sid = tid.slice(4);
      const s = existingById.get(sid);
      if (!s) continue;
      if (Number(s.duration_sec) < 60 || !s.youtube_ids?.length) {
        skipped.push({ id: tid, title: s.title, reasons: ["Missing YouTube ID or duration < 60s"] });
        continue;
      }
      await db.upsertSong({ ...s, is_active: true, unsure: false });
      profiles[sid] = {
        ...(profiles[sid] ?? {}),
        song_id: sid,
        approval_status: "approved",
        official_verified: true,
      };
      approved++;
    }

    await Promise.all([
      writeStagedTracks(tracks),
      writeProfiles(profiles),
      db.logAdminAudit({
        admin_email: auth.admin.email,
        action: "discover_bulk_approve",
        target_type: "discover_queue",
        target_id: `${approved}_approved_${skipped.length}_review`,
        details: { skippedCount: skipped.length },
      }),
    ]);

    return NextResponse.json({ ok: true, approved, skipped });
  }

  if (action === "detect_duplicates") {
    let dupCount = 0;
    for (const item of tracks) {
      const check = validateStagedTrack(item, existingSongs);
      item.is_duplicate = check.isDuplicate;
      item.duplicate_of_song_id = check.duplicateOf;
      item.duplicate_reason = check.duplicateReason;
      item.validation_errors = check.errors;
      if (check.isDuplicate) dupCount++;
    }
    await writeStagedTracks(tracks);
    return NextResponse.json({ ok: true, duplicates: dupCount, total: tracks.length });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
