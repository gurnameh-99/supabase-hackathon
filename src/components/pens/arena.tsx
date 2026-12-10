"use client";

import { useEffect, useRef } from "react";
import { PenSim, initPhysics, type PenState, type Shot, type Side } from "@/lib/pens/physics";
import { MAX_DRAG, PenScene, type Aim } from "@/lib/pens/scene";

export type ArenaApi = {
  /** Runs a shot locally with real physics, animating it. Resolves with the settled state. */
  play: (shot: Shot, onFrame?: (s: PenState, frame: number) => void) => Promise<PenState>;
  setTarget: (s: PenState, snap?: boolean) => void;
  setAim: (aim: Aim) => void;
  current: () => PenState;
};

type Props = {
  mySide: Side | null;
  canShoot: boolean;
  turn: Side | null;
  names: Record<Side, string>;
  onShot: (shot: Shot) => void;
  onAim?: (aim: Aim) => void;
  onReady: (api: ArenaApi) => void;
  className?: string;
};

export default function Arena({ mySide, canShoot, turn, names, onShot, onAim, onReady, className }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PenScene | null>(null);
  const aimRef = useRef<Aim>(null);
  const props = useRef({ mySide, canShoot, onShot, onAim });

  useEffect(() => {
    props.current = { mySide, canShoot, onShot, onAim };
  });

  useEffect(() => {
    const scene = new PenScene(box.current!);
    sceneRef.current = scene;
    initPhysics();
    onReady({
      async play(shot, onFrame) {
        await initPhysics();
        const sim = new PenSim(scene.target);
        sim.flick(shot);
        scene.live = true;
        scene.shake(0.06 + shot.power * 0.1);
        const fell = { host: false, guest: false };
        let n = 0;
        return new Promise<PenState>((resolve) => {
          // Real-time stepping: slow or throttled devices catch up instead of playing in slow motion
          let last = performance.now();
          let acc = 0;
          const tick = (now: number) => {
            acc += Math.min((now - last) / 1000, 0.5);
            last = now;
            let steps = 0;
            while (acc >= 1 / 60 && steps < 40 && !sim.settled()) {
              sim.step();
              acc -= 1 / 60;
              steps++;
            }
            const s = sim.state();
            for (const k of ["host", "guest"] as Side[]) {
              if (s.fell?.[k] && !fell[k]) {
                fell[k] = true;
                scene.shake(0.45);
              }
            }
            scene.showFrame(s);
            onFrame?.(s, n++);
            if (sim.settled()) {
              scene.live = false;
              sim.free();
              resolve(s);
            } else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      },
      setTarget: (s, snap) => scene.setTarget(s, snap),
      setAim: (aim) => (scene.aim = aim),
      current: () => scene.target,
    });
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
    // onReady is called once per mount on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.turn = turn;
  }, [turn]);
  useEffect(() => {
    sceneRef.current?.setNames(names);
  }, [names]);

  function down(e: React.PointerEvent) {
    const scene = sceneRef.current;
    const { mySide, canShoot } = props.current;
    if (!scene || !mySide || !canShoot) return;
    const hit = scene.pickPen(e.clientX, e.clientY, mySide);
    if (!hit) return;
    aimRef.current = { side: mySide, from: hit, to: hit };
    scene.aim = aimRef.current;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  function move(e: React.PointerEvent) {
    const scene = sceneRef.current;
    if (!scene || !aimRef.current) return;
    const p = scene.pointerToDesk(e.clientX, e.clientY);
    if (!p) return;
    aimRef.current = { ...aimRef.current, to: p };
    scene.aim = aimRef.current;
    props.current.onAim?.(aimRef.current);
  }

  function up() {
    const scene = sceneRef.current;
    const a = aimRef.current;
    aimRef.current = null;
    if (!scene || !a) return;
    scene.aim = null;
    const dx = a.from.x - a.to.x, dz = a.from.z - a.to.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.15 || !props.current.canShoot) {
      props.current.onAim?.(null);
      return;
    }
    props.current.onShot({
      side: a.side,
      hit: a.from,
      dir: { x: dx / len, z: dz / len },
      power: Math.min(len, MAX_DRAG) / MAX_DRAG,
    });
  }

  return (
    <div
      ref={box}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        aimRef.current = null;
        if (sceneRef.current) sceneRef.current.aim = null;
      }}
      className={`select-none ${canShoot ? "cursor-crosshair" : ""} ${className ?? ""}`}
    />
  );
}
