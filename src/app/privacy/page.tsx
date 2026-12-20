import Link from "next/link";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";

export default function PrivacyPage() {
  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={3} subtle />
      <main className="mx-auto max-w-3xl px-6 py-12 text-slate-300">
        <Link href="/" className="mercury-title font-display text-3xl tracking-wide">
          LIQUID CHROME
        </Link>
        <h1 className="mt-6 font-display text-5xl uppercase text-white">Privacy</h1>
        <p className="mt-2 text-sm text-slate-400">Last updated December 2026</p>
        <div className="mt-6 space-y-4 text-lg leading-relaxed">
          <p>
            LIQUID CHROME plays music at parties through YouTube&apos;s embedded player and live
            discovery streams. You can build and play guest party sets without creating an account.
          </p>
          <p>
            When you sign in, we store your email, display name, saved party sets, smart playlists,
            and DJ preferences in Supabase Postgres (or local encrypted storage in standalone setups).
          </p>
          <p>
            Seek drags, skip timings, and hook tuning votes are logged as anonymous session telemetry
            to improve hook drop accuracy across all tracks.
          </p>
        </div>
      </main>
    </div>
  );
}
