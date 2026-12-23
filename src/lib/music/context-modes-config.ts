import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

export const CONTEXT_MODES_CONFIG_KEY = "context_modes_config";

export interface ContextModesConfig {
  riders: boolean;
  room: boolean;
  party: boolean;
}

export const DEFAULT_CONTEXT_MODES_CONFIG: ContextModesConfig = {
  riders: true,
  room: true,
  party: true,
};

export async function readContextModesConfig(): Promise<ContextModesConfig> {
  if (!isSupabaseConfigured()) return DEFAULT_CONTEXT_MODES_CONFIG;
  const sb = createSupabaseAdminClient();
  if (!sb) return DEFAULT_CONTEXT_MODES_CONFIG;
  const { data } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", CONTEXT_MODES_CONFIG_KEY)
    .maybeSingle();
  if (!data?.value || typeof data.value !== "object") return DEFAULT_CONTEXT_MODES_CONFIG;
  const raw = data.value as Partial<ContextModesConfig>;
  return {
    riders: raw.riders !== false,
    room: raw.room !== false,
    party: raw.party !== false,
  };
}
