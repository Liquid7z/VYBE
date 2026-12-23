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

export const dynamic = "force-dynamic";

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

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const statusFilter = (req.nextUrl.searchParams.get("status") ?? "all").toLowerCase();
  const langFilter = (req.nextUrl.searchParams.get("language") ?? "all").toLowerCase();
  const moodFilter = (req.nextUrl.searchParams.get("mood") ?? "all").toLowerCase();
  const sourceFilter = (req.nextUrl.searchParams.get("source") ?? "all").toLowerCase();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();

  const [allTracks, imports] = await Promise.all([readStagedTracks(), readDiscoverImports()]);

  const counts = {
    total: allTracks.length,
    pending: 0,
    approved: 0,
    rejected: 0,
    needs_review: 0,
    duplicates: 0,
  };
  for (const t of allTracks) {
    counts[t.approval_status] = (counts[t.approval_status] ?? 0) + 1;
    if (t.is_duplicate) counts.duplicates += 1;
  }

  const filtered = allTracks.filter((t) => {
    if (statusFilter !== "all" && t.approval_status !== statusFilter) return false;
    if (langFilter !== "all" && t.language.toLowerCase() !== langFilter) return false;
    if (moodFilter !== "all" && !t.moods.some((m) => m.toLowerCase() === moodFilter)) return false;
    if (sourceFilter !== "all" && !t.source_label.toLowerCase().includes(sourceFilter)) return false;
    if (q) {
      const hay = `${t.title} ${t.artist} ${t.album ?? ""} ${t.official_channel ?? ""} ${t.source_label}`.toLowerCase();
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
    patch?: Partial<StagedDiscoverTrack>;
    reason?: string;
  };
  const action = body.action ?? "";

  const [tracks, imports, existingSongs, profiles] = await Promise.all([
    readStagedTracks(),
    readDiscoverImports(),
    db.listSongs({ includeInactive: true }),
    readTrackAudioProfiles() as unknown as Promise<Record<string, Record<string, unknown>>>,
  ]);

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
          const isOfficialCh = isOfficialYouTubeChannel(channel ?? "", `${oe.title} ${artist}`);
          const lang = inferLanguage(`${oe.title} ${channel ?? ""} ${hit?.primaryGenreName ?? ""}`);
          const moodInfo = inferMoodsAndEnergy(`${title} ${artist} ${oe.title}`, hit?.primaryGenreName ?? "");
          const alt = detectAltVersion(oe.title);

          const candidate: StagedDiscoverTrack = {
            id: randomUUID(),
            import_id: importId,
            song_id: null,
            youtube_id: parsed.videoId,
            source_url: `https://www.youtube.com/watch?v=${parsed.videoId}`,
            source_label: parsed.kind === "rd_mix" ? `YouTube Mix (${parsed.playlistId})` : "YouTube Seed Import",
            release_url: hit?.trackViewUrl ?? null,
            isrc: null,
            title,
            artist,
            featured_artists: [],
            album: hit?.collectionName ?? null,
            release_year: hit?.releaseDate ? Number(hit.releaseDate.slice(0, 4)) || null : null,
            duration_sec: durationSec,
            language: lang,
            genre: hit?.primaryGenreName ?? moodInfo.subtype,
            moods: moodInfo.moods,
            tags: [lang, moodInfo.subtype, ...(isOfficialCh ? ["official-channel"] : ["verify-channel"])],
            energy: moodInfo.energy,
            bpm: null,
            official_channel: channel,
            artwork_url: hit?.artworkUrl100
              ? hit.artworkUrl100.replace("100x100bb.jpg", "600x600bb.jpg")
              : oe.thumbnail_url ?? `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
            artwork_verified: Boolean(hit),
            is_duplicate: false,
            duplicate_of_song_id: null,
            duplicate_reason: null,
            validation_errors: [],
            approval_status: "pending",
            metadata_source: hit ? "youtube_oembed+itunes_strict" : "youtube_oembed_only",
            is_alt_version: alt.isAlt,
            version_note: alt.note,
            created_at: nowIso,
            updated_at: nowIso,
          };

          const check = validateStagedTrack(candidate, existingSongs);
          candidate.is_duplicate = check.isDuplicate;
          candidate.duplicate_of_song_id = check.duplicateOf;
          candidate.duplicate_reason = check.duplicateReason;
          candidate.validation_errors = check.errors;
          if (!hit || !isOfficialCh || check.errors.length > 0 || check.isDuplicate) {
            candidate.approval_status = "needs_review";
          }
          staged = candidate;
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
        imported_by: auth.admin.email,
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

    return NextResponse.json({
      ok: true,
      stagedCount: newTracks.length,
      imports: newImports,
      tracks: newTracks,
    });
  }

  if (action === "update" && body.id && body.patch) {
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
    await writeStagedTracks(tracks);
    return NextResponse.json({ ok: true, track: merged });
  }

  if (action === "set_status" && body.id && body.status) {
    const idx = tracks.findIndex((t) => t.id === body.id);
    if (idx < 0) return NextResponse.json({ error: "Track not found" }, { status: 404 });
    const item = tracks[idx];
    const nextStatus = body.status;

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
      // Immediately revoke from public APIs if moved back to pending/needs_review/rejected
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
