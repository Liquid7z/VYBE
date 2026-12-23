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

export interface RotationContext {
  dayName: string;
  hourIst: number;
  slotId: string;
  label: string;
  recommendedContext: "riders" | "room" | "party";
  preferredMoods: string[];
  dailySeed: number;
}

/**
 * Genuine Asia/Kolkata time & day-of-week rotation profile so VYBE feels distinct
 * across Mon–Sun without sacrificing mood consistency.
 */
export function getTimeDayRotation(now = new Date()): RotationContext {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    hour: "numeric",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dayName = get("weekday") || "Monday";
  const hourIst = Number(get("hour")) % 24;
  const year = Number(get("year")) || 2026;
  const month = Number(get("month")) || 1;
  const day = Number(get("day")) || 1;
  const dailySeed = ((year * 372 + month * 31 + day) * 2654435761) >>> 0;

  const isWeekend = dayName === "Saturday" || dayName === "Sunday";
  const isFriday = dayName === "Friday";

  if (dayName === "Sunday") {
    if (hourIst < 13) {
      return { dayName, hourIst, slotId: "sun-morning", label: "Sunday Acoustic & Classics", recommendedContext: "room", preferredMoods: ["chill", "focus", "love"], dailySeed };
    }
    if (hourIst < 19) {
      return { dayName, hourIst, slotId: "sun-sunset", label: "Sunday Sunset Drive", recommendedContext: "riders", preferredMoods: ["roadtrip", "feel-good", "romantic"], dailySeed };
    }
    return { dayName, hourIst, slotId: "sun-night", label: "Sunday Soul & Nostalgia", recommendedContext: "room", preferredMoods: ["sad", "love", "late-night"], dailySeed };
  }

  if (dayName === "Saturday") {
    if (hourIst < 17) {
      return { dayName, hourIst, slotId: "sat-day", label: "Saturday Highway & Vibes", recommendedContext: "riders", preferredMoods: ["roadtrip", "feel-good", "hiphop"], dailySeed };
    }
    return { dayName, hourIst, slotId: "sat-night", label: "Saturday Peak Club Night", recommendedContext: "party", preferredMoods: ["party", "dance", "hiphop"], dailySeed };
  }

  if (isFriday && hourIst >= 17) {
    return { dayName, hourIst, slotId: "fri-night", label: "Friday Turn-Up", recommendedContext: "party", preferredMoods: ["party", "dance", "gangsta"], dailySeed };
  }

  // Weekdays (Mon–Thu & Fri daytime)
  if (hourIst >= 6 && hourIst < 12) {
    return { dayName, hourIst, slotId: "wk-morning", label: `${dayName} Focus & Fresh`, recommendedContext: isWeekend ? "riders" : "room", preferredMoods: ["focus", "chill", "feel-good"], dailySeed };
  }
  if (hourIst >= 12 && hourIst < 17) {
    return { dayName, hourIst, slotId: "wk-afternoon", label: `${dayName} Feel-Good Flow`, recommendedContext: "riders", preferredMoods: ["feel-good", "roadtrip", "love"], dailySeed };
  }
  if (hourIst >= 17 && hourIst < 21) {
    return { dayName, hourIst, slotId: "wk-evening", label: `${dayName} Evening Drive`, recommendedContext: "riders", preferredMoods: ["roadtrip", "hiphop", "romantic"], dailySeed };
  }
  return { dayName, hourIst, slotId: "wk-night", label: `${dayName} Late-Night Unwind`, recommendedContext: "room", preferredMoods: ["late-night", "chill", "sad"], dailySeed };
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
