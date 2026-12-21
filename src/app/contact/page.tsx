import Link from "next/link";
import { BrandMark } from "@/components/chrome/BrandMark";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";

export default function ContactPage() {
  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={4} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto flex min-h-dvh max-w-3xl flex-col px-5 pb-16 pt-6 sm:px-6">
        <header className="studio-nav flex h-14 items-center justify-between gap-3 rounded-full px-4">
          <Link href="/" className="flex items-center gap-2.5 transition hover:opacity-90">
            <BrandMark className="h-7 w-7 rounded-full" />
            <span className="mercury-title font-display text-sm font-bold tracking-[0.06em] sm:text-base">
              VYBE
            </span>
          </Link>
          <Link
            href="/"
            className="rounded-full border border-[#f5f0e8]/14 bg-[#f5f0e8]/[0.05] px-4 py-1.5 text-xs font-medium text-[#f5f0e8] transition hover:border-[#c4b5fd]/55"
          >
            ← Play
          </Link>
        </header>

        <section className="mt-10 flex flex-1 flex-col justify-center">
          <div className="text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#c4b5fd]/30 bg-[#c4b5fd]/10 px-3.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#ddd6fe]">
              ✦ Pro Access &amp; Contact
            </span>

            <h1 className="mercury-title mt-5 font-display text-4xl font-bold leading-[1.08] tracking-[-0.03em] sm:text-5xl">
              When is Pro coming?
            </h1>
          </div>

          {/* Feature Quote Card */}
          <div className="chrome-panel mt-7 rounded-3xl border border-[#c4b5fd]/30 p-7 text-center shadow-[0_24px_70px_rgba(0,0,0,0.5)] sm:p-9">
            <p className="font-display text-2xl font-bold leading-snug text-[#f5f0e8] sm:text-3xl">
              &ldquo;Someday. Probably not today, probably not tomorrow either, but definitely
              someday.&rdquo;
            </p>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-[#a19e99]">
              Until then, enjoy VYBE for free. If you like what I&apos;m building, giving the
              repo a star or grabbing a coffee means a ton!
            </p>
          </div>

          {/* Action Cards */}
          <div className="mt-6 grid gap-3.5 sm:grid-cols-3">
            <a
              href="https://github.com/Liquid7z/VYBE"
              target="_blank"
              rel="noopener noreferrer"
              className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#f5f0e8]/12 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-[#c4b5fd]/60 hover:bg-[#1c1926]/85"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#c4b5fd]/16 text-lg text-[#ede9fe]">
                  ★
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#c4b5fd] transition group-hover:translate-x-0.5">
                  Star →
                </span>
              </div>
              <div className="mt-4">
                <div className="font-display text-base font-bold text-[#f5f0e8]">
                  Star on GitHub
                </div>
                <p className="mt-1 truncate font-mono text-[11px] text-[#a19e99]">
                  github.com/Liquid7z/VYBE
                </p>
              </div>
            </a>

            <a
              href="https://instagram.com/liquid7z"
              target="_blank"
              rel="noopener noreferrer"
              className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#f5f0e8]/12 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-pink-400/55 hover:bg-[#221626]/85"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pink-500/15 text-base font-bold text-pink-200">
                  IG
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-pink-300 transition group-hover:translate-x-0.5">
                  DM →
                </span>
              </div>
              <div className="mt-4">
                <div className="font-display text-base font-bold text-[#f5f0e8]">
                  Instagram
                </div>
                <p className="mt-1 font-mono text-[11px] text-[#a19e99]">@liquid7z</p>
              </div>
            </a>

            <a
              href="https://buymeacoffee.com/liquidd"
              target="_blank"
              rel="noopener noreferrer"
              className="group chrome-panel flex flex-col justify-between rounded-3xl border border-[#f5f0e8]/12 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-amber-300/60 hover:bg-[#231d14]/85"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-400/15 text-lg">
                  ☕
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-amber-200 transition group-hover:translate-x-0.5">
                  Support →
                </span>
              </div>
              <div className="mt-4">
                <div className="font-display text-base font-bold text-[#f5f0e8]">
                  Buy Me a Coffee
                </div>
                <p className="mt-1 truncate font-mono text-[11px] text-[#a19e99]">
                  buymeacoffee.com/liquidd
                </p>
              </div>
            </a>
          </div>

          <p className="mt-8 text-center text-xs text-[#7c7873]">
            Prefer to browse?{" "}
            <Link href="/sets" className="text-[#c4b5fd] underline decoration-[#c4b5fd]/30">
              Back to Profile &amp; Sets
            </Link>{" "}
            ·{" "}
            <a
              href="mailto:hello@liquidchrome.party"
              className="text-[#a19e99] underline decoration-white/20 hover:text-white"
            >
              hello@liquidchrome.party
            </a>
          </p>
        </section>
      </main>
    </div>
  );
}
