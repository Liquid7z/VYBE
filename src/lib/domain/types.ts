export type TimeVibe = "bangers" | "warmup" | "peak" | "winddown";
export type CrowdSize = "small" | "medium" | "large";
export type OccasionId =
  | "mehendi"
  | "haldi"
  | "sangeet"
  | "cocktail"
  | "baraat"
  | "afterparty";
export type XmasKindId = "party" | "eve" | "santa" | "all";
export type ChromeModeId = "warehouse" | "afterhours" | "sunset" | "cyber";

export interface SongCue {
  song_id: string;
  title: string;
  artist: string;
  youtube_ids: string[];
  preview_url?: string | null;
  artwork_url?: string | null;
  duration_sec: number;
  entry_sec: number;
  exit_sec: number | null;
  play_full: boolean;
  era: string;
  language: string;
  subtype: string;
  energy: number;
  tags: string[];
  style: string;
  unsure?: boolean;
  fame?: number;
  heat?: number[];
  source?: string;
  is_active?: boolean;
  r?: string;
  dj_note?: string;
}

export interface CategorySubtype {
  id: string;
  label: string;
}

export interface CategoryRecord {
  id: string;
  label: string;
  description: string;
  accent: string;
  subtypes: CategorySubtype[];
  is_active: boolean;
  is_new?: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  song_count?: number;
}

export type PartyModeKind = "ai" | "preset" | "occasion" | "link";

export interface NavItemRecord {
  id: string;
  label: string;
  href: string;
  icon?: string;
  kind: "discover" | "link";
  is_active: boolean;
  sort_order: number;
}

export interface PartyModeOption {
  id: string;
  label: string;
  hint: string;
  time: TimeVibe;
  languages: string[];
  subtypes?: string[];
  accent: string;
  target?: number;
  share?: number;
  tags?: string[];
}

export interface PartyModeRecord {
  id: string;
  label: string;
  kind: PartyModeKind;
  description: string;
  accent: string;
  href?: string | null;
  ai_presets: string[];
  options: PartyModeOption[];
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ActiveSessionRecord {
  session_id: string;
  events_count: number;
  plays_count: number;
  skips_count: number;
  last_event_at: string;
  last_song_id: string | null;
  last_song_title: string | null;
  last_type: string;
  traffic_source: string | null;
  is_online: boolean;
}

export interface PartyAnswers {
  languages: string[];
  subtypes: string[];
  time: TimeVibe;
  crowd?: CrowdSize;
  artists?: string[];
  occasion?: OccasionId | null;
  christmas?: XmasKindId | string | null;
  chrome_mode?: ChromeModeId | null;
  ai_prompt?: string | null;
  recent_played?: string[];
}

export interface SetBuildResponse {
  cues: SongCue[];
  fillers: string[];
  note: string | null;
  more: string | null;
  pass?: string | null;
  arc_summary?: string | null;
}

export interface ArtistCount {
  name: string;
  count: number;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  role: "user" | "admin";
  is_curator?: boolean;
  subscription_tier?: "free" | "pro";
  is_active?: boolean;
  last_seen_at?: string | null;
  saved_sets_count?: number;
  use_case: string | null;
  traffic_source: string | null;
  created_at: string;
  updated_at: string;
}

export interface SavedSongEntry {
  song_id: string;
  title: string;
  artist: string;
  skipped?: boolean;
  r?: string;
}

export interface SavedSet {
  id: string;
  user_id: string;
  name: string | null;
  answers: PartyAnswers;
  songs: SavedSongEntry[];
  city: string | null;
  created_at: string;
  updated_at: string;
}

export interface SmartPlaylistRules {
  languages?: string[];
  subtypes?: string[];
  tags?: string[];
  energy_min?: number;
  energy_max?: number;
  era?: string | null;
  time?: TimeVibe;
  crowd?: CrowdSize;
  sort_strategy?: "energy_arc" | "bangers_first" | "chill_wave" | "fame" | "shuffle" | "most_played";
  max_tracks?: number;
}

export interface SmartPlaylist {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  mode: "curated" | "smart" | "ai";
  accent: string;
  rules: SmartPlaylistRules;
  pinned_song_ids: string[];
  is_featured: boolean;
  is_new?: boolean;
  sort_order?: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  song_count?: number;
}

export interface TuneVoteRecord {
  id: string;
  song_id: string;
  session_id: string;
  vote_type: "start" | "end" | "seek";
  proposed_sec: number;
  confirmed: boolean;
  status: "pending" | "applied" | "dismissed";
  created_at: string;
}

export interface SongRequestRecord {
  id: string;
  text: string;
  session_id: string;
  source: string;
  status: "pending" | "fulfilled" | "archived";
  fulfilled_song_id: string | null;
  created_at: string;
}

export interface PlaybackEventRecord {
  id: string;
  session_id: string;
  type: string;
  song_id: string | null;
  video_id: string | null;
  at_sec: number | null;
  from_sec: number | null;
  to_sec: number | null;
  lang: string | null;
  traffic_source: string | null;
  pass_token: string | null;
  ago_sec: number | null;
  created_at: string;
}

export interface AiPartySessionRecord {
  id: string;
  user_id: string | null;
  session_id: string;
  prompt: string;
  parsed_intent: Record<string, unknown>;
  arc_summary: string;
  cue_ids: string[];
  provider: string;
  created_at: string;
}

export interface AdminAuditRecord {
  id: string;
  admin_email: string;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface AppSettings {
  free_sets_limit: number;
  crossfade_ms: number;
  instant_learn_enabled: boolean;
  ai_mode_enabled: boolean;
  guest_mode_enabled: boolean;
}
