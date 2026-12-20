import Link from "next/link";
import { notFound } from "next/navigation";
import { LiquidChromeCanvas } from "@/components/chrome/LiquidChromeCanvas";
import { getDb } from "@/lib/db/repository";
import { fmtTime, LANGUAGES } from "@/lib/domain/catalog-meta";

export const dynamic = "force-dynamic";

export default async function SongListDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = await getDb();
  const allSongs = await db.listSongs();

  let title = "";
  let description = "";
  let langParam = "";
  let kindParam = "";
  let matched = allSongs;

  if (slug === "diwali-party-songs") {
    title = "Diwali Party Songs 2026";
    description = "Peak Bollywood dance and Punjabi party hits queued straight into the hook.";
    langParam = "hindi,punjabi";
    kindParam = "hindi:dance,punjabi:party";
    matched = allSongs.filter(
      (s) =>
        (s.language === "hindi" && s.subtype === "dance") ||
        (s.language === "punjabi" && (s.subtype === "party" || s.subtype === "wedding")),
    );
  } else {
    const [langId, ...rest] = slug.split("-");
    const subId = rest.join("-");
    const langDef = LANGUAGES.find((l) => l.id === langId);
    const subDef = langDef?.subtypes.find((s) => s.id === subId);
    if (!langDef || !subDef) notFound();

    title = `${langDef.label.split(" /")[0]} ${subDef.label} Songs 2026`;
    description = `Curated ${langDef.label} ${subDef.label.toLowerCase()} tracks that start at the drop and crossfade cleanly.`;
    langParam = langDef.id;
    kindParam = `${langDef.id}:${subDef.id}`;
    matched = allSongs.filter((s) => s.language === langDef.id && s.subtype === subDef.id);
  }

  const topArtists = [...new Set(matched.map((s) => s.artist.split(",")[0].trim()))].slice(0, 8);
  const launchHref = `/?set=${encodeURIComponent(title)}&lang=${encodeURIComponent(
    langParam,
  )}&kind=${encodeURIComponent(kindParam)}`;

  return (
    <div className="chrome-root min-h-dvh">
      <LiquidChromeCanvas energy={7} accentHex="#00f0ff" subtle />
      <main className="mx-auto max-w-5xl px-6 pb-20 pt-10 md:px-10">
        <header className="flex items-center justify-between font-display text-3xl tracking-wide">
          <Link href="/" className="mercury-title">
            LIQUID CHROME
          </Link>
          <Link href="/songs" className="text-xl text-slate-300 hover:text-white">
            ALL LISTS
          </Link>
        </header>

        <h1 className="mercury-title mt-[4vh] font-display text-[44px] uppercase leading-[0.9] md:text-[clamp(48px,6vw,88px)]">
          {title}
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-slate-300/80 md:text-xl">{description}</p>
        <p className="mt-3 text-sm text-slate-400">
          {matched.length} songs
          {topArtists.length ? `, featuring ${topArtists.join(", ")} and more.` : "."}
        </p>

        <div className="mt-7">
          <Link
            href={launchHref}
            className="chrome-cta-primary inline-block rounded-2xl px-8 py-4 font-display text-2xl tracking-wide transition hover:scale-[1.02]"
          >
            PLAY THIS AS A SET →
          </Link>
        </div>

        <ol className="mt-9 divide-y divide-white/10">
          {matched.map((s, idx) => (
            <li key={s.song_id} className="flex items-center gap-4 py-3.5">
              <span className="w-8 shrink-0 font-display text-2xl text-white/40 tabular-nums">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-2xl uppercase leading-tight">
                  {s.title}
                </div>
                <div className="truncate text-sm text-slate-400 md:text-base">
                  {s.artist} · Energy {s.energy}/10
                </div>
              </div>
              <span className="shrink-0 font-mono text-xs text-cyan-300 md:text-sm">
                {s.play_full ? "full track" : `hook ${fmtTime(s.entry_sec)}`}
              </span>
            </li>
          ))}
        </ol>
      </main>
    </div>
  );
}
