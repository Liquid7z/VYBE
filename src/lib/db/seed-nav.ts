import type { NavItemRecord } from "@/lib/domain/types";

export const SEED_NAV_ITEMS: NavItemRecord[] = [
  {
    id: "discover",
    label: "Discover",
    href: "#discover",
    icon: "∞",
    kind: "discover",
    is_active: true,
    sort_order: 10,
  },
  {
    id: "ai-studio",
    label: "AI Studio",
    href: "/ai",
    icon: "",
    kind: "link",
    is_active: true,
    sort_order: 20,
  },
  {
    id: "playlists",
    label: "Playlists",
    href: "/playlists",
    icon: "",
    kind: "link",
    is_active: true,
    sort_order: 30,
  },
  {
    id: "catalog",
    label: "Catalog",
    href: "/songs",
    icon: "",
    kind: "link",
    is_active: true,
    sort_order: 40,
  },
  {
    id: "tune",
    label: "Tune",
    href: "/tune",
    icon: "",
    kind: "link",
    is_active: true,
    sort_order: 50,
  },
];
