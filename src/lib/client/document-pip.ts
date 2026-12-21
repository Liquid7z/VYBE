"use client";

export interface PipPlayerSnapshot {
  title: string;
  artist: string;
  artworkUrl?: string | null;
  language?: string;
  isPaused: boolean;
  isLiked: boolean;
  positionSec: number;
  durationSec: number;
}

export interface PipPlayerCallbacks {
  onTogglePause: () => void;
  onSkip: () => void;
  onToggleLike: () => void;
  onClose?: () => void;
}

interface DocumentPiP {
  requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

function getDocumentPiP(): DocumentPiP | null {
  if (typeof window === "undefined") return null;
  const pip = (window as unknown as { documentPictureInPicture?: DocumentPiP })
    .documentPictureInPicture;
  return pip && typeof pip.requestWindow === "function" ? pip : null;
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function isDocumentPiPSupported(): boolean {
  return Boolean(getDocumentPiP());
}

export class FloatingMiniPlayer {
  private win: Window | null = null;
  private cb: PipPlayerCallbacks;

  constructor(callbacks: PipPlayerCallbacks) {
    this.cb = callbacks;
  }

  isOpen(): boolean {
    return Boolean(this.win && !this.win.closed);
  }

  async open(initial: PipPlayerSnapshot): Promise<boolean> {
    if (this.isOpen()) {
      this.update(initial);
      this.win?.focus();
      return true;
    }

    const pip = getDocumentPiP();
    try {
      if (pip) {
        this.win = await pip.requestWindow({ width: 310, height: 396 });
      } else {
        this.win = window.open(
          "",
          "vybe-mini-player",
          "width=310,height=410,menubar=no,toolbar=no,location=no,status=no,resizable=yes",
        );
      }
    } catch {
      return false;
    }

    if (!this.win) return false;
    this.mountShell(this.win);
    this.win.addEventListener("pagehide", () => {
      this.win = null;
      this.cb.onClose?.();
    });
    this.update(initial);
    return true;
  }

  close(): void {
    try {
      this.win?.close();
    } catch {
      // ignore
    }
    this.win = null;
  }

  private mountShell(w: Window): void {
    const doc = w.document;
    doc.title = "VYBE Mini Player";
    doc.head.innerHTML = `
      <meta name="viewport" content="width=device-width,initial-scale=1" />
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
          height: 100%;
          width: 100%;
          overflow: hidden;
          font-family: Inter, system-ui, -apple-system, sans-serif;
          background: #0d0d11;
          color: #f5f0e8;
        }
        .wrap {
          position: relative;
          display: flex;
          flex-direction: column;
          height: 100%;
          padding: 14px;
          background: radial-gradient(circle at 50% 25%, rgba(196,181,253,0.22), #0d0d11 70%);
        }
        .art-box {
          position: relative;
          width: 100%;
          aspect-ratio: 1 / 1;
          max-height: 256px;
          margin: 0 auto;
          border-radius: 16px;
          overflow: hidden;
          background: conic-gradient(from 0deg, #1a1824, #3b3154, #1a1824, #c4b5fd55, #1a1824);
          border: 1px solid rgba(245,240,232,0.16);
          box-shadow: 0 14px 36px rgba(0,0,0,0.55);
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .art-box img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .art-fallback {
          font-size: 46px;
          color: #ede9fe;
          font-weight: 700;
          letter-spacing: -0.04em;
        }
        .art-overlay {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(10,10,12,0.38);
          opacity: 0;
          transition: opacity 0.18s ease;
          font-size: 32px;
          color: #fff;
        }
        .art-box:hover .art-overlay,
        .art-box[data-paused="true"] .art-overlay {
          opacity: 1;
        }
        .meta-row {
          margin-top: 12px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        .meta {
          min-width: 0;
          flex: 1;
        }
        .title {
          font-size: 16px;
          font-weight: 700;
          color: #f5f0e8;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          letter-spacing: -0.02em;
        }
        .artist {
          margin-top: 2px;
          font-size: 12px;
          color: #a19e99;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .icon-btn {
          width: 34px;
          height: 34px;
          flex-shrink: 0;
          border-radius: 999px;
          border: 1px solid rgba(245,240,232,0.22);
          background: rgba(245,240,232,0.06);
          color: #f5f0e8;
          font-size: 15px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
        }
        .icon-btn:hover { background: rgba(245,240,232,0.14); }
        .icon-btn:active { transform: scale(0.92); }
        .icon-btn[data-liked="true"] {
          border-color: rgba(251,113,133,0.8);
          background: rgba(244,63,94,0.22);
          color: #fda4af;
        }
        .progress {
          margin-top: 10px;
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 10px;
          font-family: ui-monospace, SFMono-Regular, monospace;
          color: #a19e99;
        }
        .track {
          flex: 1;
          height: 3px;
          background: rgba(255,255,255,0.16);
          border-radius: 999px;
          overflow: hidden;
        }
        .fill {
          height: 100%;
          width: 0%;
          border-radius: 999px;
          background: linear-gradient(90deg, #c4b5fd, #f5f0e8);
          transition: width 0.25s linear;
        }
        .controls {
          margin-top: 10px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }
        .play-btn {
          height: 34px;
          padding: 0 18px;
          border-radius: 999px;
          border: none;
          background: #f5f0e8;
          color: #0a0a0c;
          font-weight: 700;
          font-size: 12px;
          cursor: pointer;
        }
        .skip-btn {
          height: 34px;
          padding: 0 14px;
          border-radius: 999px;
          border: 1px solid rgba(196,181,253,0.45);
          background: rgba(196,181,253,0.14);
          color: #ede9fe;
          font-weight: 600;
          font-size: 11px;
          cursor: pointer;
        }
      </style>
    `;
    doc.body.innerHTML = `
      <div class="wrap">
        <div class="art-box" id="vybe-pip-art" title="Click to pause / resume">
          <div class="art-fallback" id="vybe-pip-fallback">V</div>
          <img id="vybe-pip-img" alt="" style="display:none" />
          <div class="art-overlay" id="vybe-pip-overlay">⏸</div>
        </div>
        <div class="meta-row">
          <div class="meta">
            <div class="title" id="vybe-pip-title">VYBE</div>
            <div class="artist" id="vybe-pip-artist">Ready to play</div>
          </div>
          <button class="icon-btn" id="vybe-pip-like" title="Like song">♡</button>
        </div>
        <div class="progress">
          <span id="vybe-pip-cur">0:00</span>
          <div class="track"><div class="fill" id="vybe-pip-fill"></div></div>
          <span id="vybe-pip-dur">0:00</span>
        </div>
        <div class="controls">
          <button class="play-btn" id="vybe-pip-play">⏸ Pause</button>
          <button class="skip-btn" id="vybe-pip-skip">Skip →</button>
        </div>
      </div>
    `;

    doc.getElementById("vybe-pip-art")?.addEventListener("click", () => this.cb.onTogglePause());
    doc.getElementById("vybe-pip-play")?.addEventListener("click", () => this.cb.onTogglePause());
    doc.getElementById("vybe-pip-skip")?.addEventListener("click", () => this.cb.onSkip());
    doc.getElementById("vybe-pip-like")?.addEventListener("click", () => this.cb.onToggleLike());
  }

  update(snap: PipPlayerSnapshot): void {
    if (!this.isOpen() || !this.win) return;
    const doc = this.win.document;
    const titleEl = doc.getElementById("vybe-pip-title");
    const artistEl = doc.getElementById("vybe-pip-artist");
    const artBox = doc.getElementById("vybe-pip-art");
    const imgEl = doc.getElementById("vybe-pip-img") as HTMLImageElement | null;
    const fallbackEl = doc.getElementById("vybe-pip-fallback");
    const overlayEl = doc.getElementById("vybe-pip-overlay");
    const likeEl = doc.getElementById("vybe-pip-like");
    const playEl = doc.getElementById("vybe-pip-play");
    const curEl = doc.getElementById("vybe-pip-cur");
    const durEl = doc.getElementById("vybe-pip-dur");
    const fillEl = doc.getElementById("vybe-pip-fill") as HTMLElement | null;

    if (titleEl) titleEl.textContent = snap.title;
    if (artistEl) artistEl.textContent = snap.artist;
    if (artBox) artBox.dataset.paused = snap.isPaused ? "true" : "false";
    if (overlayEl) overlayEl.textContent = snap.isPaused ? "▶" : "⏸";
    if (playEl) playEl.textContent = snap.isPaused ? "▶ Play" : "⏸ Pause";
    if (likeEl) {
      likeEl.textContent = snap.isLiked ? "♥" : "♡";
      likeEl.dataset.liked = snap.isLiked ? "true" : "false";
    }
    if (imgEl && fallbackEl) {
      if (snap.artworkUrl) {
        if (imgEl.src !== snap.artworkUrl) imgEl.src = snap.artworkUrl;
        imgEl.style.display = "block";
        fallbackEl.style.display = "none";
      } else {
        imgEl.style.display = "none";
        fallbackEl.style.display = "block";
      }
    }
    if (curEl) curEl.textContent = fmtTime(snap.positionSec);
    if (durEl) durEl.textContent = fmtTime(snap.durationSec);
    if (fillEl) {
      const pct = snap.durationSec > 0 ? Math.min(100, (snap.positionSec / snap.durationSec) * 100) : 0;
      fillEl.style.width = `${pct.toFixed(1)}%`;
    }
  }
}
