import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { getDb } from "@/lib/db/repository";
import { isOfficialYouTubeChannel } from "@/lib/domain/track-filter";
import {
  buildPromotedSongCue,
  inferLanguage,
  inferMoodsAndEnergy,
  readStagedTracks,
  validateStagedTrack,
  writeStagedTracks,
  type StagedDiscoverTrack,
} from "@/lib/music/discover-approval";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function cleanYouTubeTitle(raw: string): string {
  return (raw || "")
    .replace(/\([^)]*(official|video|audio|lyrical|lyrics|4k|8k|hd|mv|visualiser|visualizer|full\s*song)[^)]*\)/gi, " ")
    .replace(/\[[^\]]*(official|video|audio|lyrical|lyrics|4k|8k|hd|mv|visualiser|visualizer)[^\]]*\]/gi, " ")
    .replace(/\([^)]*[\u0980-\u0DFF\u0900-\u097F][^)]*\)/g, " ")
    .split("|")[0]
    .replace(/\b(official\s*(music\s*)?(video|audio|lyric(al)?\s*video)?|full\s*(video|audio|music)?\s*song|lyrical\s*video|-?\s*lyrical|video\s*songs?|audio\s*songs?|8k\/?|4k|hd|title\s*track)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[-–—:|,\s]+|[-–—:|,.\s]+$/g, "")
    .trim();
}

function analyzeTrack(
  item: StagedDiscoverTrack,
  existingSongs: Awaited<ReturnType<Awaited<ReturnType<typeof getDb>>["listSongs"]>>,
): {
  cleaned: StagedDiscoverTrack;
  recommendation: "approve" | "needs_review" | "reject";
  confidence: number;
  reasons: string[];
  changedFields: string[];
} {
  const changedFields: string[] = [];
  const next = { ...item };

  const cleanedTitle = cleanYouTubeTitle(item.title);
  if (cleanedTitle && cleanedTitle.length >= 2 && cleanedTitle !== item.title) {
    next.title = cleanedTitle;
    changedFields.push("title");
  }

  const cleanedArtist = (item.artist || "")
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleanedArtist && cleanedArtist !== item.artist) {
    next.artist = cleanedArtist;
    changedFields.push("artist");
  }

  const inferredLang = inferLanguage(`${next.title} ${next.artist} ${next.official_channel ?? ""} ${next.genre}`);
  if (!next.language || (next.language === "english" && inferredLang !== "english")) {
    next.language = inferredLang;
    changedFields.push("language");
  }

  const moodInfo = inferMoodsAndEnergy(`${next.title} ${next.artist} ${next.genre}`, next.genre);
  if (!next.moods?.length) {
    next.moods = moodInfo.moods;
    next.energy = moodInfo.energy;
    changedFields.push("moods");
  }

  const check = validateStagedTrack(next, existingSongs);
  next.is_duplicate = check.isDuplicate;
  next.duplicate_of_song_id = check.duplicateOf;
  next.duplicate_reason = check.duplicateReason;
  next.validation_errors = check.errors;
  next.updated_at = new Date().toISOString();

  const isOfficialCh = isOfficialYouTubeChannel(next.official_channel ?? "", `${next.title} ${next.artist}`);
  const reasons: string[] = [];
  let recommendation: "approve" | "needs_review" | "reject" = "approve";
  let confidence = 92;

  if (check.errors.some((e) => /unofficial version|Duration must be/i.test(e))) {
    recommendation = "reject";
    confidence = 95;
    reasons.push("Detected unofficial/short track");
  } else if (check.isDuplicate) {
    recommendation = "needs_review";
    confidence = 88;
    reasons.push(`Duplicate of ${check.duplicateOf} (${check.duplicateReason})`);
  } else if (!isOfficialCh) {
    recommendation = "needs_review";
    confidence = 62;
    reasons.push(`Verify channel "${next.official_channel || "unknown"}" is official`);
  } else if (!next.artwork_verified) {
    recommendation = "needs_review";
    confidence = 68;
    reasons.push("Artwork needs quick visual confirmation");
  } else if (check.errors.length > 0) {
    recommendation = "needs_review";
    confidence = 55;
    reasons.push(...check.errors);
  } else {
    reasons.push(`Official source + verified ${next.language} metadata (${next.moods.join(", ")})`);
  }

  return { cleaned: next, recommendation, confidence, reasons, changedFields };
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as {
    mode?: "fix_one" | "audit_queue" | "command";
    id?: string;
    command?: string;
  };
  const mode = body.mode ?? "fix_one";

  const db = await getDb();
  const [tracks, existingSongs, profiles] = await Promise.all([
    readStagedTracks(),
    db.listSongs({ includeInactive: true }),
    readTrackAudioProfiles() as unknown as Promise<Record<string, Record<string, unknown>>>,
  ]);

  if (mode === "fix_one" && body.id) {
    const idx = tracks.findIndex((t) => t.id === body.id);
    if (idx < 0) return NextResponse.json({ error: "Track not found" }, { status: 404 });
    const res = analyzeTrack(tracks[idx], existingSongs);
    tracks[idx] = res.cleaned;
    await writeStagedTracks(tracks);
    return NextResponse.json({
      ok: true,
      track: res.cleaned,
      recommendation: res.recommendation,
      confidence: res.confidence,
      reasons: res.reasons,
      changedFields: res.changedFields,
      message:
        res.changedFields.length > 0
          ? `AI fixed ${res.changedFields.join(", ")} · Suggests ${res.recommendation.toUpperCase()} (${res.confidence}%)`
          : `AI suggests ${res.recommendation.toUpperCase()} (${res.confidence}%): ${res.reasons[0] ?? "Looks clean"}`,
    });
  }

  if (mode === "audit_queue") {
    let fixedCount = 0;
    let readyToApprove = 0;
    let flaggedReview = 0;
    for (let i = 0; i < tracks.length; i++) {
      if (tracks[i].approval_status === "approved") continue;
      const res = analyzeTrack(tracks[i], existingSongs);
      tracks[i] = res.cleaned;
      if (res.changedFields.length > 0) fixedCount++;
      if (res.recommendation === "approve") readyToApprove++;
      else flaggedReview++;
    }
    await writeStagedTracks(tracks);
    return NextResponse.json({
      ok: true,
      fixedCount,
      readyToApprove,
      flaggedReview,
      message: `AI audited queue: fixed ${fixedCount} track(s) · ${readyToApprove} ready to approve · ${flaggedReview} flagged for review.`,
    });
  }

  // Natural-language AI command bar
  const cmd = (body.command ?? "").trim().toLowerCase();
  if (!cmd) return NextResponse.json({ error: "Enter an AI command" }, { status: 400 });

  // Filter intents
  const langMatch = ["assamese","bengali","hindi","english","punjabi","tamil","telugu","malayalam","kannada","marathi","bhojpuri","odia","gujarati","haryanvi"].find((l) => cmd.includes(l));
  const statusMatch = cmd.includes("pending")
    ? "pending"
    : cmd.includes("needs review") || cmd.includes("review")
      ? "needs_review"
      : cmd.includes("rejected")
        ? "rejected"
        : cmd.includes("approved")
          ? "approved"
          : null;

  if (/^(show|filter|find|only|open|list)\b/.test(cmd) || (!/approve|reject|fix|clean|audit|scan/.test(cmd) && (langMatch || statusMatch))) {
    return NextResponse.json({
      ok: true,
      uiAction: "filter",
      filter: {
        ...(langMatch ? { language: langMatch } : {}),
        ...(statusMatch ? { status: statusMatch } : {}),
      },
      message: `Filtered view${statusMatch ? ` to ${statusMatch.replace("_", " ")}` : ""}${langMatch ? ` · ${langMatch}` : ""}.`,
    });
  }

  // Reject duplicates intent
  if (/reject/.test(cmd) && /dup/.test(cmd)) {
    let rejected = 0;
    for (const t of tracks) {
      if (t.approval_status !== "approved" && t.is_duplicate) {
        t.approval_status = "rejected";
        t.updated_at = new Date().toISOString();
        rejected++;
      }
    }
    await writeStagedTracks(tracks);
    await db.logAdminAudit({
      admin_email: auth.admin.email,
      action: "discover_ai_reject_dups",
      target_type: "discover_queue",
      target_id: `${rejected}_duplicates`,
      details: { command: cmd },
    });
    return NextResponse.json({
      ok: true,
      uiAction: "reload",
      message: `AI rejected ${rejected} duplicate track(s).`,
    });
  }

  // Approve verified / clean intent
  if (/approve/.test(cmd)) {
    let approved = 0;
    let skipped = 0;
    const nowIso = new Date().toISOString();
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (t.approval_status === "approved" || t.approval_status === "rejected") continue;
      if (langMatch && t.language.toLowerCase() !== langMatch) continue;
      const res = analyzeTrack(t, existingSongs);
      tracks[i] = res.cleaned;
      if (res.recommendation === "approve") {
        const cue = buildPromotedSongCue(res.cleaned);
        await db.upsertSong(cue);
        res.cleaned.song_id = cue.song_id;
        res.cleaned.approval_status = "approved";
        res.cleaned.updated_at = nowIso;
        profiles[cue.song_id] = {
          ...(profiles[cue.song_id] ?? {}),
          song_id: cue.song_id,
          official_channel: res.cleaned.official_channel ?? res.cleaned.artist,
          official_verified: true,
          approval_status: "approved",
          artwork_verified: res.cleaned.artwork_verified,
          moods: res.cleaned.moods,
        };
        approved++;
      } else {
        skipped++;
      }
    }
    await Promise.all([
      writeStagedTracks(tracks),
      isSupabaseConfigured()
        ? createSupabaseAdminClient()?.from("app_settings").upsert({ key: "track_audio_profiles", value: profiles })
        : Promise.resolve(),
      db.logAdminAudit({
        admin_email: auth.admin.email,
        action: "discover_ai_approve",
        target_type: "discover_queue",
        target_id: `${approved}_approved`,
        details: { command: cmd, skipped },
      }),
    ]);
    return NextResponse.json({
      ok: true,
      uiAction: "reload",
      message: `AI approved ${approved} verified track(s)${skipped ? ` · held ${skipped} uncertain track(s) for review` : ""}.`,
    });
  }

  // Default: fix/clean/audit all titles, artists & tags
  let fixed = 0;
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i].approval_status === "approved") continue;
    if (langMatch && tracks[i].language.toLowerCase() !== langMatch) continue;
    const res = analyzeTrack(tracks[i], existingSongs);
    tracks[i] = res.cleaned;
    if (res.changedFields.length > 0) fixed++;
  }
  await writeStagedTracks(tracks);
  return NextResponse.json({
    ok: true,
    uiAction: "reload",
    message: `AI cleaned & re-validated ${fixed} track(s) matching "${body.command}".`,
  });
}
