import { PEN, edgeDistance, initPhysics, loserAfter, other, simulateInstant, type PenState, type Shot, type Side } from "./physics";

export type Difficulty = "easy" | "normal" | "hard";

export const DIFFICULTY: Record<Difficulty, { label: string; samples: number; aimJitter: number; powerJitter: number }> = {
  easy: { label: "Easy", samples: 4, aimJitter: 0.38, powerJitter: 0.3 },
  normal: { label: "Normal", samples: 22, aimJitter: 0.07, powerJitter: 0.07 },
  hard: { label: "Hard", samples: 48, aimJitter: 0.015, powerJitter: 0.02 },
};

function axis(q: [number, number, number, number]) {
  const [x, y, z, w] = q;
  const fx = 1 - 2 * (y * y + z * z), fz = 2 * (x * z - w * y);
  const l = Math.hypot(fx, fz) || 1;
  return { x: fx / l, z: fz / l };
}

/**
 * The computer opponent: it tries candidate flicks in an off-screen physics world
 * and picks the one that leaves you closest to the edge without risking its own pen.
 * Then it "misses" a little depending on difficulty.
 */
export async function chooseShot(state: PenState, side: Side, difficulty: Difficulty): Promise<Shot> {
  await initPhysics();
  const cfg = DIFFICULTY[difficulty];
  const me = state[side], opp = state[other(side)];
  const fwd = axis(me.q);

  const candidates: Shot[] = [];
  for (let i = 0; i < cfg.samples; i++) {
    const t = (Math.random() * 2 - 1) * 0.42 * PEN.len;
    const hit = { x: me.p[0] + fwd.x * t, z: me.p[2] + fwd.z * t };
    const base = Math.atan2(opp.p[2] - hit.z, opp.p[0] - hit.x);
    const ang = base + (Math.random() * 2 - 1) * 0.3;
    candidates.push({ side, hit, dir: { x: Math.cos(ang), z: Math.sin(ang) }, power: 0.45 + Math.random() * 0.55 });
  }

  let best = candidates[0], bestScore = -Infinity;
  for (const c of candidates) {
    const s = simulateInstant(state, c);
    const loser = loserAfter(side, s);
    const score =
      loser === side ? -1000 : loser === other(side) ? 1000 + edgeDistance(s[side]) : -edgeDistance(s[other(side)]) * 10 + Math.min(edgeDistance(s[side]), 1.5) * 6;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive while thinking
  }

  // Human-like error
  const ang = Math.atan2(best.dir.z, best.dir.x) + (Math.random() * 2 - 1) * cfg.aimJitter;
  return {
    ...best,
    dir: { x: Math.cos(ang), z: Math.sin(ang) },
    power: Math.max(0.2, Math.min(1, best.power + (Math.random() * 2 - 1) * cfg.powerJitter)),
  };
}
