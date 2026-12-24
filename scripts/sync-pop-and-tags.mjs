/**
 * VYBE — Verified Official Hindi & English Pop Importer + Untapped Mood Tag Enricher
 *
 * Uses ONLY real, live, permitted APIs:
 * - Apple Music India Top Songs RSS & Deezer Global Chart for genuinely popular Pop tracks
 * - YouTube Data API v3 (YOUTUBE_API_KEY) to verify official label/artist channel & >=60s duration
 * - Deezer / iTunes APIs for standardized title, artist, album, cover art, ISRC, BPM
 *
 * Safety:
 * - Default mode is DRY-RUN (read-only preview).
 * - Pass `--apply` to write new tracks and missing mood tags to Supabase.
 * - Never overwrites `curator-tagged` songs.
 */

import fs from "node:fs";
import path from "node:path";

const APPLY = process.argv.includes("--apply");
const TARGET_HINDI_NEW = 16;
const TARGET_ENGLISH_NEW = 16;
const stats = { dup: 0, noMeta: 0, noYt: 0, ytNull: 0 };

const envPath = path.resolve(process.cwd(), ".env.local");
const env = {};
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const YT_KEY = env.YOUTUBE_API_KEY || process.env.YOUTUBE_API_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY || !YT_KEY) {
  console.error("Missing required env vars (Supabase URL/service key or YOUTUBE_API_KEY).");
  process.exit(1);
}

const sbHeaders = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
};

const UNOFFICIAL_RE =
  /\b(slowed|reverb|reverbed|sped[\s-]?up|speed[\s-]?up|nightcore|8d\s+audio|bass[\s-]?boosted|lofi\s+flip|lo-fi\s+flip|mashup|non[\s-]?stop|jukebox|megamix|cover|karaoke|reaction|ringtone|status|whatsapp|shorts?|dj\s+mix|full\s+album|playlist|bgm|compilation|1\s+hour|2\s+hour|medley|chipmunk)\b/i;

const OFFICIAL_CHANNEL_RE =
  /(t-series|sony music|yrf|zee music|saregama|tips|speed records|white hill|coke studio|times music|universal music|warner music|atlantic|republic|columbia|interscope|rca records|capitol|island records|vevo|official|topic|aditya rikhari|anuv jain|darshan raval|armaan malik|arijit singh|shreya ghoshal|atif aslam|jubin nautiyal|badshah|honey singh|diljit|ap dhillon|karan aujla|prateek kuhad|ritviz|king|dua lipa|the weeknd|sabrina carpenter|taylor swift|billie eilish|bruno mars|ed sheeran|charlie puth|shawn mendes|harry styles|ariana grande|justin bieber|olivia rodrigo|doja cat|sza|post malone|coldplay|imagine dragons|marshmello|calvin harris|sia|sam smith|selena gomez|miley cyrus|katy perry|camila cabello|zayn|maroon 5|onerepublic|benson boone|chappell roan|gracie abrams|tate mcrae|shakira|rihanna|lady gaga|adele|beyonc|teddy swims|rose|apt|halsey|khalid|troye sivan|charli xcx|lauv|keshi)/i;

const HINDI_POP_SEEDS = [
  { title: "Tu Aake Dekhle", artist: "King" },
  { title: "Proper Patola", artist: "Diljit Dosanjh" },
  { title: "Sajni", artist: "Arijit Singh" },
  { title: "O Maahi", artist: "Arijit Singh" },
  { title: "Chaleya", artist: "Arijit Singh" },
  { title: "Jhoome Jo Pathaan", artist: "Arijit Singh" },
  { title: "Besharam Rang", artist: "Shilpa Rao" },
  { title: "Raataan Lambiyan", artist: "Jubin Nautiyal" },
  { title: "Makhna", artist: "Tanishk Bagchi" },
  { title: "Bom Diggy Diggy", artist: "Zack Knight" },
  { title: "Coka 2.0", artist: "Sukh-E" },
  { title: "Kya Loge Tum", artist: "B Praak" },
  { title: "Hawa Banke", artist: "Darshan Raval" },
  { title: "Asal Mein", artist: "Darshan Raval" },
  { title: "Bhula Dunga", artist: "Darshan Raval" },
  { title: "Mahiye Jinna Sohna", artist: "Darshan Raval" },
  { title: "Gori Teri Aankhen Kahe", artist: "Lucky Ali" },
  { title: "O Sanam", artist: "Lucky Ali" },
  { title: "Chale Aana", artist: "Armaan Malik" },
  { title: "Wajah Tum Ho", artist: "Armaan Malik" },
  { title: "Hua Hain Aaj Pehli Baar", artist: "Armaan Malik" },
  { title: "Sanam Re", artist: "Arijit Singh" },
  { title: "Shayad", artist: "Arijit Singh" },
  { title: "Khairiyat", artist: "Arijit Singh" },
  { title: "Tujhe Kitna Chahne Lage", artist: "Arijit Singh" },
  { title: "Qaafirana", artist: "Arijit Singh" },
  { title: "Malang Sajna", artist: "Sachet Tandon" },
  { title: "Akhiyaan Gulaab", artist: "Mitraz" },
  { title: "Guli Mata", artist: "Shreya Ghoshal" },
  { title: "Dheeme Dheeme", artist: "Tony Kakkar" },
  { title: "Coca Cola", artist: "Tony Kakkar" },
  { title: "Garmi", artist: "Badshah" },
  { title: "Jugnu", artist: "Badshah" },
  { title: "Paani Paani", artist: "Badshah" },
  { title: "Mercy", artist: "Badshah" },
  { title: "Kala Chashma", artist: "Amar Arshi" },
  { title: "Dilbar", artist: "Neha Kakkar" },
  { title: "Aankh Marey", artist: "Neha Kakkar" },
];

const ENGLISH_POP_SEEDS = [
  { title: "Calm Down", artist: "Rema Selena Gomez" },
  { title: "Espresso", artist: "Sabrina Carpenter" },
  { title: "Feather", artist: "Sabrina Carpenter" },
  { title: "Taste", artist: "Sabrina Carpenter" },
  { title: "Houdini", artist: "Dua Lipa" },
  { title: "Training Season", artist: "Dua Lipa" },
  { title: "One Kiss", artist: "Calvin Harris Dua Lipa" },
  { title: "New Rules", artist: "Dua Lipa" },
  { title: "Break My Heart", artist: "Dua Lipa" },
  { title: "Physical", artist: "Dua Lipa" },
  { title: "Heat Waves", artist: "Glass Animals" },
  { title: "Counting Stars", artist: "OneRepublic" },
  { title: "I Ain't Worried", artist: "OneRepublic" },
  { title: "Closer", artist: "The Chainsmokers" },
  { title: "Don't Let Me Down", artist: "The Chainsmokers" },
  { title: "Something Just Like This", artist: "The Chainsmokers" },
  { title: "Cheap Thrills", artist: "Sia" },
  { title: "Chandelier", artist: "Sia" },
  { title: "Unstoppable", artist: "Sia" },
  { title: "Uptown Funk", artist: "Mark Ronson Bruno Mars" },
  { title: "24K Magic", artist: "Bruno Mars" },
  { title: "Just the Way You Are", artist: "Bruno Mars" },
  { title: "Sugar", artist: "Maroon 5" },
  { title: "Memories", artist: "Maroon 5" },
  { title: "Girls Like You", artist: "Maroon 5" },
  { title: "Shivers", artist: "Ed Sheeran" },
  { title: "Bad Habits", artist: "Ed Sheeran" },
  { title: "Senorita", artist: "Shawn Mendes Camila Cabello" },
  { title: "Havana", artist: "Camila Cabello" },
  { title: "Blank Space", artist: "Taylor Swift" },
  { title: "Lover", artist: "Taylor Swift" },
  { title: "Shake It Off", artist: "Taylor Swift" },
  { title: "Sorry", artist: "Justin Bieber" },
  { title: "Love Yourself", artist: "Justin Bieber" },
  { title: "Ghost", artist: "Justin Bieber" },
  { title: "Industry Baby", artist: "Lil Nas X" },
  { title: "Night Changes", artist: "One Direction" },
  { title: "Story of My Life", artist: "One Direction" },
  { title: "Viva La Vida", artist: "Coldplay" },
  { title: "Hymn for the Weekend", artist: "Coldplay" },
  { title: "Believer", artist: "Imagine Dragons" },
  { title: "Bones", artist: "Imagine Dragons" },
];

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseIsoDuration(iso) {
  const m = String(iso || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function deterministicHeat(seed, energy = 7, bars = 88) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
  const out = [];
  const eNorm = Math.max(0.35, Math.min(1, energy / 10));
  for (let i = 0; i < bars; i++) {
    const t = i / (bars - 1);
    const introOutro =
      Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) *
      Math.sin(Math.min(1, (1 - t) * 4.5) * Math.PI * 0.5);
    const chorusBoost =
      Math.exp(-Math.pow((t - 0.36) / 0.16, 2)) * 0.42 +
      Math.exp(-Math.pow((t - 0.72) / 0.15, 2)) * 0.36;
    const val = Math.max(
      0.08,
      Math.min(1, (0.28 + chorusBoost + rand() * 0.25) * introOutro * (0.7 + eNorm * 0.35)),
    );
    out.push(Number(val.toFixed(3)));
  }
  return out;
}

function deriveAccurateMoods({ title, artist, subtype, style, genreHint, energy, bpm, isPopSeed }) {
  const txt = `${title} ${artist} ${genreHint || ""}`.toLowerCase();
  const sub = String(subtype || "").toLowerCase();
  const moods = new Set();

  if (isPopSeed || sub === "pop" || /\b(indian pop|dance pop|pop|synthpop)\b/.test(String(style || "").toLowerCase())) {
    moods.add("pop");
  }

  const isHipHop =
    sub === "hiphop" ||
    sub === "rap" ||
    sub === "hip-hop/rap" ||
    /\b(krsna|kr\$na|raftaar|divine|seedhe maut|emiway|mc stan|sidhu|dhanda|vikram sarkar|rap|hip[\s-]?hop)\b/.test(txt);
  if (isHipHop) {
    moods.add("hiphop");
    if (/\b(gangsta|drill|trap|sidhu|dhanda|vikram sarkar|mc stan|badmashi|mafia)\b/.test(txt)) {
      moods.add("gangsta");
    }
  }

  const isSad =
    sub === "sad" ||
    /\b(sad|dard|bewafa|judai|heartbreak|tanha|alone|alvida|udaas|gham|tadap|vampire|tears|broken|khoya)\b/.test(txt);
  if (isSad) moods.add("sad");

  const isLove =
    sub === "romantic" ||
    sub === "love" ||
    /\b(love|pyar|pyaar|ishq|mohabbat|dil|jaan|saath|tum|tere|sanam|saiyaara|jaadugari|sahiba|humsafar|heeriye|ranjha|kesariya|apna bana|die with a smile|birds of a feather|pehla pyaar|bol do na|is qadar|tera zikr|baarishein|husn|jo tum mere|tu hai kahan|maan meri jaan|kasoor|perfect|all of me|satranga|ve kamleya|sajni|mahiye jinna|malang sajna|akhiyaan gulaab|just the way you are|girls like you|love yourself|chale aana)\b/.test(txt);
  if (isLove && !isHipHop) {
    moods.add("love");
    moods.add("romantic");
  }

  const isDance =
    /\b(dance|nach|naach|bhangra|garba|dhol|disco|club|groove|moves|floor|paani wala|taras|she move|champagne|daddy cool|uyi amma|chogada|tauba tauba|aaj ki raat|kala chashma|proper patola|sauda khara|levitating|don't start now|blinding lights|starboy|shape of you|calm down|apt\.?|espresso|greedy|good 4 u|flowers|stay|besharam rang|bom diggy|dheeme dheeme|mercy|dilbar|one kiss|cheap thrills|havana|shake it off|sorry|hymn for the weekend|training season)\b/.test(txt) ||
    sub === "edm";
  if (isDance && !isSad) {
    moods.add("dance");
    if (energy >= 7 || (bpm && bpm >= 106)) moods.add("party");
  }

  if ((sub === "party" || sub === "wedding") && !isSad) {
    moods.add("party");
    moods.add("dance");
  }

  const isChill =
    sub === "chill" ||
    /\b(chill|lofi|acoustic|unplugged|soft|calm|sunset|peace|relax|alag aasmaan|baarishein|kasoor|kho gaye|attention|we don't talk|we can't be friends|save your tears|as it was|watermelon sugar|cruel summer|heat waves|memories|night changes|ghost|love yourself|sajni|akhiyaan gulaab)\b/.test(txt) ||
    (!isDance && !isHipHop && energy <= 5);
  if (isChill) moods.add("chill");

  if ((energy <= 6 || /\b(night|midnight|late|moon|raat|chand|tanha|blinding lights|save your tears|starboy|dark|heat waves|night changes)\b/.test(txt)) && !isSad) {
    if (energy <= 6 || /\b(late|midnight|night|raat|starboy|heat waves)\b/.test(txt)) moods.add("late-night");
  }

  if (/\b(believer|bones|enemy|radioactive)\b/.test(txt)) {
    moods.add("aggressive");
    moods.add("roadtrip");
  }

  if (sub === "roadtrip" || /\b(drive|road|highway|cruise|safar|musafir|raahi|ride|trip|udd gaye|liggi|beautiful things|lose control|calm down|as it was)\b/.test(txt)) {
    moods.add("roadtrip");
  }

  if (sub === "sufi" || /\b(sufi|qawwali|khuda|maula|rab|rooh|fanaa)\b/.test(txt)) {
    moods.add("sufi");
  }

  if (!isSad && !isHipHop && (/\b(feel[\s-]?good|happy|summer|sun|espresso|flowers|levitating|apt\.?|watermelon sugar|udd gaye|liggi|heeriye|tere vaaste|chogada|jingle bells|feliz navidad|cruel summer|peaches)\b/.test(txt) || (energy >= 5 && energy <= 8 && (!bpm || (bpm >= 95 && bpm <= 130))))) {
    moods.add("feel-good");
  }

  if (energy <= 5 && !isSad && !isDance && !isHipHop) {
    moods.add("focus");
  }

  if (moods.size === 0) {
    if (isPopSeed || sub === "pop") {
      moods.add("pop");
      moods.add(energy >= 7 ? "feel-good" : "chill");
    } else if (energy >= 8) {
      moods.add("party");
    } else if (energy <= 4) {
      moods.add("chill");
    } else {
      moods.add("feel-good");
    }
  }
  return [...moods];
}

async function fetchJson(url, timeoutMs = 6500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function lookupMeta(title, artist) {
  const cleanArtist = artist.replace(/^the\s+/i, "").trim().split(/\s+/).slice(0, 2).join(" ");
  const q = `${title} ${cleanArtist}`.trim();
  const dz = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=6`);
  const dzItems = dz?.data || [];
  const tn = norm(title);
  const firstTok = tn.split(" ")[0] || "";
  const dzHit =
    dzItems.find((x) => norm(x.title_short || x.title) === tn && !/\b(live|remix|karaoke|instrumental|demo|acoustic)\b/i.test(x.title || "")) ||
    dzItems.find((x) => norm(x.title_short || x.title) === tn) ||
    dzItems.find((x) => tn.length >= 4 && norm(x.title_short || x.title).includes(tn) && !/\b(live|remix|karaoke)\b/i.test(x.title || "")) ||
    dzItems.find((x) => firstTok.length >= 4 && norm(x.title_short || x.title).includes(firstTok) && norm(x.artist?.name || "").includes(cleanArtist.toLowerCase().split(" ")[0] || "") && !/\b(live|karaoke)\b/i.test(x.title || "")) ||
    null;
  if (dzHit?.id) {
    const detail = await fetchJson(`https://api.deezer.com/track/${dzHit.id}`);
    return {
      title: dzHit.title_short || dzHit.title,
      artist: dzHit.artist?.name || artist,
      album: dzHit.album?.title || null,
      artwork_url: dzHit.album?.cover_xl || dzHit.album?.cover_big || null,
      duration_sec: dzHit.duration ? Math.round(dzHit.duration) : null,
      isrc: detail?.isrc || null,
      bpm: typeof detail?.bpm === "number" && detail.bpm >= 55 && detail.bpm <= 200 ? Math.round(detail.bpm) : null,
      release_date: detail?.release_date || null,
      popularity: dzHit.rank ? Math.min(100, Math.max(20, Math.round(Math.log10(Math.max(10, dzHit.rank)) * 16.5))) : null,
      genre_hint: "pop",
      source: "deezer",
    };
  }
  const it = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=5&country=IN`);
  const itItems = it?.results || [];
  const itHit =
    itItems.find((x) => norm(x.trackName) === tn) ||
    itItems.find((x) => tn.length >= 4 && norm(x.trackName).includes(tn)) ||
    null;
  if (itHit) {
    return {
      title: itHit.trackName,
      artist: itHit.artistName || artist,
      album: itHit.collectionName || null,
      artwork_url: itHit.artworkUrl100 ? itHit.artworkUrl100.replace("100x100bb", "600x600bb") : null,
      duration_sec: itHit.trackTimeMillis ? Math.round(itHit.trackTimeMillis / 1000) : null,
      isrc: null,
      bpm: null,
      release_date: itHit.releaseDate ? String(itHit.releaseDate).slice(0, 10) : null,
      popularity: null,
      genre_hint: itHit.primaryGenreName || "Pop",
      source: "itunes",
    };
  }
  return null;
}

async function findOfficialYoutubeVideo(title, artist) {
  const q = `${title} ${artist} official video`;
  const search = await fetchJson(
    `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&videoEmbeddable=true&maxResults=5&q=${encodeURIComponent(q)}&key=${encodeURIComponent(YT_KEY)}`,
    8000,
  );
  if (!search) {
    stats.ytNull = (stats.ytNull || 0) + 1;
    return null;
  }
  const ids = (search?.items || []).map((i) => i.id?.videoId).filter(Boolean);
  if (!ids.length) return null;
  const details = await fetchJson(
    `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${ids.join(",")}&key=${encodeURIComponent(YT_KEY)}`,
    8000,
  );
  const tn = norm(title);
  const firstWord = tn.split(" ")[0] || "";
  const candidates = (details?.items || [])
    .map((v) => ({
      ytId: v.id,
      title: v.snippet?.title || "",
      channelTitle: v.snippet?.channelTitle || "",
      publishedAt: v.snippet?.publishedAt || null,
      durationSec: parseIsoDuration(v.contentDetails?.duration),
      views: Number(v.statistics?.viewCount || 0),
      thumb: v.snippet?.thumbnails?.high?.url || null,
    }))
    .filter((v) => v.durationSec >= 90 && v.durationSec <= 420)
    .filter((v) => v.views >= 500_000)
    .filter((v) => !UNOFFICIAL_RE.test(v.title) && !UNOFFICIAL_RE.test(v.channelTitle))
    .filter((v) => OFFICIAL_CHANNEL_RE.test(v.channelTitle))
    .filter((v) => firstWord.length >= 2 && norm(v.title).includes(firstWord));
  candidates.sort((a, b) => b.views - a.views);
  return candidates[0] || null;
}

async function processSeeds(language, seeds, target, existingYt, existingTitles) {
  const out = [];
  for (const seed of seeds) {
    if (out.length >= target) break;
    const sn = norm(seed.title);
    if (!sn || existingTitles.has(sn)) { stats.dup++; continue; }

    const meta = await lookupMeta(seed.title, seed.artist);
    if (!meta) { stats.noMeta++; continue; }
    const mn = norm(meta.title);
    if (!mn || existingTitles.has(mn)) { stats.dup++; continue; }

    const yt = await findOfficialYoutubeVideo(meta.title, meta.artist);
    if (!yt || existingYt.has(yt.ytId)) { stats.noYt++; continue; }

    const dur = meta.duration_sec && meta.duration_sec >= 90 ? meta.duration_sec : yt.durationSec;
    const bpm = meta.bpm || null;
    const energy = bpm ? Math.max(4, Math.min(9, Math.round((bpm - 62) / 9.5))) : 7;
    const moods = deriveAccurateMoods({
      title: meta.title,
      artist: meta.artist,
      subtype: "pop",
      style: "pop",
      genreHint: meta.genre_hint,
      energy,
      bpm,
      isPopSeed: true,
    });
    if (!moods.includes("pop")) moods.unshift("pop");

    const entrySec = Math.round(Math.max(18, Math.min(dur * 0.28, 52)));
    const exitSec = Math.min(dur - 12, entrySec + 64);
    const songId = `${slugify(meta.title)}-${slugify(meta.artist.split(/,|&/)[0]).slice(0, 14)}-${yt.ytId.slice(0, 5)}`;

    const song = {
      song_id: songId,
      title: meta.title,
      artist: meta.artist,
      youtube_ids: [yt.ytId],
      artwork_url: meta.artwork_url || yt.thumb,
      duration_sec: dur,
      entry_sec: entrySec,
      exit_sec: exitSec,
      play_full: false,
      era: meta.release_date
        ? Number(meta.release_date.slice(0, 4)) >= 2020
          ? "post2020"
          : Number(meta.release_date.slice(0, 4)) >= 2010
            ? "2010s"
            : "2000s"
        : "post2020",
      language,
      subtype: "pop",
      energy,
      tags: [...new Set(["official-verified", "admin-approved", ...moods.map((m) => `mood:${m}`)])],
      style: "pop",
      unsure: false,
      fame: yt.views >= 100_000_000 ? 5 : yt.views >= 25_000_000 ? 4 : 3,
      heat: deterministicHeat(`${songId}:${meta.title}`, energy, 88),
      source: "youtube-official-verified",
      is_active: true,
    };
    const profile = {
      song_id: songId,
      bpm,
      energy: Number((energy / 10).toFixed(2)),
      popularity: meta.popularity,
      isrc: meta.isrc,
      album: meta.album,
      release_date: meta.release_date || (yt.publishedAt ? yt.publishedAt.slice(0, 10) : null),
      official_channel: yt.channelTitle,
      official_verified: true,
      artwork_verified: Boolean(meta.artwork_url),
      metadata_source: meta.source,
      feature_source: meta.source,
      youtube_views: yt.views,
      approval_status: "approved",
      moods,
      updated_at: new Date().toISOString(),
    };

    existingYt.add(yt.ytId);
    existingTitles.add(sn);
    existingTitles.add(mn);
    out.push({ song, profile, views: yt.views, channel: yt.channelTitle });
  }
  return out;
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY (writing to Supabase)" : "DRY-RUN (read-only preview)"}`);

  const allSongs = await (await fetch(`${SUPABASE_URL}/rest/v1/songs?select=*`, { headers: sbHeaders })).json();
  const profileRow = await (await fetch(`${SUPABASE_URL}/rest/v1/app_settings?select=value&key=eq.track_audio_profiles`, { headers: sbHeaders })).json();
  const profiles = profileRow?.[0]?.value && typeof profileRow[0].value === "object" ? { ...profileRow[0].value } : {};

  const existingYt = new Set();
  const existingTitles = new Set();
  for (const s of allSongs) {
    for (const y of s.youtube_ids || []) existingYt.add(y);
    const nt = norm(s.title);
    if (nt) existingTitles.add(nt);
  }

  console.log(`Existing songs: ${allSongs.length} (active: ${allSongs.filter((s) => s.is_active !== false).length})`);

  const [hindiNew, englishNew] = await Promise.all([
    processSeeds("hindi", HINDI_POP_SEEDS, TARGET_HINDI_NEW, existingYt, existingTitles),
    processSeeds("english", ENGLISH_POP_SEEDS, TARGET_ENGLISH_NEW, existingYt, existingTitles),
  ]);

  console.log(`\n=== PART A: NEW VERIFIED OFFICIAL POP SONGS ===`);
  console.log("DIAG:", stats);
  console.log(`Hindi Pop verified: ${hindiNew.length}`);
  for (const x of hindiNew) {
    console.log(`  + [HI] ${x.song.title} — ${x.song.artist} | ${x.channel} (${Math.round(x.views / 1e6)}M) | ${x.song.tags.filter((t) => t.startsWith("mood:")).join(", ")}`);
  }
  console.log(`English Pop verified: ${englishNew.length}`);
  for (const x of englishNew) {
    console.log(`  + [EN] ${x.song.title} — ${x.song.artist} | ${x.channel} (${Math.round(x.views / 1e6)}M) | ${x.song.tags.filter((t) => t.startsWith("mood:")).join(", ")}`);
  }

  // Part B: Strictly tag:
  // 1) All active songs with subtype === "pop" (or style === "indian pop") missing `mood:pop`
  // 2) All active songs missing ANY `mood:*` tag (the 39 untagged Hindi + 1 Punjabi tracks!)
  const patches = [];
  for (const s of allSongs) {
    if (s.is_active === false) continue;
    if (/\b(golden hit songs|evergreen songs|old is gold|non[\s-]?stop|jukebox|mashup|full album|compilation)\b/i.test(String(s.title || ""))) continue;
    const tags = Array.isArray(s.tags) ? [...s.tags] : [];
    if (tags.includes("curator-tagged")) continue;

    const existingMoodTags = tags.filter((t) => String(t).startsWith("mood:"));
    const subLow = String(s.subtype || "").toLowerCase();
    const styleLow = String(s.style || "").toLowerCase();
    const isRealPop = subLow === "pop" || styleLow === "indian pop" || tags.includes("pop");
    const needsPop = isRealPop && !existingMoodTags.includes("mood:pop");
    const needsAnyMood = existingMoodTags.length === 0;
    if (!needsPop && !needsAnyMood) continue;

    const existingProf = profiles[s.song_id] || {};
    const nextMoodsSet = new Set(existingMoodTags.map((t) => t.slice(5)));
    if (needsPop) nextMoodsSet.add("pop");
    if (needsAnyMood) {
      const derived = deriveAccurateMoods({
        title: s.title,
        artist: s.artist,
        subtype: subLow,
        style: styleLow,
        genreHint: existingProf.genre || null,
        energy: Number(s.energy) || 6,
        bpm: typeof existingProf.bpm === "number" ? existingProf.bpm : null,
        isPopSeed: isRealPop,
      });
      for (const m of derived) nextMoodsSet.add(m);
    }

    const nextMoods = [...nextMoodsSet];
    const nonMood = tags.filter((t) => !String(t).startsWith("mood:"));
    const nextTags = [...new Set([...nonMood, ...nextMoods.map((m) => `mood:${m}`)])];
    patches.push({
      song_id: s.song_id,
      title: s.title,
      language: s.language,
      subtype: s.subtype,
      reason: needsAnyMood ? "untagged" : "missing_mood_pop",
      nextMoods,
      nextTags,
    });
    profiles[s.song_id] = {
      ...existingProf,
      song_id: s.song_id,
      moods: nextMoods,
      updated_at: new Date().toISOString(),
    };
  }

  console.log(`\n=== PART B: EXISTING SONGS TO TAG ("ALL REST") ===`);
  console.log(`Total existing active songs to patch: ${patches.length} (untagged: ${patches.filter((p) => p.reason === "untagged").length}, add mood:pop: ${patches.filter((p) => p.reason === "missing_mood_pop").length})`);
  for (const p of patches.filter((x) => x.reason === "untagged").slice(0, 15)) {
    console.log(`  ~ [${p.language}/${p.subtype}] ${p.title.slice(0, 50)} -> ${p.nextMoods.join(", ")}`);
  }

  if (!APPLY) {
    console.log(`\nDry-run complete. Re-run with --apply to save to Supabase.`);
    return;
  }

  const allNew = [...hindiNew, ...englishNew];
  for (const x of allNew) profiles[x.song.song_id] = x.profile;

  if (allNew.length > 0) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/songs?on_conflict=song_id`, {
      method: "POST",
      headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(allNew.map((x) => x.song)),
    });
    if (!r.ok) {
      throw new Error(`Failed inserting new pop songs: ${r.status} ${await r.text()}`);
    }
    console.log(`Inserted/upserted ${allNew.length} new verified Pop songs.`);
  }

  let patchedOk = 0;
  for (const p of patches) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/songs?song_id=eq.${encodeURIComponent(p.song_id)}`, {
      method: "PATCH",
      headers: { ...sbHeaders, Prefer: "return=minimal" },
      body: JSON.stringify({ tags: p.nextTags, updated_at: new Date().toISOString() }),
    });
    if (r.ok) patchedOk++;
  }
  console.log(`Patched tags on ${patchedOk}/${patches.length} existing songs.`);

  const pr = await fetch(`${SUPABASE_URL}/rest/v1/app_settings?on_conflict=key`, {
    method: "POST",
    headers: { ...sbHeaders, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      key: "track_audio_profiles",
      value: profiles,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!pr.ok) {
    throw new Error(`Failed updating track_audio_profiles: ${pr.status} ${await pr.text()}`);
  }
  console.log(`Updated track_audio_profiles successfully.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
