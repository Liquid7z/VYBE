import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-guard";
import { deterministicHeat } from "@/lib/domain/catalog-meta";
import {
  isOfficialYouTubeChannel,
  isUnofficialTrackVersion,
} from "@/lib/domain/track-filter";
import { getDb } from "@/lib/db/repository";
import { searchYouTubeLive, verifyYouTubeVideo } from "@/lib/music/search-provider";
import { readTrackAudioProfiles } from "@/lib/music/trending-sync";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface ExtractedTrack {
  raw_title: string;
  title: string;
  artist?: string;
  timestamp?: string;
}

function extractYouTubeId(url: string): string | null {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.replace("/", "").slice(0, 11);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "music.youtube.com") {
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      const idx = parts.findIndex((p) => p === "embed" || p === "live" || p === "shorts");
      if (idx >= 0 && /^[A-Za-z0-9_-]{11}$/.test(parts[idx + 1] ?? "")) return parts[idx + 1];
    }
  } catch {
    return null;
  }
  return null;
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses timestamped tracklists from YouTube album / compilation / mix descriptions.
 * Supports patterns like:
 *   "Main Nikla Gaddi Leke - 00:00"
 *   "00:00 Main Nikla Gaddi Leke"
 *   "01. Apna Bana Le - Arijit Singh (03:45)"
 */
function parseTracklistFromDescription(desc: string): ExtractedTrack[] {
  const out: ExtractedTrack[] = [];
  const seen = new Set<string>();
  const lines = desc.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length < 4 || line.length > 140) continue;

    let titlePart = "";
    let ts = "";

    // Pattern A: Title - 00:00 or Title 01:02:03
    const endTs = line.match(/^(?:\d{1,2}[\.)]\s*)?(.+?)\s*[-–—|•:(]*\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*\)?$/);
    // Pattern B: 00:00 - Title
    const startTs = line.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—|•:)]*\s*(.+)$/);

    if (endTs && !/^https?:/i.test(endTs[1])) {
      titlePart = endTs[1].replace(/[-–—|•:]+$/, "").trim();
      ts = endTs[2];
    } else if (startTs && !/^https?:/i.test(startTs[2])) {
      ts = startTs[1];
      titlePart = startTs[2].replace(/^[-–—|•:]+/, "").trim();
    } else {
      continue;
    }

    if (!titlePart || titlePart.length < 2) continue;
    if (/^(intro|outro|tracklist|subscribe|follow|stream|download|connect)/i.test(titlePart)) {
      continue;
    }

    // Split "Title - Artist" if present
    let title = titlePart;
    let artist = "";
    if (titlePart.includes(" - ")) {
      const [l, r] = titlePart.split(" - ");
      if (l && r && !/title\s*track/i.test(r)) {
        title = l.trim();
        artist = r.trim();
      } else {
        title = l.replace(/\s*-\s*title\s*track/i, "").trim();
      }
    }
    title = title.replace(/\s*-\s*title\s*track/i, "").trim();

    const key = normTitle(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    out.push({ raw_title: line, title, artist: artist || undefined, timestamp: ts });
    if (out.length >= 40) break;
  }

  return out;
}

async function refineWithAiIfAvailable(
  mixTitle: string,
  description: string,
  extracted: ExtractedTrack[],
  context: string,
): Promise<{
  tracks: ExtractedTrack[];
  summary: string;
  usedLlm: boolean;
}> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if ((!geminiKey && !openaiKey) || (!description && !extracted.length)) {
    return {
      tracks: extracted,
      summary: `Extracted ${extracted.length} individual tracks from "${mixTitle}" for ${context} mode.`,
      usedLlm: false,
    };
  }

  const prompt = `Analyze this YouTube compilation/album video and extract clean single official song names + artists (no albums, no timestamps, no "(OG)" old versions).
Video Title: ${mixTitle}
Target Listening Mode: ${context}
Description excerpt:
${description.slice(0, 2600)}

Respond ONLY in JSON:
{ "summary": "1 short sentence describing the musical vibe", "tracks": [ { "title": "Song Title", "artist": "Main Artist" } ] }`;

  try {
    let raw = "";
    if (geminiKey) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
          }),
        },
      );
      if (res.ok) {
        const d = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        raw = d.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      }
    } else if (openaiKey) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
          temperature: 0.2,
        }),
      });
      if (res.ok) {
        const d = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        raw = d.choices?.[0]?.message?.content ?? "";
      }
    }

    if (raw) {
      const parsed = JSON.parse(raw) as {
        summary?: string;
        tracks?: { title?: string; artist?: string }[];
      };
      if (Array.isArray(parsed.tracks) && parsed.tracks.length > 0) {
        const cleaned = parsed.tracks
          .filter((t) => t.title && !isUnofficialTrackVersion(t.title))
          .map((t) => ({
            raw_title: `${t.title}${t.artist ? ` - ${t.artist}` : ""}`,
            title: t.title!.trim(),
            artist: t.artist?.trim(),
          }))
          .slice(0, 35);
        if (cleaned.length) {
          return {
            tracks: cleaned,
            summary: parsed.summary || `AI extracted ${cleaned.length} official songs for ${context}.`,
            usedLlm: true,
          };
        }
      }
    }
  } catch {
    // Graceful fallback to regex extraction
  }

  return {
    tracks: extracted,
    summary: `Extracted ${extracted.length} individual tracks from "${mixTitle}" for ${context} mode.`,
    usedLlm: false,
  };
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as {
      url?: string;
      context?: "riders" | "room" | "party";
      importTracks?: boolean;
      createPlaylist?: boolean;
      maxTracks?: number;
    };

    const rawUrl = (body.url ?? "").trim();
    const ytId = extractYouTubeId(rawUrl);
    if (!ytId) {
      return NextResponse.json(
        { error: "Please paste a valid YouTube video URL (youtube.com or youtu.be)." },
        { status: 400 },
      );
    }

    const context = body.context === "room" || body.context === "party" ? body.context : "riders";
    const maxTracks = Math.max(3, Math.min(25, Number(body.maxTracks) || 15));

    // 1. Fetch YouTube oEmbed + page description metadata
    const oe = await verifyYouTubeVideo(ytId);
    const html = await fetch(`https://www.youtube.com/watch?v=${ytId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0",
        "Accept-Language": "en-US,en;q=0.9",
      },
      cache: "no-store",
    })
      .then((r) => r.text())
      .catch(() => "");

    const lenM = html.match(/"lengthSeconds":"(\d+)"/);
    const descM = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
    let description = "";
    if (descM?.[1]) {
      try {
        description = JSON.parse(`"${descM[1]}"`) as string;
      } catch {
        description = descM[1].replace(/\\n/g, "\n");
      }
    }
    const videoTitle = oe.title || `YouTube Mix (${ytId})`;
    const channelName = oe.author_name || "YouTube";
    const lengthSec = lenM ? Number(lenM[1]) : 0;

    // 2. Parse timestamps or fallback to single video track
    let extracted = parseTracklistFromDescription(description);
    if (extracted.length === 0 && lengthSec <= 600 && !isUnofficialTrackVersion(videoTitle)) {
      extracted = [{ raw_title: videoTitle, title: videoTitle, artist: channelName.replace(/\s*-\s*Topic$/i, "") }];
    }

    const refined = await refineWithAiIfAvailable(videoTitle, description, extracted, context);

    // If preview only, return immediately!
    if (!body.importTracks) {
      return NextResponse.json({
        ok: true,
        preview: true,
        video: { ytId, title: videoTitle, channel: channelName, lengthSec },
        context,
        usedLlm: refined.usedLlm,
        summary: refined.summary,
        extracted: refined.tracks,
      });
    }

    // 3. Resolve & import verified official SINGLE tracks into Supabase
    const db = await getDb();
    const existingSongs = await db.listSongs({ includeInactive: true });
    const existingByTitle = new Map(existingSongs.map((s) => [normTitle(s.title), s]));
    const profiles = { ...(await readTrackAudioProfiles()) };
    const nowIso = new Date().toISOString();

    const imported: { song_id: string; title: string; artist: string; channel: string; status: "added" | "tagged" }[] = [];
    const skipped: { title: string; reason: string }[] = [];
    const energyDefault = context === "room" ? 4 : context === "party" ? 8 : 5;
    const subtypeDefault = context === "room" ? "chill" : context === "party" ? "dance" : "roadtrip";
    const tagSet = [context, context === "riders" ? "roadtrip" : context, `user-trained-${context}`, "official-verified"];

    for (const track of refined.tracks.slice(0, maxTracks)) {
      const nt = normTitle(track.title);
      if (!nt || isUnofficialTrackVersion(track.title, track.artist)) {
        skipped.push({ title: track.title, reason: "unofficial_or_og" });
        continue;
      }

      const existing = existingByTitle.get(nt);
      if (existing) {
        const mergedTags = [...new Set([...(existing.tags ?? []), ...tagSet])];
        await db.upsertSong({ ...existing, tags: mergedTags, is_active: true });
        imported.push({
          song_id: existing.song_id,
          title: existing.title,
          artist: existing.artist,
          channel: profiles[existing.song_id]?.official_channel || "Verified Catalog",
          status: "tagged",
        });
        continue;
      }

      // Search verified official single-track YouTube upload
      const q = `${track.title} ${track.artist || ""} ${channelName.includes("Zee") ? "Zee Music Company" : "T-Series YRF Sony Music"}`;
      const matches = await searchYouTubeLive(q, 4, { officialOnly: true });
      const best = matches.find(
        (m) =>
          m.youtube_ids?.length &&
          m.duration_sec >= 90 &&
          m.duration_sec <= 480 &&
          !isUnofficialTrackVersion(m.title, m.artist) &&
          isOfficialYouTubeChannel(m.platform_label ?? "", `${m.title} ${track.artist || ""}`),
      );
      if (!best?.youtube_ids[0]) {
        skipped.push({ title: track.title, reason: "no_official_single_found" });
        continue;
      }

      const oeSingle = await verifyYouTubeVideo(best.youtube_ids[0]);
      if (
        !oeSingle.ok ||
        !oeSingle.author_name ||
        isUnofficialTrackVersion(oeSingle.title ?? track.title, oeSingle.author_name) ||
        !isOfficialYouTubeChannel(oeSingle.author_name, `${track.title} ${track.artist || ""}`)
      ) {
        skipped.push({ title: track.title, reason: "failed_oembed_official_check" });
        continue;
      }

      const songId = `${slugify(track.title)}-${best.youtube_ids[0].slice(0, 6)}`.slice(0, 64);
      const saved = await db.upsertSong({
        song_id: songId,
        title: track.title.slice(0, 120),
        artist: (track.artist || best.artist || "Artist").slice(0, 160),
        youtube_ids: [best.youtube_ids[0]],
        artwork_url: oeSingle.thumbnail_url || best.artwork_url || `https://i.ytimg.com/vi/${best.youtube_ids[0]}/hqdefault.jpg`,
        duration_sec: Math.max(90, best.duration_sec || 220),
        entry_sec: 0,
        exit_sec: null,
        play_full: true,
        era: "post2020",
        language: best.language || "hindi",
        subtype: subtypeDefault,
        energy: energyDefault,
        tags: tagSet,
        style: subtypeDefault,
        unsure: false,
        fame: 4,
        heat: deterministicHeat(songId, energyDefault),
        source: "ai-mix-analyzer",
        is_active: true,
      });

      profiles[saved.song_id] = {
        song_id: saved.song_id,
        popularity: 85,
        chart_rank: null,
        trending_source: oeSingle.author_name,
        official_channel: oeSingle.author_name,
        official_verified: true,
        feature_source: "youtube",
        updated_at: nowIso,
      };
      existingByTitle.set(nt, saved);
      imported.push({
        song_id: saved.song_id,
        title: saved.title,
        artist: saved.artist,
        channel: oeSingle.author_name,
        status: "added",
      });
    }

    // Persist updated profiles & record reference link inside Supabase app_settings
    if (isSupabaseConfigured()) {
      const sb = createSupabaseAdminClient();
      if (sb) {
        await sb.from("app_settings").upsert(
          { key: "track_audio_profiles", value: profiles, updated_at: nowIso },
          { onConflict: "key" },
        );
        const modelKey = `${context}_taste_model`;
        const { data: existingModel } = await sb
          .from("app_settings")
          .select("value")
          .eq("key", modelKey)
          .maybeSingle();
        const prev = (existingModel?.value as { references?: string[] } | null) ?? {};
        const refs = [...new Set([...(prev.references ?? []), rawUrl])].slice(-20);
        await sb.from("app_settings").upsert(
          {
            key: modelKey,
            value: { ...prev, references: refs, updated_at: nowIso },
            updated_at: nowIso,
          },
          { onConflict: "key" },
        );
      }
    }

    // Optionally save extracted official tracks as a curated playlist
    let createdPlaylist: { slug: string; title: string } | null = null;
    if (body.createPlaylist && imported.length > 0) {
      const plTitle = videoTitle.replace(/\s*\|\s*full\s+album.*$/i, "").slice(0, 64);
      const plSlug = `${slugify(plTitle)}-${randomBytes(2).toString("hex")}`;
      await db.upsertSmartPlaylist({
        id: `pl_${randomBytes(5).toString("hex")}`,
        slug: plSlug,
        title: plTitle,
        subtitle: `Extracted official single songs · ${context.toUpperCase()}`,
        description: refined.summary,
        mode: "curated",
        accent: "#c4b5fd",
        rules: {},
        pinned_song_ids: imported.map((x) => x.song_id),
        is_featured: false,
        is_new: true,
        created_by: auth.admin.email,
      });
      createdPlaylist = { slug: plSlug, title: plTitle };
    }

    await db
      .logAdminAudit({
        admin_email: auth.admin.email,
        action: "analyze_youtube_mix",
        target_type: "ai_mix",
        target_id: ytId,
        details: { context, imported: imported.length, skipped: skipped.length },
      })
      .catch(() => {});

    return NextResponse.json({
      ok: true,
      preview: false,
      video: { ytId, title: videoTitle, channel: channelName, lengthSec },
      context,
      usedLlm: refined.usedLlm,
      summary: refined.summary,
      imported,
      skipped,
      createdPlaylist,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to analyze YouTube mix" },
      { status: 500 },
    );
  }
}
