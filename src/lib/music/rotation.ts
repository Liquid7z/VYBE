import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export interface TrendRecord {
  song_id: string;
  title: string;
  artist: string;
  release_year: number;
  release_date: string;
  trend_period: string;
  popularity_growth: "viral" | "rising" | "steady" | "revival";
  language: string;
  genre: string;
  mood: string;
  energy: number;
  trend_sources: string[];
  last_verified_at: string;
}

export interface RecommendationConfig {
  weeklyDislikedCap: number; // Strictly < 10 appearances per user per week
  earlySkipSec: number;
  accidentalSkipSec: number;
  nearEndPct: number;
  trendingBlendPct: number;
  underratedBlendPct: number;
  nostalgicBlendPct: number;
}

export const DEFAULT_RECOMMENDATION_CONFIG: RecommendationConfig = {
  weeklyDislikedCap: 6,
  earlySkipSec: 15,
  accidentalSkipSec: 2,
  nearEndPct: 0.8,
  trendingBlendPct: 20,
  underratedBlendPct: 15,
  nostalgicBlendPct: 10,
};

export type RotationTimeWindow = "morning" | "afternoon" | "evening" | "night";

export interface RotationContext {
  dayName: string;
  hourIst: number;
  timeWindow: RotationTimeWindow;
  slotId: string;
  label: string;
  recommendedContext: "riders" | "room" | "party";
  preferredMoods: string[];
  dailySeed: number;
}

/**
 * Genuine local-time & day-of-week rotation profile (uses clientHour/clientTimezone when
 * supplied, defaulting to Asia/Kolkata) so VYBE feels distinct across morning/afternoon/
 * evening/night and Mon–Sun while blending cleanly with each user's learned habits.
 */
export function getTimeDayRotation(
  now = new Date(),
  clientHour?: number | null,
  clientTimezone?: string | null,
): RotationContext {
  let tz = "Asia/Kolkata";
  if (clientTimezone && typeof clientTimezone === "string") {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: clientTimezone });
      tz = clientTimezone;
    } catch {
      tz = "Asia/Kolkata";
    }
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "long",
    hour: "numeric",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dayName = get("weekday") || "Monday";
  const computedHour = Number(get("hour")) % 24;
  const hourIst =
    typeof clientHour === "number" && Number.isFinite(clientHour) && clientHour >= 0 && clientHour <= 23
      ? Math.floor(clientHour)
      : computedHour;
  const timeWindow: RotationTimeWindow =
    hourIst >= 5 && hourIst < 12
      ? "morning"
      : hourIst >= 12 && hourIst < 17
        ? "afternoon"
        : hourIst >= 17 && hourIst < 21
          ? "evening"
          : "night";
  const year = Number(get("year")) || 2026;
  const month = Number(get("month")) || 1;
  const day = Number(get("day")) || 1;
  const dailySeed = ((year * 372 + month * 31 + day) * 2654435761) >>> 0;

  const isWeekend = dayName === "Saturday" || dayName === "Sunday";
  const isFriday = dayName === "Friday";

  if (dayName === "Sunday") {
    if (hourIst < 13) {
      return { dayName, hourIst, timeWindow, slotId: "sun-morning", label: "Sunday Feel-Good & Acoustic", recommendedContext: "room", preferredMoods: ["feel-good", "chill", "focus"], dailySeed };
    }
    if (hourIst < 19) {
      return { dayName, hourIst, timeWindow, slotId: "sun-sunset", label: "Sunday Sunset Drive", recommendedContext: "riders", preferredMoods: ["roadtrip", "feel-good", "romantic"], dailySeed };
    }
    return { dayName, hourIst, timeWindow, slotId: "sun-night", label: "Sunday Soul & Late Night", recommendedContext: "room", preferredMoods: ["late-night", "chill", "sad", "love"], dailySeed };
  }

  if (dayName === "Saturday") {
    if (hourIst < 17) {
      return { dayName, hourIst, timeWindow, slotId: "sat-day", label: "Saturday Highway & Vibes", recommendedContext: "riders", preferredMoods: ["roadtrip", "feel-good", "hiphop"], dailySeed };
    }
    return { dayName, hourIst, timeWindow, slotId: "sat-night", label: "Saturday Peak Club Night", recommendedContext: "party", preferredMoods: ["party", "dance", "hiphop"], dailySeed };
  }

  if (isFriday && hourIst >= 17) {
    return { dayName, hourIst, timeWindow, slotId: "fri-night", label: "Friday Turn-Up", recommendedContext: "party", preferredMoods: ["party", "dance", "hiphop", "gangsta"], dailySeed };
  }

  // Starting time-of-day defaults (blended with each user's learned habits in user-taste.ts)
  if (timeWindow === "morning") {
    return { dayName, hourIst, timeWindow, slotId: "wk-morning", label: `${dayName} Morning Boost`, recommendedContext: isWeekend ? "riders" : "room", preferredMoods: ["feel-good", "focus", "chill"], dailySeed };
  }
  if (timeWindow === "afternoon") {
    return { dayName, hourIst, timeWindow, slotId: "wk-afternoon", label: `${dayName} Pop & Light Flow`, recommendedContext: "riders", preferredMoods: ["feel-good", "chill", "roadtrip", "love"], dailySeed };
  }
  if (timeWindow === "evening") {
    return { dayName, hourIst, timeWindow, slotId: "wk-evening", label: `${dayName} Evening Trending & Drive`, recommendedContext: "riders", preferredMoods: ["dance", "romantic", "roadtrip", "hiphop"], dailySeed };
  }
  return { dayName, hourIst, timeWindow, slotId: "wk-night", label: `${dayName} Late-Night Unwind`, recommendedContext: "room", preferredMoods: ["late-night", "chill", "romantic", "hiphop"], dailySeed };
}

/**
 * Regional language boosts — introduces relevant local music alongside Hindi & English
 * favourites without restricting discovery!
 */
export function getRegionalLanguageBoosts(regionCode: string): Record<string, number> {
  switch ((regionCode || "").toLowerCase()) {
    case "northeast":
      return { assamese: 28, bengali: 22, hindi: 16, english: 14, punjabi: 8 };
    case "east":
      return { bengali: 28, hindi: 18, bhojpuri: 14, assamese: 10, english: 12 };
    case "south":
      return { tamil: 24, telugu: 24, malayalam: 20, kannada: 20, hindi: 14, english: 14 };
    case "west":
      return { marathi: 24, gujarati: 18, hindi: 18, english: 14, punjabi: 10 };
    case "north":
      return { hindi: 24, punjabi: 20, haryanvi: 14, english: 14 };
    default:
      return { english: 24, hindi: 16, punjabi: 10 };
  }
}

export async function readIndianTrends(): Promise<TrendRecord[]> {
  if (!isSupabaseConfigured()) return [];
  const sb = createSupabaseAdminClient();
  if (!sb) return [];
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", "indian_music_trends")
    .maybeSingle();
  return Array.isArray(data?.value) ? (data.value as TrendRecord[]) : [];
}

export async function readRecommendationConfig(): Promise<RecommendationConfig> {
  if (!isSupabaseConfigured()) return DEFAULT_RECOMMENDATION_CONFIG;
  const sb = createSupabaseAdminClient();
  if (!sb) return DEFAULT_RECOMMENDATION_CONFIG;
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", "recommendation_config")
    .maybeSingle();
  if (data?.value && typeof data.value === "object") {
    const raw = data.value as Partial<RecommendationConfig>;
    return {
      weeklyDislikedCap: Math.min(9, Math.max(1, Number(raw.weeklyDislikedCap) || 6)),
      earlySkipSec: Math.max(3, Number(raw.earlySkipSec) || 15),
      accidentalSkipSec: Math.max(1, Number(raw.accidentalSkipSec) || 2),
      nearEndPct: Math.min(0.95, Math.max(0.6, Number(raw.nearEndPct) || 0.8)),
      trendingBlendPct: Math.min(40, Math.max(0, Number(raw.trendingBlendPct) || 20)),
      underratedBlendPct: Math.min(35, Math.max(0, Number(raw.underratedBlendPct) || 15)),
      nostalgicBlendPct: Math.min(25, Math.max(0, Number(raw.nostalgicBlendPct) || 10)),
    };
  }
  return DEFAULT_RECOMMENDATION_CONFIG;
}
