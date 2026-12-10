import RAPIER from "@dimforge/rapier3d-compat";

/**
 * World units: the desk top is the plane y = 0, centred on the origin.
 * A pen is ~1.6 long (≈14 cm), so 1 unit ≈ 9 cm. Gravity is scaled to feel right at that size.
 */
export const DESK = { w: 9, d: 6, thick: 0.5 };
export const PEN = { len: 2.1, r: 0.12, tipLen: 0.32 };
export const GRAVITY = -45;
export const MAX_SPEED = 11.5; // units/s at full power
export const FALL_Y = -0.45; // below this the pen is off the desk

export type Side = "host" | "guest";
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Pose = { p: Vec3; q: Quat };
export type PenState = { host: Pose; guest: Pose; fell?: { host: boolean; guest: boolean } };
export type Shot = { side: Side; hit: { x: number; z: number }; dir: { x: number; z: number }; power: number };

export const SIDES: Side[] = ["host", "guest"];
export const other = (s: Side): Side => (s === "host" ? "guest" : "host");

let ready: Promise<void> | null = null;
export function initPhysics() {
  return (ready ??= RAPIER.init());
}

// Pens lie flat on a face of the hexagon, pointing across the desk (along z)
const restY = PEN.r * Math.cos(Math.PI / 6) + 0.002;
const alongZ: Quat = [0, Math.SQRT1_2, 0, Math.SQRT1_2]; // 90° about y: local x → world -z
export const START: PenState = {
  host: { p: [-1.5, restY, 0], q: alongZ },
  guest: { p: [1.5, restY, 0], q: alongZ },
};

/**
 * Pen hull points in local space, long axis = x, tip at -x. A hexagonal barrel
 * (like a classic ballpoint) plus a tapered tip. The renderer builds its mesh from the same numbers.
 */
export function penHullPoints() {
  const pts: number[] = [];
  const ring = (x: number, r: number) => {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3; // flat face at the bottom
      pts.push(x, Math.sin(a) * r, Math.cos(a) * r);
    }
  };
  ring(PEN.len / 2, PEN.r);
  ring(-PEN.len / 2 + PEN.tipLen, PEN.r);
  ring(-PEN.len / 2, PEN.r * 0.22);
  return new Float32Array(pts);
}

export class PenSim {
  world: RAPIER.World;
  bodies: Record<Side, RAPIER.RigidBody>;
  fell = { host: false, guest: false };
  private still = 0;
  elapsed = 0;

  constructor(state: PenState) {
    this.world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    this.world.timestep = 1 / 120;

    // Desk (fixed) and a floor far below so fallen pens land somewhere
    const desk = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -DESK.thick / 2, 0));
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(DESK.w / 2, DESK.thick / 2, DESK.d / 2).setFriction(0.22).setRestitution(0.25),
      desk,
    );
    const floor = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -7, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(40, 0.5, 40).setFriction(0.8), floor);

    const hull = penHullPoints();
    const make = (pose: Pose) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(...pose.p)
          .setRotation({ x: pose.q[0], y: pose.q[1], z: pose.q[2], w: pose.q[3] })
          .setCcdEnabled(true)
          .setLinearDamping(0.05)
          .setAngularDamping(0.6),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.convexHull(hull)!.setDensity(1).setFriction(0.22).setRestitution(0.4),
        body,
      );
      return body;
    };
    this.bodies = { host: make(state.host), guest: make(state.guest) };
    if (state.fell) this.fell = { ...state.fell };
  }

  /** Flick: a horizontal impulse at the touched point on the pen. Off-centre hits spin it. */
  flick(shot: Shot) {
    const b = this.bodies[shot.side];
    const speed = Math.max(0, Math.min(1, shot.power)) * MAX_SPEED;
    const m = b.mass();
    const y = b.translation().y;
    b.applyImpulseAtPoint({ x: shot.dir.x * speed * m, y: 0, z: shot.dir.z * speed * m }, { x: shot.hit.x, y, z: shot.hit.z }, true);
  }

  /** Advances one rendered frame (two 1/120 s physics steps). */
  step() {
    this.world.step();
    this.world.step();
    this.elapsed += 1 / 60;
    let moving = false;
    for (const s of SIDES) {
      const b = this.bodies[s];
      const t = b.translation();
      if (!this.fell[s] && t.y < FALL_Y) this.fell[s] = true;
      if (this.fell[s]) continue; // ignore pens tumbling to the floor
      if (b.isSleeping()) continue;
      const v = b.linvel(), w = b.angvel();
      if (Math.hypot(v.x, v.y, v.z) > 0.08 || Math.hypot(w.x, w.y, w.z) > 0.35) moving = true;
    }
    this.still = moving ? 0 : this.still + 1;
  }

  /** Settled when nothing on the desk has moved for ~0.2 s (or after 7 s). Fallen pens get a moment to drop. */
  settled() {
    const anyFell = this.fell.host || this.fell.guest;
    return (this.still > 12 && (!anyFell || this.elapsed > 1.2)) || this.elapsed > 7;
  }

  state(): PenState {
    const pose = (s: Side): Pose => {
      const t = this.bodies[s].translation(), r = this.bodies[s].rotation();
      return { p: [t.x, t.y, t.z], q: [r.x, r.y, r.z, r.w] };
    };
    return { host: pose("host"), guest: pose("guest"), fell: { ...this.fell } };
  }

  free() {
    this.world.free();
  }
}

/** Runs a whole shot instantly (no rendering). Used by the computer opponent to look ahead. */
export function simulateInstant(start: PenState, shot: Shot): PenState {
  const sim = new PenSim(start);
  sim.flick(shot);
  while (!sim.settled()) sim.step();
  const s = sim.state();
  sim.free();
  return s;
}

/** Who loses after a shot: knocking yourself off loses, even if you take them with you. */
export function loserAfter(shooter: Side, s: PenState): Side | null {
  if (s.fell?.[shooter]) return shooter;
  if (s.fell?.[other(shooter)]) return other(shooter);
  return null;
}

/** Distance from a pen to the nearest desk edge (bigger = safer). */
export function edgeDistance(p: Pose) {
  return Math.min(DESK.w / 2 - Math.abs(p.p[0]), DESK.d / 2 - Math.abs(p.p[2]));
}
