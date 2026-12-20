"use client";

import Link from "next/link";
import { useState } from "react";
import { signIn } from "@/lib/client/api";
import { trafficSource } from "@/lib/client/telemetry";
import { GoogleG } from "./SetSummary";

const USE_CASES = [
  { id: "house-party", label: "House parties", hint: "Friends, family, my place" },
  { id: "dj", label: "I'm a DJ", hint: "Gigs, sets, warm-ups" },
  { id: "event", label: "Weddings & events", hint: "Sangeet, birthdays, office parties" },
  { id: "venue", label: "Café or bar", hint: "Music for a venue" },
];

export function WelcomeOnboarding({
  name,
  setSaved,
  onDone,
}: {
  name: string | null;
  setSaved: boolean;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [djScreen, setDjScreen] = useState(false);

  const pick = async (useCase: string) => {
    if (busy) return;
    setBusy(true);
    await fetch("/api/me", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ use_case: useCase, src: trafficSource() }),
    }).catch(() => {});
    if (useCase === "dj") setDjScreen(true);
    else onDone();
  };

  if (djScreen) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 py-10 md:px-10">
        <div className="mercury-title font-display text-3xl tracking-wide">LIQUID CHROME</div>
        <h1 className="mt-[4vh] font-display text-[44px] uppercase leading-[0.9] md:text-[clamp(48px,5.5vw,84px)]">
          Nice. A DJ in the house.
        </h1>
        <p className="mt-5 max-w-2xl text-xl text-white/70">
          LIQUID CHROME drops every track at its hook, and a DJ&apos;s ear makes the consensus smarter.
          After your set, tune tracks or inspect analytics anytime.
        </p>
        <button
          onClick={onDone}
          className="chrome-cta-primary mt-10 self-start rounded-2xl px-8 py-4 font-display text-2xl tracking-wide"
        >
          LET&apos;S PLAY →
        </button>
      </main>
    );
  }

  const first = name?.split(" ")[0];
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 py-10 md:px-10">
      <div className="mercury-title font-display text-3xl tracking-wide">LIQUID CHROME</div>
      {setSaved && (
        <p className="mt-6 font-display text-2xl tracking-wide text-[var(--color-lime)]">
          ✓ SET SAVED TO MY SETS
        </p>
      )}
      <h1 className="mt-[4vh] font-display text-[44px] uppercase leading-[0.9] md:text-[clamp(48px,5.5vw,84px)]">
        {first ? `Welcome, ${first}.` : "Welcome."}
        <br />
        What&apos;s LIQUID CHROME for?
      </h1>
      <div className="mt-8 grid gap-4 md:grid-cols-2">
        {USE_CASES.map((u) => (
          <button
            key={u.id}
            onClick={() => void pick(u.id)}
            disabled={busy}
            className="chrome-panel flex min-h-24 flex-col justify-between rounded-3xl p-5 text-left transition hover:border-white/60 active:scale-[0.98] md:min-h-28 md:p-6"
          >
            <span className="font-display text-4xl uppercase leading-none">{u.label}</span>
            <span className="mt-3 text-lg text-white/60">{u.hint}</span>
          </button>
        ))}
      </div>
      <button
        onClick={() => void pick("skip")}
        disabled={busy}
        className="mt-8 self-start font-display text-2xl tracking-wide text-white/50 hover:text-white"
      >
        SKIP →
      </button>
    </main>
  );
}

export function FreeLimitPaywall() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 pb-16 pt-10 md:px-10">
      <div className="mercury-title font-display text-3xl tracking-wide">LIQUID CHROME</div>
      <div className="flex flex-1 flex-col justify-center">
        <h1 className="mercury-title font-display text-[52px] uppercase leading-[0.9] md:text-[clamp(64px,8vw,120px)]">
          Keep the
          <br />
          party going.
        </h1>
        <p className="mt-6 max-w-2xl text-xl text-white/70 md:text-2xl">
          Your free guest sets are played out. Sign in to unlock unlimited parties, AI set generation,
          and cloud-saved sets.
        </p>
        <button
          onClick={() => signIn()}
          className="chrome-cta-primary mt-10 flex h-20 w-full items-center justify-center gap-4 rounded-[24px] font-display text-3xl tracking-wide transition active:scale-[0.98] md:h-24 md:w-auto md:self-start md:px-12 md:text-4xl"
        >
          <GoogleG />
          CONTINUE WITH GOOGLE
        </button>
        <p className="mt-4 text-base text-white/45">
          Instant access.{" "}
          <Link href="/privacy" className="underline hover:text-white">
            Privacy
          </Link>
        </p>
      </div>
    </main>
  );
}
