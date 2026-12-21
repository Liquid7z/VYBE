import { OCCASIONS, XMAS_KINDS } from "@/lib/domain/catalog-meta";
import type { PartyModeRecord } from "@/lib/domain/types";

const DEFAULT_TS = "2026-12-21T00:00:00.000Z";

export const DEFAULT_AI_PRESETS: string[] = [
  "Rooftop cyber-chrome party: English EDM & Pop warming into peak Hindi Dance & Punjabi Bangers",
  "Intimate 2AM apartment lounge: Hindi Sufi, Romantic and English Love",
  "Full-tilt Sangeet & Baraat night: Bollywood wedding anthems, Punjabi dhol & Garba",
  "South Mass & Kuthu overload: Tamil and Telugu high-energy dancefloor cuts",
  "Regional underground fusion: Marathi Zingaat, Haryanvi, Bhojpuri & Rajasthani heat",
];

export const SEED_PARTY_MODES: PartyModeRecord[] = [
  {
    id: "ai-architect",
    label: "✦ AI Architect",
    kind: "ai",
    description: "Describe the vibe in your own words and synthesize a hook-aligned set.",
    accent: "#c4b5fd",
    href: "/ai",
    ai_presets: DEFAULT_AI_PRESETS,
    options: [],
    is_active: true,
    sort_order: 10,
    created_at: DEFAULT_TS,
    updated_at: DEFAULT_TS,
  },
  {
    id: "christmas",
    label: "Christmas",
    kind: "preset",
    description: "Seamless audio-only holiday sets fused straight into the drop.",
    accent: "#fda4af",
    href: null,
    ai_presets: [],
    options: XMAS_KINDS.map((k) => ({
      id: k.id,
      label: k.label,
      hint: k.hint,
      time: k.time,
      languages: [...k.languages],
      accent: k.accent,
      share: k.share,
      tags: ["christmas"],
    })),
    is_active: true,
    sort_order: 20,
    created_at: DEFAULT_TS,
    updated_at: DEFAULT_TS,
  },
  {
    id: "shaadi",
    label: "Shaadi",
    kind: "occasion",
    description: "Tailored energy curve & wedding hooks queued automatically.",
    accent: "#fcd34d",
    href: null,
    ai_presets: [],
    options: OCCASIONS.map((o) => ({
      id: o.id,
      label: o.label,
      hint: o.hint,
      time: o.time,
      languages:
        o.id === "cocktail" || o.id === "afterparty"
          ? ["hindi", "punjabi", "english"]
          : ["hindi", "punjabi"],
      accent: o.accent,
      target: o.target,
      tags: ["wedding"],
    })),
    is_active: true,
    sort_order: 30,
    created_at: DEFAULT_TS,
    updated_at: DEFAULT_TS,
  },
  {
    id: "smart-lists",
    label: "Smart Lists",
    kind: "link",
    description: "Jump straight into curated & rule-driven intelligent playlists.",
    accent: "#a19e99",
    href: "/playlists",
    ai_presets: [],
    options: [],
    is_active: true,
    sort_order: 40,
    created_at: DEFAULT_TS,
    updated_at: DEFAULT_TS,
  },
];
