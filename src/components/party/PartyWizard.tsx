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
import { SEED_NAV_ITEMS } from "@/lib/db/seed-nav";
import type {
  ArtistCount,
  CategoryRecord,
  NavItemRecord,
  OccasionId,
  PartyAnswers,
  PartyModeOption,
  PartyModeRecord,
  SongCue,
  TimeVibe,
  UserProfile,
  XmasKindId,
} from "@/lib/domain/types";

import type { ListeningContext } from "@/lib/music/audio-profile";

interface PartyWizardProps {
  counts: Record<string, number>;
  categories?: CategoryRecord[];
  categoriesLoaded?: boolean;
  partyModes?: PartyModeRecord[];
  navItems?: NavItemRecord[];
  error: string | null;
  me: { loaded: boolean; enabled: boolean; user: UserProfile | null };
  onDone: (answers: PartyAnswers) => void;
  onAiGenerated: (payload: { answers: PartyAnswers; cues: SongCue[]; arc_summary: string }) => void;
  onDiscover?: (ctx?: ListeningContext) => void;
  listeningContext?: ListeningContext;
  onContextChange?: (ctx: ListeningContext) => void;
  onHome: () => void;
  onShaadi: (on: boolean, occasion: OccasionId | null) => void;
  onChristmas: (on: boolean, kind: XmasKindId | null) => void;
}

export function PartyWizard({
  counts,
  categories,
  categoriesLoaded = false,
  partyModes,
  navItems,
  error,
  me,
  onDone,
  onAiGenerated,
  onDiscover,
  listeningContext = "auto",
  onContextChange,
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

  // Active dynamic mode & navbar items from admin-managed settings
  const modeList = partyModes?.length ? partyModes : SEED_PARTY_MODES;
  const activeNavList = (navItems !== undefined ? navItems : SEED_NAV_ITEMS).filter(
    (item) => item.is_active !== false,
  );
  const discoverEnabled =
    Boolean(onDiscover) && activeNavList.some((item) => item.kind === "discover");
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

  // Dynamic categories from backend API (strictly honored once loaded so hidden categories stay hidden)
  const categoryList =
    categoriesLoaded || categories?.length
      ? (categories ?? []).map((c) => ({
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

  const readyLanguages =
    categoriesLoaded || categoryList[0]?.fromDb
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
          {activeNavList.map((item) => {
            if (item.kind === "discover") {
              if (!onDiscover) return null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onDiscover()}
                  className="rounded-full border border-[#f5f0e8]/18 bg-[#f5f0e8]/[0.08] px-3.5 py-1.5 text-xs font-semibold text-[#f5f0e8] transition hover:border-[#c4b5fd]/55 hover:bg-[#c4b5fd]/18"
                >
                  {item.icon ? `${item.icon} ` : ""}
                  {item.label}
                </button>
              );
            }
            const isExternal = /^https?:\/\//i.test(item.href);
            if (isExternal) {
              return (
                <a
                  key={item.id}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-[#a19e99] transition hover:bg-[#f5f0e8]/[0.06] hover:text-[#f5f0e8]"
                >
                  {item.icon ? `${item.icon} ` : ""}
                  {item.label}
                </a>
              );
            }
            return (
              <Link
                key={item.id}
                href={item.href}
                className="rounded-full px-3 py-1.5 text-xs font-medium text-[#a19e99] transition hover:bg-[#f5f0e8]/[0.06] hover:text-[#f5f0e8]"
              >
                {item.icon ? `${item.icon} ` : ""}
                {item.label}
              </Link>
            );
          })}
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
            sub="Pick your categories. We'll handle the mix."
            onBack={shaadiOn ? () => setStep(-1) : undefined}
          >
            {/* Compact Pill Mode Row */}
            {!shaadiOn ? (
              <div className="mx-auto mb-9 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
                {discoverEnabled && onDiscover && (
                  <button
                    type="button"
                    data-stagger
                    onClick={() => onDiscover()}
                    className="group flex h-11 items-center gap-2.5 rounded-full border border-[#f5f0e8]/14 bg-[#17161e]/85 pl-2.5 pr-5 text-sm font-medium text-[#f5f0e8] shadow-[0_8px_24px_rgba(0,0,0,0.38)] backdrop-blur-xl transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/55 hover:bg-[#201e2b] active:scale-[0.98]"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#c4b5fd]/16 text-base leading-none text-[#c4b5fd] transition group-hover:bg-[#c4b5fd]/28">
                      ∞
                    </span>
                    <span>Discover Radio</span>
                  </button>
                )}

                {modeList.map((m) => {
                  const isLink = m.kind === "link";
                  const isAiActive =
                    m.kind === "ai" && aiOpen && (activeAiMode?.id === m.id || !activeAiMode);
                  const iconGlyph =
                    m.kind === "ai" ? "✦" : m.kind === "link" ? "♫" : "★";
                  const accent = m.accent || "#c4b5fd";
                  const label = m.label.replace(/^✦\s*/, "");

                  const pillInner = (
                    <>
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs leading-none transition"
                        style={{
                          background: isAiActive ? "rgba(10,10,12,0.16)" : `${accent}24`,
                          color: isAiActive ? "#0a0a0c" : accent,
                        }}
                      >
                        {iconGlyph}
                      </span>
                      <span>{label}</span>
                    </>
                  );

                  if (isLink) {
                    return (
                      <Link
                        key={m.id}
                        href={m.href || "/playlists"}
                        data-stagger
                        className="group flex h-11 items-center gap-2.5 rounded-full border border-[#f5f0e8]/14 bg-[#17161e]/85 pl-2.5 pr-5 text-sm font-medium text-[#f5f0e8] shadow-[0_8px_24px_rgba(0,0,0,0.38)] backdrop-blur-xl transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/55 hover:bg-[#201e2b] active:scale-[0.98]"
                      >
                        {pillInner}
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
                      className={`group flex h-11 items-center gap-2.5 rounded-full border pl-2.5 pr-5 text-sm font-medium shadow-[0_8px_24px_rgba(0,0,0,0.38)] backdrop-blur-xl transition duration-200 hover:-translate-y-0.5 active:scale-[0.98] ${
                        isAiActive
                          ? "border-[#c4b5fd] bg-[#c4b5fd] text-[#0a0a0c]"
                          : "border-[#f5f0e8]/14 bg-[#17161e]/85 text-[#f5f0e8] hover:border-[#c4b5fd]/55 hover:bg-[#201e2b]"
                      }`}
                    >
                      {pillInner}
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

            {/* Compact Context Focus Selector (Riders / Chilling in Room / Party) */}
            {!shaadiOn && discoverEnabled && onDiscover && (
              <div className="mx-auto -mt-5 mb-7 flex flex-wrap items-center justify-center gap-2">
                <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-[#7c7873]">
                  Mode:
                </span>
                {(
                  [
                    { id: "riders", label: "🏍 Riders" },
                    { id: "room", label: "🛏 Chilling in Room" },
                    { id: "party", label: "🎉 Party" },
                  ] as const
                ).map((ctx) => {
                  const active = listeningContext === ctx.id;
                  return (
                    <button
                      key={ctx.id}
                      type="button"
                      onClick={() => {
                        onContextChange?.(ctx.id);
                        onDiscover(ctx.id);
                      }}
                      className={`rounded-full border px-3.5 py-1 text-xs font-medium transition ${
                        active
                          ? "border-[#c4b5fd] bg-[#c4b5fd]/22 text-[#ede9fe]"
                          : "border-[#f5f0e8]/12 bg-black/30 text-[#a19e99] hover:border-[#c4b5fd]/50 hover:text-white"
                      }`}
                    >
                      {ctx.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Choose your sound section header */}
            <div className="mb-3.5 flex items-baseline justify-between px-0.5">
              <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-[#f5f0e8] sm:text-xl">
                Choose your sound
              </h2>
              <span className="text-xs text-[#a19e99]">Select multiple</span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {readyLanguages.map((lang) => (
                <CategoryCard
                  key={lang.id}
                  id={lang.id}
                  selected={languages.includes(lang.id)}
                  label={lang.label}
                  count={countOf(lang.id)}
                  badge={(lang.fromDb ? lang.isNew : isNewLanguage(lang.id)) ? "New" : undefined}
                  onClick={() => setLanguages(toggle(languages, lang.id))}
                />
              ))}
            </div>

            {readyLanguages.length === 0 && (
              <div className="chrome-panel rounded-3xl px-6 py-10 text-center">
                <p className="font-display text-base font-bold text-[#f5f0e8]">
                  No categories are currently visible
                </p>
                <p className="mt-1 text-xs text-[#a19e99]">
                  Check back shortly or browse our Smart Playlists.
                </p>
              </div>
            )}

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
          <div className="studio-nav pointer-events-auto flex w-full max-w-[660px] items-center justify-between gap-4 rounded-full p-2 pl-5 sm:gap-5">
            <div className="min-w-0 shrink-0">
              <div className="truncate text-sm font-semibold text-[#f5f0e8]">
                {step === 0
                  ? languages.length === 0
                    ? "Select categories"
                    : `${languages.length} categor${languages.length === 1 ? "y" : "ies"} selected`
                  : languages.length
                    ? languages
                        .map((id) => categoryList.find((c) => c.id === id)?.label ?? id)
                        .slice(0, 2)
                        .join(", ") + (languages.length > 2 ? ` +${languages.length - 2}` : "")
                    : "Pick at least one category"}
              </div>
              <div className="font-mono text-[11px] text-[#a19e99]">
                {totalReadyPool} tracks · Audio-only{subtypes.length ? ` · ${subtypes.length} moods` : ""}
              </div>
            </div>

            <div className="hidden h-7 w-px shrink-0 bg-[#f5f0e8]/12 sm:block" aria-hidden="true" />

            {/* Subtle animated lavender-pearl waveform bars */}
            <div className="hidden flex-1 items-center justify-center gap-[3px] sm:flex" aria-hidden="true">
              {[0.28, 0.45, 0.34, 0.62, 0.85, 0.5, 0.92, 0.68, 1, 0.78, 0.95, 0.56, 0.82, 0.48, 0.64, 0.36, 0.46, 0.28].map(
                (h, idx) => (
                  <span
                    key={idx}
                    className={`w-[2.5px] rounded-full transition-opacity duration-300 ${
                      languages.length ? "lc-eq-bar opacity-90" : "opacity-30"
                    }`}
                    style={
                      {
                        height: `${Math.round(h * 26)}px`,
                        background:
                          idx >= 6 && idx <= 11
                            ? "linear-gradient(180deg, #f5f0e8 0%, #c4b5fd 100%)"
                            : "linear-gradient(180deg, rgba(245,240,232,0.75) 0%, rgba(196,181,253,0.45) 100%)",
                        transformOrigin: "center",
                        "--eq-dur": `${0.75 + (idx % 5) * 0.14}s`,
                        "--eq-delay": `${(idx % 7) * 0.09}s`,
                      } as React.CSSProperties
                    }
                  />
                ),
              )}
            </div>

            <button
              onClick={handleDockNext}
              disabled={!canProceed}
              className="shrink-0 rounded-full bg-[#c4b5fd] px-7 py-2.5 font-display text-sm font-bold text-[#0a0a0c] shadow-[0_0_24px_rgba(196,181,253,0.3)] transition hover:bg-[#ddd6fe] active:scale-[0.98] disabled:bg-[#f5f0e8]/10 disabled:text-[#f5f0e8]/30 disabled:shadow-none"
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

      <div className="mt-7">{children}</div>
    </section>
  );
}

const ART_PATTERN_ORDER: Record<string, number> = {
  hindi: 0,
  punjabi: 1,
  english: 2,
  marathi: 3,
  haryanvi: 4,
  bhojpuri: 5,
  tamil: 6,
  bengali: 7,
  gujarati: 8,
};

function artPatternIndex(id: string): number {
  const key = id.toLowerCase().trim();
  if (key in ART_PATTERN_ORDER) return ART_PATTERN_ORDER[key];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return hash % 9;
}

function CategoryArtwork({ id, selected }: { id: string; selected: boolean }) {
  const pattern = artPatternIndex(id);
  const uid = id.replace(/[^a-zA-Z0-9]/g, "") || "cat";
  const glowOpacity = selected ? 0.95 : 0.72;

  return (
    <div
      aria-hidden="true"
      className="relative h-[52px] w-[68px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#120e1c]"
      style={{
        boxShadow: selected ? "inset 0 0 18px rgba(196,181,253,0.28)" : undefined,
      }}
    >
      <svg
        viewBox="0 0 80 60"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        style={{ opacity: glowOpacity }}
      >
        <defs>
          <radialGradient id={`g-${uid}`} cx="50%" cy="50%" r="70%">
            <stop offset="0%" stopColor="#c4b5fd" stopOpacity="0.65" />
            <stop offset="55%" stopColor="#6d28d9" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#120e1c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`l-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ede9fe" stopOpacity="0.88" />
            <stop offset="50%" stopColor="#a78bfa" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#4c1d95" stopOpacity="0.2" />
          </linearGradient>
        </defs>

        <rect width="80" height="60" fill="#120e1c" />
        <ellipse cx={pattern % 2 === 0 ? 48 : 30} cy="30" rx="44" ry="34" fill={`url(#g-${uid})`} />

        {pattern === 0 && (
          /* Hindi — layered glowing silk sine ribbon */
          <>
            <path d="M-4 34 C18 4, 40 58, 84 18 L84 62 L-4 62 Z" fill={`url(#l-${uid})`} opacity="0.35" />
            <path d="M-4 30 C16 6, 42 54, 84 22" fill="none" stroke="#ede9fe" strokeWidth="1.6" opacity="0.85" />
            <path d="M-4 38 C20 12, 38 60, 84 28" fill="none" stroke="#a78bfa" strokeWidth="1.2" opacity="0.65" />
            <path d="M-4 44 C22 18, 36 58, 84 36" fill="none" stroke="#c4b5fd" strokeWidth="0.9" opacity="0.45" />
          </>
        )}
        {pattern === 1 && (
          /* Punjabi — concentric sonic arcs */
          <>
            <circle cx="8" cy="60" r="24" fill="none" stroke="#c4b5fd" strokeWidth="2.4" opacity="0.28" />
            <circle cx="8" cy="60" r="36" fill="none" stroke="#ede9fe" strokeWidth="1.6" opacity="0.45" />
            <circle cx="8" cy="60" r="48" fill="none" stroke="#a78bfa" strokeWidth="2.8" opacity="0.32" />
            <circle cx="8" cy="60" r="60" fill="none" stroke="#c4b5fd" strokeWidth="1.1" opacity="0.55" />
          </>
        )}
        {pattern === 2 && (
          /* English — dual diagonal flowing waves */
          <>
            <path d="M-5 50 Q22 24 44 30 T86 10 L86 64 L-5 64 Z" fill={`url(#l-${uid})`} opacity="0.32" />
            <path d="M-5 44 Q24 14 48 28 T86 14" fill="none" stroke="#ede9fe" strokeWidth="1.6" opacity="0.75" />
            <path d="M-5 52 Q26 24 50 38 T86 24" fill="none" stroke="#c4b5fd" strokeWidth="1.2" opacity="0.5" />
          </>
        )}
        {pattern === 3 && (
          /* Marathi — delicate topographic contour lines */
          <>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <path
                key={i}
                d={`M-4 ${18 + i * 7} Q20 ${44 + i * 3} 42 ${26 + i * 5} T86 ${16 + i * 6}`}
                fill="none"
                stroke="#ede9fe"
                strokeWidth="0.95"
                opacity={0.22 + (5 - i) * 0.08}
              />
            ))}
          </>
        )}
        {pattern === 4 && (
          /* Haryanvi — glowing vertical EQ bars */
          <>
            {[6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72].map((x, idx) => {
              const h = [8, 14, 24, 36, 46, 30, 42, 26, 34, 18, 12, 7][idx];
              return (
                <rect
                  key={x}
                  x={x}
                  y={30 - h / 2}
                  width="2.4"
                  height={h}
                  rx="1.2"
                  fill={idx >= 4 && idx <= 6 ? "#ede9fe" : "#a78bfa"}
                  opacity={idx >= 3 && idx <= 8 ? 0.92 : 0.45}
                />
              );
            })}
          </>
        )}
        {pattern === 5 && (
          /* Bhojpuri — luminous horizon planet glow */
          <>
            <circle cx="14" cy="74" r="56" fill={`url(#g-${uid})`} opacity="0.7" />
            <circle cx="14" cy="74" r="56" fill="none" stroke="#ede9fe" strokeWidth="1.5" opacity="0.82" />
            <circle cx="14" cy="74" r="62" fill="none" stroke="#c4b5fd" strokeWidth="0.7" opacity="0.35" />
          </>
        )}
        {pattern === 6 && (
          /* Tamil — soft liquid chrome spheres */
          <>
            <circle cx="24" cy="40" r="24" fill={`url(#l-${uid})`} opacity="0.45" />
            <circle cx="54" cy="24" r="18" fill={`url(#l-${uid})`} opacity="0.3" />
            <circle cx="24" cy="40" r="24" fill="none" stroke="#ede9fe" strokeWidth="0.9" opacity="0.45" />
            <circle cx="54" cy="24" r="18" fill="none" stroke="#c4b5fd" strokeWidth="0.7" opacity="0.3" />
          </>
        )}
        {pattern === 7 && (
          /* Bengali — fanned purple ripple arcs */
          <>
            <path d="M10 64 Q18 22 68 8" fill="none" stroke="#ede9fe" strokeWidth="1.6" opacity="0.75" />
            <path d="M22 64 Q30 28 76 18" fill="none" stroke="#c4b5fd" strokeWidth="2.2" opacity="0.48" />
            <path d="M36 64 Q44 36 82 30" fill="none" stroke="#a78bfa" strokeWidth="1.4" opacity="0.55" />
            <path d="M52 64 Q58 46 84 44" fill="none" stroke="#ede9fe" strokeWidth="1" opacity="0.38" />
          </>
        )}
        {pattern === 8 && (
          /* Gujarati — luminous double sine crests */
          <>
            <path d="M-4 38 Q18 10 40 32 T86 20 L86 64 L-4 64 Z" fill={`url(#l-${uid})`} opacity="0.38" />
            <path d="M-4 36 Q18 12 40 32 T86 18" fill="none" stroke="#ede9fe" strokeWidth="1.8" opacity="0.88" />
            <path d="M-4 44 Q20 22 42 40 T86 28" fill="none" stroke="#c4b5fd" strokeWidth="1.1" opacity="0.55" />
          </>
        )}
      </svg>
    </div>
  );
}

function CategoryCard({
  id,
  label,
  count,
  selected,
  badge,
  onClick,
}: {
  id: string;
  label: string;
  count: number;
  selected: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-stagger
      onClick={onClick}
      aria-pressed={selected}
      className={`group relative flex items-center gap-3.5 rounded-2xl border p-2 pr-4 text-left backdrop-blur-xl transition-all duration-200 active:scale-[0.985] ${
        selected
          ? "border-[#c4b5fd]/85 bg-[linear-gradient(135deg,rgba(196,181,253,0.16),rgba(20,18,28,0.88))] shadow-[0_0_26px_rgba(196,181,253,0.18),inset_0_1px_0_rgba(255,255,255,0.14)]"
          : "border-[#f5f0e8]/10 bg-[linear-gradient(160deg,rgba(24,22,30,0.72),rgba(14,13,18,0.84))] hover:border-[#c4b5fd]/40 hover:bg-[#1c1a25]/85"
      }`}
    >
      <CategoryArtwork id={id} selected={selected} />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-display text-sm font-bold leading-tight text-[#f5f0e8] sm:text-[15px]">
            {label}
          </span>
          {badge && !selected && (
            <span className="new-sticker shrink-0 uppercase" aria-label={badge}>
              {badge}
            </span>
          )}
        </div>
        <div className="mt-0.5 text-xs text-[#a19e99]">
          {count} track{count === 1 ? "" : "s"}
        </div>
      </div>

      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition ${
          selected
            ? "bg-[#c4b5fd] text-[#0a0a0c] shadow-[0_0_14px_rgba(196,181,253,0.5)]"
            : "border border-[#f5f0e8]/25 bg-transparent text-transparent group-hover:border-[#c4b5fd]/60"
        }`}
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none">
          <path
            d="M3.5 8.5L6.5 11.5L12.5 5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </button>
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
