"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { knownCue, searchLiveMusicClient } from "@/lib/client/api";
import { sessionId } from "@/lib/client/telemetry";
import type { SongCue } from "@/lib/domain/types";
import type { LiveMusicSearchResult } from "@/lib/music/search-provider";

interface PlayNextModalProps {
  playedIds: string[];
  liveId: string | null;
  onPick: (cue: SongCue) => void;
  onClose: () => void;
}

export function PlayNextModal({ playedIds, liveId, onPick, onClose }: PlayNextModalProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LiveMusicSearchResult[]>([]);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [requestedFor, setRequestedFor] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playedTonight = useMemo(
    () =>
      [...new Set([...playedIds].reverse())]
        .filter((id) => id !== liveId)
        .map((id) => knownCue(id))
        .filter((c): c is SongCue => Boolean(c)),
    [playedIds, liveId],
  );

  useEffect(() => {
    const clean = query.trim();
    if (!clean) {
      setResults([]);
      setSearchedQuery("");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      searchLiveMusicClient(clean, liveId)
        .then((res) => {
          if (!cancelled) {
            setResults(res.combined);
            setSearchedQuery(clean);
          }
        })
        .catch(() => {
          if (!cancelled) setSearchedQuery(clean);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, liveId]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const togglePreview = (item: LiveMusicSearchResult) => {
    if (!item.preview_url) return;
    if (playingId === item.song_id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    if (audioRef.current) audioRef.current.pause();
    const audio = new Audio(item.preview_url);
    audio.volume = 0.65;
    audio.onended = () => setPlayingId(null);
    audio.play().catch(() => {});
    audioRef.current = audio;
    setPlayingId(item.song_id);
  };

  const handleSelect = async (item: LiveMusicSearchResult | SongCue) => {
    audioRef.current?.pause();
    setPlayingId(null);
    const isExt = "external" in item && Boolean(item.external);
    if (isExt || (query.trim().length >= 2 && item.youtube_ids?.length)) {
      const payload = {
        ...item,
        platform_label: "platform_label" in item ? item.platform_label : "YouTube",
        query: query.trim() || null,
        session_id: sessionId(),
        from_user_play_next: true,
      };
      fetch("/api/music/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => {});
    }
    onPick(item);
  };

  const sendRequest = async (text: string) => {
    setRequestedFor(text);
    await fetch("/api/requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, session: sessionId(), source: "search" }),
    }).catch(() => {});
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#040407]/80 backdrop-blur-md md:items-center"
      onClick={onClose}
    >
      <div
        className="chrome-panel flex max-h-[86dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl md:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[#f5f0e8]/[0.08] px-5 pb-4 pt-5 md:px-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-display text-xl font-bold tracking-[-0.02em] text-[#f5f0e8]">
                Play next
              </p>
              <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd]/85">
                Search YouTube, Spotify/Apple/Deezer Links &amp; Library
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] text-sm text-[#d6d0c7] hover:border-white/35 hover:text-white"
            >
              ✕
            </button>
          </div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            placeholder="Search YouTube / any song, or paste a YouTube / Spotify link…"
            aria-label="Search songs"
            className="mt-3.5 h-11 w-full rounded-full border border-[#f5f0e8]/15 bg-black/45 px-5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd]/70 focus:outline-none"
          />
        </div>

        <div className="lc-scroll mt-3 min-h-0 flex-1 overflow-y-auto px-3 pb-5 md:px-5">
          {query.trim() ? (
            loading && results.length === 0 ? (
              <p className="px-4 py-6 text-[#a19e99]">Searching YouTube &amp; audio streams…</p>
            ) : results.length > 0 ? (
              <ul className="space-y-1">
                {results.map((item) => {
                  const canQueue = Boolean(item.youtube_ids?.length);
                  const isPlaying = playingId === item.song_id;
                  return (
                    <li
                      key={item.song_id}
                      className="flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:bg-[#f5f0e8]/[0.04]"
                    >
                      {item.artwork_url ? (
                        <img
                          src={item.artwork_url}
                          alt=""
                          className="h-12 w-12 shrink-0 rounded-xl border border-white/15 object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#c4b5fd]/15 font-display text-sm text-[#c4b5fd]">
                          ♪
                        </div>
                      )}
                      <button
                        disabled={!canQueue}
                        onClick={() => canQueue && void handleSelect(item)}
                        className="min-w-0 flex-1 text-left disabled:opacity-60"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate font-display text-sm font-semibold text-[#f5f0e8] sm:text-base">
                            {item.title}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${
                              item.external
                                ? "border-[#c4b5fd]/35 bg-[#c4b5fd]/12 text-[#ede9fe]"
                                : "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                            }`}
                          >
                            {item.external ? item.platform_label || "YouTube" : "Library"}
                          </span>
                        </div>
                        <div className="truncate text-xs text-[#a19e99]">
                          {item.artist}
                        </div>
                      </button>
                      {item.preview_url && (
                        <button
                          type="button"
                          onClick={() => togglePreview(item)}
                          className={`shrink-0 rounded-full border px-3 py-1.5 font-mono text-[10px] transition ${
                            isPlaying
                              ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                              : "border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] text-[#f5f0e8] hover:border-[#c4b5fd]/50"
                          }`}
                        >
                          {isPlaying ? "STOP" : "▶"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={!canQueue}
                        onClick={() => void handleSelect(item)}
                        className="shrink-0 rounded-full border border-[#c4b5fd]/40 bg-[#c4b5fd]/14 px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#ede9fe] transition hover:bg-[#f5f0e8] hover:text-[#0a0a0c] disabled:opacity-35"
                      >
                        {canQueue ? "PLAY NEXT" : "NO AUDIO"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : requestedFor === query.trim() ? (
              <p className="px-3 py-6 text-[var(--color-lime)]">
                Requested! Added to the library request queue.
              </p>
            ) : (
              <div className="px-3 py-6">
                <p className="text-white/60">No match found for &ldquo;{searchedQuery || query.trim()}&rdquo;.</p>
                <button
                  onClick={() => void sendRequest(query.trim())}
                  className="mt-3 rounded-full border-2 border-[var(--color-lime)] px-5 py-2 font-display text-xl tracking-wide text-[var(--color-lime)] transition hover:bg-[var(--color-lime)] hover:text-[#040407]"
                >
                  ＋ REQUEST &ldquo;{query.trim().slice(0, 40)}&rdquo;
                </button>
              </div>
            )
          ) : playedTonight.length > 0 ? (
            <>
              <p className="px-3 pb-1 pt-2 font-display text-lg uppercase tracking-wide text-white/45">
                Played tonight
              </p>
              <ul>
                {playedTonight.map((c) => (
                  <li key={c.song_id}>
                    <button
                      onClick={() => void handleSelect(c)}
                      className="flex w-full items-center gap-4 rounded-2xl px-3 py-2.5 text-left transition hover:bg-white/5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-display text-xl uppercase leading-tight md:text-2xl">
                          {c.title}
                        </div>
                        <div className="truncate text-sm text-white/55 md:text-base">
                          {c.artist} · play it again
                        </div>
                      </div>
                      <span className="shrink-0 font-display text-lg tracking-wide text-[var(--color-lime)]">
                        PLAY NEXT
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="px-3 py-6 text-white/50">
              Search any YouTube song, paste a Spotify/YouTube link, or pick from the catalog to queue next.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
