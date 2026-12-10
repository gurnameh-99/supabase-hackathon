import Link from "next/link";
import { Leaderboard, Splash } from "@/components/pens/landing-bits";

// The Office (official GIPHY account), via GIPHY's embed — swap an id to change a clip.
const OFFICE_GIFS = [
  { id: "1kWzRVPZ957D9eZxqs", title: "The Office, S2E6 The Fight: Michael vs Dwight at the dojo", caption: "Michael vs Dwight. Should have settled it with pens." },
  { id: "MMgt72YOkSquFaBR2c", title: "The Office: Creed and a pen", caption: "Creed knows: pens are serious business." },
];
const REPO = "https://github.com/gurnameh-99/supabase-hackathon";

export default function Landing() {
  return (
    <main className="relative min-h-dvh overflow-x-hidden font-pixel text-white">
      {/* Sky + dirt backdrop */}
      <div className="mc-dirt pointer-events-none fixed inset-0 -z-10" />
      <div className="pointer-events-none fixed inset-0 -z-10 bg-gradient-to-b from-[#0b0a1f]/95 via-[#120d26]/80 to-black/40" />
      <Stars />

      <section className="mx-auto flex max-w-6xl flex-col items-center px-4 pt-14 sm:pt-20">
        <div className="relative mb-3">
          <h1 className="mc-title text-center text-5xl leading-tight sm:text-7xl lg:text-8xl">
            PEN
            <br className="sm:hidden" /> FIGHT
          </h1>
          <div className="absolute -bottom-2 -right-6 sm:-right-16 sm:bottom-2">
            <Splash />
          </div>
        </div>
        <p className="mb-10 mt-6 text-center text-2xl text-zinc-300 sm:text-3xl [text-shadow:2px_2px_0_#000]">
          Flick your pen. Clack. Knock theirs off the desk.
        </p>

        <div className="grid w-full items-start gap-8 lg:grid-cols-[1fr_440px_1fr]">
          {/* GIFs */}
          <div className="order-2 flex flex-col gap-6 lg:order-1">
            {OFFICE_GIFS.map((g) => (
              <figure key={g.id} className="mc-panel p-3">
                <div className="relative w-full overflow-hidden border-[3px] border-black bg-black" style={{ aspectRatio: "4 / 3" }}>
                  <iframe
                    src={`https://giphy.com/embed/${g.id}`}
                    title={g.title}
                    loading="lazy"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    allowFullScreen
                  />
                </div>
                <figcaption className="mt-2 flex items-center justify-between gap-2 text-xl text-zinc-400">
                  <span>{g.caption}</span>
                  <a href={`https://giphy.com/gifs/${g.id}`} className="shrink-0 underline" target="_blank" rel="noreferrer">
                    via GIPHY
                  </a>
                </figcaption>
              </figure>
            ))}
          </div>

          {/* Main menu */}
          <nav className="order-1 flex flex-col gap-4 lg:order-2">
            <Link href="/play/online" className="mc-btn mc-btn-green !text-3xl sm:!text-4xl">
              Play Online
            </Link>
            <Link href="/play/computer" className="mc-btn !text-3xl sm:!text-4xl">
              Play vs Computer
            </Link>
            <div className="grid grid-cols-2 gap-4">
              <a href="#how" className="mc-btn whitespace-nowrap !px-2 !text-2xl">
                How to play
              </a>
              <a href={REPO} target="_blank" rel="noreferrer" className="mc-btn !text-2xl">
                Source
              </a>
            </div>
            <p className="text-center text-xl text-zinc-400 [text-shadow:2px_2px_0_#000]">
              No rooms, no codes: hit Play Online and get matched with whoever&apos;s around. Nobody? Fight the computer.
            </p>
          </nav>

          {/* Leaderboard */}
          <div className="order-3">
            <Leaderboard />
          </div>
        </div>
      </section>

      <section id="how" className="mx-auto mt-20 max-w-5xl px-4 pb-16">
        <h2 className="font-pixel-title mb-6 text-center text-lg text-[#ffff55] sm:text-2xl [text-shadow:3px_3px_0_#3f3f15]">How to play</h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {[
            ["1", "Grab", "Press on your glowing pen. Where you grab matters: hit the end and it spins."],
            ["2", "Pull back", "Drag away like a slingshot. Longer pull = harder flick. Let go to fire."],
            ["3", "Knock 'em off", "Push their pen off the desk to win. Fly off yourself and you lose."],
          ].map(([n, t, d]) => (
            <li key={n} className="mc-panel p-5">
              <div className="mb-3 flex items-center gap-3">
                <span className="mc-slot font-pixel-title grid h-10 w-10 place-items-center text-sm text-black">{n}</span>
                <span className="font-pixel-title text-sm sm:text-base">{t}</span>
              </div>
              <p className="text-2xl leading-tight text-zinc-300">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer className="flex flex-wrap justify-between gap-2 px-4 pb-4 text-xl text-zinc-400 [text-shadow:2px_2px_0_#000]">
        <span>Pen Fight 3D v1.0</span>
        <span>Built on Supabase · Realtime · Auth · Postgres RLS · Rapier · three.js</span>
      </footer>
    </main>
  );
}

function Stars() {
  // Deterministic pixel stars (no randomness during prerender)
  const stars = Array.from({ length: 60 }, (_, i) => ({
    left: (i * 37.7) % 100,
    top: (i * 19.3) % 55,
    size: i % 7 === 0 ? 4 : 2,
  }));
  return (
    <div className="pointer-events-none fixed inset-0 -z-10" aria-hidden>
      {stars.map((s, i) => (
        <span key={i} className="absolute bg-white/70" style={{ left: `${s.left}%`, top: `${s.top}%`, width: s.size, height: s.size }} />
      ))}
    </div>
  );
}
