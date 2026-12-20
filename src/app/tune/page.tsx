"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { Waveform } from "@/components/player/Waveform";
import { fetchTuneSongs } from "@/lib/client/api";
import { reportEvent } from "@/lib/client/telemetry";
import { loadYouTubeIframeApi, type YtPlayerInstance } from "@/lib/client/youtube-api";
import { fmtTime } from "@/lib/domain/catalog-meta";
import type { SongCue } from "@/lib/domain/types";

const TUNED_KEY = "lc.tuned";
const VOTES_KEY = "lc.tuneVotes";

function getDoneIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(TUNED_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

export default function TuneHooksPage() {
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const [queue, setQueue] = useState<SongCue[] | null>(null);
  const [waitingCount, setWaitingCount] = useState(0);
  const [summary, setSummary] = useState<{
    activity: Record<string, number>;
    votes: Record<string, number>;
  } | null>(null);
  const [voteCount, setVoteCount] = useState(0);

  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YtPlayerInstance | null>(null);
  const [ytReady, setYtReady] = useState(false);
  const [listening, setListening] = useState(false);
  const [position, setPosition] = useState<number | null>(null);
  const [listenedSec, setListenedSec] = useState(0);

  const [phase, setPhase] = useState<"start" | "end">("start");
  const [pickedStart, setPickedStart] = useState<number | null>(null);
  const [subPhase, setSubPhase] = useState<"check" | "fix">("check");
  const [draggedSec, setDraggedSec] = useState<number | null>(null);
  const [thanked, setThanked] = useState(false);

  const loadBatch = useCallback((done: string[]) => {
    fetchTuneSongs(done)
      .then((res) => {
        setQueue(res.cues);
        setWaitingCount(res.waiting);
      })
      .catch(() => setQueue([]));
  }, []);

  useEffect(() => {
    const initialDone = getDoneIds();
    setDoneIds(initialDone);
    loadBatch(initialDone);
    fetch("/api/tune")
      .then((r) => r.json())
      .then(setSummary)
      .catch(() => setSummary({ activity: {}, votes: {} }));
    try {
      setVoteCount(Number(localStorage.getItem(VOTES_KEY)) || 0);
    } catch {
      // ignore
    }
  }, [loadBatch]);

  const orderedQueue = useMemo(() => {
    if (!summary || !queue) return [];
    const doneSet = new Set(doneIds);
    return queue
      .filter((c) => c.unsure && !c.play_full && c.youtube_ids.length && !doneSet.has(c.song_id))
      .map((c) => ({
        cue: c,
        enough: (summary.votes[c.song_id] ?? 0) >= 5,
        score: (c.fame ?? 2) * 100 + (summary.activity[c.song_id] ?? 0),
      }))
      .sort((a, b) => Number(a.enough) - Number(b.enough) || b.score - a.score)
      .map((x) => x.cue);
  }, [summary, doneIds, queue]);

  const current = orderedQueue[0] ?? null;

  useEffect(() => {
    if (queue?.length && summary && !orderedQueue.length && waitingCount > queue.length) {
      loadBatch(doneIds);
    }
  }, [queue, summary, orderedQueue.length, waitingCount, doneIds, loadBatch]);

  useEffect(() => {
    if (!current || playerRef.current) return;
    let alive = true;
    loadYouTubeIframeApi()
      .then((YT) => {
        if (!alive || !playerHostRef.current || playerRef.current) return;
        const div = document.createElement("div");
        playerHostRef.current.appendChild(div);
        playerRef.current = new YT.Player(div, {
          width: "100%",
          height: "100%",
          playerVars: {
            controls: 0,
            disablekb: 1,
            rel: 0,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: { onReady: () => setYtReady(true) },
        });
      })
      .catch(() => {});
  }, [current]);

  useEffect(() => {
    let lastPos = 0;
    const timer = setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== "function") return;
      const cur = p.getCurrentTime();
      setPosition(cur);
      const inc = p.getPlayerState?.() === 1 && cur > lastPos ? Math.min(1, cur - lastPos) : 0;
      if (inc > 0) setListenedSec((s) => s + inc);
      lastPos = cur;
    }, 250);
    return () => {
      clearInterval(timer);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, []);

  const loadedSongRef = useRef<string | null>(null);
  const cueAt = useCallback((song: SongCue, sec: number) => {
    const p = playerRef.current;
    if (!p) return;
    p.loadVideoById({ videoId: song.youtube_ids[0], startSeconds: sec });
    setListenedSec(0);
  }, []);

  useEffect(() => {
    if (listening && current && ytReady) {
      setPhase("start");
      setSubPhase("check");
      setDraggedSec(null);
      setPickedStart(null);
      if (loadedSongRef.current !== current.song_id) {
        loadedSongRef.current = current.song_id;
        cueAt(current, current.entry_sec);
      }
    }
  }, [current?.song_id, listening, ytReady, current, cueAt]);

  const bumpVoteCount = () => {
    setVoteCount((v) => {
      const next = v + 1;
      try {
        localStorage.setItem(VOTES_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
    setThanked(true);
    setTimeout(() => setThanked(false), 1800);
  };

  const skipToNextSong = () => {
    if (!current) return;
    const next = [...doneIds, current.song_id];
    setDoneIds(next);
    loadedSongRef.current = null;
    try {
      localStorage.setItem(TUNED_KEY, JSON.stringify(next.slice(-2000)));
    } catch {
      // ignore
    }
  };

  const exitSec = current ? current.exit_sec ?? current.duration_sec : 0;
  const effectiveStart = pickedStart ?? current?.entry_sec ?? 0;

  const confirmStart = (sec: number) => {
    if (!current) return;
    reportEvent({
      type: "tune",
      song_id: current.song_id,
      video_id: current.youtube_ids[0],
      from_sec: current.entry_sec,
      to_sec: Math.round(sec),
    });
    bumpVoteCount();
    setPickedStart(Math.round(sec));
    setPhase("end");
    setSubPhase("check");
    setDraggedSec(null);
    cueAt(current, Math.max(sec + 5, exitSec - 10));
  };

  const confirmEnd = (sec: number) => {
    if (!current) return;
    reportEvent({
      type: "tune-end",
      song_id: current.song_id,
      video_id: current.youtube_ids[0],
      from_sec: exitSec,
      to_sec: Math.round(sec),
    });
    bumpVoteCount();
    skipToNextSong();
  };

  const readyToConfirm = listenedSec >= 6;
  const btnCls =
    "h-14 rounded-[20px] font-display text-2xl tracking-wide transition active:scale-[0.98] disabled:opacity-40 md:h-16 md:text-3xl";
  const countdownText = `LISTENING… ${Math.max(1, Math.ceil(6 - listenedSec))}`;

  const previewCue: SongCue | null = current
    ? {
        ...current,
        entry_sec: phase === "start" ? draggedSec ?? current.entry_sec : effectiveStart,
        exit_sec: phase === "end" && draggedSec !== null ? draggedSec : current.exit_sec,
      }
    : null;

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={6} accentHex="#00f0ff" subtle />
      <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 pb-12 pt-8 md:px-10">
        <div className="flex items-center justify-between font-display text-3xl tracking-wide">
          <Link href="/" className="mercury-title">
            LIQUID CHROME
          </Link>
          <span className="font-mono text-base text-slate-300 md:text-lg">
            {voteCount > 0 ? `YOU'VE TUNED ${voteCount}` : `${waitingCount} SONGS WAITING`}
          </span>
        </div>

        <h1 className="mercury-title mt-[2.5vh] font-display text-[36px] uppercase leading-[0.9] md:text-[clamp(42px,4.5vw,64px)]">
          Help pick the best part
        </h1>
        <p className="mt-3 max-w-3xl text-base text-slate-300/80 md:text-lg">
          The agent isn&apos;t sure where these tracks drop and fade. Listen 6 seconds, confirm or drag
          the waveform to the right second. Consensus auto-updates the live catalog.
        </p>

        {!summary ? (
          <p className="mt-10 text-slate-400">Loading tuning queue…</p>
        ) : current && previewCue ? (
          <div className="mt-7 flex flex-col gap-6 md:flex-row md:items-start md:gap-10">
            <div className="min-w-0 flex-1">
              <p className="font-display text-xl tracking-wide text-slate-400">NOW LISTENING</p>
              <h2 className="mt-1 font-display text-[clamp(36px,min(5vw,8vh),76px)] uppercase leading-[0.88]">
                {current.title}
              </h2>
              <p className="mt-1 truncate text-lg text-slate-300/75 md:text-xl">{current.artist}</p>

              <div className="mt-2">
                <Waveform
                  cue={previewCue}
                  position={listening ? position : null}
                  duration={current.duration_sec}
                  cutAt={null}
                  playFull={false}
                  hint={listening && phase === "start" && subPhase === "fix" && draggedSec === null}
                  onSeek={
                    listening
                      ? (sec) => {
                          setSubPhase("fix");
                          if (phase === "start") {
                            setDraggedSec(sec);
                            playerRef.current?.seekTo(sec, true);
                          } else {
                            const clamped = Math.max(sec, effectiveStart + 20);
                            setDraggedSec(clamped);
                            playerRef.current?.seekTo(Math.max(effectiveStart, clamped - 8), true);
                          }
                          playerRef.current?.playVideo();
                          setListenedSec(0);
                        }
                      : undefined
                  }
                />
              </div>

              {listening ? (
                phase === "start" ? (
                  subPhase === "check" ? (
                    <>
                      <p className="mt-4 text-lg text-slate-200">
                        <span className="text-slate-400">1/2 · START</span> Starting at{" "}
                        <span className="font-semibold text-[var(--color-lime)]">
                          {fmtTime(current.entry_sec)}
                        </span>
                        . Should it kick in here?
                      </p>
                      <div className="mt-3 flex flex-col gap-3 md:flex-row md:gap-4">
                        <button
                          onClick={() => confirmStart(current.entry_sec)}
                          disabled={!readyToConfirm}
                          className={`${btnCls} chrome-cta-primary w-full md:flex-1`}
                        >
                          {readyToConfirm ? "YES, THAT'S IT" : countdownText}
                        </button>
                        <button
                          onClick={() => setSubPhase("fix")}
                          className={`${btnCls} w-full border-2 border-white/60 text-white md:flex-1`}
                        >
                          NOT QUITE
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="mt-4 text-lg text-slate-200">
                        <span className="text-slate-400">1/2 · START</span>{" "}
                        {draggedSec === null
                          ? "Drag the waveform to where it should start."
                          : `Starting at ${fmtTime(draggedSec)}. Confirm or adjust.`}
                      </p>
                      <div className="mt-3 flex flex-col gap-3 md:flex-row md:gap-4">
                        <button
                          onClick={() => draggedSec !== null && confirmStart(draggedSec)}
                          disabled={draggedSec === null || !readyToConfirm}
                          className={`${btnCls} chrome-cta-primary w-full md:flex-1`}
                        >
                          {draggedSec === null
                            ? "DRAG TO PICK"
                            : readyToConfirm
                              ? "START HERE"
                              : countdownText}
                        </button>
                        <button
                          onClick={() => {
                            setSubPhase("check");
                            setDraggedSec(null);
                            cueAt(current, current.entry_sec);
                          }}
                          className={`${btnCls} w-full border-2 border-white/30 text-white/80 md:flex-1`}
                        >
                          BACK TO {fmtTime(current.entry_sec)}
                        </button>
                      </div>
                    </>
                  )
                ) : subPhase === "check" ? (
                  <>
                    <p className="mt-4 text-lg text-slate-200">
                      <span className="text-slate-400">2/2 · END</span> Ends at{" "}
                      <span className="font-semibold text-[var(--color-lime)]">
                        {fmtTime(exitSec)}
                      </span>
                      . Clean point to fade out?
                    </p>
                    <div className="mt-3 flex flex-col gap-3 md:flex-row md:gap-4">
                      <button
                        onClick={() => confirmEnd(exitSec)}
                        disabled={!readyToConfirm}
                        className={`${btnCls} chrome-cta-primary w-full md:flex-1`}
                      >
                        {readyToConfirm ? "YES, END THERE" : countdownText}
                      </button>
                      <button
                        onClick={() => setSubPhase("fix")}
                        className={`${btnCls} w-full border-2 border-white/60 text-white md:flex-1`}
                      >
                        NOT QUITE
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mt-4 text-lg text-slate-200">
                      <span className="text-slate-400">2/2 · END</span>{" "}
                      {draggedSec === null
                        ? "Drag the waveform to where it should end."
                        : `Ending at ${fmtTime(draggedSec)}. Confirm when ready.`}
                    </p>
                    <div className="mt-3 flex flex-col gap-3 md:flex-row md:gap-4">
                      <button
                        onClick={() => draggedSec !== null && confirmEnd(draggedSec)}
                        disabled={draggedSec === null || !readyToConfirm}
                        className={`${btnCls} chrome-cta-primary w-full md:flex-1`}
                      >
                        {draggedSec === null
                          ? "DRAG TO PICK"
                          : readyToConfirm
                            ? "END HERE"
                            : countdownText}
                      </button>
                      <button
                        onClick={() => {
                          setSubPhase("check");
                          setDraggedSec(null);
                          cueAt(current, Math.max(effectiveStart + 5, exitSec - 10));
                        }}
                        className={`${btnCls} w-full border-2 border-white/30 text-white/80 md:flex-1`}
                      >
                        BACK TO {fmtTime(exitSec)}
                      </button>
                    </div>
                  </>
                )
              ) : (
                <button
                  onClick={() => {
                    loadedSongRef.current = current.song_id;
                    cueAt(current, current.entry_sec);
                    setListening(true);
                  }}
                  disabled={!ytReady}
                  className={`${btnCls} chrome-cta-primary mt-5 w-full`}
                >
                  {ytReady ? "▶ START LISTENING" : "LOADING PLAYER…"}
                </button>
              )}

              {listening && (
                <button
                  onClick={skipToNextSong}
                  className="mt-4 font-display text-xl tracking-wide text-slate-400 hover:text-white"
                >
                  {phase === "start"
                    ? "DON'T KNOW THIS ONE · NEXT SONG →"
                    : "SKIP THE ENDING · NEXT SONG →"}
                </button>
              )}

              {thanked && (
                <p className="mt-3 font-display text-2xl tracking-wide text-[var(--color-lime)]">
                  ✓ VOTE COUNTED. THANK YOU
                </p>
              )}
            </div>

            <div className="aspect-video w-full shrink-0 overflow-hidden rounded-[20px] border border-white/15 bg-black/50 md:w-[min(38vw,420px)]">
              <div
                ref={playerHostRef}
                className="pointer-events-none h-full w-full [&>iframe]:h-full [&>iframe]:w-full"
              />
            </div>
          </div>
        ) : (
          <div className="mt-10">
            <p className="font-display text-4xl uppercase text-[var(--color-lime)]">
              All caught up! Thank you.
            </p>
            <p className="mt-3 text-lg text-slate-300/75">
              Every unsure track in your queue has been tuned.
            </p>
            <Link
              href="/"
              className="chrome-cta-primary mt-8 inline-block rounded-2xl px-8 py-4 font-display text-2xl tracking-wide"
            >
              START A PARTY →
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}
