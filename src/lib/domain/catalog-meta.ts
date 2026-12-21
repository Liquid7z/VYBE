import type { CrowdSize, OccasionId, SongCue, TimeVibe, XmasKindId } from "./types";

export interface SubtypeDef {
  id: string;
  label: string;
}

export interface LanguageDef {
  id: string;
  label: string;
  subtypes: SubtypeDef[];
}

export const LANGUAGES: LanguageDef[] = [
  {
    id: "hindi",
    label: "Hindi",
    subtypes: [
      { id: "dance", label: "Dance" },
      { id: "retro", label: "Retro" },
      { id: "romantic", label: "Romantic" },
      { id: "sufi", label: "Sufi" },
      { id: "hiphop", label: "Desi Hip-Hop" },
    ],
  },
  {
    id: "punjabi",
    label: "Punjabi",
    subtypes: [
      { id: "party", label: "Party" },
      { id: "wedding", label: "Wedding" },
      { id: "sad", label: "Sad" },
      { id: "gym", label: "Gym / Workout" },
    ],
  },
  {
    id: "english",
    label: "English",
    subtypes: [
      { id: "pop", label: "Pop" },
      { id: "hiphop", label: "Hip-Hop" },
      { id: "edm", label: "EDM & Chrome" },
      { id: "love", label: "Love" },
    ],
  },
  {
    id: "marathi",
    label: "Marathi",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "haryanvi",
    label: "Haryanvi",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "bhojpuri",
    label: "Bhojpuri",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "tamil",
    label: "Tamil",
    subtypes: [
      { id: "kuthu", label: "Kuthu" },
      { id: "melody", label: "Melody" },
      { id: "mass", label: "Mass" },
    ],
  },
  {
    id: "telugu",
    label: "Telugu",
    subtypes: [
      { id: "kuthu", label: "Kuthu" },
      { id: "melody", label: "Melody" },
      { id: "mass", label: "Mass" },
    ],
  },
  {
    id: "gujarati",
    label: "Garba / Gujarati",
    subtypes: [{ id: "garba", label: "Garba & Dandiya" }],
  },
  {
    id: "rajasthani",
    label: "Rajasthani",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "bengali",
    label: "Bengali",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "kannada",
    label: "Kannada",
    subtypes: [{ id: "party", label: "Party" }],
  },
  {
    id: "malayalam",
    label: "Malayalam",
    subtypes: [{ id: "party", label: "Party" }],
  },
];

export const LANGUAGE_ALIAS_MAP: Record<string, string[]> = {
  "haryanvi-bhojpuri": ["bhojpuri", "haryanvi"],
  "tamil-telugu": ["tamil", "telugu"],
};

export const NEW_LANGUAGE_IDS = new Set(["bengali", "rajasthani", "english"]);
export const INSTANT_LEARN_LANGUAGES = new Set(["bengali", "rajasthani"]);
export const COMING_SOON_THRESHOLD: Record<string, number> = {
  kannada: 100,
  malayalam: 100,
};

export function expandLanguages(langs: string[]): string[] {
  return [...new Set(langs.filter(Boolean).flatMap((l) => LANGUAGE_ALIAS_MAP[l] ?? [l]))];
}

export function expandSubtypes(subtypes: string[]): string[] {
  return [
    ...new Set(
      subtypes.filter(Boolean).flatMap((s) => {
        const [lang, sub] = s.split(":");
        const mapped = LANGUAGE_ALIAS_MAP[lang];
        return mapped ? mapped.map((m) => `${m}:${sub || "party"}`) : [s];
      }),
    ),
  ];
}

export function isNewLanguage(langId: string): boolean {
  return NEW_LANGUAGE_IDS.has(langId);
}

export function languageReady(langId: string, count: number): boolean {
  if ((langId === "kannada" || langId === "malayalam") && count < (COMING_SOON_THRESHOLD[langId] ?? 100)) {
    return false;
  }
  return count > 0;
}

export function orderLanguages(langs: LanguageDef[]): LanguageDef[] {
  const top = ["hindi", "punjabi", "english"];
  const pinned = top.map((id) => langs.find((l) => l.id === id)).filter((x): x is LanguageDef => Boolean(x));
  const newOnes = langs.filter((l) => !top.includes(l.id) && isNewLanguage(l.id));
  const rest = langs.filter((l) => !top.includes(l.id) && !newOnes.includes(l));
  return [...pinned, ...newOnes, ...rest];
}

export interface OccasionDef {
  id: OccasionId;
  label: string;
  hint: string;
  time: TimeVibe;
  target: number;
  accent: string;
  kinds: Record<string, string[]>;
}

export const OCCASIONS: OccasionDef[] = [
  {
    id: "mehendi",
    label: "Mehendi",
    hint: "Daytime. Hands busy, everyone sings.",
    time: "warmup",
    target: 6,
    accent: "#ffc93c",
    kinds: { hindi: ["dance", "retro"], punjabi: ["wedding"] },
  },
  {
    id: "haldi",
    label: "Haldi",
    hint: "Morning. Dhol, family, a little chaos.",
    time: "warmup",
    target: 6.5,
    accent: "#ffd84d",
    kinds: { hindi: ["dance", "retro"], punjabi: ["wedding", "party"] },
  },
  {
    id: "sangeet",
    label: "Sangeet",
    hint: "The choreography night.",
    time: "peak",
    target: 7.5,
    accent: "#ff5cc8",
    kinds: { hindi: ["dance"], punjabi: ["wedding", "party"], english: ["pop"] },
  },
  {
    id: "cocktail",
    label: "Cocktail",
    hint: "Dressed up. Punjabi and English.",
    time: "peak",
    target: 7,
    accent: "#e9c46a",
    kinds: { hindi: ["dance"], punjabi: ["party"], english: ["pop", "hiphop", "edm"] },
  },
  {
    id: "baraat",
    label: "Baraat",
    hint: "Dhol, ghodi, nonstop bangers.",
    time: "bangers",
    target: 9,
    accent: "#ffcc33",
    kinds: { hindi: ["dance"], punjabi: ["wedding", "party"] },
  },
  {
    id: "afterparty",
    label: "After-party",
    hint: "2 AM. Room 204. Still going.",
    time: "bangers",
    target: 8.5,
    accent: "#ff2fd0",
    kinds: { hindi: ["dance"], punjabi: ["party", "wedding"], english: ["pop", "hiphop", "edm"] },
  },
];

export function occasionOf(id?: OccasionId | null): OccasionDef | null {
  return OCCASIONS.find((o) => o.id === id) ?? null;
}

export function occasionKinds(id: OccasionId, langs: string[]): string[] {
  const occ = occasionOf(id);
  if (!occ) return [];
  return langs.flatMap((langId) => {
    const langDef = LANGUAGES.find((l) => l.id === langId);
    return (occ.kinds[langId] ?? [])
      .filter((sub) => langDef?.subtypes.some((s) => s.id === sub))
      .map((sub) => `${langId}:${sub}`);
  });
}

export interface XmasKindDef {
  id: XmasKindId;
  label: string;
  hint: string;
  time: TimeVibe;
  languages: string[];
  share: number;
  accent: string;
}

export const XMAS_KINDS: XmasKindDef[] = [
  {
    id: "party",
    label: "Christmas party",
    hint: "Full room. Holiday hits between Bollywood and Punjabi bangers.",
    time: "bangers",
    languages: ["hindi", "punjabi", "english"],
    share: 1 / 3,
    accent: "#ff4d5e",
  },
  {
    id: "eve",
    label: "Christmas Eve",
    hint: "The night before. Family, drinks, everyone up and dancing.",
    time: "peak",
    languages: ["hindi", "english"],
    share: 0.5,
    accent: "#ffd25e",
  },
  {
    id: "santa",
    label: "Secret Santa",
    hint: "The office party. Only songs everyone knows.",
    time: "peak",
    languages: ["hindi", "punjabi", "english"],
    share: 1 / 3,
    accent: "#5fd38d",
  },
  {
    id: "all",
    label: "Jingle all the way",
    hint: "Christmas songs, start to finish.",
    time: "peak",
    languages: ["english"],
    share: 2 / 3,
    accent: "#e4f4ff",
  },
];

export function xmasOf(id?: XmasKindId | string | boolean | null): XmasKindDef | null {
  if (!id) return null;
  const target = id === true ? "party" : id;
  return XMAS_KINDS.find((k) => k.id === target) ?? null;
}

export const TIME_VIBES: { id: TimeVibe; label: string; hint: string }[] = [
  { id: "bangers", label: "Only bangers", hint: "High energy only, no slow songs" },
  { id: "warmup", label: "Warming up", hint: "People arriving, building slowly" },
  { id: "peak", label: "Peak", hint: "Full room, dancefloor energy" },
  { id: "winddown", label: "Winding down", hint: "Late, easing off" },
];

export const CROWD_SIZES: { id: CrowdSize; label: string; hint: string }[] = [
  { id: "small", label: "4–6", hint: "Music you can talk over" },
  { id: "medium", label: "10–20", hint: "A proper party" },
  { id: "large", label: "20+", hint: "A dancefloor" },
];

export const WEDDING_PATTERN =
  /\b(mehndi|mehendi|mehandi|haldi|shaadi|shadi|byah|biyah|vivah|dulha|dulhe|dulhan|dulhaniya|banno|banna|baraat|barat|ghodi|sehra|sajan|saajan|saajanji|chudiyan|chooda|kangna|lehenga|ghagra|jija|saali|sangeet|kudmai|shagna)\b/i;

export const WEDDING_TITLES = new Set([
  "london thumakda",
  "gallan goodiyaan",
  "nachde ne saare",
  "bole chudiyan",
  "saajanji ghar aaye",
  "mehndi laga ke rakhna",
  "genda phool",
  "kala chashma",
  "badtameez dil",
  "desi girl",
  "ainvayi ainvayi",
  "abhi toh party shuru hui hai",
  "aankh marey",
  "kajra re",
  "sauda khara khara",
  "proper patola",
  "morni banke",
  "laung laachi",
  "tauba tauba",
  "kar gayi chull",
  "lamberghini",
  "lehenga",
  "patiala peg",
  "3 peg",
  "chaiyya chaiyya",
  "aaj ki raat",
]);

export function isWeddingSong(song: Pick<SongCue, "title" | "tags">): boolean {
  if (song.tags?.includes("wedding")) return true;
  const cleaned = song.title
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return WEDDING_PATTERN.test(song.title) || WEDDING_TITLES.has(cleaned);
}

export function playedSeconds(cue: Pick<SongCue, "play_full" | "duration_sec" | "entry_sec" | "exit_sec">): number {
  if (cue.play_full) return cue.duration_sec;
  return Math.max(10, (cue.exit_sec ?? cue.duration_sec) - cue.entry_sec);
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function describeAnswers(
  answers: {
    languages: string[];
    subtypes: string[];
    time: TimeVibe;
    crowd?: CrowdSize;
    artists?: string[];
    occasion?: OccasionId | null;
    christmas?: XmasKindId | string | null;
    ai_prompt?: string | null;
  },
  categories?: { id: string; label: string; subtypes: SubtypeDef[] }[],
): string {
  if (answers.ai_prompt) {
    return `AI: ${answers.ai_prompt.slice(0, 36)}${answers.ai_prompt.length > 36 ? "…" : ""}`;
  }
  const source = categories?.length ? categories : LANGUAGES;
  const langBits = answers.languages.map((lId) => {
    const def = source.find((l) => l.id === lId) ?? LANGUAGES.find((l) => l.id === lId);
    const subs = (def?.subtypes ?? [])
      .filter((s) => answers.subtypes.includes(`${lId}:${s.id}`))
      .map((s) => s.label);
    return [def?.label.split(" /")[0] ?? lId, ...subs].join(" · ");
  });
  const artistBit = answers.artists?.length
    ? answers.artists.length === 1
      ? answers.artists[0]
      : `${answers.artists.length} artists`
    : null;
  const timeLabel =
    occasionOf(answers.occasion)?.label ??
    TIME_VIBES.find((t) => t.id === answers.time)?.label;
  const xmas = xmasOf(answers.christmas);
  return [
    ...langBits,
    artistBit,
    ...(xmas ? [xmas.label, xmas.time === answers.time ? null : timeLabel] : [timeLabel]),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function deterministicHeat(seedKey: string, energy: number, length = 88): number[] {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seedKey.length; i++) {
    hash = Math.imul(hash ^ seedKey.charCodeAt(i), 0x01000193);
  }
  let state = (hash >>> 0) || 1;
  const amp = 0.45 + 0.05 * energy;
  return Array.from({ length }, (_, idx) => {
    const pos = idx / (length - 1);
    state = Math.imul(state ^ (state >>> 13), 0x5bd1e995) >>> 0;
    const jitter = (state % 1000) / 1000;
    const envelope = Math.min(1, 6 * pos, (1 - pos) * 8);
    const wave = 0.65 + 0.35 * Math.sin(pos * Math.PI * 5 + (hash % 7));
    return Number(Math.max(0.08, Math.min(1, envelope * wave * amp * (0.55 + 0.45 * jitter))).toFixed(3));
  });
}
