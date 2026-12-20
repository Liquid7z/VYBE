import Link from "next/link";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";

export default function ContactPage() {
  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={3} subtle />
      <main className="mx-auto max-w-3xl px-6 py-12 text-slate-300">
        <Link href="/" className="mercury-title font-display text-3xl tracking-wide">
          LIQUID CHROME
        </Link>
        <h1 className="mt-6 font-display text-5xl uppercase text-white">Contact</h1>
        <p className="mt-2 text-sm text-slate-400">Last updated December 2026</p>
        <div className="mt-6 space-y-4 text-lg leading-relaxed">
          <p>
            LIQUID CHROME is an autonomous liquid-metal party music engine built with Next.js,
            Three.js, GSAP, and Supabase.
          </p>
          <p>
            For song submissions, catalog tuning, or venue partnerships, reach out at{" "}
            <a href="mailto:hello@liquidchrome.party" className="text-cyan-300 underline">
              hello@liquidchrome.party
            </a>
            .
          </p>
        </div>
      </main>
    </div>
  );
}
