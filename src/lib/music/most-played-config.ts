import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const MOST_PLAYED_CONFIG_KEY = "most_played_card_config";

export interface CustomRankEntry {
  song_id: string;
  rank: number;
  plays: number;
  likes: number;
}

export interface MostPlayedCardConfig {
  enabled: boolean;
  title: string;
  limit: number;
  useCustomValues: boolean;
  customEntries: CustomRankEntry[];
}

export const DEFAULT_MOST_PLAYED_CONFIG: MostPlayedCardConfig = {
  enabled: true,
  title: "Most Played Songs",
  limit: 5,
  useCustomValues: false,
  customEntries: [],
};

export async function readMostPlayedConfig(): Promise<MostPlayedCardConfig> {
  if (!isSupabaseConfigured()) return DEFAULT_MOST_PLAYED_CONFIG;
  const sb = createSupabaseAdminClient();
  if (!sb) return DEFAULT_MOST_PLAYED_CONFIG;
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", MOST_PLAYED_CONFIG_KEY)
    .maybeSingle();
  if (!data?.value || typeof data.value !== "object") return DEFAULT_MOST_PLAYED_CONFIG;
  const raw = data.value as Partial<MostPlayedCardConfig>;
  return {
    enabled: raw.enabled !== false,
    title: String(raw.title || "Most Played Songs").slice(0, 60),
    limit: Math.min(10, Math.max(1, Number(raw.limit) || 5)),
    useCustomValues: Boolean(raw.useCustomValues),
    customEntries: Array.isArray(raw.customEntries) ? raw.customEntries : [],
  };
}
