"use client";

import { INSTANT_LEARN_LANGUAGES } from "@/lib/domain/catalog-meta";

export const FROM_PARAM = "lc_from";
export const SHOW_PLAYER_TILE = false;
const RECENT_PLAYED_KEY = "lc.recentPlayed";
const RECENT_PLAYED_V2_KEY = "lc.recentPlayedV2";
const RECENT_TTL_MS = 24 * 60 * 60 * 1000; // 24h hard anti-repeat cooldown
const HISTORY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day soft cooldown & transition memory
const SKIP_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day skip preference window

let activeUserScope = "anon";
export function setActiveTelemetryUser(uid: string | null | undefined): void {
  activeUserScope = uid && uid.trim() ? uid.trim().slice(0, 48) : "anon";
}
function scopedKey(base: string): string {
  return activeUserScope === "anon" ? base : `${base}:${activeUserScope}`;
}

export interface RecentPlayEntry {
  id: string;
  at: number;
}

export function recordRecentlyPlayed(song: { song_id: string }): void {
  if (!song?.song_id) return;
  try {
    const now = Date.now();
    const rawV2 = JSON.parse(localStorage.getItem(scopedKey(RECENT_PLAYED_V2_KEY)) ?? "[]") as RecentPlayEntry[];
    const freshV2 = (Array.isArray(rawV2) ? rawV2 : []).filter(
      (x) =>
        x?.id &&
        typeof x.at === "number" &&
        now - x.at < HISTORY_TTL_MS &&
        x.id !== song.song_id,
    );
    const nextV2 = [{ id: song.song_id, at: now }, ...freshV2].slice(0, 400);
    localStorage.setItem(scopedKey(RECENT_PLAYED_V2_KEY), JSON.stringify(nextV2));
    localStorage.setItem(
      scopedKey(RECENT_PLAYED_KEY),
      JSON.stringify(
        nextV2
          .filter((x) => now - x.at < RECENT_TTL_MS)
          .map((x) => x.id)
          .slice(0, 150),
      ),
    );
  } catch {
    // ignore
  }
}

export function getRecentPlayHistory(): RecentPlayEntry[] {
  try {
    const now = Date.now();
    const rawV2 = JSON.parse(localStorage.getItem(scopedKey(RECENT_PLAYED_V2_KEY)) ?? "[]") as unknown;
    if (!Array.isArray(rawV2)) return [];
    return rawV2
      .filter(
        (x): x is RecentPlayEntry =>
          Boolean(
            x &&
              typeof x === "object" &&
              "id" in x &&
              "at" in x &&
              typeof (x as { id: unknown }).id === "string" &&
              typeof (x as { at: unknown }).at === "number" &&
              now - (x as { at: number }).at < HISTORY_TTL_MS,
          ),
      )
      .slice(0, 350);
  } catch {
    return [];
  }
}

export function getLastPlayedSongId(): string | null {
  const skipped = new Set(getRecentlySkippedIds());
  const hist = getRecentPlayHistory();
  const unskipped = hist.find((h) => !skipped.has(h.id));
  return unskipped?.id ?? hist[0]?.id ?? null;
}

export function getRecentlyPlayedIds(): string[] {
  try {
    const now = Date.now();
    const hist = getRecentPlayHistory();
    if (hist.length) {
      const hardIds = hist.filter((x) => now - x.at < RECENT_TTL_MS).map((x) => x.id);
      if (hardIds.length) return [...new Set(hardIds)].slice(0, 150);
    }
    const raw = JSON.parse(localStorage.getItem(scopedKey(RECENT_PLAYED_KEY)) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === "string").slice(0, 150);
  } catch {
    return [];
  }
}

export function getRecentlySkippedIds(): string[] {
  try {
    const now = Date.now();
    const raw = JSON.parse(localStorage.getItem(scopedKey("lc.skips")) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    const ids = raw
      .filter((x): x is { song_id: string; ts?: string } => {
        if (!x || typeof x !== "object" || !("song_id" in x)) return false;
        const ts = (x as { ts?: string }).ts;
        if (ts) {
          const parsed = Date.parse(ts);
          if (Number.isFinite(parsed) && now - parsed > SKIP_TTL_MS) return false;
        }
        return true;
      })
      .map((x) => x.song_id);
    return [...new Set(ids)].slice(0, 100);
  } catch {
    return [];
  }
}

export function detectInApp(ua?: string): { app: string; os: "android" | "ios" | "other" } | null {
  const nav = ua ?? (typeof navigator === "undefined" ? "" : navigator.userAgent);
  const app = /Instagram/i.test(nav)
    ? "instagram"
    : /FBAN|FBAV|FB_IAB|FBIOS/i.test(nav)
      ? "facebook"
      : /Snapchat/i.test(nav)
        ? "snapchat"
        : /LinkedInApp/i.test(nav)
          ? "linkedin"
          : null;
  if (!app) return null;
  return {
    app,
    os: /Android/i.test(nav) ? "android" : /iPhone|iPad|iPod/i.test(nav) ? "ios" : "other",
  };
}

export function isIOS(): boolean {
  try {
    const ua = navigator.userAgent;
    return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  } catch {
    return false;
  }
}

export function sessionId(): string {
  try {
    let s = localStorage.getItem("lc.session");
    if (!s) {
      s = Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem("lc.session", s);
    }
    return s;
  } catch {
    return "anon";
  }
}

export function trafficSource(): string | null {
  try {
    const raw = JSON.parse(localStorage.getItem("lc.src") ?? "null") as {
      src: string;
      at: number;
    } | null;
    return raw && Date.now() - raw.at <= 2592000000 ? raw.src : null;
  } catch {
    return null;
  }
}

export function captureSource(): void {
  try {
    const params = new URLSearchParams(window.location.search);
    const utm = [params.get("utm_source"), params.get("utm_campaign"), params.get("utm_content")]
      .filter(Boolean)
      .join("/")
      .slice(0, 80);
    const from =
      params.get(FROM_PARAM)?.replace(/[^\w]/g, "").slice(0, 20) || detectInApp()?.app || null;
    const s = params.get("s")?.replace(/[^\w.-]/g, "").slice(0, 40) || null;
    const src = utm || ([from, s].filter(Boolean).join("/") || null);
    if (src) {
      localStorage.setItem("lc.src", JSON.stringify({ src, at: Date.now() }));
    }
  } catch {
    // ignore
  }
}

let savedPass: string | null = null;
export function savePass(pass: string): void {
  savedPass = pass;
  try {
    localStorage.setItem("lc.pass", pass);
  } catch {
    // ignore
  }
}

interface QueuedEvent {
  type: string;
  idempotency_key?: string | null;
  song_id?: string | null;
  title?: string | null;
  artist?: string | null;
  video_id?: string | null;
  at_sec?: number | null;
  from_sec?: number | null;
  to_sec?: number | null;
  listened_sec?: number | null;
  duration_sec?: number | null;
  completion_pct?: number | null;
  playback_source?: string | null;
  mood_context?: string | null;
  language_context?: string | null;
  lang?: string | null;
  t: number;
}

const eventQueue: QueuedEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let listenersBound = false;
const IMMEDIATE_TYPES = new Set(["start", "tune", "tune-end", "inapp-start"]);

function flushEvents(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (eventQueue.length === 0) return;
  const now = Date.now();
  const payload = eventQueue.splice(0, eventQueue.length).map(({ t, ...rest }) => ({
    ...rest,
    ago_sec: Math.max(0, Math.round((now - t) / 1000)),
  }));
  let pass = savedPass;
  if (!pass) {
    try {
      pass = localStorage.getItem("lc.pass");
    } catch {
      pass = null;
    }
  }
  try {
    fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        events: payload,
        session: sessionId(),
        src: trafficSource(),
        pass,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export function reportEvent(ev: Omit<QueuedEvent, "t">): void {
  try {
    const idempotencyKey =
      ev.idempotency_key ||
      `${activeUserScope}:${ev.type}:${ev.song_id ?? "ctx"}:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    eventQueue.push({ ...ev, idempotency_key: idempotencyKey, t: Date.now() });
    if (!listenersBound) {
      listenersBound = true;
      window.addEventListener("pagehide", flushEvents);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flushEvents();
      });
    }
    const instant = ev.type === "seek" && Boolean(ev.lang && INSTANT_LEARN_LANGUAGES.has(ev.lang));
    if (IMMEDIATE_TYPES.has(ev.type) || instant || eventQueue.length >= 25) {
      flushEvents();
      return;
    }
    if (!flushTimer) flushTimer = setTimeout(flushEvents, 15000);
  } catch {
    // ignore
  }
}

export function logJump(songId: string, fromSec: number, toSec: number): void {
  try {
    const arr = JSON.parse(localStorage.getItem("lc.jumps") ?? "[]") as unknown[];
    arr.push({
      song_id: songId,
      from_sec: Math.round(fromSec),
      to_sec: Math.round(toSec),
      ts: new Date().toISOString(),
    });
    localStorage.setItem("lc.jumps", JSON.stringify(arr.slice(-200)));
  } catch {
    // ignore
  }
}

export function logSkip(songId: string, atSec: number): void {
  try {
    const key = scopedKey("lc.skips");
    const arr = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown[];
    arr.push({
      song_id: songId,
      at_sec: Math.round(atSec * 10) / 10,
      ts: new Date().toISOString(),
    });
    localStorage.setItem(key, JSON.stringify(arr.slice(-200)));
  } catch {
    // ignore
  }
}

export function reportIosVote(variant: number, answer: string, songNo: number): void {
  try {
    fetch("/api/vote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionId(), variant, answer, song_no: songNo }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let released = false;
  const acquire = async () => {
    if (!released && document.visibilityState === "visible" && "wakeLock" in navigator) {
      try {
        lock = await navigator.wakeLock.request("screen");
      } catch {
        // ignore
      }
    }
  };
  const onVis = () => void acquire();
  void acquire();
  document.addEventListener("visibilitychange", onVis);
  return () => {
    released = true;
    document.removeEventListener("visibilitychange", onVis);
    lock?.release().catch(() => {});
  };
}

export function warnBeforeUnload(): () => void {
  // Intentionally allow clean browser refresh without a "Leave site?" prompt.
  return () => {};
}

const LAST_DISCOVER_BATCH_KEY = "lc.lastDiscoverBatch";

export function recordLastDiscoverBatch(ids: string[]): void {
  try {
    const clean = [...new Set(ids.filter(Boolean))].slice(0, 60);
    localStorage.setItem(scopedKey(LAST_DISCOVER_BATCH_KEY), JSON.stringify(clean));
  } catch {
    // ignore
  }
}

export function getLastDiscoverBatchIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(scopedKey(LAST_DISCOVER_BATCH_KEY)) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, 60);
  } catch {
    return [];
  }
}
