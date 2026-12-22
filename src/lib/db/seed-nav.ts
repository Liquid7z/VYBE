import type { NavItemRecord } from "@/lib/domain/types";

export const SEED_NAV_ITEMS: NavItemRecord[] = [
  {
    id: "discover",
    label: "Discover",
    href: "/discover",
    icon: "∞",
    kind: "link",
    is_active: true,
    sort_order: 10,
  },
  {
    id: "playlists",
    label: "Playlists",
    href: "/playlists",
    icon: "♫",
    kind: "link",
    is_active: true,
    sort_order: 20,
  },
];
