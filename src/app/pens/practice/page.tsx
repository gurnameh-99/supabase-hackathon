"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  COLORS, MAX_DRAG, PEN, START, TABLE, draw, hitTest, other, simulateShot,
  type Aim, type PenState, type Side,
} from "@/lib/pens/game";

/** Offline hot-seat mode: both players share one screen. No database needed. */
export default function Practice() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const state = useRef<PenState>(START);
  const fade = useRef<Record<Side, number>>({ host: 1, guest: 1 });
  const aim = useRef<Aim>(null);
  const [turn, setTurn] = useState<Side>("host");
  const [flying, setFlying] = useState(false);
  const [winner, setWinner] = useState<Side | null>(null);
  const turnRef = useRef<Side>("host");
  useEffect(() => {
    turnRef.current = turn;
  }, [turn]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const canvas = canvasRef.current, box = boxRef.current;
      if (canvas && box) {
        const cssW = box.clientWidth, dpr = window.devicePixelRatio || 1;
        const w = Math.round(cssW * dpr), h = Math.round(((cssW * TABLE.h) / TABLE.w) * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        for (const s of ["host", "guest"] as Side[]) {
          fade.current[s] += ((state.current.fell?.[s] ? 0 : 1) - fade.current[s]) * 0.08;
        }
        draw(canvas.getContext("2d")!, cssW, state.current, {
          turn: turnRef.current,
          names: { host: "Blue", guest: "Pink" },
          aim: aim.current,
          fade: fade.current,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toWorld = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * TABLE.w, y: ((e.clientY - r.top) / r.height) * TABLE.h };
  };

  function onDown(e: React.PointerEvent) {
    if (flying || winner) return;
    const p = toWorld(e);
    const hit = hitTest(state.current[turn], p.x, p.y);
    if (hit.dist > PEN.w / 2 + 16) return;
    aim.current = { side: turn, from: hit.point, to: p };
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  async function onUp() {
    const a = aim.current;
    aim.current = null;
    if (!a) return;
    const dx = a.from.x - a.to.x, dy = a.from.y - a.to.y, len = Math.hypot(dx, dy);
    if (len < 10) return;
    setFlying(true);
    const final = await simulateShot(
      { host: state.current.host, guest: state.current.guest },
      { side: turn, hit: a.from, dir: { x: dx / len, y: dy / len }, power: Math.min(len, MAX_DRAG) / MAX_DRAG },
      (s) => (state.current = s),
    );
    setFlying(false);
    const loser = final.fell?.[turn] ? turn : final.fell?.[other(turn)] ? other(turn) : null;
    if (loser) setWinner(other(loser));
    else setTurn(other(turn));
  }

  function reset() {
    state.current = START;
    fade.current = { host: 1, guest: 1 };
    setWinner(null);
    setTurn("host");
  }

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 p-3 sm:p-6">
      <div className="mb-3 flex items-center justify-between text-sm text-zinc-400">
        <Link href="/pens" className="hover:text-white">
          ← Lobby
        </Link>
        <span>Practice · same screen, take turns</span>
      </div>
      <div ref={boxRef} className="relative w-full overflow-hidden rounded-2xl shadow-2xl shadow-black/60">
        <canvas
          ref={canvasRef}
          data-testid="desk"
          onPointerDown={onDown}
          onPointerMove={(e) => aim.current && (aim.current = { ...aim.current, to: toWorld(e) })}
          onPointerUp={onUp}
          onPointerCancel={() => (aim.current = null)}
          className="block w-full cursor-grab touch-none select-none"
          style={{ aspectRatio: `${TABLE.w} / ${TABLE.h}` }}
        />
        {winner && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/55">
            <p className="text-5xl font-black" style={{ color: COLORS[winner].body }}>
              {winner === "host" ? "Blue" : "Pink"} wins!
            </p>
            <button onClick={reset} className="rounded-xl bg-white px-6 py-3 font-bold text-black">
              Play again
            </button>
          </div>
        )}
      </div>
      <p className="mt-4 text-center text-lg font-semibold" style={{ color: COLORS[turn].body }}>
        {flying ? "Flying…" : winner ? "" : `${turn === "host" ? "Blue" : "Pink"}'s turn: grab your pen, pull back, let go`}
      </p>
    </main>
  );
}
