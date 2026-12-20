"use client";

import gsap from "gsap";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import { fetchArtists, generateAiPartyClient, searchArtists, signIn } from "@/lib/client/api";
import {
  CROWD_SIZES,
  isNewLanguage,
  LANGUAGES,
  languageReady,
  OCCASIONS,
  occasionKinds,
  occasionOf,
  orderLanguages,
  TIME_VIBES,
  XMAS_KINDS,
  xmasOf,
} from "@/lib/domain/catalog-meta";
import type {
  ArtistCount,
  CrowdSize,
  OccasionId,
  PartyAnswers,
  SongCue,
  TimeVibe,
  UserProfile,
  XmasKindId,
} from "@/lib/domain/types";

interface PartyWizardProps {
  counts: Record<string, number>;
  error: string | null;
  me: { loaded: boolean; enabled: boolean; user: UserProfile | null };
  onDone: (answers: PartyAnswers) => void;
  onAiGenerated: (payload: { answers: PartyAnswers; cues: SongCue[]; arc_summary: string }) => void;
  onHome: () => void;
  onShaadi: (on: boolean, occasion: OccasionId | null) => void;
  onChristmas: (on: boolean, kind: XmasKindId | null) => void;
}

export function PartyWizard({
  counts,
  error,
  me,
  onDone,
  onAiGenerated,
  onHome,
  onShaadi,
  onChristmas,
}: PartyWizardProps) {
  const [step, setStep] = useState(0); // -2 xmas, -1 shaadi, 0..4 normal wizard
  const [languages, setLanguages] = useState<string[]>([]);
  const [subtypes, setSubtypes] = useState<string[]>([]);
  const [shaadiOn, setShaadiOn] = useState(false);
  const [occasion, setOccasion] = useState<OccasionId | null>(null);
  const [subtypesEdited, setSubtypesEdited] = useState(false);

  const [xmasOn, setXmasOn] = useState(false);
  const [xmasKind, setXmasKind] = useState<XmasKindId | null>(null);

  const [time, setTime] = useState<TimeVibe | null>(null);
  const [artists, setArtists] = useState<string[]>([]);
  const [artistQuery, setArtistQuery] = useState("");
  const [showAllArtists, setShowAllArtists] = useState(false);
  const [artistPool, setArtistPool] = useState<ArtistCount[]>([]);
  const [artistStatus, setArtistStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [artistRetry, setArtistRetry] = useState(0);
  const [artistHits, setArtistHits] = useState<ArtistCount[]>([]);
  const [pickedArtistMeta, setPickedArtistMeta] = useState<Record<string, ArtistCount>>({});

  // Inline AI Prompt drawer
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);

  const sectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onShaadi(shaadiOn, shaadiOn ? occasion : null);
  }, [shaadiOn, occasion, onShaadi]);

  useEffect(() => {
    onChristmas(xmasOn, xmasOn ? xmasKind : null);
  }, [xmasOn, xmasKind, onChristmas]);

  useEffect(() => {
    window.scrollTo(0, 0);
    if (sectionRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(
        sectionRef.current.querySelectorAll("[data-stagger]"),
        { y: 12, opacity: 0.35 },
        { y: 0, opacity: 1, duration: 0.28, stagger: 0.02, ease: "power3.out", clearProps: "transform" },
      );
    }
  }, [step]);

  useEffect(() => {
    if (step !== 2 || !languages.length) return;
    let active = true;
    setArtistStatus("loading");
    fetchArtists(languages, subtypes)
      .then((list) => {
        if (active) {
          setArtistPool(list);
          setArtistStatus("ready");
        }
      })
      .catch(() => {
        if (active) setArtistStatus("failed");
      });
    return () => {
      active = false;
    };
  }, [step, languages, subtypes, occasion, artistRetry]);

  useEffect(() => {
    const clean = artistQuery.trim();
    if (clean.length < 2) {
      setArtistHits([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      searchArtists(clean)
        .then((list) => {
          if (active) setArtistHits(list);
        })
        .catch(() => {});
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [artistQuery]);

  const toggle = (list: string[], val: string) =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const countOf = (langId: string, subId?: string) =>
    counts[subId ? `${langId}:${subId}` : langId] ?? 0;

  const visibleArtists = (() => {
    const q = artistQuery.trim().toLowerCase();
    if (q) {
      const local = artistPool.filter((a) => a.name.toLowerCase().includes(q));
      const extra = artistHits.filter(
        (h) => !local.some((l) => l.name.toLowerCase() === h.name.toLowerCase()),
      );
      return [...local, ...extra];
    }
    const pinned = artists
      .filter((n) => !artistPool.some((p) => p.name === n))
      .map((n) => pickedArtistMeta[n] ?? { name: n, count: 0 });
    return [...pinned, ...artistPool.slice(0, showAllArtists ? 400 : 36)];
  })();

  const selectedLangDefs = LANGUAGES.filter((l) => languages.includes(l.id));
  const readyLanguages = orderLanguages(
    LANGUAGES.filter((l) => languageReady(l.id, countOf(l.id))),
  );
  const comingSoonLanguages = LANGUAGES.filter((l) => !languageReady(l.id, countOf(l.id)));

  const handleAiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aiPrompt.trim().length < 3 || aiBusy) return;
    setAiBusy(true);
    setAiErr(null);
    try {
      const res = await generateAiPartyClient(aiPrompt.trim());
      onAiGenerated({
        answers: res.answers,
        cues: res.cues,
        arc_summary: res.arc_summary,
      });
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : "Failed to synthesize AI set");
      setAiBusy(false);
    }
  };

  const totalSteps = xmasOn ? 2 : 5;
  const currentStepNum = xmasOn
    ? step === -2
      ? 1
      : 2
    : shaadiOn
      ? ({ [-1]: 1, 0: 2, 1: 3, 2: 4, 4: 5 } as Record<number, number>)[step] ?? 1
      : step + 1;
  const stepLabel = `${currentStepNum} / ${totalSteps}`;

  const canProceed = step === 0 ? languages.length > 0 : true;
  const showRailNext = step === 0 || step === 1 || step === 2;
  const handleRailNext = () => {
    if (step === 0) {
      if (shaadiOn && occasion && !subtypesEdited) {
        setSubtypes(occasionKinds(occasion, languages));
      } else {
        setSubtypes(subtypes.filter((s) => languages.includes(s.split(":")[0])));
      }
      setStep(1);
    } else if (step === 1) {
      setStep(2);
    } else if (step === 2) {
      setStep(shaadiOn ? 4 : 3);
    }
  };

  const totalReadyPool = languages.reduce((sum, id) => sum + countOf(id), 0);

  return (
    <main className="mx-auto flex min-h-dvh max-w-7xl flex-col px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-16">
      {error && step === 0 && (
        <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Sleek Studio Header Bar */}
      <header className="studio-nav flex h-16 items-center justify-between gap-4 rounded-2xl px-4 sm:px-5">
        <div className="flex items-center gap-6">
          <button
            onClick={onHome}
            aria-label="LIQUID CHROME home"
            className="flex items-center gap-2.5 transition hover:opacity-90"
          >
            <BrandMark className="h-7 w-7 shrink-0" />
            <span className="mercury-title font-display text-base font-bold tracking-[0.06em] sm:text-lg">
              LIQUID CHROME
            </span>
          </button>

          <nav className="hidden items-center gap-1 lg:flex">
            {[
              { href: "/ai", label: "AI Studio" },
              { href: "/playlists", label: "Smart Playlists" },
              { href: "/songs", label: "Song Lists" },
              { href: "/tune", label: "Tune Hooks" },
              { href: "/admin", label: "Admin" },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {step === 0 && me.loaded && me.enabled && (
            me.user ? (
              <div className="flex items-center gap-2">
                {me.user.role === "admin" && (
                  <Link
                    href="/admin"
                    className="rounded-lg border border-sky-400/35 bg-sky-400/10 px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-wider text-sky-200 hover:bg-sky-400/20"
                  >
                    ADMIN
                  </Link>
                )}
                <Link
                  href="/sets"
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-400/20 font-mono text-[10px] font-semibold text-sky-200">
                    {(me.user.name ?? me.user.email).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden sm:inline">MY SETS</span>
                </Link>
              </div>
            ) : (
              <button
                onClick={() => signIn()}
                className="rounded-lg border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/30 hover:text-white"
              >
                SIGN IN
              </button>
            )
          )}

          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-xs text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-lime)] shadow-[0_0_8px_var(--lc-glow-strong)]" />
            <span>{stepLabel}</span>
          </div>

          {(step !== 0 || shaadiOn || xmasOn) && <ExitButton onExit={onHome} />}
        </div>
      </header>

      {/* Segmented Step Progress Rail */}
      <div className="mt-5 flex gap-1.5 px-1">
        {Array.from({ length: totalSteps }, (_, idx) => {
          const active = idx + 1 <= currentStepNum;
          return (
            <div
              key={idx}
              className="h-[2px] flex-1 overflow-hidden rounded-full bg-white/[0.08]"
            >
              <div
                className="h-full rounded-full transition-all duration-500 ease-out"
                style={{
                  width: active ? "100%" : "0%",
                  background: active ? "var(--color-lime)" : "transparent",
                  boxShadow: active ? "0 0 10px var(--lc-glow-mid)" : "none",
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Main Split Studio Workspace */}
      <div className="mt-7 grid flex-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_316px]">
        <div ref={sectionRef} className="min-w-0">
          {step === -2 && (
            <StepFrame
              eyebrow="Christmas Edition"
              title="What kind of Christmas?"
              sub="Curated holiday sets fused seamlessly with your crowd's energy."
              onBack={() => {
                setXmasOn(false);
                setXmasKind(null);
                setLanguages([]);
                setStep(0);
              }}
            >
              <div className="grid gap-3.5 sm:grid-cols-2">
                {XMAS_KINDS.map((k) => (
                  <OptionTile
                    key={k.id}
                    selected={xmasKind === k.id}
                    label={k.label}
                    hint={k.hint}
                    accent={k.accent}
                    onClick={() => {
                      setXmasKind(k.id);
                      setLanguages(k.languages);
                      setSubtypes([]);
                      setStep(4);
                    }}
                  />
                ))}
              </div>
            </StepFrame>
          )}

          {step === -1 && (
            <StepFrame
              eyebrow="Wedding Mode"
              title="Which function?"
              sub="Tailored pacing and regional mixes tuned for the moment."
              onBack={() => {
                setShaadiOn(false);
                setOccasion(null);
                setStep(0);
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {OCCASIONS.map((occ) => (
                  <OptionTile
                    key={occ.id}
                    selected={occasion === occ.id}
                    label={occ.label}
                    hint={occ.hint}
                    accent={occ.accent}
                    compact
                    onClick={() => {
                      setOccasion(occ.id);
                      setSubtypesEdited(false);
                      if (!languages.length) {
                        setLanguages([
                          "hindi",
                          "punjabi",
                          ...(occ.id === "cocktail" || occ.id === "afterparty" ? ["english"] : []),
                        ]);
                      }
                      setStep(0);
                    }}
                  />
                ))}
              </div>
            </StepFrame>
          )}

          {step === 0 && (
            <StepFrame
              eyebrow={shaadiOn ? `Shaadi · ${occasionOf(occasion)?.label ?? "Wedding"}` : "Session Setup · Step 01"}
              title="What are we playing?"
              sub={
                shaadiOn
                  ? "Select every language the family wants in rotation."
                  : "Build a custom multi-language set or describe the room with AI."
              }
              onBack={shaadiOn ? () => setStep(-1) : undefined}
              action={
                shaadiOn ? (
                  <button
                    onClick={() => setStep(-1)}
                    className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-2 font-mono text-xs font-medium uppercase tracking-wider text-amber-200 transition hover:bg-amber-400/20"
                  >
                    {(occasionOf(occasion)?.label ?? "Wedding").toUpperCase()} · CHANGE
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setAiOpen((v) => !v)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold tracking-wide transition ${
                        aiOpen
                          ? "border-sky-400/60 bg-sky-400/15 text-sky-100"
                          : "border-white/15 bg-white/[0.04] text-slate-200 hover:border-sky-400/45 hover:bg-sky-400/10 hover:text-white"
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
                      ✨ AI PARTY ARCHITECT →
                    </button>
                    <button
                      onClick={() => {
                        setXmasOn(true);
                        setXmasKind(null);
                        setStep(-2);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold tracking-wide text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20"
                    >
                      🎄 CHRISTMAS PARTY? →
                    </button>
                    <button
                      onClick={() => {
                        setShaadiOn(true);
                        setOccasion(null);
                        setStep(-1);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2 text-xs font-semibold tracking-wide text-amber-200 transition hover:border-amber-300/60 hover:bg-amber-400/20"
                    >
                      🌼 HAVING A SHAADI? →
                    </button>
                  </div>
                )
              }
            >
              {aiOpen && (
                <form
                  onSubmit={handleAiSubmit}
                  data-stagger
                  className="chrome-panel mb-5 rounded-2xl border border-sky-400/35 p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-display text-sm font-semibold uppercase tracking-wider text-sky-200">
                      Describe your party night
                    </p>
                    <Link
                      href="/ai"
                      className="font-mono text-[11px] uppercase tracking-wider text-slate-400 transition hover:text-white"
                    >
                      Full AI Studio →
                    </Link>
                  </div>
                  <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                    <input
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="e.g. Rooftop cocktail warming up with English pop & Hindi sufi into peak Punjabi bangers"
                      className="flex-1 rounded-xl border border-white/15 bg-black/45 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/70 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={aiBusy || aiPrompt.trim().length < 3}
                      className="chrome-cta-primary rounded-xl px-5 py-2.5 font-display text-sm font-semibold tracking-wide disabled:opacity-40"
                    >
                      {aiBusy ? "Synthesizing…" : "Generate Set →"}
                    </button>
                  </div>
                  {aiErr && <p className="mt-2 text-xs text-rose-400">{aiErr}</p>}
                </form>
              )}

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {readyLanguages.map((lang) => (
                  <OptionTile
                    key={lang.id}
                    selected={languages.includes(lang.id)}
                    label={lang.label}
                    hint={`${countOf(lang.id)} track${countOf(lang.id) === 1 ? "" : "s"}`}
                    badge={isNewLanguage(lang.id) ? "Just dropped" : undefined}
                    onClick={() => setLanguages(toggle(languages, lang.id))}
                  />
                ))}
              </div>

              {comingSoonLanguages.length > 0 && (
                <p className="mt-5 font-mono text-[11px] text-slate-500">
                  Expanding soon: {comingSoonLanguages.map((l) => l.label).join(", ")} · available via{" "}
                  <Link href="/songs" className="text-slate-400 underline decoration-white/20 hover:text-white">
                    Song lists
                  </Link>{" "}
                  &amp; live search.
                </p>
              )}

              <footer className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/[0.07] pt-5 text-xs text-slate-500">
                <span>YouTube + Live Search Engine</span>
                <span className="text-white/15">·</span>
                {[
                  ["/ai", "AI Studio"],
                  ["/playlists", "Smart Playlists"],
                  ["/songs", "Song Lists"],
                  ["/tune", "Tune Hooks"],
                  ["/sets", "My Sets"],
                  ["/admin", "Admin"],
                  ["/privacy", "Privacy"],
                  ["/terms", "Terms"],
                  ["/refunds", "Payments"],
                  ["/contact", "Contact"],
                ].map(([href, label]) => (
                  <Link key={href} href={href} className="transition hover:text-slate-200">
                    {label}
                  </Link>
                ))}
              </footer>
            </StepFrame>
          )}

          {step === 1 && (
            <StepFrame
              eyebrow="Mood Filter · Step 02"
              title="What kind?"
              sub={
                shaadiOn
                  ? `Curated for ${occasionOf(occasion)?.label ?? "wedding"}. Toggle to fine-tune.`
                  : "Optional. Leave unselected to blend all moods for that language."
              }
              onBack={() => setStep(0)}
            >
              <div className="space-y-7">
                {selectedLangDefs.map((lang) => {
                  const activeSubs = lang.subtypes.filter((s) => countOf(lang.id, s.id) > 0);
                  if (!activeSubs.length) return null;
                  return (
                    <div key={lang.id}>
                      <div className="mb-3 flex items-center gap-2.5">
                        <h3 className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-slate-400">
                          {lang.label}
                        </h3>
                        <span className="h-px flex-1 bg-white/[0.07]" />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {activeSubs.map((sub) => {
                          const key = `${lang.id}:${sub.id}`;
                          return (
                            <OptionTile
                              key={key}
                              selected={subtypes.includes(key)}
                              label={sub.label}
                              hint={`${countOf(lang.id, sub.id)} tracks`}
                              compact
                              onClick={() => {
                                setSubtypes(toggle(subtypes, key));
                                setSubtypesEdited(true);
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </StepFrame>
          )}

          {step === 2 && (
            <StepFrame
              eyebrow="Guest List · Step 03"
              title="Who's on the guest list?"
              sub="Optional. Selected artists get front-loaded hooks early in the set."
              onBack={() => setStep(1)}
              action={
                <button
                  onClick={() => {
                    setArtists([]);
                    setStep(shaadiOn ? 4 : 3);
                  }}
                  className="rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2 font-mono text-xs font-medium tracking-wider text-sky-200 transition hover:border-sky-400/50 hover:bg-sky-400/10"
                >
                  SKIP · SURPRISE ME →
                </button>
              }
            >
              <div className="mb-4">
                <input
                  value={artistQuery}
                  onChange={(e) => setArtistQuery(e.target.value)}
                  placeholder="Filter catalog artists…"
                  aria-label="Find any artist"
                  className="w-full rounded-xl border border-white/15 bg-black/40 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/70 focus:outline-none md:max-w-sm"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {visibleArtists.map((art) => {
                  const picked = artists.includes(art.name);
                  return (
                    <button
                      key={art.name}
                      aria-pressed={picked}
                      onClick={() => {
                        setArtists(toggle(artists, art.name));
                        if (!picked) {
                          setPickedArtistMeta((prev) => ({ ...prev, [art.name]: art }));
                        }
                      }}
                      className={`rounded-lg border px-3.5 py-2 text-sm font-medium transition active:scale-[0.98] ${
                        picked
                          ? "border-sky-400/80 bg-sky-400/15 text-white shadow-[0_0_16px_rgba(56,189,248,0.18)]"
                          : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:bg-white/[0.06] hover:text-white"
                      }`}
                    >
                      {art.name}
                    </button>
                  );
                })}
              </div>

              {artistStatus === "loading" && artistPool.length === 0 && (
                <p className="mt-4 font-mono text-xs text-slate-400">Scanning catalog artists…</p>
              )}
              {artistStatus === "failed" && (
                <p className="mt-4 text-sm text-slate-400">
                  Couldn&apos;t load artists.{" "}
                  <button
                    onClick={() => setArtistRetry((r) => r + 1)}
                    className="text-sky-300 underline"
                  >
                    Try again
                  </button>
                </p>
              )}
              {!showAllArtists && !artistQuery.trim() && artistPool.length > 36 && (
                <button
                  onClick={() => setShowAllArtists(true)}
                  className="mt-4 font-mono text-xs text-slate-400 underline decoration-white/20 hover:text-white"
                >
                  Show all {artistPool.length} artists
                </button>
              )}
            </StepFrame>
          )}

          {step === 3 && (
            <StepFrame
              eyebrow="Energy Curve · Step 04"
              title="Where in the night are we?"
              sub="Sets tempo pacing, BPM escalation, and hook aggression."
              onBack={() => setStep(2)}
            >
              <div className="grid gap-3.5 sm:grid-cols-2">
                {TIME_VIBES.map((v) => (
                  <OptionTile
                    key={v.id}
                    selected={time === v.id}
                    label={v.label}
                    hint={v.hint}
                    tall
                    onClick={() => {
                      setTime(v.id);
                      setStep(4);
                    }}
                  />
                ))}
              </div>
            </StepFrame>
          )}

          {step === 4 && (
            <StepFrame
              eyebrow="Room Scale · Final Step"
              title="How many people?"
              sub={
                xmasOn
                  ? `${xmasOf(xmasKind)?.label ?? "Christmas"} · auto-builds your cue sheet.`
                  : "Calibrates crowd-pleaser familiarity vs. deep cuts."
              }
              onBack={() => setStep(xmasOn ? -2 : shaadiOn ? 2 : 3)}
            >
              <div className="grid gap-3.5 sm:grid-cols-3">
                {CROWD_SIZES.map((c: { id: CrowdSize; label: string; hint: string }) => (
                  <OptionTile
                    key={c.id}
                    selected={false}
                    label={c.label}
                    hint={c.hint}
                    tall
                    onClick={() => {
                      const xmas = xmasOn ? xmasOf(xmasKind) : null;
                      if (xmas) {
                        onDone({
                          languages: xmas.languages,
                          subtypes: [],
                          time: xmas.time,
                          crowd: c.id,
                          christmas: xmas.id,
                        });
                        return;
                      }
                      const occ = shaadiOn ? occasionOf(occasion) : null;
                      onDone(
                        occ
                          ? {
                              languages,
                              subtypes,
                              time: occ.time,
                              crowd: c.id,
                              occasion: occ.id,
                              ...(artists.length ? { artists } : {}),
                            }
                          : {
                              languages,
                              subtypes,
                              time: time ?? "peak",
                              crowd: c.id,
                              ...(artists.length ? { artists } : {}),
                            },
                      );
                    }}
                  />
                ))}
              </div>
            </StepFrame>
          )}
        </div>

        {/* Sticky Live Session Blueprint Rail (Distinct Studio Identity) */}
        <aside className="chrome-panel hidden rounded-2xl p-5 lg:sticky lg:top-6 lg:block">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400">
              Session Blueprint
            </span>
            <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-sky-300">
              LIVE
            </span>
          </div>

          <dl className="mt-4 space-y-4 text-xs">
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Mode
              </dt>
              <dd className="mt-1 font-medium text-slate-100">
                {xmasOn
                  ? `Christmas · ${xmasOf(xmasKind)?.label ?? "Selecting"}`
                  : shaadiOn
                    ? `Shaadi · ${occasionOf(occasion)?.label ?? "Selecting"}`
                    : "Standard Club Set"}
              </dd>
            </div>

            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Languages ({languages.length})
              </dt>
              <dd className="mt-1.5 flex flex-wrap gap-1.5">
                {languages.length ? (
                  languages.map((id) => (
                    <span
                      key={id}
                      className="rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 text-[11px] font-medium text-sky-200"
                    >
                      {LANGUAGES.find((l) => l.id === id)?.label ?? id}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-500">Select at least one…</span>
                )}
              </dd>
            </div>

            {subtypes.length > 0 && (
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  Mood Filters ({subtypes.length})
                </dt>
                <dd className="mt-1.5 flex flex-wrap gap-1.5">
                  {subtypes.slice(0, 6).map((s) => (
                    <span
                      key={s}
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300"
                    >
                      {s.split(":")[1]}
                    </span>
                  ))}
                  {subtypes.length > 6 && (
                    <span className="font-mono text-[10px] text-slate-500">+{subtypes.length - 6}</span>
                  )}
                </dd>
              </div>
            )}

            {artists.length > 0 && (
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  Guest List ({artists.length})
                </dt>
                <dd className="mt-1 text-slate-300 line-clamp-2">{artists.join(", ")}</dd>
              </div>
            )}

            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Pool Ready
              </dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-white">
                {totalReadyPool} <span className="text-xs font-normal text-slate-500">tracks</span>
              </dd>
            </div>
          </dl>

          {showRailNext && (
            <div className="mt-5 border-t border-white/[0.08] pt-4">
              <NextButton onClick={handleRailNext} disabled={!canProceed} docked />
            </div>
          )}

          {!showRailNext && (
            <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 font-mono text-[11px] text-slate-400">
              Tap a card on the left to {step === 4 ? "build your cue sheet" : "continue"}.
            </div>
          )}
        </aside>
      </div>

      {/* Mobile / Tablet Sticky Continue Dock */}
      {showRailNext && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[#06080c] via-[#06080c]/95 to-transparent px-4 pb-4 pt-8 lg:hidden">
          <div className="pointer-events-auto">
            <NextButton onClick={handleRailNext} disabled={!canProceed} />
          </div>
        </div>
      )}
    </main>
  );
}

function StepFrame({
  eyebrow,
  title,
  sub,
  action,
  onBack,
  children,
}: {
  eyebrow?: string;
  title: string;
  sub?: string;
  action?: React.ReactNode;
  onBack?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <div className="flex items-center gap-3">
        {onBack && (
          <button
            onClick={onBack}
            className="rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-slate-300 transition hover:border-white/30 hover:text-white"
          >
            ← BACK
          </button>
        )}
        {eyebrow && (
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-sky-300/80">
            {eyebrow}
          </span>
        )}
      </div>

      <h1
        data-stagger
        className="mercury-title mt-3 font-display text-3xl font-bold leading-[1.06] sm:text-4xl lg:text-[46px]"
      >
        {title}
      </h1>

      {(sub || action) && (
        <div data-stagger className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {sub && <p className="max-w-xl text-sm text-slate-400 sm:text-base">{sub}</p>}
          {action}
        </div>
      )}

      <div className="mt-6">{children}</div>
    </section>
  );
}

function OptionTile({
  label,
  hint,
  selected,
  onClick,
  compact,
  tall,
  accent,
  badge,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
  compact?: boolean;
  tall?: boolean;
  accent?: string;
  badge?: string;
}) {
  return (
    <button
      data-stagger
      onClick={onClick}
      aria-pressed={selected}
      style={accent && selected ? ({ borderColor: accent } as React.CSSProperties) : undefined}
      className={`${badge ? "tile-new" : ""} group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all duration-200 active:scale-[0.985] ${
        tall ? "min-h-32 sm:min-h-36" : compact ? "min-h-[88px]" : "min-h-[104px]"
      } ${
        selected
          ? "chrome-panel-active text-white"
          : "chrome-panel hover:border-white/25 hover:bg-white/[0.04]"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`font-display font-semibold leading-tight tracking-[-0.015em] ${
            tall ? "text-xl sm:text-2xl" : "text-lg sm:text-xl"
          } ${selected ? "text-white" : "text-slate-100"}`}
        >
          {label}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          {badge && (
            <span className="new-sticker uppercase" aria-label={badge}>
              <span className="h-1.5 w-1.5 rounded-full bg-sky-300" aria-hidden="true" />
              New
            </span>
          )}
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] transition ${
              selected
                ? "border-sky-300 bg-sky-300 text-[#06080c]"
                : "border-white/18 bg-transparent text-transparent group-hover:border-white/35"
            }`}
            aria-hidden="true"
          >
            ✓
          </span>
        </div>
      </div>

      {hint && (
        <span
          className={`mt-3 text-xs leading-relaxed ${
            selected ? "text-sky-200/90" : "text-slate-400"
          }`}
        >
          {hint}
        </span>
      )}
    </button>
  );
}

function NextButton({
  onClick,
  disabled,
  docked,
}: {
  onClick: () => void;
  disabled?: boolean;
  docked?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`chrome-cta-primary flex w-full items-center justify-center gap-2 rounded-xl font-display text-sm font-semibold uppercase tracking-[0.06em] active:scale-[0.985] ${
        docked ? "h-11" : "h-12"
      }`}
    >
      <span>NEXT →</span>
    </button>
  );
}
