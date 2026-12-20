"use client";

import { useEffect, useState } from "react";
import { fetchArtists } from "@/lib/client/api";
import {
  CROWD_SIZES,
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
import type { PartyAnswers } from "@/lib/domain/types";

interface ChangeVibeModalProps {
  answers: PartyAnswers;
  counts: Record<string, number>;
  onApply: (next: PartyAnswers) => void;
  onClose: () => void;
}

export function ChangeVibeModal({ answers, counts, onApply, onClose }: ChangeVibeModalProps) {
  const [draft, setDraft] = useState<PartyAnswers>(answers);
  const [topArtists, setTopArtists] = useState<string[]>([]);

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
    `rounded-2xl border-2 px-4 py-1.5 font-display text-xl uppercase tracking-wide transition ${
      on
        ? "border-[var(--color-lime)] bg-[var(--color-lime)] text-[var(--color-ink)]"
        : "border-white/20 text-white/80 hover:border-white/60"
    }`;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#040407]/80 backdrop-blur-md md:items-center"
      onClick={onClose}
    >
      <div
        className="chrome-panel flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[28px] md:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lc-scroll min-h-0 flex-1 overflow-y-auto px-6 pb-3 pt-5 md:px-8">
          <div className="flex items-center justify-between">
            <p className="font-display text-3xl uppercase tracking-wide md:text-4xl">
              Change the vibe
            </p>
            <button
              onClick={onClose}
              aria-label="Close"
              className="h-11 w-11 rounded-full border-2 border-white/25 text-xl text-white/70"
            >
              ✕
            </button>
          </div>
          <p className="mt-1 text-base text-white/55">
            The current track keeps playing. Everything queued next re-aligns instantly.
          </p>

          {xmasOf(draft.christmas) && (
            <Section title="What kind of Christmas">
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
            <Section title="Which function">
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
            <Section title="Where in the night">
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

          <Section title="How many people">
            {CROWD_SIZES.map((c) => (
              <button
                key={c.id}
                className={pillCls(draft.crowd === c.id)}
                onClick={() => setDraft({ ...draft, crowd: c.id })}
              >
                {c.label}
              </button>
            ))}
          </Section>

          <Section title="Languages">
            {orderLanguages(LANGUAGES.filter((l) => languageReady(l.id, counts[l.id] ?? 0))).map(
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
                    <span className="ml-2 rounded-full bg-[var(--color-lime)] px-2 py-0.5 text-[0.68em] text-[var(--color-ink)]">
                      NEW
                    </span>
                  )}
                </button>
              ),
            )}
          </Section>

          {draft.languages.map((langId) => {
            const def = LANGUAGES.find((l) => l.id === langId);
            if (!def) return null;
            const activeSubs = def.subtypes.filter((s) => (counts[`${langId}:${s.id}`] ?? 0) > 0);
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

        <div className="border-t border-white/15 px-6 pb-5 pt-4 md:px-8">
          <button
            disabled={!changed}
            onClick={() => onApply(draft)}
            className="chrome-cta-primary h-16 w-full rounded-[20px] font-display text-3xl tracking-wide transition active:scale-[0.98]"
          >
            {changed ? "APPLY & RETUNE QUEUE" : "NO CHANGES YET"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <p className="mb-2 font-display text-lg uppercase tracking-wide text-white/50">{title}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
