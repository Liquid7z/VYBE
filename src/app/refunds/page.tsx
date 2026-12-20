import Link from "next/link";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";

export default function RefundsPage() {
  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={3} subtle />
      <main className="mx-auto max-w-3xl px-6 py-12 text-slate-300">
        <Link href="/" className="mercury-title font-display text-3xl tracking-wide">
          LIQUID CHROME
        </Link>
        <h1 className="mt-6 font-display text-5xl uppercase text-white">Payments &amp; Passes</h1>
        <p className="mt-2 text-sm text-slate-400">Last updated December 2026</p>
        <div className="mt-6 space-y-4 text-lg leading-relaxed">
          <p>
            LIQUID CHROME currently operates in open access mode. Free guest sessions and signed-in
            party hosting require no payment card.
          </p>
        </div>
      </main>
    </div>
  );
}
