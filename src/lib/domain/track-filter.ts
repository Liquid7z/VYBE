/**
 * Shared guard to keep playback strictly limited to raw, single, official songs
 * from verified official YouTube channels / labels / Topic channels or Spotify.
 */

const UNOFFICIAL_VERSION_RE =
  /\b(slowed|slow\s*[\+&n]\s*reverb|slow\s+version|reverb(?:ed)?|reverd|sped\s*up|speed\s*up|spedup|speedup|spped\s*up|nightcore|daycore|8\s*d(?:\s+audio)?|16\s*d(?:\s+audio)?|3\s*d\s+audio|bass\s*boost(?:ed)?|super\s+slowed|ultra\s+slowed|lo[\s-]?fi\s*(?:flip|version|remix|mix|edit|reverb|slowed|beat)?|chipmunk|pitched(?:\s+up|\s+down)?|mashups?|megamix|non[\s-]?stop\s+mix|jukebox|karaoke|instrumental|ringtone|whatsapp\s*status|\bstatus\b|shorts?|#shorts|teaser|promo|snippet|preview|trimmed|15\s*sec|30\s*sec|reel(?:s)?|1\s*hour|loop(?:ed)?|extended\s+loop|tiktok(?:\s+version|\s+remix|\s+edit)?|fan[\s-]?made|fan\s+edit|audio\s+edit|edit\s+audio|bootleg|dj\s+remix|trap\s+mix|hip[\s-]?hop\s+mix|remix\s+by|edit\s+by|cover\s+by|acoustic\s+cover|piano\s+cover|guitar\s+cover|violin\s+cover|flute\s+cover|unplugged\s+cover|female\s+version|male\s+version|sad\s+version|reprise\s+cover|spped|reaction|amv|recreation|live\s+at\s+oscars|academy\s+awards|live\s+in\s+dubai)\b/i;

const UNOFFICIAL_CHANNEL_RE =
  /\b(slowed|reverb(?:ed)?|sped\s*up|speed\s*up|spedup|speedup|nightcore|daycore|8\s*d\s+audio|16\s*d\s+audio|bass\s*boost(?:ed)?|lo[\s-]?fi\s*(?:girl|beats|world|vibes|station|hub|channel|mix)|status\s*(?:video|hub|king|zone)?|whatsapp\s*status|ringtone|karaoke|instrumental|covers?\s+only|fan\s*page|fan\s*club|edits?\b|lyrical\s+translation|music\.lyrics|lyrics?\s*(?:hub|world|station|zone|status|nation|factory|edits|lover|vibes|cloud|ocean|corner|magic|beats|box|tv|gallery|adda|x|yt)|zaini\s+lyrics|7clouds|dan\s+music|latin\s+city|sunset\s+sounds|hypemusic|top\s+music\s+archive|christmas\s+music|entertainment\s+world|thegoodvibe|ds\s+vibe|rock\s+edits|royal\s+jaat|sr\s+songs|dvrg?esh|farooq|mint\s+music|tune\s+discovery|audio\s+gravity|superhit\s+music|viral\s+junction|ticfreefire|mindylk|bshal|express\s+channel|swati\s+channel|gana\s+darbaar|fusion\s+clouds|livefor\s*songs|luckymusics|hiphop\s+india|seventyskye|sankalp|ta\s+editor|zeronc|export\s+royal|mtube|badmashi\s+beats|black\s+samrat|tuffan\s+music|playlist|compilation|jukebox|megamix|mashup|reaction|unofficial|reupload|indie\s+india|d-muze|audiotree|suryan\s+fm|the\s+euphoria|mahra\s+tora|somnath\s+morge|axomiya\s+melody|znmdsong|nima\s+pirzadeh|yadel\s+biniam|jasju\s+s|abhishek\s+tiwari|anujpi|sunny\s+joshi|hassan\s+khan|saurabh\s+jain|kali\s+choudhary|vikram\s+shakya|hariom\s+patel|jhoom\s+rajasthan|saraswati\s+kumari|mewada\s+sahab|shahzaib\s+records|down\s+to\s+music|rhythm\s+axom|the\s+assamese\s+creation|sanjeeb\s+akash)\b/i;

const BRACKET_COVER_RE =
  /[\(\[](?:[^\]\)]*\b(?:cover|karaoke|instrumental|slowed|reverb|sped\s*up|speed\s*up|8d|16d|nightcore|bass\s*boost|edit|flip|bootleg|tiktok|status|ringtone|shorts?|mashups?|megamix|trap\s+mix|remix)\b[^\]\)]*)[\)\]]/i;

const OFFICIAL_LABELS_RE =
  /(\s-\sTopic$|VEVO$|T-Series|Sony\s*Music|SonyMusic|Zee\s*Music|\bYRF\b|Yash\s*Raj\s*Films|Tips\s*Official|Tips\s*Music|Saregama|Eros\s*Now|Universal\s*Music|Warner\s*Music|Speed\s*Records|Desi\s*Melodies|White\s*Hill\s*Music|Geet\s*MP3|Humble\s*Music|Jass\s*Records|Aditya\s*Music|Lahari\s*Music|Think\s*Music|Sun\s*TV|Times\s*Music|Shemaroo|Ishtar\s*Music|SagaHits|Saga\s*Music|VYRL|Coke\s*Studio|MTV\s*India|Def\s*Jam|Mass\s*Appeal|Kalamkaar|Gully\s*Gang|Atlantic\s*Records|Republic\s*Records|Columbia\s*Records|RCA\s*Records|Interscope|Island\s*Records|Epic\s*Records|Capitol\s*Records|Parlophone|Polydor|Spinnin'|Ultra\s*Music|Monstercat|Armada\s*Music|STMPD\s*RCRDS|Dharma\s*Productions|Red\s*Chillies|Excel\s*Entertainment|Junglee\s*Music|Pen\s*Multiplex|SVF\s*Music|HYBE|JYP|SMTOWN|Venus|B4U|DRJ\s*Records|RDC\s*Assamese\s*Official|Project\s*Baartalaap|Brown\s*Town\s*Music|Everest\s*Marathi|Worldwide\s*Records|Wave\s*Music|Mor\s*Haryanvi|Sonotek|Nav\s*Haryanvi|Scorpio\s*Music|FarArmy\s*Productions|All\s*Good\s*Music|Geeta\s*Music\s*Worldwide|NK\s*Production|U&I|Navrattan|JioSaavn)/i;

const HINDI_MAJOR_LABELS_RE =
  /(T-Series|\bYRF\b|Yash\s*Raj|Sony\s*Music\s*India|Zee\s*Music|Tips\s*Official|Tips\s*Music|Saregama\s*Music|Eros\s*Now|Times\s*Music|VYRL\s*Originals|Junglee\s*Music|Ishtar\s*Music|Shemaroo|Dharma\s*Productions|Red\s*Chillies|Excel\s*Entertainment|Kalamkaar|Gully\s*Gang|Def\s*Jam\s*India|Mass\s*Appeal\s*India|Universal\s*Music\s*India|Coke\s*Studio)/i;

function normForMatch(input: string): string {
  return (input ?? "")
    .toLowerCase()
    .replace(/[\$]/g, "s")
    .replace(/[^a-z0-9\s]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isOfficialLabelChannel(channelName: string): boolean {
  const ch = (channelName ?? "").trim();
  if (!ch) return false;
  if (UNOFFICIAL_CHANNEL_RE.test(ch)) return false;
  return OFFICIAL_LABELS_RE.test(ch);
}

export function isHindiMajorLabel(channelName: string): boolean {
  return HINDI_MAJOR_LABELS_RE.test((channelName ?? "").trim());
}

/**
 * Checks if a YouTube channel is either a known official label / `- Topic` / `VEVO`
 * channel OR the track artist's own verified channel (exact / strong normalized match).
 */
export function isOfficialYouTubeChannel(
  channelName: string,
  artistHint?: string,
): boolean {
  const ch = (channelName ?? "").trim();
  if (!ch) return false;
  if (UNOFFICIAL_CHANNEL_RE.test(ch)) return false;
  if (OFFICIAL_LABELS_RE.test(ch)) return true;

  if (artistHint) {
    const chNorm = normForMatch(ch.replace(/\s*official$/i, ""));
    if (chNorm.length < 3) return false;
    const artists = artistHint
      .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)
      .map((a) => normForMatch(a))
      .filter((a) => a.length >= 3);
    for (const art of artists) {
      if (chNorm === art) return true;
      if (chNorm.length >= 5 && art.length >= 5 && (chNorm === `${art}music` || chNorm === `${art} official`)) {
        return true;
      }
    }
  }
  return false;
}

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
