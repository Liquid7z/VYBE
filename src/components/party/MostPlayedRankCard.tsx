"use client";

import { useEffect, useState } from "react";
import { REPLAY_STORAGE_KEY } from "@/lib/client/api";

interface RankedSongItem {
  rank: number;
  song_id: string;
  title: string;
  artist: string;
  artwork_url: string | null;
  language: string;
  subtype: string;
  plays: number;
  likes: number;
}

export function MostPlayedRankCard() {
  const [data, setData] = useState<{
    enabled: boolean;
    title: string;
    items: RankedSongItem[];
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/trending-rank", { cache: "no-store" })
      .then((r) => r.json())
      .then((res: { enabled?: boolean; title?: string; items?: RankedSongItem[] }) => {
        if (active) {
          setData({
            enabled: Boolean(res.enabled),
            title: res.title || "Most Played Songs",
            items: Array.isArray(res.items) ? res.items : [],
          });
        }
      })
      .catch(() => {
        if (active) setData({ enabled: false, title: "", items: [] });
      });
    return () => {
      active = false;
    };
  }, []);

  if (!data || !data.enabled || data.items.length === 0) return null;

  const playSong = (songId: string) => {
    try {
      const orderedIds = [
        songId,
        ...data.items.filter((x) => x.song_id !== songId).map((x) => x.song_id),
      ];
      localStorage.setItem(
        REPLAY_STORAGE_KEY,
        JSON.stringify({
          songs: orderedIds,
          note: `${data.title}`,
        }),
      );
      window.location.href = "/";
    } catch {
      // ignore
    }
  };

  return (
    <section
      aria-label={data.title}
      className="chrome-panel mx-auto mt-9 w-full max-w-5xl overflow-hidden rounded-3xl border border-[#c4b5fd]/20 p-4 sm:p-5"
    >
      <div className="mb-3.5 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#c4b5fd] shadow-[0_0_10px_#c4b5fd]" />
          <h2 className="font-display text-base font-bold tracking-[-0.02em] text-[#f5f0e8] sm:text-lg">
            {data.title}
          </h2>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-widest text-[#a19e99]">
          Top {data.items.length}
        </span>
      </div>

      <ol className="divide-y divide-[#f5f0e8]/[0.07]">
        {data.items.map((item) => (
          <li key={item.song_id}>
            <button
              type="button"
              onClick={() => playSong(item.song_id)}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition hover:bg-[#f5f0e8]/[0.04] active:scale-[0.995] sm:gap-3.5 sm:px-3"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums ${
                  item.rank === 1
                    ? "bg-[#c4b5fd] text-[#0a0a0c] shadow-[0_0_14px_rgba(196,181,253,0.45)]"
                    : item.rank === 2
                      ? "border border-[#f5f0e8]/30 bg-[#f5f0e8]/12 text-[#f5f0e8]"
                      : item.rank === 3
                        ? "border border-[#c4b5fd]/35 bg-[#c4b5fd]/15 text-[#ede9fe]"
                        : "text-[#a19e99]"
                }`}
              >
                {item.rank}
              </span>

              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-black/50 sm:h-11 sm:w-11">
                {item.artwork_url ? (
                  <img
                    src={item.artwork_url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-[#c4b5fd]">
                    ♪
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-sm font-bold leading-snug text-[#f5f0e8]">
                  {item.title}
                </div>
                <div className="truncate text-xs text-[#a19e99]">{item.artist}</div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                <span
                  title={`${item.plays} plays`}
                  className="hidden items-center gap-1 rounded-full border border-white/10 bg-black/35 px-2.5 py-1 font-mono text-[10px] tabular-nums text-[#d6d0c7] sm:inline-flex"
                >
                  ▶ {item.plays.toLocaleString()}
                </span>
                <span
                  title={`${item.likes} users liked`}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-500/12 px-2.5 py-1 font-mono text-[10px] font-semibold tabular-nums text-rose-200"
                >
                  ♥ {item.likes.toLocaleString()}
                </span>
              </div>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
