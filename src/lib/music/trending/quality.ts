/**
 * VYBE Autonomous Trending Engine — Duration, Version & Canonical Matching Rules
 * Pure, testable helpers with zero Next.js or database dependencies.
 */

import type { TrackVersionClass } from "./types";

export const STRICT_MIN_DURATION_SEC = 60;
export const STRICT_MAX_DURATION_SEC = 360; // 6 minutes max

export function isDurationEligible(
  durationSec: number | null | undefined,
  opts?: { minSec?: number; maxSec?: number; allowShortOverride?: boolean },
): { ok: boolean; reason: "ok" | "missing" | "too_short" | "too_long" } {
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: false, reason: "missing" };
  }
  const minSec = opts?.minSec ?? STRICT_MIN_DURATION_SEC;
  const maxSec = opts?.maxSec ?? STRICT_MAX_DURATION_SEC;
  if (!opts?.allowShortOverride && durationSec < minSec) {
    return { ok: false, reason: "too_short" };
  }
  if (durationSec > maxSec) {
    return { ok: false, reason: "too_long" };
  }
  return { ok: true, reason: "ok" };
}

/**
 * Distinguishes original tracks from remix, live, acoustic, sped-up, slowed,
 * mashup, or unofficial uploads. NEVER treats a remix/slowed/sped-up as original.
 */
export function classifyTrackVersion(title: string, artist = ""): TrackVersionClass {
  const hay = `${title || ""} ${artist || ""}`.toLowerCase();
  if (/\b(slowed|reverb|reverbed|0\.8x)\b/.test(hay)) return "slowed";
  if (/\b(sped[\s-]?up|speed[\s-]?up|nightcore|1\.25x|chipmunk)\b/.test(hay)) return "sped_up";
  if (/\b(mashup|megamix|non[\s-]?stop|jukebox|medley|full\s+album|playlist|compilation|1\s+hour|2\s+hour|old\s+is\s+gold|golden\s+hit\s+songs|evergreen\s+songs)\b/.test(hay)) {
    return "mashup";
  }
  if (/\b(8d\s+audio|bass[\s-]?boosted|lofi\s+flip|lo-fi\s+flip|karaoke|cover|reaction|ringtone|whatsapp\s+status|shorts?|dj\s+mix|type\s+beat|instrumental\s+cover)\b/.test(hay)) {
    return "unofficial";
  }
  if (/\b(remix|rework|vip\s+mix|club\s+mix|bootleg|edit\))\b/.test(hay)) return "remix";
  if (/\b(live\s+at|live\s+from|live\s+performance|live\s+version|\(live\)|\[live\])\b/.test(hay)) return "live";
  if (/\b(acoustic|unplugged|stripped)\b/.test(hay)) return "acoustic";
  return "original";
}

export function stripReleaseBoilerplate(raw: string): string {
  let s = (raw || "").trim();
  s = s.replace(/\([^)]*(official|video|audio|lyrical|lyrics|full|4k|8k|hd|from\s+|ft\.|feat\.|music\s+video|visualizer|teaser)[^)]*\)/gi, " ");
  s = s.replace(/\[[^\]]*(official|video|audio|lyrical|lyrics|full|4k|8k|hd|from\s+|music\s+video|visualizer|teaser)[^\]]*\]/gi, " ");
  if (s.includes("|")) {
    const parts = s.split("|").map((p) => p.trim()).filter(Boolean);
    const junkRe = /^(official(\s+music)?\s+video|official\s+audio|lyrical(\s+video)?|lyrics|full\s+(video|audio|song)|4k(\s+video)?|8k(\s+video)?|hd(\s+video)?|video\s+song|song|teaser|promo|visualizer|audio|video|#?video)$/i;
    const meaningful = parts.filter((p) => !junkRe.test(p) && p.replace(/[^a-zA-Z0-9\u0900-\u0DFF]/g, "").length >= 2);
    if (meaningful.length > 0) {
      s = meaningful[0];
    }
  }
  s = s
    .replace(/\b(official music video|official video|official audio|lyrical video|full video|full audio|full song|video song|music video|lyric video|8k video|4k video|hd video|visualizer|lyrical|lyrics)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

export function normalizeText(raw: string): string {
  return stripReleaseBoilerplate(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\s\u0900-\u09FF]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitPrimaryArtist(rawArtist: string): string {
  const first = (rawArtist || "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\band\b/i)[0]
    ?.trim() ?? "";
  return first
    .toLowerCase()
    .replace(/^the\s+/i, "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/vevo$/i, "")
    .replace(/[^a-z0-9\s\u0900-\u09FF]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts clean title/artist from YouTube-style `"Artist - Title"` strings
 * without relying solely on channel name.
 */
export function parseArtistAndTitle(rawTitle: string, channelFallback = ""): {
  title: string;
  artist: string;
} {
  const cleaned = stripReleaseBoilerplate(rawTitle);
  const dashSplit = cleaned.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    const left = dashSplit[0].trim();
    const right = dashSplit.slice(1).join(" - ").trim();
    // Avoid treating movie codes like "O.M" as artist names
    const isLikelyCode = /^[A-Z]\.[A-Z]\.?$/.test(left);
    if (!isLikelyCode && left.length >= 2 && right.length >= 2 && left.length <= 42) {
      return { artist: left, title: right };
    }
  }
  return {
    title: cleaned || rawTitle.trim(),
    artist: channelFallback
      .replace(/\s*-\s*Topic$/i, "")
      .replace(/VEVO$/i, "")
      .replace(/\bOfficial\b/gi, "")
      .trim() || "Unknown Artist",
  };
}

export function canonicalTrackKey(title: string, artist: string, version?: TrackVersionClass): string {
  const nt = normalizeText(title);
  const na = splitPrimaryArtist(artist);
  const ver = version ?? classifyTrackVersion(title, artist);
  return `${nt}::${na}::${ver}`;
}

export function tokenJaccard(a: string, b: string): number {
  const ta = new Set(normalizeText(a).split(" ").filter((t) => t.length >= 2));
  const tb = new Set(normalizeText(b).split(" ").filter((t) => t.length >= 2));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

/**
 * Scores identity match confidence (0..1) between two track records using title,
 * primary artist, version class, duration delta, and ISRC equality.
 */
export function computeMatchConfidence(
  a: { title: string; artist: string; duration_sec?: number | null; isrc?: string | null },
  b: { title: string; artist: string; duration_sec?: number | null; isrc?: string | null },
): number {
  if (a.isrc && b.isrc && a.isrc.toUpperCase() === b.isrc.toUpperCase()) {
    return 0.99;
  }
  const va = classifyTrackVersion(a.title, a.artist);
  const vb = classifyTrackVersion(b.title, b.artist);
  // Strict: never match a remix/live/sped-up/slowed as an original
  if (va !== vb && (va === "original" || vb === "original")) {
    return 0.15;
  }

  const ntA = normalizeText(a.title);
  const ntB = normalizeText(b.title);
  let titleScore = 0;
  if (ntA && ntB && ntA === ntB) titleScore = 1.0;
  else if (ntA && ntB && (ntA.includes(ntB) || ntB.includes(ntA)) && Math.min(ntA.length, ntB.length) >= 4) {
    titleScore = 0.85;
  } else {
    titleScore = tokenJaccard(a.title, b.title);
  }

  const paA = splitPrimaryArtist(a.artist);
  const paB = splitPrimaryArtist(b.artist);
  let artistScore = 0;
  if (paA && paB && (paA === paB || paA.includes(paB) || paB.includes(paA))) {
    artistScore = 1.0;
  } else {
    artistScore = tokenJaccard(a.artist, b.artist);
  }

  let durBonus = 0;
  if (a.duration_sec && b.duration_sec) {
    const diff = Math.abs(a.duration_sec - b.duration_sec);
    if (diff <= 5) durBonus = 0.1;
    else if (diff <= 15) durBonus = 0.05;
    else if (diff >= 45) durBonus = -0.25;
  }

  return Math.max(0, Math.min(0.98, titleScore * 0.62 + artistScore * 0.34 + durBonus));
}

export function inferLanguageFromTrack(input: {
  title: string;
  artist: string;
  channel?: string | null;
  genreHint?: string | null;
  languageHint?: string | null;
}): string {
  const hint = (input.languageHint || "").toLowerCase().trim();
  const hay = `${input.title} ${input.artist} ${input.channel || ""} ${input.genreHint || ""}`.toLowerCase();

  // Script-aware checks first (most reliable for Indian regional tracks)
  if (/[\u0980-\u09FF]/.test(hay)) {
    if (/\b(assam|axomiya|asomiya|zubeen|papon|bihu|shankuraj|neel akash|deeplina|prabin)\b/.test(hay)) return "assamese";
    if (/\b(bengali|bangla|kolkata|svf|anupam|arjit|shreya|fossils|rabindra)\b/.test(hay)) return "bengali";
    return hint || "bengali";
  }
  if (/[\u0C00-\u0C7F]/.test(hay) || /\b(telugu|tollywood|aditya music|thaman|devi sri prasad|saregama telugu|t-series telugu)\b/.test(hay)) {
    return "telugu";
  }
  if (/[\u0B80-\u0BFF]/.test(hay) || /\b(tamil|kollywood|anirudh|think music|sony music south|divo music)\b/.test(hay)) {
    return "tamil";
  }
  if (/[\u0A00-\u0A7F]/.test(hay) || /\b(punjabi|ap dhillon|karan aujla|diljit|sidhu|shubh|speed records|white hill|jass manak|apna punjab|mxrci|cheema y|gur sidhu)\b/.test(hay)) {
    return "punjabi";
  }
  if (/\b(assamese|axomiya|asomiya|zubeen garg|papon|shankuraj|neel akash|deeplina deka|bihu|n\.k\. production)\b/.test(hay)) {
    return "assamese";
  }
  if (/\b(bengali|bangla|svf|anupam roy|fossils|mon majhi)\b/.test(hay)) {
    return "bengali";
  }
  if (/\b(bhojpuri|pawan singh|khesari|araddhya music|t-series hamaar)\b/.test(hay)) {
    return "bhojpuri";
  }
  if (/\b(haryanvi|dhanda nyoliwala|renuka panwar|sapna choudhary|masoom sharma|vikram sarkar)\b/.test(hay)) {
    return "haryanvi";
  }
  if (/\b(marathi|ajay-atul|zingaat)\b/.test(hay)) return "marathi";
  if (/\b(malayalam|mollywood|sushin shyam)\b/.test(hay)) return "malayalam";
  if (/\b(kannada|kantara|kgf)\b/.test(hay)) return "kannada";
  if (/\b(gujarati|garba|dandiya)\b/.test(hay)) return "gujarati";
  if (/[\u0900-\u097F]/.test(hay) || /\b(bollywood|hindi|coke studio bharat|t-series|yrf|zee music|sony music india|saregama|tips|arijit|pritam|shreya|sachin-jigar|shashwat|vishal-shekhar|anuv jain|aditya rikhari|darshan raval|armaan malik|badshah|honey singh|kr\$na|raftaar|seedhe maut|divine|emiway)\b/.test(hay)) {
    return "hindi";
  }
  if (hint && hint !== "unknown") return hint;
  return "english";
}

export function deriveAccurateMoodTags(input: {
  title: string;
  artist: string;
  genreHint?: string | null;
  energy: number;
  bpm?: number | null;
}): string[] {
  const txt = `${input.title} ${input.artist} ${input.genreHint || ""}`.toLowerCase();
  const moods = new Set<string>();

  if (/\b(pop|indian pop|bollywood|dance pop|synthpop)\b/.test(txt)) moods.add("pop");
  if (/\b(hip[\s-]?hop|rap|trap|drill|krsna|kr\$na|raftaar|divine|seedhe maut|emiway|travis scott|kodak black|youngboy|rod wave|karan aujla|shubh|dhanda|sidhu)\b/.test(txt)) {
    moods.add("hiphop");
    if (/\b(gangsta|drill|trap|sidhu|dhanda|shubh|kodak|youngboy)\b/.test(txt)) moods.add("gangsta");
  }
  if (/\b(sad|dard|bewafa|judai|heartbreak|tanha|alone|alvida|tears|broken|cry)\b/.test(txt)) {
    moods.add("sad");
  }
  if (/\b(love|pyar|pyaar|ishq|mohabbat|dil|jaan|saath|tum|tere|sanam|romantic|heart|kiss|lover|mil jaaye|gehra hua)\b/.test(txt) && !moods.has("hiphop")) {
    moods.add("love");
    moods.add("romantic");
  }
  if (/\b(dance|nach|naach|bhangra|club|edm|house|techno|party|dj|banger|fa fa fa|luxury|ashke)\b/.test(txt) && !moods.has("sad")) {
    moods.add("dance");
    if (input.energy >= 7) moods.add("party");
  }
  if ((input.energy <= 5 || /\b(chill|acoustic|unplugged|lofi|soft|calm|sunset)\b/.test(txt)) && !moods.has("party")) {
    moods.add("chill");
  }
  if (input.energy <= 6 && !moods.has("sad") && !moods.has("party")) {
    moods.add("late-night");
  }
  if (!moods.has("sad") && !moods.has("hiphop") && input.energy >= 5 && input.energy <= 8) {
    moods.add("feel-good");
  }
  if (moods.size === 0) {
    moods.add(input.energy >= 8 ? "party" : input.energy <= 4 ? "chill" : "feel-good");
  }
  return [...moods];
}

export function slugifySongId(title: string, artist: string, suffix = ""): string {
  const base = `${title} ${splitPrimaryArtist(artist)}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const sfx = suffix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 6);
  return sfx ? `${base || "track"}-${sfx}` : base || "track";
}
