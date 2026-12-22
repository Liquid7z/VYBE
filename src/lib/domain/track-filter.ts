/**
 * Shared guard to keep playback focused on raw official tracks.
 * Filters out slowed/reverb, sped-up, nightcore, 8D, bass-boosted, lofi flips,
 * mashups, karaoke, instrumental, covers, ringtones, shorts, status clips, etc.
 */

const UNOFFICIAL_VERSION_RE =
  /\b(slowed|slow\s*[\+&n]\s*reverb|slow\s+version|reverb(?:ed)?|reverd|sped\s*up|speed\s*up|spedup|speedup|spped\s*up|nightcore|daycore|8\s*d(?:\s+audio)?|16\s*d(?:\s+audio)?|3\s*d\s+audio|bass\s*boost(?:ed)?|super\s+slowed|ultra\s+slowed|lo[\s-]?fi\s*(?:flip|version|remix|mix|edit|reverb|slowed|beat)?|chipmunk|pitched(?:\s+up|\s+down)?|mashups?|megamix|non[\s-]?stop\s+mix|jukebox|karaoke|instrumental|ringtone|whatsapp\s*status|\bstatus\b|shorts?|#shorts|teaser|promo|snippet|preview|trimmed|15\s*sec|30\s*sec|reel(?:s)?|1\s*hour|loop(?:ed)?|extended\s+loop|tiktok(?:\s+version|\s+remix|\s+edit)?|fan[\s-]?made|fan\s+edit|audio\s+edit|edit\s+audio|bootleg|dj\s+remix|remix\s+by|edit\s+by|cover\s+by|acoustic\s+cover|piano\s+cover|guitar\s+cover|violin\s+cover|flute\s+cover|unplugged\s+cover|female\s+version|male\s+version|sad\s+version|reprise\s+cover|spped)\b/i;

const UNOFFICIAL_CHANNEL_RE =
  /\b(slowed|reverb(?:ed)?|sped\s*up|speed\s*up|spedup|speedup|nightcore|daycore|8\s*d\s+audio|bass\s*boost(?:ed)?|lo[\s-]?fi\s+girl|status\s+video|whatsapp\s+status|ringtone|lyrics?\s+status)\b/i;

const BRACKET_COVER_RE =
  /[\(\[](?:[^\]\)]*\b(?:cover|karaoke|instrumental|slowed|reverb|sped\s*up|speed\s*up|8d|nightcore|bass\s*boost|edit|flip|bootleg|tiktok|status|ringtone|shorts?)\b[^\]\)]*)[\)\]]/i;

export function isUnofficialTrackVersion(title: string, artist?: string): boolean {
  const t = (title ?? "").trim();
  if (!t) return true;
  if (UNOFFICIAL_VERSION_RE.test(t)) return true;
  if (BRACKET_COVER_RE.test(t)) return true;
  const a = (artist ?? "").trim();
  if (a && UNOFFICIAL_CHANNEL_RE.test(a)) return true;
  return false;
}

export function isOfficialPlayableTrack(
  song: {
    title: string;
    artist?: string;
    duration_sec?: number;
    youtube_ids?: string[];
  },
  minDurationSec = 0,
): boolean {
  if (!song.youtube_ids?.length) return false;
  if (minDurationSec > 0 && (Number(song.duration_sec) || 0) < minDurationSec) {
    return false;
  }
  if (isUnofficialTrackVersion(song.title, song.artist)) return false;
  return true;
}
