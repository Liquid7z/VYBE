"use client";

import type { SongCue } from "@/lib/domain/types";
import { loadYouTubeIframeApi, type YtPlayerInstance } from "./youtube-api";

const FATAL_YT_ERRORS = new Set([2, 100, 101, 150]);
const YT_ERROR_LABELS: Record<number, string> = {
  2: "invalid video id",
  5: "HTML5 player error",
  100: "video not found or private",
  101: "embedding disabled by owner",
  150: "embedding disabled by owner",
};

export interface DeckSnapshot {
  id: "A" | "B";
  status: "empty" | "loading" | "ready" | "live";
  cue: SongCue | null;
  videoId: string | null;
  playFull: boolean;
}

export interface EngineState {
  live: "A" | "B" | null;
  crossfading: boolean;
  paused: boolean;
  finished: boolean;
  playFullAll: boolean;
  waiting: "starting" | "loading" | null;
  decks: { A: DeckSnapshot; B: DeckSnapshot };
}

export type EngineEvent =
  | { type: "live"; deck: "A" | "B"; cue: SongCue }
  | { type: "skip"; cue: SongCue; at: number }
  | { type: "complete"; cue: SongCue; at: number; duration: number }
  | { type: "seek"; cue: SongCue; from: number; to: number; playFull: boolean }
  | { type: "playfull"; cue: SongCue; at: number }
  | { type: "paused"; cue: SongCue; at: number }
  | { type: "resumed"; cue: SongCue; at: number }
  | { type: "cut"; cue: SongCue; at: number }
  | { type: "holding"; cue: SongCue }
  | { type: "unavailable"; cue: SongCue; reasons: string[]; waited: number }
  | { type: "fallback" }
  | { type: "finished" };

interface InternalDeck {
  id: "A" | "B";
  player: YtPlayerInstance | null;
  status: "empty" | "loading" | "ready" | "live";
  role: "preload" | "live";
  cue: SongCue | null;
  idIndex: number;
  playFull: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  volumeFixed: boolean;
  fails: string[];
  retried: boolean;
  nudged: boolean;
  since: number;
}

function makeDeck(id: "A" | "B"): InternalDeck {
  return {
    id,
    player: null,
    status: "empty",
    role: "preload",
    cue: null,
    idIndex: 0,
    playFull: false,
    timer: null,
    volumeFixed: false,
    fails: [],
    retried: false,
    nudged: false,
    since: 0,
  };
}

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface PlayerEngineOptions {
  handoff?: "fade" | "stop" | "single";
  crossfadeMs?: number;
  styleHost?: boolean;
  onDeckChange?: (state: EngineState) => void;
  onEvent?: (ev: EngineEvent) => void;
  onLog?: (msg: string) => void;
}

export class PlayerEngine {
  private host: HTMLElement;
  private opts: PlayerEngineOptions;
  private decks: { A: InternalDeck; B: InternalDeck } = {
    A: makeDeck("A"),
    B: makeDeck("B"),
  };
  private queue: SongCue[] = [];
  private nextIndex = 0;
  private liveId: "A" | "B" | null = null;
  private crossfading = false;
  private paused = false;
  private pauseAfterFade = false;
  private endingSet = false;
  private playFullAll = false;
  private minDurationSec = 0;
  private awaitingStart: "A" | "B" | null = null;
  private pendingHandoff: "skip" | "exit" | "ended" | "error" | null = null;
  private ready = false;
  private started = false;
  private finished = false;
  private destroyed = false;
  private holdCut = false;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private hides = 0;
  private mode: "fade" | "stop" | "single";
  private owner: InternalDeck | null = null;
  private spare: YtPlayerInstance | null = null;
  private made: Partial<Record<"A" | "B", YtPlayerInstance>> = {};

  private onVisibility = () => {
    if (document.hidden) this.hides += 1;
  };

  constructor(host: HTMLElement, opts: PlayerEngineOptions = {}) {
    this.host = host;
    this.opts = opts;
    this.mode = opts.handoff ?? "stop";
  }

  async init(): Promise<void> {
    const YT = await loadYouTubeIframeApi();
    if (this.destroyed) return;

    if (this.opts.styleHost !== false) {
      Object.assign(this.host.style, {
        position: "fixed",
        left: "0",
        bottom: "0",
        width: "320px",
        height: "180px",
        opacity: "0",
        pointerEvents: "none",
        zIndex: "-1",
        overflow: "hidden",
      });
    }

    await Promise.all([
      this.createPlayer(YT, this.decks.A),
      this.createPlayer(YT, this.decks.B),
    ]);
    if (this.destroyed) return;

    this.made.A = this.decks.A.player ?? undefined;
    this.made.B = this.decks.B.player ?? undefined;

    if (this.mode === "single") {
      this.spare = this.decks.B.player;
      this.decks.B.player = this.decks.A.player;
    }

    this.ready = true;
    document.addEventListener("visibilitychange", this.onVisibility);
    this.tickTimer = setInterval(() => this.tick(), 200);
    this.log("Both liquid decks ready.");
    this.emit();
  }

  start(cues: SongCue[]): void {
    if (!this.ready) throw new Error("PlayerEngine.start() called before init() resolved.");
    if (this.started) return;
    this.started = true;
    this.queue = cues.slice();
    this.nextIndex = 0;

    const first = this.takeNextCue();
    if (!first) {
      this.finish("Queue is empty, nothing to play.");
      return;
    }

    const deckA = this.decks.A;
    this.liveId = "A";
    this.assign(deckA, first);
    this.load(deckA, "live");
    this.preloadNext(this.decks.B);
  }

  skip(): void {
    const live = this.liveDeck();
    if (!this.started || this.finished || !live?.cue) return;
    if (this.crossfading || this.awaitingStart) {
      this.log("Skip ignored: already transitioning tracks.");
      return;
    }
    if (this.paused) this.paused = false;
    const at = live.status === "live" ? live.player?.getCurrentTime() ?? 0 : 0;
    this.log(`SKIP ${live.cue.song_id} at ${at.toFixed(1)}s`);
    this.event({ type: "skip", cue: live.cue, at });
    this.requestHandoff("skip");
  }

  /**
   * Transitions immediately to the next queued song (e.g. after switching Mood/Context)
   * WITHOUT emitting a fake "skip" event that would corrupt the user's taste profile.
   */
  switchNow(): void {
    const live = this.liveDeck();
    if (!this.started || this.finished || !live?.cue) return;
    if (this.crossfading || this.awaitingStart) return;
    if (this.paused) this.paused = false;
    this.log(`SWITCH (mood/context) from ${live.cue.song_id}`);
    this.requestHandoff("skip");
  }

  seek(seconds: number): void {
    const live = this.liveDeck();
    if (
      !live?.player ||
      !live.cue ||
      live.status !== "live" ||
      this.finished ||
      this.crossfading ||
      this.awaitingStart
    ) {
      return;
    }
    const dur = live.player.getDuration();
    const clamped = Math.max(0, Math.min(seconds, dur > 0 ? dur - 3 : seconds));
    const from = live.player.getCurrentTime();
    const cut = this.cutPoint(live);

    if (Number.isFinite(cut) && clamped >= cut - 3) {
      live.playFull = true;
      if (this.pendingHandoff === "exit") this.pendingHandoff = null;
    }

    live.player.seekTo(clamped, true);
    this.log(
      `SEEK ${live.cue.song_id} ${from.toFixed(1)}s -> ${clamped.toFixed(1)}s${
        live.playFull ? " (now playing full)" : ""
      }`,
    );
    this.event({ type: "seek", cue: live.cue, from, to: clamped, playFull: live.playFull });
    this.emit();
  }

  setHoldCut(hold: boolean): void {
    this.holdCut = hold;
    this.emit();
  }

  applyCut(songId: string, entrySec: number, exitSec: number | null, playFull: boolean): void {
    const patch = (c: SongCue | null): SongCue | null =>
      c && c.song_id === songId
        ? { ...c, entry_sec: entrySec, exit_sec: exitSec, play_full: playFull }
        : c;

    for (const d of Object.values(this.decks)) {
      if (d.cue?.song_id === songId) {
        d.cue = patch(d.cue);
        if (d.status === "ready" && d.id !== this.liveId && !this.crossfading && d.cue) {
          try {
            d.player?.seekTo(this.startSecondsOf(d.cue), true);
          } catch {
            // ignore
          }
        }
      }
    }
    this.queue = this.queue.map((c) => patch(c)!);
    this.emit();
  }

  heldSongIds(): string[] {
    const ids = new Set<string>();
    for (const d of Object.values(this.decks)) {
      if (d.cue) ids.add(d.cue.song_id);
    }
    for (const c of this.queue.slice(this.nextIndex)) {
      ids.add(c.song_id);
    }
    return [...ids];
  }

  playFullCurrent(): void {
    this.setPlayFullAll(true);
  }

  togglePlayFullAll(): boolean {
    const next = !this.playFullAll;
    this.setPlayFullAll(next);
    return next;
  }

  setPlayFullAll(on: boolean): void {
    if (this.finished) return;
    this.playFullAll = on;
    for (const d of Object.values(this.decks)) {
      if (!d.cue) continue;
      d.playFull = on ? true : Boolean(d.cue.play_full);
      if (d.id !== this.liveId && d.status === "ready" && !this.crossfading) {
        try {
          d.player?.seekTo(this.startSecondsOf(d.cue), true);
        } catch {
          // ignore
        }
      }
    }
    if (on && this.pendingHandoff === "exit" && !this.awaitingStart) {
      this.pendingHandoff = null;
    }
    const live = this.liveDeck();
    if (live?.cue) {
      this.log(on ? "Play Full ON: all upcoming tracks will play in full." : "Play Full OFF: playing main hook sections.");
      if (on) {
        this.event({
          type: "playfull",
          cue: live.cue,
          at: live.player?.getCurrentTime?.() ?? 0,
        });
      }
    }
    this.emit();
  }

  pause(): void {
    const live = this.liveDeck();
    if (!this.started || this.finished || this.paused || !live?.cue) return;
    if (this.crossfading || this.awaitingStart) {
      this.pauseAfterFade = true;
      this.emit();
      return;
    }
    if (live.status !== "live" || !live.player) return;
    live.player.pauseVideo();
    this.paused = true;
    const at = live.player.getCurrentTime();
    this.log(`PAUSE ${live.cue.song_id} at ${at.toFixed(1)}s`);
    this.event({ type: "paused", cue: live.cue, at });
    this.emit();
  }

  resume(): void {
    this.pauseAfterFade = false;
    const live = this.liveDeck();
    if (!this.paused || !live?.player || !live.cue) return;
    this.paused = false;
    live.player.playVideo();
    const at = live.player.getCurrentTime();
    this.log(`RESUME ${live.cue.song_id} at ${at.toFixed(1)}s`);
    this.event({ type: "resumed", cue: live.cue, at });
    this.emit();
    if (this.pendingHandoff && !this.awaitingStart) {
      this.requestHandoff(this.pendingHandoff);
    }
  }

  requeue(cues: SongCue[]): void {
    if (!this.started || this.finished || this.endingSet) return;
    this.queue = cues;
    this.nextIndex = 0;
    const live = this.liveDeck();
    if (!live || this.crossfading || this.awaitingStart) return;
    const other = this.otherDeck(live.id);
    if (other.cue && cues[0]?.song_id === other.cue.song_id) {
      this.nextIndex = 1;
      return;
    }
    this.clearTimer(other);
    this.silenceIdle(other);
    this.log(`Requeued ${cues.length} songs; next up ${cues[0]?.title ?? "none"}`);
    this.preloadNext(other);
  }

  append(cues: SongCue[]): void {
    if (!this.started || this.finished || this.endingSet) return;
    const existing = new Set(this.queue.map((c) => c.song_id));
    const fresh = cues.filter((c) => !existing.has(c.song_id));
    if (!fresh.length) return;
    this.queue = [...this.queue, ...fresh];
    this.log(`Appended ${fresh.length} tracks.`);
    const live = this.liveDeck();
    if (!live || this.crossfading || this.awaitingStart) return;
    const other = this.otherDeck(live.id);
    if (!other.cue) this.preloadNext(other);
  }

  dropNext(): SongCue | null {
    const live = this.liveDeck();
    if (!live || this.finished || this.endingSet || this.crossfading || this.awaitingStart) {
      return null;
    }
    const other = this.otherDeck(live.id);
    const dropped = other.cue;
    if (!dropped) return null;
    this.clearTimer(other);
    this.silenceIdle(other);
    this.log(`Dropped from queue: ${dropped.title}`);
    this.preloadNext(other);
    return dropped;
  }

  playNext(cue: SongCue): void {
    const live = this.liveDeck();
    if (!live || this.finished) return;
    const currentNext = this.otherDeck(live.id).cue;
    const combined = [cue, ...(currentNext ? [currentNext] : []), ...this.upcoming()].filter(
      (item, idx, arr) =>
        arr.findIndex((x) => x.song_id === item.song_id) === idx &&
        item.song_id !== live.cue?.song_id,
    );
    this.requeue(combined);
  }

  upcoming(): SongCue[] {
    return this.queue.slice(this.nextIndex);
  }

  togglePause(): void {
    if (this.paused || this.pauseAfterFade) this.resume();
    else this.pause();
  }

  getState(): EngineState {
    const snap = (d: InternalDeck): DeckSnapshot => ({
      id: d.id,
      status: d.status,
      cue: d.cue,
      videoId: d.cue ? d.cue.youtube_ids[d.idIndex] ?? null : null,
      playFull: d.playFull,
    });
    return {
      live: this.liveId,
      crossfading: this.crossfading,
      paused: this.paused || this.pauseAfterFade,
      finished: this.finished,
      playFullAll: this.playFullAll,
      waiting: this.awaitingStart
        ? "starting"
        : !this.pendingHandoff || this.paused || this.finished
          ? null
          : "loading",
      decks: { A: snap(this.decks.A), B: snap(this.decks.B) },
    };
  }

  getCutAt(): number | null {
    const live = this.liveDeck();
    if (!live?.player || !live.cue || live.status !== "live") return null;
    const cut = this.cutPoint(live);
    return Number.isFinite(cut) ? cut : null;
  }

  getPosition(): { seconds: number; duration: number } | null {
    const live = this.liveDeck();
    if (!live?.player || live.status !== "live") return null;
    try {
      return {
        seconds: live.player.getCurrentTime(),
        duration: live.player.getDuration(),
      };
    } catch {
      return null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    const players = new Set([this.decks.A.player, this.decks.B.player, this.spare]);
    for (const d of Object.values(this.decks)) {
      this.clearTimer(d);
      d.player = null;
    }
    for (const p of players) {
      try {
        p?.destroy();
      } catch {
        // ignore
      }
    }
    this.spare = null;
    this.host.innerHTML = "";
  }

  private createPlayer(
    YT: { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YtPlayerInstance },
    deck: InternalDeck,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const div = document.createElement("div");
      div.id = `lc-deck-${deck.id}`;
      this.host.appendChild(div);
      const timer = setTimeout(
        () => reject(new Error(`Deck ${deck.id} did not become ready.`)),
        15000,
      );

      deck.player = new YT.Player(div, {
        width: "320",
        height: "180",
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            clearTimeout(timer);
            resolve();
          },
          onStateChange: (ev: { data: number }) => {
            const target = this.eventDeck(deck);
            if (target) this.onStateChange(target, ev.data);
          },
          onError: (ev: { data: number }) => {
            const target = this.eventDeck(deck);
            if (target) this.onError(target, ev.data);
          },
        },
      });
    });
  }

  private eventDeck(deck: InternalDeck): InternalDeck | null {
    if (this.mode === "single") return deck.id === "A" ? this.owner : null;
    const made = this.made[deck.id];
    if (!made) return deck;
    if (this.decks.A.player === made) return this.decks.A;
    if (this.decks.B.player === made) return this.decks.B;
    return null;
  }

  private silenceIdle(deck: InternalDeck): void {
    if (this.mode === "single") return;
    try {
      deck.player?.pauseVideo();
      deck.player?.mute();
    } catch {
      // ignore
    }
  }

  setMinDuration(sec: number): void {
    this.minDurationSec = Math.max(0, Math.floor(sec));
  }

  private onStateChange(deck: InternalDeck, ytState: number): void {
    if (this.destroyed || !deck.cue) return;
    if (ytState === 1) {
      // Enforce real YouTube duration guard (e.g. Discover skips any real clip < 75s)
      if (this.minDurationSec > 0 && deck.role === "live") {
        const realDur = deck.player?.getDuration?.() ?? 0;
        if (realDur > 0 && realDur < this.minDurationSec) {
          this.log(`Skipping short clip (${realDur.toFixed(0)}s < ${this.minDurationSec}s): ${deck.cue.title}`);
          this.requestHandoff("skip");
          return;
        }
      }
      if (this.awaitingStart === deck.id) {
        this.startFade(deck);
      } else if (deck.status === "loading" && deck.role === "preload") {
        this.clearTimer(deck);
        deck.player?.pauseVideo();
        deck.player?.seekTo(this.startSecondsOf(deck.cue), true);
        deck.status = "ready";
        this.log(`Deck ${deck.id} cued: ${deck.cue.title}`);
        this.emit();
        if (this.pendingHandoff) this.requestHandoff(this.pendingHandoff);
      } else if (deck.status === "loading" && deck.role === "live") {
        this.clearTimer(deck);
        deck.status = "live";
        this.log(`Deck ${deck.id} live: ${deck.cue.title}`);
        this.event({ type: "live", deck: deck.id, cue: deck.cue });
        this.emit();
      }
      return;
    }

    if (ytState === 5 && deck.status === "loading") {
      try {
        deck.player?.playVideo();
      } catch {
        // ignore
      }
      return;
    }

    if (
      ytState === 0 &&
      deck.id === this.liveId &&
      deck.status === "live" &&
      !this.crossfading
    ) {
      const dur = deck.player?.getDuration?.() ?? deck.cue.duration_sec ?? 0;
      const at = deck.player?.getCurrentTime?.() ?? dur;
      this.log(`${deck.cue.title} ended (completed).`);
      this.event({ type: "complete", cue: deck.cue, at, duration: dur });
      if (this.pendingHandoff || this.awaitingStart) this.pendingHandoff = "ended";
      else this.requestHandoff("ended");
    }
  }

  private onError(deck: InternalDeck, code: number): void {
    if (this.destroyed || !deck.cue) return;
    const vid = deck.cue.youtube_ids[deck.idIndex];
    this.log(
      `Deck ${deck.id} error ${code} (${YT_ERROR_LABELS[code] ?? "unknown"}) on ${deck.cue.title} [${vid}]`,
    );
    const reason = `e${code}`;
    const fatal = FATAL_YT_ERRORS.has(code);
    if (this.awaitingStart === deck.id) this.failIncoming(deck, reason, fatal);
    else if (deck.status === "loading") this.retryOrNext(deck, reason, fatal);
    else if (deck.id === this.liveId && deck.status === "live") this.requestHandoff("error");
    else if (deck.status === "ready") this.retryOrNext(deck, reason, fatal);
  }

  private assign(deck: InternalDeck, cue: SongCue): void {
    deck.cue = cue;
    deck.idIndex = 0;
    deck.playFull = this.playFullAll || Boolean(cue.play_full);
    deck.volumeFixed = false;
    deck.fails = [];
    deck.retried = false;
    deck.nudged = false;
    deck.since = performance.now();
  }

  private load(deck: InternalDeck, role: "preload" | "live"): void {
    const cue = deck.cue;
    const player = deck.player;
    if (!cue || !player) return;
    const vid = cue.youtube_ids[deck.idIndex];
    this.clearTimer(deck);
    deck.role = role;

    if (this.mode === "single") {
      if (role === "preload") {
        deck.status = "ready";
        this.emit();
        if (this.pendingHandoff && !this.awaitingStart) {
          this.requestHandoff(this.pendingHandoff);
        }
        return;
      }
      this.owner = deck;
    }

    deck.status = "loading";
    if (role === "preload") {
      player.mute();
      player.setVolume(0);
    } else {
      player.unMute();
      player.setVolume(100);
    }

    player.loadVideoById({ videoId: vid, startSeconds: this.startSecondsOf(cue) });
    player.playVideo();
    this.arm(deck, 20000, () => {
      this.log(`Deck ${deck.id} timed out loading ${cue.title} [${vid}]`);
      this.retryOrNext(deck, "load", false);
    });
    this.emit();
  }

  private arm(deck: InternalDeck, delayMs: number, fn: () => void): void {
    this.clearTimer(deck);
    const snapHides = this.hides;
    deck.timer = setTimeout(() => {
      deck.timer = null;
      if (this.destroyed) return;
      if (document.hidden || this.hides !== snapHides) {
        this.arm(deck, delayMs, fn);
        return;
      }
      fn();
    }, delayMs);
  }

  private retryOrNext(deck: InternalDeck, reason: string, fatal: boolean): void {
    this.clearTimer(deck);
    const cue = deck.cue;
    if (!cue) return;
    deck.fails.push(reason);
    const isLast = deck.idIndex >= cue.youtube_ids.length - 1;
    if (!fatal && !deck.retried && (reason === "start" || isLast)) {
      deck.retried = true;
      this.log(`Deck ${deck.id} retrying ${cue.title} (${reason})`);
      this.load(deck, deck.role);
      return;
    }
    this.nextSource(deck);
  }

  private nextSource(deck: InternalDeck): void {
    this.clearTimer(deck);
    const cue = deck.cue;
    if (!cue) return;
    deck.idIndex += 1;
    deck.retried = false;
    if (deck.idIndex < cue.youtube_ids.length) {
      this.log(`Deck ${deck.id} fallback source ${deck.idIndex + 1}/${cue.youtube_ids.length}`);
      this.load(deck, deck.role);
      return;
    }

    this.log(`No playable source for ${cue.title} (${deck.fails.join(", ")}), skipping.`);
    this.event({
      type: "unavailable",
      cue,
      reasons: deck.fails.slice(),
      waited: (performance.now() - deck.since) / 1000,
    });
    if (deck.role === "live") {
      deck.status = "empty";
      deck.cue = null;
      this.emit();
      this.requestHandoff("error");
    } else {
      this.preloadNext(deck);
    }
  }

  private preloadNext(deck: InternalDeck): void {
    const next = this.takeNextCue();
    if (!next) {
      deck.status = "empty";
      deck.cue = null;
      this.emit();
      if (this.pendingHandoff === "ended" || this.pendingHandoff === "error") {
        this.finish("End of queue.");
      }
      this.pendingHandoff = null;
      return;
    }
    this.assign(deck, next);
    this.load(deck, "preload");
  }

  private takeNextCue(): SongCue | null {
    return this.nextIndex < this.queue.length ? this.queue[this.nextIndex++] : null;
  }

  private startSecondsOf(cue: SongCue): number {
    return this.playFullAll || cue.play_full ? 0 : cue.entry_sec;
  }

  private tick(): void {
    if (!this.destroyed) this.keepLiveAudible();
    if (
      this.destroyed ||
      this.finished ||
      this.paused ||
      this.endingSet ||
      this.crossfading ||
      this.awaitingStart ||
      this.pendingHandoff
    ) {
      return;
    }

    const live = this.liveDeck();
    if (!live?.player || !live.cue || live.status !== "live") return;
    const t = live.player.getCurrentTime();
    const cut = this.cutPoint(live);

    if (t >= cut && this.otherDeck(live.id).status === "empty") {
      this.log(`Ending set: ${live.cue.title} at ${fmtSec(t)}`);
      this.endSetWithFade(live);
      return;
    }

    if (t >= cut) {
      this.log(`Cutting ${live.cue.title} at ${fmtSec(t)}`);
      this.event({ type: "cut", cue: live.cue, at: t });
      this.requestHandoff("exit");
    }
  }

  private keepLiveAudible(): void {
    if (this.finished || this.paused || this.endingSet || this.crossfading || this.awaitingStart) {
      return;
    }
    const live = this.liveDeck();
    const player = live?.player;
    if (!live || !player || live.status !== "live" || typeof player.getVolume !== "function") {
      return;
    }
    const muted = player.isMuted();
    const vol = player.getVolume();
    if (muted || vol < 100) {
      if (!live.volumeFixed) {
        this.log(`Volume restored on ${live.cue?.title} (was ${muted ? "muted" : vol})`);
      }
      live.volumeFixed = true;
      player.unMute();
      player.setVolume(100);
    }
  }

  private cutPoint(deck: InternalDeck): number {
    const dur = deck.player?.getDuration() ?? 0;
    const safeEnd = dur > 0 ? dur - 1.5 : Infinity;
    const exit = deck.cue?.exit_sec ?? null;
    if (deck.playFull || exit === null || this.holdCut) return safeEnd;
    return Math.min(exit, safeEnd);
  }

  private requestHandoff(reason: "skip" | "exit" | "ended" | "error"): void {
    if (this.finished || this.crossfading || this.awaitingStart) return;
    if (this.paused) {
      this.pendingHandoff = reason;
      return;
    }
    const nextDeck = this.liveId ? this.otherDeck(this.liveId) : this.decks.B;
    if (nextDeck.status === "ready") {
      this.startIncoming(nextDeck, reason);
    } else if (nextDeck.status === "loading") {
      this.pendingHandoff = reason;
      this.log(`Next track buffering; holding current (${reason}).`);
      const live = this.liveDeck();
      if (live?.cue && live.status === "live") this.event({ type: "holding", cue: live.cue });
      this.emit();
    } else if (reason !== "exit") {
      this.liveDeck()?.player?.pauseVideo();
      this.finish("End of queue.");
    }
  }

  private startIncoming(deck: InternalDeck, reason: "skip" | "exit" | "ended" | "error"): void {
    this.pendingHandoff = reason;
    this.awaitingStart = deck.id;
    deck.nudged = false;
    this.playIncoming(deck);
    this.emit();
  }

  private playIncoming(deck: InternalDeck): void {
    const player = deck.player;
    if (!player || !deck.cue) return;

    if (this.mode === "single") {
      this.owner = deck;
      player.unMute();
      player.setVolume(100);
      player.loadVideoById({
        videoId: deck.cue.youtube_ids[deck.idIndex],
        startSeconds: this.startSecondsOf(deck.cue),
      });
      this.arm(deck, 12000, () => this.fallBackToTwoPlayers(deck));
      return;
    }

    if (this.mode === "stop") {
      const live = this.liveDeck();
      if (live && live !== deck) live.player?.pauseVideo();
      player.setVolume(100);
    } else {
      player.setVolume(0);
    }

    player.unMute();
    player.playVideo();
    this.arm(deck, 6000, () => {
      if (!deck.nudged) {
        deck.nudged = true;
        this.log(`Deck ${deck.id} slow to start; nudging again.`);
        this.playIncoming(deck);
        return;
      }
      this.log(`Deck ${deck.id} failed to start in time.`);
      this.failIncoming(deck, "start", false);
    });
  }

  private failIncoming(deck: InternalDeck, reason: string, fatal: boolean): void {
    this.clearTimer(deck);
    this.awaitingStart = null;
    if (this.mode !== "single") deck.player?.mute();
    if (this.mode === "stop") {
      const live = this.liveDeck();
      if (live && live !== deck && live.status === "live" && this.pendingHandoff !== "ended") {
        live.player?.playVideo();
      }
    }
    this.retryOrNext(deck, reason, fatal);
  }

  private fallBackToTwoPlayers(deck: InternalDeck): void {
    this.log(`Single-deck fallback triggered on ${deck.cue?.title}; switching to two players.`);
    this.awaitingStart = null;
    if (!this.spare) {
      this.failIncoming(deck, "start", false);
      return;
    }
    this.mode = "stop";
    const deckAPlayer = this.decks.A.player;
    try {
      deckAPlayer?.stopVideo();
    } catch {
      // ignore
    }
    deck.player = this.spare;
    this.otherDeck(deck.id).player = deckAPlayer;
    this.spare = null;
    this.owner = null;
    this.event({ type: "fallback" });
    deck.retried = false;
    deck.nudged = false;
    this.load(deck, "preload");
  }

  private startFade(incoming: InternalDeck): void {
    this.clearTimer(incoming);
    this.awaitingStart = null;
    this.pendingHandoff = null;
    const outgoing = this.liveDeck();

    incoming.status = "live";
    incoming.role = "live";
    this.liveId = incoming.id;
    this.crossfading = this.mode === "fade";

    this.log(`Playing single official track: ${incoming.cue?.title} on deck ${incoming.id}`);
    if (incoming.cue) this.event({ type: "live", deck: incoming.id, cue: incoming.cue });
    this.emit();

    if (this.mode !== "fade" || (this.opts.crossfadeMs ?? 0) <= 0) {
      if (outgoing && outgoing !== incoming) {
        try {
          outgoing.player?.pauseVideo();
          outgoing.player?.mute();
        } catch {
          // ignore
        }
      }
      this.endFade(outgoing && outgoing !== incoming ? outgoing : null);
      return;
    }

    const fadeMs = this.opts.crossfadeMs ?? 1500;
    const startedAt = performance.now();
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => {
      const p = Math.min(1, (performance.now() - startedAt) / fadeMs);
      incoming.player?.setVolume(Math.round(100 * Math.sin((p * Math.PI) / 2)));
      if (outgoing && outgoing !== incoming) {
        outgoing.player?.setVolume(Math.round(100 * Math.cos((p * Math.PI) / 2)));
      }
      if (p >= 1) {
        if (this.fadeTimer) clearInterval(this.fadeTimer);
        this.fadeTimer = null;
        this.endFade(outgoing && outgoing !== incoming ? outgoing : null);
      }
    }, 40);
  }

  private endFade(outgoing: InternalDeck | null): void {
    this.crossfading = false;
    const live = this.liveDeck();
    live?.player?.unMute();
    live?.player?.setVolume(100);
    if (this.pauseAfterFade) {
      this.pauseAfterFade = false;
      queueMicrotask(() => this.pause());
    }
    if (outgoing) {
      this.silenceIdle(outgoing);
      outgoing.status = "empty";
      outgoing.cue = null;
      this.emit();
      this.preloadNext(outgoing);
    } else {
      this.emit();
    }
  }

  private endSetWithFade(live: InternalDeck): void {
    this.endingSet = true;
    const startedAt = performance.now();
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => {
      if (this.paused) return;
      const p = Math.min(1, (performance.now() - startedAt) / 3000);
      live.player?.setVolume(Math.round(100 * Math.cos((p * Math.PI) / 2)));
      if (p >= 1) {
        if (this.fadeTimer) clearInterval(this.fadeTimer);
        this.fadeTimer = null;
        live.player?.pauseVideo();
        this.finish("End of set.");
      }
    }, 40);
  }

  private finish(reason: string): void {
    if (this.finished) return;
    this.finished = true;
    this.pendingHandoff = null;
    this.log(reason);
    this.event({ type: "finished" });
    this.emit();
  }

  private liveDeck(): InternalDeck | null {
    return this.liveId ? this.decks[this.liveId] : null;
  }

  private otherDeck(id: "A" | "B"): InternalDeck {
    return this.decks[id === "A" ? "B" : "A"];
  }

  private clearTimer(deck: InternalDeck): void {
    if (deck.timer) clearTimeout(deck.timer);
    deck.timer = null;
  }

  private emit(): void {
    if (this.destroyed) return;
    this.host.dataset.live = this.liveId ?? "";
    this.opts.onDeckChange?.(this.getState());
  }

  private log(msg: string): void {
    if (!this.destroyed) this.opts.onLog?.(msg);
  }

  private event(ev: EngineEvent): void {
    if (!this.destroyed) this.opts.onEvent?.(ev);
  }
}
