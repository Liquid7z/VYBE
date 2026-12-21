"use client";

import gsap from "gsap";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/chrome/BrandMark";
import { ExitButton } from "@/components/chrome/ExitButton";
import { fetchArtists, generateAiPartyClient, searchArtists, signIn } from "@/lib/client/api";
import {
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
import { SEED_PARTY_MODES } from "@/lib/db/seed-modes";
import type {
  ArtistCount,
  CategoryRecord,
  OccasionId,
  PartyAnswers,
  PartyModeOption,
  PartyModeRecord,
  SongCue,
  TimeVibe,
  UserProfile,
  XmasKindId,
} from "@/lib/domain/types";

interface PartyWizardProps {
  counts: Record<string, number>;
  categories?: CategoryRecord[];
  partyModes?: PartyModeRecord[];
  error: string | null;
  me: { loaded: boolean; enabled: boolean; user: UserProfile | null };
  onDone: (answers: PartyAnswers) => void;
  onAiGenerated: (payload: { answers: PartyAnswers; cues: SongCue[]; arc_summary: string }) => void;
  onDiscover?: () => void;
  onHome: () => void;
  onShaadi: (on: boolean, occasion: OccasionId | null) => void;
  onChristmas: (on: boolean, kind: XmasKindId | null) => void;
}

export function PartyWizard({
  counts,
  categories,
  partyModes,
  error,
  me,
  onDone,
  onAiGenerated,
  onDiscover,
  onHome,
  onShaadi,
  onChristmas,
}: PartyWizardProps) {
  const [step, setStep] = useState(0); // -2 preset mode, -1 occasion mode, 0..3 normal wizard (no crowd step)
  const [languages, setLanguages] = useState<string[]>([]);
  const [subtypes, setSubtypes] = useState<string[]>([]);
  const [shaadiOn, setShaadiOn] = useState(false);
  const [occasion, setOccasion] = useState<OccasionId | null>(null);
  const [subtypesEdited, setSubtypesEdited] = useState(false);

  const [xmasOn, setXmasOn] = useState(false);
  const [xmasKind, setXmasKind] = useState<XmasKindId | null>(null);

  // Active dynamic mode from admin-managed party_modes
  const modeList = partyModes?.length ? partyModes : SEED_PARTY_MODES;
  const [activePresetMode, setActivePresetMode] = useState<PartyModeRecord | null>(null);
  const [activeOccasionMode, setActiveOccasionMode] = useState<PartyModeRecord | null>(null);
  const [activeOccasionOpt, setActiveOccasionOpt] = useState<PartyModeOption | null>(null);
  const [activeAiMode, setActiveAiMode] = useState<PartyModeRecord | null>(null);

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
  const onShaadiRef = useRef(onShaadi);
  const onChristmasRef = useRef(onChristmas);
  onShaadiRef.current = onShaadi;
  onChristmasRef.current = onChristmas;

  useEffect(() => {
    onShaadiRef.current(shaadiOn, shaadiOn ? occasion : null);
  }, [shaadiOn, occasion]);

  useEffect(() => {
    onChristmasRef.current(xmasOn, xmasOn ? xmasKind : null);
  }, [xmasOn, xmasKind]);

  useEffect(() => {
    window.scrollTo(0, 0);
    if (sectionRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(
        sectionRef.current.querySelectorAll("[data-stagger]"),
        { y: 12, opacity: 0.4 },
        { y: 0, opacity: 1, duration: 0.36, stagger: 0.028, ease: "power2.out", clearProps: "transform" },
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

  // Dynamic categories from backend API, falling back gracefully to built-in LANGUAGES
  const categoryList = categories?.length
    ? categories.map((c) => ({
        id: c.id,
        label: c.label,
        description: c.description,
        subtypes: c.subtypes,
        accent: c.accent,
        fromDb: true,
        isNew: Boolean(c.is_new),
        songCount: c.song_count ?? countOf(c.id),
      }))
    : LANGUAGES.map((l) => ({
        id: l.id,
        label: l.label,
        description: "",
        subtypes: l.subtypes,
        accent: "#c4b5fd",
        fromDb: false,
        isNew: false,
        songCount: countOf(l.id),
      }));

  const readyLanguages = categoryList[0]?.fromDb
    ? categoryList
    : orderLanguages(
        categoryList.filter((l) => languageReady(l.id, countOf(l.id))),
      ).map((l) => ({
        ...l,
        description: "",
        accent: "#c4b5fd",
        fromDb: false,
        isNew: isNewLanguage(l.id),
        songCount: countOf(l.id),
      }));
  const comingSoonLanguages = categoryList.filter(
    (l) => !l.fromDb && !languageReady(l.id, countOf(l.id)),
  );
  const selectedLangDefs = categoryList.filter((l) => languages.includes(l.id));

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

  const finishWithTime = (pickedTime: TimeVibe) => {
    const occ = shaadiOn ? occasionOf(occasion) : null;
    if (occ) {
      onDone({
        languages,
        subtypes,
        time: occ.time,
        crowd: "medium",
        occasion: occ.id,
        ...(artists.length ? { artists } : {}),
      });
      return;
    }
    const customLabel =
      shaadiOn && activeOccasionOpt && activeOccasionMode
        ? `${activeOccasionMode.label}: ${activeOccasionOpt.label}`
        : null;
    onDone({
      languages,
      subtypes,
      time: activeOccasionOpt?.time ?? pickedTime,
      crowd: "medium",
      ...(customLabel ? { ai_prompt: customLabel } : {}),
      ...(artists.length ? { artists } : {}),
    });
  };

  // Normal: 4 steps (0->1->2->3); Occasion (Shaadi/custom): 4 steps (-1->0->1->2->Build); Preset (Christmas/custom): 1 step (-2->Build)
  const totalSteps = xmasOn || step === -2 ? 1 : 4;
  const currentStepNum = xmasOn
    ? 1
    : shaadiOn
      ? ({ [-1]: 1, 0: 2, 1: 3, 2: 4 } as Record<number, number>)[step] ?? 1
      : step + 1;
  const stepLabel = `${currentStepNum} / ${totalSteps}`;

  const canProceed = step === 0 ? languages.length > 0 : true;
  const showDockNext = step === 0 || step === 1 || step === 2;
  const handleDockNext = () => {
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
      if (shaadiOn) {
        finishWithTime(occasionOf(occasion)?.time ?? "peak");
      } else {
        setStep(3);
      }
    }
  };

  const totalReadyPool = languages.reduce((sum, id) => sum + countOf(id), 0);

  return (
    <main className="relative z-10 mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-36 pt-5 sm:px-6 lg:px-8">
      {error && step === 0 && (
        <div className="mb-4 rounded-full border border-rose-500/40 bg-rose-500/10 px-5 py-2.5 text-center text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Centered Floating Capsule Island Navbar */}
      <header className="studio-nav mx-auto flex h-14 w-full max-w-4xl items-center justify-between gap-3 rounded-full px-3 sm:px-4">
        <button
          onClick={onHome}
          aria-label="VYBE home"
          className="flex shrink-0 items-center gap-2.5 pl-1 transition hover:opacity-90"
        >
          <BrandMark className="h-7 w-7 shrink-0 rounded-full" />
          <span className="mercury-title font-display text-sm font-bold tracking-[0.04em] sm:text-base">
            VYBE
          </span>
        </button>

        <nav className="hidden items-center gap-1 md:flex">
          {onDiscover && (
            <button
              type="button"
              onClick={onDiscover}
              className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/12 px-3 py-1.5 text-xs font-semibold text-[#ede9fe] transition hover:bg-[#c4b5fd]/25"
            >
              ∞ Discover
            </button>
          )}
          {[
            { href: "/ai", label: "AI Studio" },
            { href: "/playlists", label: "Playlists" },
            { href: "/songs", label: "Catalog" },
            { href: "/tune", label: "Tune" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-[#a19e99] transition hover:bg-[#f5f0e8]/[0.06] hover:text-[#f5f0e8]"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          {step === 0 && me.loaded && me.enabled && (
            me.user ? (
              <Link
                href="/sets"
                className="flex items-center gap-2 rounded-full border border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.05] px-2.5 py-1 text-xs font-medium text-[#f5f0e8] transition hover:border-[#c4b5fd]/50"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#c4b5fd]/25 font-mono text-[10px] font-bold text-[#ede9fe]">
                  {(me.user.name ?? me.user.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden sm:inline">MY SETS</span>
              </Link>
            ) : (
              <button
                onClick={() => signIn()}
                className="rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] px-3.5 py-1.5 text-xs font-medium text-[#f5f0e8] transition hover:border-[#c4b5fd]/50"
              >
                Sign in
              </button>
            )
          )}

          <div className="flex items-center gap-1.5 rounded-full border border-[#f5f0e8]/10 bg-black/35 px-3 py-1 font-mono text-[11px] text-[#d6d0c7]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-lime)] shadow-[0_0_8px_var(--lc-glow-strong)]" />
            <span>{stepLabel}</span>
          </div>

          {(step !== 0 || shaadiOn || xmasOn) && <ExitButton onExit={onHome} />}
        </div>
      </header>

      {/* Subtle Progress Hairline */}
      <div className="mx-auto mt-6 flex w-full max-w-md gap-2">
        {Array.from({ length: totalSteps }, (_, idx) => {
          const active = idx + 1 <= currentStepNum;
          return (
            <div
              key={idx}
              className="h-[3px] flex-1 overflow-hidden rounded-full bg-[#f5f0e8]/[0.08]"
            >
              <div
                className="h-full rounded-full transition-all duration-500 ease-out"
                style={{
                  width: active ? "100%" : "0%",
                  background: active ? "var(--color-lime)" : "transparent",
                }}
              />
            </div>
          );
        })}
      </div>

      {/* Main Centered Editorial Workspace */}
      <div ref={sectionRef} className="mt-8 flex-1">
        {step === -2 && (
          <StepFrame
            eyebrow={activePresetMode?.label ?? "Christmas Edition"}
            title={activePresetMode ? `Pick your ${activePresetMode.label} vibe` : "Pick the holiday mood"}
            sub={activePresetMode?.description || "Seamless audio-only sets fused straight into the drop."}
            onBack={() => {
              setXmasOn(false);
              setXmasKind(null);
              setActivePresetMode(null);
              setLanguages([]);
              setStep(0);
            }}
          >
            <div className="mx-auto grid max-w-3xl gap-3.5 sm:grid-cols-2">
              {(activePresetMode?.options?.length ? activePresetMode.options : XMAS_KINDS).map((k) => {
                const isXmas = !activePresetMode || activePresetMode.id === "christmas";
                return (
                  <OptionTile
                    key={k.id}
                    selected={xmasKind === k.id}
                    label={k.label}
                    hint={k.hint}
                    accent={k.accent}
                    tall
                    onClick={() => {
                      if (isXmas) setXmasKind(k.id as XmasKindId);
                      onDone({
                        languages: k.languages?.length ? k.languages : ["hindi", "punjabi", "english"],
                        subtypes: [],
                        time: k.time,
                        crowd: "medium",
                        ...(isXmas ? { christmas: k.id } : { ai_prompt: `${activePresetMode.label}: ${k.label}` }),
                      });
                    }}
                  />
                );
              })}
            </div>
          </StepFrame>
        )}

        {step === -1 && (
          <StepFrame
            eyebrow={activeOccasionMode?.label ?? "Shaadi Mode"}
            title={activeOccasionMode?.id === "shaadi" || !activeOccasionMode ? "Which celebration?" : `Pick your ${activeOccasionMode.label} vibe`}
            sub={activeOccasionMode?.description || "Tailored energy curve & hooks queued automatically."}
            onBack={() => {
              setShaadiOn(false);
              setOccasion(null);
              setActiveOccasionMode(null);
              setActiveOccasionOpt(null);
              setStep(0);
            }}
          >
            <div className="mx-auto grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(activeOccasionMode?.options?.length ? activeOccasionMode.options : OCCASIONS).map((occ) => {
                const isBuiltInShaadi = OCCASIONS.some((o) => o.id === occ.id);
                const occLangs =
                  "languages" in occ && Array.isArray(occ.languages) && occ.languages.length
                    ? occ.languages
                    : [
                        "hindi",
                        "punjabi",
                        ...(occ.id === "cocktail" || occ.id === "afterparty" ? ["english"] : []),
                      ];
                return (
                  <OptionTile
                    key={occ.id}
                    selected={(activeOccasionOpt?.id ?? occasion) === occ.id}
                    label={occ.label}
                    hint={occ.hint}
                    accent={occ.accent}
                    onClick={() => {
                      if (isBuiltInShaadi) setOccasion(occ.id as OccasionId);
                      else setOccasion(null);
                      setActiveOccasionOpt({
                        id: occ.id,
                        label: occ.label,
                        hint: occ.hint,
                        time: occ.time,
                        languages: occLangs,
                        accent: occ.accent,
                      });
                      setSubtypesEdited(false);
                      if (!languages.length) {
                        setLanguages(occLangs);
                      }
                      setStep(0);
                    }}
                  />
                );
              })}
            </div>
          </StepFrame>
        )}

        {step === 0 && (
          <StepFrame
            eyebrow={
              shaadiOn
                ? `${activeOccasionMode?.label ?? "Shaadi"} · ${activeOccasionOpt?.label ?? occasionOf(occasion)?.label ?? "Event"}`
                : "Audio-Only Autonomous DJ"
            }
            title="What are we spinning?"
            sub="Pick your categories. We learn from your previous plays to queue relatable bangers next."
            onBack={shaadiOn ? () => setStep(-1) : undefined}
          >
            {/* Bold Quick-Launch Feature Cards (Discover, AI Architect, Smart Lists & Custom Modes) */}
            {!shaadiOn ? (
              <div className="mx-auto mb-8 grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {onDiscover && (
                  <button
                    type="button"
                    data-stagger
                    onClick={onDiscover}
                    className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#c4b5fd]/35 bg-[linear-gradient(135deg,rgba(196,181,253,0.14),rgba(18,17,22,0.85))] p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/75 hover:shadow-[0_12px_36px_rgba(196,181,253,0.2)] active:scale-[0.985]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#c4b5fd]/20 font-display text-xl font-bold text-[#ede9fe]">
                        ∞
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd] transition group-hover:translate-x-0.5">
                        Launch →
                      </span>
                    </div>
                    <div className="mt-4">
                      <div className="font-display text-lg font-bold tracking-tight text-[#f5f0e8] sm:text-xl">
                        Discover Radio
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#a19e99]">
                        Play unlimited random songs with zero repeats.
                      </p>
                    </div>
                  </button>
                )}

                {modeList.map((m) => {
                  const isLink = m.kind === "link";
                  const isAiActive =
                    m.kind === "ai" && aiOpen && (activeAiMode?.id === m.id || !activeAiMode);
                  const subtitle =
                    m.description ||
                    (m.kind === "ai"
                      ? "Describe any vibe & build a custom AI set."
                      : m.kind === "link"
                        ? "Curated, trending & mood playlists."
                        : "Launch a themed party preset.");
                  const iconGlyph =
                    m.kind === "ai" ? "✦" : m.kind === "link" ? "♫" : "★";
                  const accent = m.accent || "#c4b5fd";

                  const inner = (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg font-bold"
                          style={{ background: `${accent}26`, color: accent }}
                        >
                          {iconGlyph}
                        </span>
                        <span
                          className="font-mono text-[10px] uppercase tracking-wider transition group-hover:translate-x-0.5"
                          style={{ color: isAiActive ? "#0a0a0c" : accent }}
                        >
                          {isLink ? "Browse →" : isAiActive ? "Open" : "Open →"}
                        </span>
                      </div>
                      <div className="mt-4">
                        <div
                          className={`font-display text-lg font-bold tracking-tight sm:text-xl ${
                            isAiActive ? "text-[#0a0a0c]" : "text-[#f5f0e8]"
                          }`}
                        >
                          {m.label.replace(/^✦\s*/, "")}
                        </div>
                        <p
                          className={`mt-1 text-xs leading-relaxed ${
                            isAiActive ? "text-[#0a0a0c]/70" : "text-[#a19e99]"
                          }`}
                        >
                          {subtitle}
                        </p>
                      </div>
                    </>
                  );

                  if (isLink) {
                    return (
                      <Link
                        key={m.id}
                        href={m.href || "/playlists"}
                        data-stagger
                        className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#f5f0e8]/14 p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#f5f0e8]/40 active:scale-[0.985]"
                      >
                        {inner}
                      </Link>
                    );
                  }

                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-stagger
                      onClick={() => {
                        if (m.kind === "ai") {
                          if (aiOpen && activeAiMode?.id === m.id) {
                            setAiOpen(false);
                            setActiveAiMode(null);
                          } else {
                            setActiveAiMode(m);
                            setAiOpen(true);
                          }
                        } else if (m.kind === "preset") {
                          setActivePresetMode(m);
                          setXmasOn(m.id === "christmas");
                          setXmasKind(null);
                          setStep(-2);
                        } else if (m.kind === "occasion") {
                          setActiveOccasionMode(m);
                          setActiveOccasionOpt(null);
                          setShaadiOn(true);
                          setOccasion(null);
                          setStep(-1);
                        }
                      }}
                      className={`group flex flex-col justify-between rounded-3xl border p-5 text-left transition duration-200 hover:-translate-y-0.5 active:scale-[0.985] ${
                        isAiActive
                          ? "chrome-panel-active"
                          : "chrome-panel border-[#f5f0e8]/14 hover:border-[#c4b5fd]/55"
                      }`}
                    >
                      {inner}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mb-6 flex justify-center">
                <button
                  onClick={() => setStep(-1)}
                  className="rounded-full border border-amber-400/35 bg-amber-400/10 px-4 py-1.5 font-mono text-xs uppercase tracking-wider text-amber-200 transition hover:bg-amber-400/20"
                >
                  {(activeOccasionOpt?.label ?? occasionOf(occasion)?.label ?? activeOccasionMode?.label ?? "Event").toUpperCase()} · CHANGE
                </button>
              </div>
            )}

            {aiOpen && (
              <form
                onSubmit={handleAiSubmit}
                data-stagger
                className="chrome-panel mx-auto mb-7 max-w-2xl rounded-3xl border border-[#c4b5fd]/35 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-display text-sm font-semibold text-[#ede9fe]">
                    {activeAiMode?.description || "Describe the vibe in your own words"}
                  </p>
                  <Link
                    href="/ai"
                    className="font-mono text-[11px] uppercase tracking-wider text-[#a19e99] hover:text-white"
                  >
                    Open AI Studio →
                  </Link>
                </div>
                <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                  <input
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="e.g. Late-night English pop & Hindi sufi transitioning into Punjabi dance hits"
                    className="flex-1 rounded-full border border-[#f5f0e8]/15 bg-black/45 px-5 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd]/70 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={aiBusy || aiPrompt.trim().length < 3}
                    className="chrome-cta-primary rounded-full px-6 py-2.5 font-display text-xs font-bold uppercase tracking-wider disabled:opacity-40"
                  >
                    {aiBusy ? "Building…" : "Generate →"}
                  </button>
                </div>
                {aiErr && <p className="mt-2 text-xs text-rose-400">{aiErr}</p>}
                {activeAiMode?.ai_presets?.length ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {activeAiMode.ai_presets.slice(0, 6).map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAiPrompt(preset)}
                        className="rounded-full border border-[#f5f0e8]/12 bg-black/30 px-3 py-1 text-[11px] text-[#a19e99] transition hover:border-[#c4b5fd]/50 hover:text-white"
                      >
                        {preset.length > 48 ? `${preset.slice(0, 48)}…` : preset}
                      </button>
                    ))}
                  </div>
                ) : null}
              </form>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {readyLanguages.map((lang) => (
                <OptionTile
                  key={lang.id}
                  selected={languages.includes(lang.id)}
                  label={lang.label}
                  hint={`${countOf(lang.id)} track${countOf(lang.id) === 1 ? "" : "s"}`}
                  badge={(lang.fromDb ? lang.isNew : isNewLanguage(lang.id)) ? "New" : undefined}
                  onClick={() => setLanguages(toggle(languages, lang.id))}
                />
              ))}
            </div>

            {comingSoonLanguages.length > 0 && (
              <p className="mt-6 text-center font-mono text-[11px] text-[#7c7873]">
                More expanding soon: {comingSoonLanguages.map((l) => l.label).join(", ")} · browse{" "}
                <Link href="/songs" className="text-[#c4b5fd] underline decoration-[#c4b5fd]/30">
                  Song Lists
                </Link>{" "}
                for instant playback.
              </p>
            )}

            <footer className="mt-10 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-[#f5f0e8]/[0.07] pt-5 text-xs text-[#7c7873]">
              {[
                ["/ai", "AI Studio"],
                ["/playlists", "Smart Playlists"],
                ["/songs", "Song Lists"],
                ["/tune", "Tune Hooks"],
                ["/sets", "My Sets"],
                ["/privacy", "Privacy"],
                ["/terms", "Terms"],
              ].map(([href, label]) => (
                <Link key={href} href={href} className="transition hover:text-[#f5f0e8]">
                  {label}
                </Link>
              ))}
            </footer>
          </StepFrame>
        )}

        {step === 1 && (
          <StepFrame
            eyebrow="Step 02 · Moods"
            title="Refine the sound"
            sub={
              shaadiOn
                ? `Auto-selected for ${occasionOf(occasion)?.label ?? "wedding"}. Toggle to adjust.`
                : "Optional — skip any mood to blend everything inside that category."
            }
            onBack={() => setStep(0)}
          >
            <div className="mx-auto max-w-4xl space-y-7">
              {selectedLangDefs.map((lang) => {
                const activeSubs = lang.subtypes.filter(
                  (s) => countOf(lang.id, s.id) > 0 || lang.fromDb,
                );
                if (!activeSubs.length) return null;
                return (
                  <div key={lang.id}>
                    <div className="mb-3 flex items-center gap-3">
                      <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[#a19e99]">
                        {lang.label}
                      </h3>
                      <span className="h-px flex-1 bg-[#f5f0e8]/[0.08]" />
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {activeSubs.map((sub) => {
                        const key = `${lang.id}:${sub.id}`;
                        const picked = subtypes.includes(key);
                        const cnt = countOf(lang.id, sub.id);
                        return (
                          <button
                            key={key}
                            aria-pressed={picked}
                            onClick={() => {
                              setSubtypes(toggle(subtypes, key));
                              setSubtypesEdited(true);
                            }}
                            className={`rounded-full border px-5 py-2.5 font-display text-sm font-semibold transition active:scale-[0.98] ${
                              picked
                                ? "chrome-panel-active"
                                : "border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.04] text-[#d6d0c7] hover:border-[#c4b5fd]/50 hover:text-white"
                            }`}
                          >
                            {sub.label}
                            {cnt > 0 && (
                              <span
                                className={`ml-2 font-mono text-[10px] ${
                                  picked ? "text-[#0a0a0c]/60" : "text-[#7c7873]"
                                }`}
                              >
                                {cnt}
                              </span>
                            )}
                          </button>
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
            eyebrow={shaadiOn ? "Step 04 · Final" : "Step 03 · Artists"}
            title="Any favorite artists?"
            sub="Optional. Selected artists play early — and we pull relatable tracks around them."
            onBack={() => setStep(1)}
          >
            <div className="mx-auto max-w-4xl">
              <div className="mb-5 flex flex-wrap items-center justify-center gap-3">
                <input
                  value={artistQuery}
                  onChange={(e) => setArtistQuery(e.target.value)}
                  placeholder="Search artists…"
                  aria-label="Find any artist"
                  className="w-full max-w-md rounded-full border border-[#f5f0e8]/15 bg-black/45 px-5 py-2.5 text-sm text-white placeholder:text-[#7c7873] focus:border-[#c4b5fd]/70 focus:outline-none"
                />
                <button
                  onClick={() => {
                    setArtists([]);
                    if (shaadiOn) {
                      finishWithTime(occasionOf(occasion)?.time ?? "peak");
                    } else {
                      setStep(3);
                    }
                  }}
                  className="rounded-full border border-[#c4b5fd]/35 bg-[#c4b5fd]/10 px-4 py-2.5 font-mono text-xs text-[#ede9fe] transition hover:bg-[#c4b5fd]/20"
                >
                  {shaadiOn ? "SKIP & BUILD SET →" : "SKIP · SURPRISE ME →"}
                </button>
              </div>

              <div className="flex flex-wrap justify-center gap-2">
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
                      className={`rounded-full border px-4 py-2 text-sm font-medium transition active:scale-[0.98] ${
                        picked
                          ? "chrome-panel-active"
                          : "border-[#f5f0e8]/12 bg-[#f5f0e8]/[0.04] text-[#d6d0c7] hover:border-[#c4b5fd]/45 hover:text-white"
                      }`}
                    >
                      {art.name}
                    </button>
                  );
                })}
              </div>

              {artistStatus === "loading" && artistPool.length === 0 && (
                <p className="mt-5 text-center font-mono text-xs text-[#a19e99]">
                  Scanning artists…
                </p>
              )}
              {artistStatus === "failed" && (
                <p className="mt-5 text-center text-sm text-[#a19e99]">
                  Couldn&apos;t load artists.{" "}
                  <button
                    onClick={() => setArtistRetry((r) => r + 1)}
                    className="text-[#c4b5fd] underline"
                  >
                    Try again
                  </button>
                </p>
              )}
              {!showAllArtists && !artistQuery.trim() && artistPool.length > 36 && (
                <div className="mt-5 text-center">
                  <button
                    onClick={() => setShowAllArtists(true)}
                    className="font-mono text-xs text-[#a19e99] underline decoration-white/20 hover:text-white"
                  >
                    Show all {artistPool.length} artists
                  </button>
                </div>
              )}
            </div>
          </StepFrame>
        )}

        {step === 3 && (
          <StepFrame
            eyebrow="Final Step · Energy Curve"
            title="Where in the night are we?"
            sub="Sets pacing and launches your audio-only set instantly."
            onBack={() => setStep(2)}
          >
            <div className="mx-auto grid max-w-3xl gap-3.5 sm:grid-cols-2">
              {TIME_VIBES.map((v) => (
                <OptionTile
                  key={v.id}
                  selected={time === v.id}
                  label={v.label}
                  hint={v.hint}
                  tall
                  onClick={() => {
                    setTime(v.id);
                    finishWithTime(v.id);
                  }}
                />
              ))}
            </div>
          </StepFrame>
        )}
      </div>

      {/* Bottom Floating Dynamic-Island Dock */}
      {showDockNext && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="studio-nav pointer-events-auto flex w-full max-w-xl items-center justify-between gap-4 rounded-full p-2 pl-5">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-[#f5f0e8]">
                {languages.length
                  ? languages
                      .map((id) => categoryList.find((c) => c.id === id)?.label ?? id)
                      .slice(0, 3)
                      .join(", ") + (languages.length > 3 ? ` +${languages.length - 3}` : "")
                  : "Pick at least one category"}
              </div>
              <div className="font-mono text-[10px] text-[#a19e99]">
                {totalReadyPool} tracks · Audio-only{subtypes.length ? ` · ${subtypes.length} moods` : ""}
              </div>
            </div>

            <button
              onClick={handleDockNext}
              disabled={!canProceed}
              className="chrome-cta-primary shrink-0 rounded-full px-6 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] active:scale-[0.98]"
            >
              {step === 2 && shaadiOn ? "Build Set →" : "Next →"}
            </button>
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
  onBack,
  children,
}: {
  eyebrow?: string;
  title: string;
  sub?: string;
  onBack?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <div className="flex flex-col items-center text-center">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              onClick={onBack}
              className="rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] px-3 py-1 font-mono text-[11px] text-[#d6d0c7] transition hover:border-white/35 hover:text-white"
            >
              ← Back
            </button>
          )}
          {eyebrow && (
            <span className="rounded-full border border-[#c4b5fd]/25 bg-[#c4b5fd]/[0.08] px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[#ddd6fe]">
              {eyebrow}
            </span>
          )}
        </div>

        <h1
          data-stagger
          className="mercury-title mt-4 max-w-3xl font-display text-4xl font-bold leading-[1.04] sm:text-5xl lg:text-[58px]"
        >
          {title}
        </h1>

        {sub && (
          <p data-stagger className="mt-3 max-w-xl text-sm text-[#a19e99] sm:text-base">
            {sub}
          </p>
        )}
      </div>

      <div className="mt-8">{children}</div>
    </section>
  );
}

function OptionTile({
  label,
  hint,
  selected,
  onClick,
  tall,
  accent,
  badge,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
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
      className={`${badge ? "tile-new" : ""} group relative flex flex-col justify-between rounded-3xl border p-5 text-left transition-all duration-200 active:scale-[0.985] ${
        tall ? "min-h-36" : "min-h-[104px]"
      } ${
        selected
          ? "chrome-panel-active"
          : "chrome-panel hover:border-[#c4b5fd]/40 hover:bg-[#f5f0e8]/[0.04]"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`font-display font-bold leading-tight tracking-[-0.02em] ${
            tall ? "text-xl sm:text-2xl" : "text-lg sm:text-xl"
          } ${selected ? "text-[#0a0a0c]" : "text-[#f5f0e8]"}`}
        >
          {label}
        </span>

        <div className="flex shrink-0 items-center gap-2">
          {badge && !selected && (
            <span className="new-sticker uppercase" aria-label={badge}>
              {badge}
            </span>
          )}
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold transition ${
              selected
                ? "border-[#0a0a0c] bg-[#0a0a0c] text-[#f5f0e8]"
                : "border-[#f5f0e8]/20 bg-transparent text-transparent group-hover:border-[#c4b5fd]/60"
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
            selected ? "text-[#0a0a0c]/70 font-medium" : "text-[#a19e99]"
          }`}
        >
          {hint}
        </span>
      )}
    </button>
  );
}
