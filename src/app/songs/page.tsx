import Link from "next/link";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { getDb } from "@/lib/db/repository";
import { computeCatalogCounts } from "@/lib/db/party-engine";
import { LANGUAGES } from "@/lib/domain/catalog-meta";

export const dynamic = "force-dynamic";

export default async function SongsDirectoryPage() {
  const db = await getDb();
  const songs = await db.listSongs();
  const { counts } = computeCatalogCounts(songs);

  const cards: { slug: string; title: string; count: number }[] = [
    {
      slug: "diwali-party-songs",
      title: "Diwali Party Songs",
      count: (counts["hindi:dance"] ?? 0) + (counts["punjabi:party"] ?? 0),
    },
  ];

  for (const lang of LANGUAGES) {
    for (const sub of lang.subtypes) {
      const c = counts[`${lang.id}:${sub.id}`] ?? 0;
      if (c > 0) {
        cards.push({
          slug: `${lang.id}-${sub.id}`,
          title: `${lang.label.split(" /")[0]} ${sub.label} Songs`,
          count: c,
        });
      }
    }
  }

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={5} accentHex="#c4b5fd" subtle />
      <main className="relative z-10 mx-auto max-w-5xl px-6 pb-20 pt-10 md:px-10">
        <header className="flex items-center justify-between font-display text-3xl tracking-wide">
          <Link href="/" className="mercury-title">
            LIQUID CHROME
          </Link>
          <Link href="/playlists" className="text-xl text-cyan-300 hover:text-white">
            SMART PLAYLISTS →
          </Link>
        </header>

        <h1 className="mercury-title mt-[4vh] font-display text-[44px] uppercase leading-[0.9] md:text-[clamp(48px,6vw,88px)]">
          Party song lists
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-slate-300/80 md:text-xl">
          Every track queued by language and mood. Every song drops straight into its best hook — pick
          a list and launch it as a set.
        </p>

        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {cards.map((card) => (
            <li key={card.slug}>
              <Link
                href={`/songs/${card.slug}`}
                className="chrome-panel block rounded-3xl p-5 transition hover:border-cyan-400/60"
              >
                <div className="font-display text-2xl uppercase leading-tight text-white md:text-3xl">
                  {card.title}
                </div>
                <div className="mt-1.5 text-base text-slate-400">
                  {card.count} song{card.count === 1 ? "" : "s"}
                </div>
              </Link>
            </li>
          ))}
        </ul>

        <div className="mt-10">
          <Link
            href="/"
            className="chrome-cta-primary inline-block rounded-2xl px-8 py-4 font-display text-2xl tracking-wide"
          >
            BUILD YOUR SET →
          </Link>
        </div>
      </main>
    </div>
  );
}
