"use client";

import { useEffect, useState } from "react";
import { fetchArtists } from "@/lib/client/api";
import {
  isNewLanguage,
  LANGUAGES,
  languageReady,
  OCCASIONS,
  occasionKinds,
  orderLanguages,
  TIME_VIBES,
  XMAS_KINDS,
  xmasOf,
} from "@/lib/domain/catalog-meta";
import type { CategoryRecord, PartyAnswers } from "@/lib/domain/types";

interface ChangeVibeModalProps {
  answers: PartyAnswers;
  counts: Record<string, number>;
  categories?: CategoryRecord[];
  onApply: (next: PartyAnswers) => void;
  onClose: () => void;
}

export function ChangeVibeModal({ answers, counts, categories, onApply, onClose }: ChangeVibeModalProps) {
  const [draft, setDraft] = useState<PartyAnswers>(answers);
  const [topArtists, setTopArtists] = useState<string[]>([]);

  const categoryDefs = categories?.length
    ? categories.map((c) => ({ id: c.id, label: c.label, subtypes: c.subtypes }))
    : LANGUAGES;

  useEffect(() => {
    let active = true;
    if (!draft.languages.length) return;
    fetchArtists(draft.languages, draft.subtypes)
      .then((list) => {
        if (active) setTopArtists(list.slice(0, 24).map((a) => a.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [draft.languages, draft.subtypes]);

  const toggle = (list: string[], val: string) =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const changed = JSON.stringify(draft) !== JSON.stringify(answers);
  const pillCls = (on: boolean) =>
    `rounded-full border px-4 py-1.5 font-display text-sm font-semibold tracking-wide transition ${
      on
        ? "chrome-panel-active"
        : "border-[#f5f0e8]/15 bg-[#f5f0e8]/[0.04] text-[#d6d0c7] hover:border-[#c4b5fd]/50 hover:text-white"
    }`;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#060608]/82 backdrop-blur-md md:items-center"
      onClick={onClose}
    >
      <div
        className="chrome-panel flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[28px] md:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lc-scroll min-h-0 flex-1 overflow-y-auto px-6 pb-4 pt-5 md:px-8">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-display text-2xl font-bold tracking-[-0.02em] text-[#f5f0e8] md:text-3xl">
                Retune the vibe
              </p>
              <p className="mt-0.5 text-sm text-[#a19e99]">
                The current track keeps playing. Everything queued next re-aligns immediately.
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#f5f0e8]/20 text-base text-[#d6d0c7] hover:border-white/50 hover:text-white"
            >
              ✕
            </button>
          </div>

          {xmasOf(draft.christmas) && (
            <Section title="Christmas Mood">
              {XMAS_KINDS.map((k) => (
                <button
                  key={k.id}
                  className={pillCls(xmasOf(draft.christmas)?.id === k.id)}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      christmas: k.id,
                      time: k.time,
                      languages: k.languages,
                      subtypes: draft.subtypes.filter((s) => k.languages.includes(s.split(":")[0])),
                    })
                  }
                >
                  {k.label}
                </button>
              ))}
            </Section>
          )}

          {draft.occasion ? (
            <Section title="Occasion">
              {OCCASIONS.map((o) => (
                <button
                  key={o.id}
                  className={pillCls(draft.occasion === o.id)}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      occasion: o.id,
                      time: o.time,
                      subtypes: occasionKinds(o.id, draft.languages),
                    })
                  }
                >
                  {o.label}
                </button>
              ))}
            </Section>
          ) : (
            <Section title="Energy & Time">
              {TIME_VIBES.map((t) => (
                <button
                  key={t.id}
                  className={pillCls(draft.time === t.id)}
                  onClick={() => setDraft({ ...draft, time: t.id })}
                >
                  {t.label}
                </button>
              ))}
            </Section>
          )}

          <Section title="Categories">
            {orderLanguages(categoryDefs.filter((l) => languageReady(l.id, counts[l.id] ?? 0) || categories?.some((c) => c.id === l.id))).map(
              (lang) => (
                <button
                  key={lang.id}
                  className={pillCls(draft.languages.includes(lang.id))}
                  onClick={() => {
                    const nextLangs = toggle(draft.languages, lang.id);
                    if (!nextLangs.length) return;
                    const occSubs = draft.occasion
                      ? occasionKinds(
                          draft.occasion,
                          nextLangs.filter((x) => !draft.languages.includes(x)),
                        )
                      : [];
                    setDraft({
                      ...draft,
                      languages: nextLangs,
                      subtypes: [
                        ...draft.subtypes.filter((s) => nextLangs.includes(s.split(":")[0])),
                        ...occSubs,
                      ],
                    });
                  }}
                >
                  {lang.label}
                  {isNewLanguage(lang.id) && (
                    <span className="ml-2 rounded-full bg-[#c4b5fd] px-2 py-0.5 font-mono text-[9px] font-bold text-[#0a0a0c]">
                      NEW
                    </span>
                  )}
                </button>
              ),
            )}
          </Section>

          {draft.languages.map((langId) => {
            const def = categoryDefs.find((l) => l.id === langId);
            if (!def) return null;
            const activeSubs = def.subtypes.filter((s) => (counts[`${langId}:${s.id}`] ?? 0) > 0 || categories?.length);
            if (!activeSubs.length) return null;
            return (
              <Section key={langId} title={`${def.label.split(" /")[0]} style (optional)`}>
                {activeSubs.map((s) => {
                  const key = `${langId}:${s.id}`;
                  return (
                    <button
                      key={key}
                      className={pillCls(draft.subtypes.includes(key))}
                      onClick={() => setDraft({ ...draft, subtypes: toggle(draft.subtypes, key) })}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </Section>
            );
          })}

          <Section title="Artists (optional)">
            {[...new Set([...(draft.artists ?? []), ...topArtists])].map((artist) => (
              <button
                key={artist}
                className={pillCls((draft.artists ?? []).includes(artist))}
                onClick={() =>
                  setDraft({ ...draft, artists: toggle(draft.artists ?? [], artist) })
                }
              >
                {artist}
              </button>
            ))}
          </Section>
        </div>

        <div className="border-t border-[#f5f0e8]/10 px-6 pb-5 pt-4 md:px-8">
          <button
            disabled={!changed}
            onClick={() => onApply(draft)}
            className="chrome-cta-primary h-14 w-full rounded-full font-display text-sm font-bold uppercase tracking-[0.08em] transition active:scale-[0.98]"
          >
            {changed ? "Apply & Retune Queue" : "No changes yet"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-5">
      <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#a19e99]">{title}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
