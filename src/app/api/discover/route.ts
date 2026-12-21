import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/repository";
import { searchLiveMusic } from "@/lib/music/search-provider";
import type { SongCue } from "@/lib/domain/types";

export const dynamic = "force-dynamic";

const DISCOVER_QUERIES = [
  "trending english pop hits official audio",
  "punjabi chill trap official audio",
  "bollywood roadtrip songs official audio",
  "hard bass edm phonk official audio",
  "hindi lofi chill acoustic official audio",
  "desi hip hop rap official audio",
  "tamil telugu party hits official audio",
  "bollywood 2000s classics official audio",
  "global viral dance music official audio",
  "haryanvi viral rap official audio",
];

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function GET(req: NextRequest) {
  try {
    const excludeParam = req.nextUrl.searchParams.get("exclude") ?? "";
    const countParam = Number(req.nextUrl.searchParams.get("count") ?? "18");
    const limit = Math.max(6, Math.min(40, Number.isFinite(countParam) ? countParam : 18));
    const vibe = req.nextUrl.searchParams.get("vibe")?.trim() ?? "";
    const fresh = req.nextUrl.searchParams.get("fresh") === "1";

    const excludeIds = new Set(
      excludeParam
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    );

    const db = await getDb();
    const allSongs = await db.listSongs({ includeInactive: false });
    const excludedNormTitles = new Set(
      allSongs.filter((s) => excludeIds.has(s.song_id)).map((s) => normTitle(s.title)),
    );
    const excludedYtIds = new Set(
      allSongs
        .filter((s) => excludeIds.has(s.song_id))
        .flatMap((s) => s.youtube_ids ?? []),
    );

    // Pick fresh unplayed tracks from catalog with diverse language/mood spread
    const eligible = allSongs.filter((s) => {
      if (!s.youtube_ids?.length) return false;
      if (excludeIds.has(s.song_id)) return false;
      if (excludedNormTitles.has(normTitle(s.title))) return false;
      if (s.youtube_ids.some((id) => excludedYtIds.has(id))) return false;
      return true;
    });

    const poolByLang = new Map<string, SongCue[]>();
    for (const s of shuffle(eligible)) {
      const list = poolByLang.get(s.language) ?? [];
      list.push(s);
      poolByLang.set(s.language, list);
    }

    // Round-robin pick across languages so every Discover batch feels genuinely varied
    const picked: SongCue[] = [];
    const seenYt = new Set<string>(excludedYtIds);
    const seenTitles = new Set<string>(excludedNormTitles);
    const langs = shuffle([...poolByLang.keys()]);

    while (picked.length < limit) {
      let addedAny = false;
      for (const lang of langs) {
        if (picked.length >= limit) break;
        const bucket = poolByLang.get(lang);
        while (bucket?.length) {
          const cand = bucket.pop()!;
          const nt = normTitle(cand.title);
          if (seenTitles.has(nt) || cand.youtube_ids.some((id) => seenYt.has(id))) continue;
          picked.push({ ...cand, dj_note: `Discover · ${cand.language}` });
          seenTitles.add(nt);
          cand.youtube_ids.forEach((id) => seenYt.add(id));
          addedAny = true;
          break;
        }
      }
      if (!addedAny) break;
    }

    // When fresh=1 (user opened Discover or came back online) OR catalog is running low,
    // blend in live songs from YouTube/streaming so Discover always updates with new music.
    if (fresh || picked.length < limit) {
      const q =
        vibe ||
        DISCOVER_QUERIES[Math.floor(Math.random() * DISCOVER_QUERIES.length)];
      const live = await searchLiveMusic(q, fresh ? 8 : 14);
      const liveFresh: SongCue[] = [];
      for (const item of shuffle(live)) {
        if (!item.youtube_ids?.length) continue;
        const nt = normTitle(item.title);
        if (
          excludeIds.has(item.song_id) ||
          seenTitles.has(nt) ||
          item.youtube_ids.some((id) => seenYt.has(id))
        ) {
          continue;
        }
        liveFresh.push({
          ...item,
          dj_note: `Discover Live · ${item.platform_label || "YouTube"}`,
        });
        seenTitles.add(nt);
        item.youtube_ids.forEach((id) => seenYt.add(id));
        if (fresh && liveFresh.length >= 4) break;
        if (picked.length + liveFresh.length >= limit) break;
      }
      if (fresh && liveFresh.length) {
        picked.splice(0, 0, ...liveFresh);
        if (picked.length > limit) picked.length = limit;
      } else {
        picked.push(...liveFresh);
      }
    }

    return NextResponse.json(
      {
        cues: picked,
        remaining_catalog: Math.max(0, eligible.length - picked.length),
        unlimited: true,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load discover stream" },
      { status: 500 },
    );
  }
}

