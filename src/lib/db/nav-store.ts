import { SEED_NAV_ITEMS } from "@/lib/db/seed-nav";
import type { NavItemRecord } from "@/lib/domain/types";
import { createSupabaseAdminClient, isSupabaseConfigured } from "@/lib/supabase/server";

const SETTING_KEY = "nav_items";
let memoryNavItems: NavItemRecord[] | null = null;

function cloneSeeds(): NavItemRecord[] {
  return SEED_NAV_ITEMS.map((item) => ({ ...item }));
}

function normalizeList(items: NavItemRecord[]): NavItemRecord[] {
  return [...items]
    .map((item, idx) => ({
      id: item.id,
      label: item.label?.trim() || item.id,
      href: item.href?.trim() || "/",
      icon: item.icon ?? "",
      kind: item.kind === "discover" ? ("discover" as const) : ("link" as const),
      is_active: item.is_active !== false,
      sort_order: Number.isFinite(item.sort_order) ? item.sort_order : (idx + 1) * 10,
    }))
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
}

export async function readAllNavItems(): Promise<NavItemRecord[]> {
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      const { data, error } = await sb
        .from("app_settings")
        .select("value")
        .eq("key", SETTING_KEY)
        .maybeSingle();
      if (!error && Array.isArray(data?.value)) {
        return normalizeList(data.value as NavItemRecord[]);
      }
      if (!error && !data) {
        return cloneSeeds();
      }
    }
  }
  return normalizeList(memoryNavItems ?? cloneSeeds());
}

export async function readPublicNavItems(): Promise<NavItemRecord[]> {
  const all = await readAllNavItems();
  return all.filter((item) => item.is_active);
}

export async function writeAllNavItems(items: NavItemRecord[]): Promise<NavItemRecord[]> {
  const normalized = normalizeList(items);
  memoryNavItems = normalized;
  if (isSupabaseConfigured()) {
    const sb = createSupabaseAdminClient();
    if (sb) {
      await sb.from("app_settings").upsert(
        {
          key: SETTING_KEY,
          value: normalized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" },
      );
    }
  }
  return normalized;
}
