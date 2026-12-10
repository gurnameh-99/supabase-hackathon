"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Arena, { type ArenaApi } from "@/components/pens/arena";
import { DIFFICULTY, chooseShot, type Difficulty } from "@/lib/pens/bot";
import { START, loserAfter, other, type Shot, type Side } from "@/lib/pens/physics";
import { SIDE_COLORS } from "@/lib/pens/scene";
import { Hud, Overlay } from "@/components/pens/ui";
import { createClient } from "@/lib/supabase/client";
import { hasSupabaseEnv } from "@/lib/supabase/env";

const ME: Side = "host";
const CPU: Side = "guest";

export default function ComputerPage() {
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [turn, setTurn] = useState<Side>(ME);
  const [busy, setBusy] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [winner, setWinner] = useState<Side | null>(null);
  const [score, setScore] = useState({ me: 0, cpu: 0 });
  const [myName, setMyName] = useState("You");
  const api = useRef<ArenaApi | null>(null);

  useEffect(() => {
    const n = localStorage.getItem("pen-fight-name");
    if (n) setMyName(n); // eslint-disable-line react-hooks/set-state-in-effect -- read once from localStorage
  }, []);

  const finish = useCallback((loser: Side) => {
    const w = other(loser);
    setWinner(w);
    setScore((s) => (w === ME ? { ...s, me: s.me + 1 } : { ...s, cpu: s.cpu + 1 }));
    if (hasSupabaseEnv) {
      // Best effort: counts toward your bot record if you have a guest session
      const sb = createClient();
      sb.auth.getSession().then(({ data }) => data.session && sb.rpc("pen_record_bot", { p_won: w === ME }));
    }
  }, []);

  const runShot = useCallback(
    async (shot: Shot) => {
      if (!api.current) return;
      setBusy(true);
      const final = await api.current.play(shot);
      setBusy(false);
      const loser = loserAfter(shot.side, final);
      if (loser) finish(loser);
      else setTurn(other(shot.side));
    },
    [finish],
  );

  // Computer's turn: think, show its aim, flick
  useEffect(() => {
    if (!difficulty || turn !== CPU || winner || busy || !api.current) return;
    let cancelled = false;
    (async () => {
      setThinking(true);
      await new Promise((r) => setTimeout(r, 450));
      const shot = await chooseShot(api.current!.current(), CPU, difficulty);
      if (cancelled) return;
      setThinking(false);
      // Animate the pull-back so you can see what it's doing
      const pull = (shot.power * 2.6) as number;
      for (let i = 1; i <= 24; i++) {
        const k = i / 24;
        api.current!.setAim({
          side: CPU,
          from: shot.hit,
          to: { x: shot.hit.x - shot.dir.x * pull * k, z: shot.hit.z - shot.dir.z * pull * k },
        });
        await new Promise((r) => setTimeout(r, 22));
      }
      await new Promise((r) => setTimeout(r, 180));
      api.current!.setAim(null);
      if (!cancelled) runShot(shot);
    })();
    return () => {
      cancelled = true;
    };
  }, [turn, difficulty, winner, busy, runShot]);

  function rematch() {
    api.current?.setTarget(START, true);
    setWinner(null);
    setTurn(Math.random() < 0.5 ? ME : CPU);
  }

  const names = { host: myName, guest: `CPU·${difficulty ? DIFFICULTY[difficulty].label : ""}` };
  const status = winner
    ? ""
    : busy
      ? "Flying…"
      : turn === ME
        ? "Your turn: grab your pen, pull back, let go"
        : thinking
          ? "Computer is thinking…"
          : "Computer is aiming…";

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden bg-[#0d0b14] font-pixel">
      <Hud left={myName} right={names.guest} score={`${score.me} - ${score.cpu}`} turn={winner ? null : turn} />
      {difficulty && (
        <Arena
          className="min-h-0 flex-1"
          mySide={ME}
          canShoot={turn === ME && !busy && !winner}
          turn={winner ? null : turn}
          names={names}
          onShot={runShot}
          onReady={(a) => (api.current = a)}
        />
      )}
      {difficulty && <p className="pointer-events-none absolute inset-x-0 bottom-6 text-center text-3xl text-white [text-shadow:3px_3px_0_#000]">{status}</p>}

      {!difficulty && (
        <Overlay>
          <h2 className="mc-title mb-8 text-center text-2xl sm:text-3xl">Choose difficulty</h2>
          <div className="flex w-72 flex-col gap-3">
            {(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => (
              <button key={d} className="mc-btn" onClick={() => setDifficulty(d)}>
                {DIFFICULTY[d].label}
              </button>
            ))}
            <Link href="/" className="mc-btn">
              Back
            </Link>
          </div>
        </Overlay>
      )}
      {winner && (
        <Overlay>
          <p className="mc-title mb-3 text-center text-3xl sm:text-5xl" style={{ color: SIDE_COLORS[winner].css }}>
            {winner === ME ? "You win!" : "CPU wins!"}
          </p>
          <p className="mb-8 text-3xl text-zinc-300">{winner === ME ? "Pen-ultimate victory." : "Knocked off the desk."}</p>
          <div className="flex w-72 flex-col gap-3">
            <button className="mc-btn mc-btn-green" onClick={rematch}>
              Rematch
            </button>
            <button className="mc-btn" onClick={() => (setDifficulty(null), rematch())}>
              Change difficulty
            </button>
            <Link href="/" className="mc-btn">
              Title screen
            </Link>
          </div>
        </Overlay>
      )}
    </main>
  );
}
