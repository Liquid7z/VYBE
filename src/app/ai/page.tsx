"use client";

import gsap from "gsap";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { generateAiPartyClient, REPLAY_STORAGE_KEY } from "@/lib/client/api";
import { fmtTime } from "@/lib/domain/catalog-meta";
import type { AiPartySessionRecord, PartyAnswers, SongCue } from "@/lib/domain/types";

const PROMPT_PRESETS = [
  "Rooftop cyber-chrome party: English EDM & Pop warming into peak Hindi Dance & Punjabi Bangers for 30 people",
  "Intimate 2AM apartment lounge: Hindi Sufi, Romantic and English Love for 5 friends",
  "Full-tilt Sangeet & Baraat night: Bollywood wedding anthems, Punjabi dhol & Garba",
  "South Mass & Kuthu overload: Tamil and Telugu high-energy dancefloor cuts",
  "Regional underground fusion: Marathi Zingaat, Haryanvi, Bhojpuri & Rajasthani heat",
];

export default function AiPartyStudioPage() {
  const router = useRouter();
  const [presets, setPresets] = useState<string[]>(PROMPT_PRESETS);
  const [prompt, setPrompt] = useState(PROMPT_PRESETS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    answers: PartyAnswers;
    cues: SongCue[];
    arc_summary: string;
    provider: string;
    parsed_intent: { energy_curve: number[]; dj_strategy: string; languages: string[] };
  } | null>(null);
  const [history, setHistory] = useState<AiPartySessionRecord[]>([]);
  const listRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    fetch("/api/ai/party")
      .then((r) => r.json())
      .then((d: { sessions?: AiPartySessionRecord[] }) => setHistory(d.sessions ?? []))
      .catch(() => {});
    fetch("/api/modes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { modes?: { id: string; kind: string; ai_presets?: string[] }[] }) => {
        const aiMode = d.modes?.find((m) => m.kind === "ai" && m.ai_presets?.length);
        if (aiMode?.ai_presets?.length) {
          setPresets(aiMode.ai_presets);
          setPrompt(aiMode.ai_presets[0]);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (result && listRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(
        listRef.current.children,
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.35, stagger: 0.03, ease: "power2.out" },
      );
    }
  }, [result]);

  const handleGenerate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (prompt.trim().length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await generateAiPartyClient(prompt.trim());
      setResult(res);
      const hist = await fetch("/api/ai/party").then((r) => r.json()) as {
        sessions?: AiPartySessionRecord[];
      };
      setHistory(hist.sessions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate set");
    } finally {
      setBusy(false);
    }
  };

  const launchSet = () => {
    if (!result) return;
    localStorage.setItem(
      REPLAY_STORAGE_KEY,
      JSON.stringify({
        cues: result.cues,
        answers: result.answers,
        note: "AI Architect Set",
        arc_summary: result.arc_summary,
      }),
    );
    router.push("/");
  };

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={result ? 8 : 5} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-20 pt-5 sm:px-6 lg:px-8">
        <header className="studio-nav mx-auto flex h-14 max-w-4xl flex-wrap items-center justify-between gap-4 rounded-full px-4">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7 rounded-full" />
            <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
              VYBE
            </span>
          </Link>
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#a19e99]">
            <Link href="/playlists" className="rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white">
              Playlists
            </Link>
            <Link href="/songs" className="rounded-full px-3 py-1.5 transition hover:bg-[#f5f0e8]/[0.06] hover:text-white">
              Songs
            </Link>
            <Link href="/" className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-3.5 py-1.5 font-mono text-[11px] text-[#ede9fe] hover:bg-[#c4b5fd]/20">
              ← Wizard
            </Link>
          </div>
        </header>

        <span className="mt-8 inline-block rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/[0.08] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#ddd6fe]">
          AI Studio
        </span>
        <h1 className="mercury-title mt-2 font-display text-3xl font-bold leading-tight sm:text-5xl">
          AI Party Architect
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm text-slate-400 sm:text-base">
          Describe the room, energy progression, crowd size, and languages. Our AI constructs a
          hook-aligned setlist with dynamic energy transitions.
        </p>

        <form onSubmit={handleGenerate} className="chrome-panel mt-6 rounded-2xl p-5 md:p-6">
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe your night..."
            className="w-full resize-none rounded-xl border border-white/15 bg-black/45 p-4 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/70 focus:outline-none sm:text-base"
          />

          <div className="mt-3 flex flex-wrap gap-2">
            {presets.map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPrompt(preset)}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-left text-xs text-slate-400 transition hover:border-sky-400/40 hover:text-white"
              >
                {preset.slice(0, 62)}…
              </button>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            {error ? <p className="text-sm text-rose-400">{error}</p> : <span />}
            <button
              type="submit"
              disabled={busy || prompt.trim().length < 3}
              className="chrome-cta-primary h-11 rounded-xl px-6 font-display text-xs font-semibold uppercase tracking-[0.06em] active:scale-[0.985] disabled:opacity-40 sm:h-12 sm:text-sm"
            >
              {busy ? "SYNTHESIZING SET…" : "✨ GENERATE AI PARTY →"}
            </button>
          </div>
        </form>

        {result && (
          <section className="mt-7 space-y-5">
            <div className="chrome-panel rounded-2xl border border-sky-400/30 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="rounded-md border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[10px] uppercase text-sky-200">
                    Provider: {result.provider}
                  </span>
                  <h2 className="mt-2.5 font-display text-xl font-semibold text-white sm:text-2xl">
                    Energy Arc &amp; Set Blueprint
                  </h2>
                  <p className="mt-1 text-sm text-slate-300">{result.arc_summary}</p>
                </div>
                <button
                  onClick={launchSet}
                  className="chrome-cta-primary rounded-xl px-5 py-3 font-display text-xs font-semibold uppercase tracking-[0.06em] sm:text-sm"
                >
                  LOAD INTO DECKS &amp; PLAY →
                </button>
              </div>

              {/* Energy Progression Visualizer */}
              <div className="mt-6 flex h-20 items-end gap-1.5 rounded-2xl bg-black/40 p-3">
                {result.cues.map((c, idx) => (
                  <div key={c.song_id} className="group relative flex flex-1 flex-col items-center">
                    <div
                      className="w-full rounded-t-md bg-gradient-to-t from-[#c4b5fd] to-[#f5f0e8]"
                      style={{ height: `${Math.max(15, c.energy * 10)}%` }}
                      title={`#${idx + 1} ${c.title} (Energy ${c.energy}/10)`}
                    />
                  </div>
                ))}
              </div>
            </div>

            <ol ref={listRef} className="chrome-panel divide-y divide-white/10 rounded-3xl p-4 md:p-6">
              {result.cues.map((c, i) => (
                <li key={c.song_id} className="flex items-center gap-4 py-3">
                  <span className="w-8 font-display text-2xl text-white/40 tabular-nums">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-2xl uppercase">{c.title}</div>
                    <div className="truncate text-sm text-slate-300/75">
                      {c.artist} · <span className="text-cyan-300">{c.dj_note}</span>
                    </div>
                  </div>
                  <span className="rounded-full border border-white/15 px-3 py-1 font-mono text-xs text-slate-300">
                    E{c.energy}
                  </span>
                  <span className="hidden font-mono text-sm text-slate-400 sm:block">
                    {fmtTime(c.entry_sec)}–{c.exit_sec ? fmtTime(c.exit_sec) : "END"}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {history.length > 0 && (
          <section className="mt-12">
            <h2 className="font-display text-2xl uppercase tracking-wide text-slate-300">
              Recent AI Party Blueprints
            </h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {history.slice(0, 6).map((h) => (
                <button
                  key={h.id}
                  onClick={() => setPrompt(h.prompt)}
                  className="chrome-panel rounded-2xl p-4 text-left transition hover:border-cyan-400/50"
                >
                  <p className="line-clamp-2 text-base font-medium text-white">{h.prompt}</p>
                  <p className="mt-2 font-mono text-xs text-[#c4b5fd]">
                    {h.cue_ids.length} tracks · {h.provider}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
