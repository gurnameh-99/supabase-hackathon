import Matter from "matter-js";

/** World units. The canvas scales this to fit. */
export const TABLE = { w: 800, h: 500 };
export const PEN = { len: 180, w: 18 };

export type Side = "host" | "guest";
export type Pose = { x: number; y: number; a: number };
export type PenState = { host: Pose; guest: Pose; fell?: { host: boolean; guest: boolean } };

export const START: PenState = {
  host: { x: 290, y: 250, a: Math.PI / 2 },
  guest: { x: 510, y: 250, a: Math.PI / 2 },
};

export const COLORS: Record<Side, { body: string; dark: string; glow: string }> = {
  host: { body: "#38bdf8", dark: "#0369a1", glow: "rgba(56,189,248,0.55)" },
  guest: { body: "#f472b6", dark: "#be185d", glow: "rgba(244,114,182,0.55)" },
};

export const other = (s: Side): Side => (s === "host" ? "guest" : "host");

export function isOffTable(p: Pose) {
  return p.x < 0 || p.x > TABLE.w || p.y < 0 || p.y > TABLE.h;
}

/** Distance from point to the pen's centre line, and the point clamped onto the pen. */
export function hitTest(p: Pose, x: number, y: number) {
  const dx = Math.cos(p.a), dy = Math.sin(p.a);
  const t = Math.max(-PEN.len / 2, Math.min(PEN.len / 2, (x - p.x) * dx + (y - p.y) * dy));
  const cx = p.x + dx * t, cy = p.y + dy * t;
  return { dist: Math.hypot(x - cx, y - cy), point: { x: cx, y: cy } };
}

export const MAX_DRAG = 170;
export const MAX_SPEED = 21; // px per physics tick at full power

export type Shot = { side: Side; hit: { x: number; y: number }; dir: { x: number; y: number }; power: number };

/**
 * Runs the flick on the shooter's machine (authoritative). Calls onFrame every tick
 * and resolves with the settled state, including which pens fell off the desk.
 */
export function simulateShot(start: PenState, shot: Shot, onFrame: (s: PenState, tick: number) => void) {
  return new Promise<PenState>((resolve) => {
    const engine = Matter.Engine.create({ gravity: { x: 0, y: 0, scale: 0 } });
    const make = (p: Pose) =>
      Matter.Bodies.rectangle(p.x, p.y, PEN.len, PEN.w, {
        angle: p.a,
        chamfer: { radius: PEN.w / 2 - 1 },
        frictionAir: 0.034,
        friction: 0.08,
        restitution: 0.55,
        density: 0.002,
      });
    const bodies: Record<Side, Matter.Body> = { host: make(start.host), guest: make(start.guest) };
    Matter.Composite.add(engine.world, [bodies.host, bodies.guest]);

    // Impulse at the hit point → linear + angular velocity (off-centre hits spin the pen)
    const b = bodies[shot.side];
    const v = { x: shot.dir.x * shot.power * MAX_SPEED, y: shot.dir.y * shot.power * MAX_SPEED };
    const r = { x: shot.hit.x - b.position.x, y: shot.hit.y - b.position.y };
    const omega = ((r.x * v.y - r.y * v.x) * b.mass) / b.inertia;
    Matter.Body.setVelocity(b, v);
    Matter.Body.setAngularVelocity(b, Math.max(-0.32, Math.min(0.32, omega * 2.2)));

    const fell = { host: false, guest: false };
    const pose = (s: Side): Pose => ({ x: bodies[s].position.x, y: bodies[s].position.y, a: bodies[s].angle });
    let still = 0;
    let tick = 0;

    const step = () => {
      Matter.Engine.update(engine, 1000 / 60);
      tick++;
      for (const s of ["host", "guest"] as Side[]) {
        if (!fell[s] && isOffTable(pose(s))) {
          fell[s] = true;
          Matter.Composite.remove(engine.world, bodies[s]); // it dropped off the desk
        }
      }
      const moving = (["host", "guest"] as Side[]).some(
        (s) => !fell[s] && (bodies[s].speed > 0.06 || Math.abs(bodies[s].angularVelocity) > 0.002),
      );
      still = moving ? 0 : still + 1;
      const state: PenState = { host: pose("host"), guest: pose("guest"), fell: { ...fell } };
      onFrame(state, tick);
      if (still > 12 || tick > 600) resolve(state);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// ───────────── Rendering ─────────────

export type Aim = { side: Side; from: { x: number; y: number }; to: { x: number; y: number } } | null;

export function draw(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  state: PenState,
  opts: { turn: Side | null; names: Record<Side, string>; aim: Aim; fade: Record<Side, number> },
) {
  const scale = cssW / TABLE.w;
  const pad = 0;
  ctx.save();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(scale * (ctx.canvas.width / cssW), scale * (ctx.canvas.width / cssW));
  ctx.translate(pad, pad);

  // Desk
  const g = ctx.createLinearGradient(0, 0, 0, TABLE.h);
  g.addColorStop(0, "#8b5a2b");
  g.addColorStop(1, "#6b4220");
  ctx.fillStyle = g;
  roundRect(ctx, 0, 0, TABLE.w, TABLE.h, 18);
  ctx.fill();
  // wood grain
  ctx.globalAlpha = 0.09;
  ctx.strokeStyle = "#2b1608";
  for (let i = 0; i < 26; i++) {
    const y = 10 + i * 19 + Math.sin(i * 1.7) * 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(TABLE.w * 0.3, y + 6, TABLE.w * 0.6, y - 6, TABLE.w, y + 3);
    ctx.lineWidth = 1 + (i % 3);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // edge danger zone
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = 6;
  roundRect(ctx, 3, 3, TABLE.w - 6, TABLE.h - 6, 16);
  ctx.stroke();

  for (const s of ["host", "guest"] as Side[]) {
    const alpha = opts.fade[s];
    if (alpha <= 0.01) continue;
    drawPen(ctx, state[s], s, opts.turn === s, alpha);
  }
  // name tags
  ctx.font = "600 15px ui-sans-serif, system-ui";
  ctx.textAlign = "center";
  for (const s of ["host", "guest"] as Side[]) {
    if (opts.fade[s] <= 0.01) continue;
    const p = state[s];
    ctx.globalAlpha = opts.fade[s];
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    const label = opts.names[s] || (s === "host" ? "Host" : "Waiting…");
    const w = ctx.measureText(label).width + 14;
    roundRect(ctx, p.x - w / 2, p.y - 13, w, 24, 12);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(label, p.x, p.y + 4);
    ctx.globalAlpha = 1;
  }

  // Aim arrow (slingshot: pull back, the pen flies the opposite way)
  if (opts.aim) {
    const { from, to } = opts.aim;
    const dx = from.x - to.x, dy = from.y - to.y;
    const len = Math.min(Math.hypot(dx, dy), MAX_DRAG);
    const ang = Math.atan2(dy, dx);
    const ex = from.x + Math.cos(ang) * len * 1.3, ey = from.y + Math.sin(ang) * len * 1.3;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.setLineDash([]);
    const power = len / MAX_DRAG;
    ctx.strokeStyle = `hsl(${120 - power * 120}, 90%, 60%)`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(ex + Math.cos(ang) * 14, ey + Math.sin(ang) * 14);
    ctx.lineTo(ex + Math.cos(ang + 2.5) * 12, ey + Math.sin(ang + 2.5) * 12);
    ctx.lineTo(ex + Math.cos(ang - 2.5) * 12, ey + Math.sin(ang - 2.5) * 12);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(from.x, from.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
  }
  ctx.restore();
}

function drawPen(ctx: CanvasRenderingContext2D, p: Pose, side: Side, active: boolean, alpha: number) {
  const c = COLORS[side];
  const L = PEN.len, W = PEN.w;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(p.x, p.y);
  ctx.rotate(p.a);
  const s = 0.6 + 0.4 * alpha; // shrink as it falls
  ctx.scale(s, s);
  // shadow
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  roundRect(ctx, -L / 2 + 4, -W / 2 + 6, L, W, W / 2);
  ctx.fill();
  if (active) {
    ctx.shadowColor = c.glow;
    ctx.shadowBlur = 22;
  }
  // barrel
  const bg = ctx.createLinearGradient(0, -W / 2, 0, W / 2);
  bg.addColorStop(0, "#ffffff");
  bg.addColorStop(0.25, c.body);
  bg.addColorStop(1, c.dark);
  ctx.fillStyle = bg;
  roundRect(ctx, -L / 2 + 22, -W / 2, L - 22 - 40, W, 4);
  ctx.fill();
  ctx.shadowBlur = 0;
  // tip (cone + nib)
  ctx.fillStyle = "#d4d4d8";
  ctx.beginPath();
  ctx.moveTo(-L / 2 + 22, -W / 2);
  ctx.lineTo(-L / 2 + 4, -2);
  ctx.lineTo(-L / 2 + 4, 2);
  ctx.lineTo(-L / 2 + 22, W / 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#27272a";
  ctx.beginPath();
  ctx.arc(-L / 2 + 3, 0, 3, 0, Math.PI * 2);
  ctx.fill();
  // cap
  ctx.fillStyle = c.dark;
  roundRect(ctx, L / 2 - 44, -W / 2 - 1, 44, W + 2, W / 2);
  ctx.fill();
  // clip
  ctx.fillStyle = "#e4e4e7";
  roundRect(ctx, L / 2 - 40, -W / 2 - 5, 30, 5, 2);
  ctx.fill();
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Interpolate displayed poses toward the latest network frame (spectators / opponent). */
export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  let da = b.a - a.a;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, a: a.a + da * t };
}
