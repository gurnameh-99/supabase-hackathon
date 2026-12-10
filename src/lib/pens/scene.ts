import * as THREE from "three";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";
import { DESK, PEN, SIDES, START, penHullPoints, type PenState, type Side } from "./physics";

export const SIDE_COLORS: Record<Side, { body: number; dark: number; css: string }> = {
  host: { body: 0x38bdf8, dark: 0x0b5d8f, css: "#38bdf8" },
  guest: { body: 0xf472b6, dark: 0x9d174d, css: "#f472b6" },
};

export type Aim = { side: Side; from: { x: number; z: number }; to: { x: number; z: number } } | null;
export const MAX_DRAG = 2.6; // world units of pull-back for full power

const PEN_Y = PEN.r * Math.cos(Math.PI / 6);

/** three.js view of the desk. Purely visual: physics lives in PenSim. */
export class PenScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  private pens = {} as Record<Side, THREE.Group>;
  private labels = {} as Record<Side, THREE.Sprite>;
  private ring: THREE.Mesh;
  private arrow: THREE.ArrowHelper;
  private pull: THREE.Line;
  private raycaster = new THREE.Raycaster();
  private raf = 0;
  private ro: ResizeObserver;
  private shakeAmt = 0;
  private camBase = new THREE.Vector3();
  private timer = new THREE.Timer();
  private names: Record<Side, string> = { host: "", guest: "" };

  display: PenState = clone(START);
  target: PenState = clone(START);
  live = false; // true while a local simulation drives `display` directly
  turn: Side | null = null;
  aim: Aim = null;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";

    this.scene.background = new THREE.Color(0x0d0b14);
    this.scene.fog = new THREE.Fog(0x0d0b14, 18, 40);

    // Lights: warm desk lamp + cool fill
    this.scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x2a1a10, 0.9));
    const lamp = new THREE.DirectionalLight(0xfff1d6, 2.4);
    lamp.position.set(-4, 10, 5);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(2048, 2048);
    lamp.shadow.camera.left = -7;
    lamp.shadow.camera.right = 7;
    lamp.shadow.camera.top = 6;
    lamp.shadow.camera.bottom = -6;
    lamp.shadow.bias = -0.0005;
    this.scene.add(lamp);

    this.buildDesk();
    for (const s of SIDES) {
      this.pens[s] = buildPen(s);
      this.scene.add(this.pens[s]);
      this.labels[s] = makeLabel("", SIDE_COLORS[s].css);
      this.scene.add(this.labels[s]);
    }

    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.34, 48),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.004;
    this.scene.add(this.ring);

    this.arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x22c55e, 0.35, 0.22);
    this.arrow.visible = false;
    this.scene.add(this.arrow);
    this.pull = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.6 }),
    );
    this.pull.visible = false;
    this.scene.add(this.pull);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.applyPoses(this.display);
    const loop = (ts?: number) => {
      this.timer.update(ts);
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  setNames(n: Record<Side, string>) {
    for (const s of SIDES) {
      if (n[s] !== this.names[s]) {
        const old = this.labels[s];
        this.scene.remove(old);
        old.material.map?.dispose();
        old.material.dispose();
        this.labels[s] = makeLabel(n[s], SIDE_COLORS[s].css);
        this.scene.add(this.labels[s]);
      }
    }
    this.names = { ...n };
  }

  /** Authoritative state from the network / end of turn. snap = jump instead of gliding. */
  setTarget(s: PenState, snap = false) {
    this.target = clone(s);
    if (snap) this.display = clone(s);
  }

  /** A local simulation frame: shown immediately. */
  showFrame(s: PenState) {
    this.display = clone(s);
    this.target = clone(s);
  }

  shake(amount: number) {
    this.shakeAmt = Math.max(this.shakeAmt, amount);
  }

  /** Returns the touched point on `side`'s pen (desk coordinates), or null. */
  pickPen(clientX: number, clientY: number, side: Side) {
    this.setRay(clientX, clientY);
    const hit = this.raycaster.intersectObject(this.pens[side], true)[0];
    if (hit) return { x: hit.point.x, z: hit.point.z };
    // Forgiving touch: accept a tap close to the pen's axis
    const p = this.pointerToDesk(clientX, clientY);
    if (!p) return null;
    const pose = this.display[side];
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(...pose.q));
    const rel = new THREE.Vector3(p.x - pose.p[0], 0, p.z - pose.p[2]);
    const t = THREE.MathUtils.clamp(rel.dot(fwd), -PEN.len / 2, PEN.len / 2);
    const closest = { x: pose.p[0] + fwd.x * t, z: pose.p[2] + fwd.z * t };
    return Math.hypot(p.x - closest.x, p.z - closest.z) < 0.4 ? closest : null;
  }

  pointerToDesk(clientX: number, clientY: number) {
    this.setRay(clientX, clientY);
    const out = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -PEN_Y), out);
    return ok ? { x: out.x, z: out.z } : null;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ───────── internals ─────────

  private setRay(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1),
      this.camera,
    );
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // Fit the whole desk regardless of screen shape
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dW = (DESK.w * 0.62) / Math.tan(hfov / 2);
    const dD = (DESK.d * 0.78) / Math.tan(vfov / 2);
    const d = Math.max(dW, dD, 7);
    const elev = THREE.MathUtils.degToRad(58);
    this.camBase.set(0, Math.sin(elev) * d, Math.cos(elev) * d);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(0, -0.4, 0.15);
    this.camera.updateProjectionMatrix();
  }

  private frame() {
    const dt = Math.min(this.timer.getDelta(), 0.1);
    const t = this.timer.getElapsed();
    if (!this.live) {
      // Glide toward the latest network frame
      const k = 1 - Math.pow(0.0005, dt);
      for (const s of SIDES) {
        const a = this.display[s], b = this.target[s];
        const pa = new THREE.Vector3(...a.p).lerp(new THREE.Vector3(...b.p), k);
        const qa = new THREE.Quaternion(...a.q).slerp(new THREE.Quaternion(...b.q), k);
        this.display[s] = { p: [pa.x, pa.y, pa.z], q: [qa.x, qa.y, qa.z, qa.w] };
      }
      this.display.fell = this.target.fell;
    }
    this.applyPoses(this.display);

    // Turn ring
    const ts = this.turn;
    this.ring.visible = !!ts && !this.display.fell?.[ts];
    if (ts) {
      const p = this.display[ts].p;
      this.ring.position.set(p[0], 0.004, p[2]);
      (this.ring.material as THREE.MeshBasicMaterial).color.setHex(SIDE_COLORS[ts].body);
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.3 * Math.sin(t * 4);
      this.ring.scale.setScalar(1 + 0.04 * Math.sin(t * 4));
    }
    for (const s of SIDES) {
      const glow = this.pens[s].userData.barrel as THREE.MeshStandardMaterial;
      glow.emissiveIntensity = s === ts ? 0.35 + 0.25 * Math.sin(t * 4) : 0.05;
    }

    // Aim
    if (this.aim) {
      const { from, to } = this.aim;
      const dx = from.x - to.x, dz = from.z - to.z;
      const len = Math.min(Math.hypot(dx, dz), MAX_DRAG);
      const power = len / MAX_DRAG;
      this.arrow.visible = len > 0.05;
      if (this.arrow.visible) {
        this.arrow.position.set(from.x, PEN_Y + 0.15, from.z);
        this.arrow.setDirection(new THREE.Vector3(dx, 0, dz).normalize());
        this.arrow.setLength(0.4 + power * 2.6, 0.38, 0.24);
        this.arrow.setColor(new THREE.Color().setHSL((1 - power) * 0.33, 0.9, 0.55));
      }
      this.pull.visible = true;
      this.pull.geometry.setFromPoints([new THREE.Vector3(from.x, PEN_Y + 0.15, from.z), new THREE.Vector3(to.x, PEN_Y + 0.15, to.z)]);
      this.pull.computeLineDistances();
    } else {
      this.arrow.visible = false;
      this.pull.visible = false;
    }

    // Camera shake + gentle idle sway
    this.shakeAmt *= Math.pow(0.02, dt);
    const sh = this.shakeAmt;
    this.camera.position.set(
      this.camBase.x + Math.sin(t * 0.3) * 0.15 + (Math.random() - 0.5) * sh,
      this.camBase.y + (Math.random() - 0.5) * sh,
      this.camBase.z + (Math.random() - 0.5) * sh,
    );
    this.camera.lookAt(0, -0.4, 0.15);
    this.renderer.render(this.scene, this.camera);
  }

  private applyPoses(s: PenState) {
    for (const side of SIDES) {
      const g = this.pens[side];
      g.position.set(...s[side].p);
      g.quaternion.set(...s[side].q);
      const l = this.labels[side];
      l.position.set(s[side].p[0], s[side].p[1] + 0.85, s[side].p[2] - 0.2);
      l.visible = s[side].p[1] > -1 && !!this.names[side];
    }
  }

  private buildDesk() {
    const top = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.55, metalness: 0.05 });
    const edge = new THREE.MeshStandardMaterial({ color: 0x5a3517, roughness: 0.7 });
    const desk = new THREE.Mesh(new THREE.BoxGeometry(DESK.w, DESK.thick, DESK.d), [edge, edge, top, edge, edge, edge]);
    desk.position.y = -DESK.thick / 2;
    desk.receiveShadow = true;
    desk.castShadow = true;
    this.scene.add(desk);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x3b2310, roughness: 0.8 });
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.5, 0.4), legMat);
      leg.position.set(x * (DESK.w / 2 - 0.5), -DESK.thick - 3.25, z * (DESK.d / 2 - 0.5));
      leg.castShadow = true;
      this.scene.add(leg);
    }
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ color: 0x1b1626, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -6.5;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }
}

function buildPen(side: Side) {
  const c = SIDE_COLORS[side];
  const g = new THREE.Group();
  const barrelMat = new THREE.MeshStandardMaterial({
    color: c.body, roughness: 0.35, metalness: 0.1, flatShading: true, emissive: c.body, emissiveIntensity: 0.05,
  });
  const hull = penHullPoints();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < hull.length; i += 3) pts.push(new THREE.Vector3(hull[i], hull[i + 1], hull[i + 2]));
  const barrel = new THREE.Mesh(new ConvexGeometry(pts), barrelMat);
  barrel.castShadow = true;
  g.add(barrel);

  // Silver tip cone over the tapered end + ink nib
  const tip = new THREE.Mesh(
    new THREE.CylinderGeometry(PEN.r * 0.24, PEN.r * 1.03, PEN.tipLen, 6, 1, false, Math.PI / 6),
    new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.8, roughness: 0.25, flatShading: true }),
  );
  tip.rotation.z = Math.PI / 2;
  tip.position.x = -PEN.len / 2 + PEN.tipLen / 2;
  tip.castShadow = true;
  g.add(tip);
  const nib = new THREE.Mesh(new THREE.SphereGeometry(PEN.r * 0.25, 10, 8), new THREE.MeshStandardMaterial({ color: 0x111111 }));
  nib.position.x = -PEN.len / 2;
  g.add(nib);

  // Cap + clip
  const capMat = new THREE.MeshStandardMaterial({ color: c.dark, roughness: 0.4, flatShading: true });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(PEN.r * 1.12, PEN.r * 1.12, 0.42, 6, 1, false, Math.PI / 6), capMat);
  cap.rotation.z = Math.PI / 2;
  cap.position.x = PEN.len / 2 - 0.21;
  cap.castShadow = true;
  g.add(cap);
  const clip = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.03, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xe4e4e7, metalness: 0.9, roughness: 0.2 }),
  );
  clip.position.set(PEN.len / 2 - 0.24, PEN.r * 1.25, 0);
  g.add(clip);
  const end = new THREE.Mesh(new THREE.SphereGeometry(PEN.r * 1.1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), capMat);
  end.rotation.z = -Math.PI / 2;
  end.position.x = PEN.len / 2;
  g.add(end);

  g.userData.barrel = barrelMat;
  return g;
}

function makeLabel(text: string, color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.font = "bold 64px ui-monospace, monospace";
  const w = Math.min(500, ctx.measureText(text).width + 48);
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(256 - w / 2, 16, w, 96);
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.strokeRect(256 - w / 2, 16, w, 96);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 66, 480);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(1.8, 0.45, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function woodTexture() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 660;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, "#9a6232");
  g.addColorStop(1, "#7a4a22");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 90; i++) {
    const y = (i / 90) * c.height + Math.sin(i * 2.3) * 6;
    ctx.strokeStyle = `rgba(${40 + (i % 5) * 8},20,5,${0.08 + (i % 4) * 0.04})`;
    ctx.lineWidth = 1 + (i % 3);
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= c.width; x += 32) ctx.lineTo(x, y + Math.sin(x / 90 + i) * 3 + Math.sin(x / 23 + i * 0.7));
    ctx.stroke();
  }
  // a few knots
  for (const [x, y] of [[260, 200], [760, 470], [620, 120]]) {
    ctx.strokeStyle = "rgba(50,25,8,0.25)";
    for (let r = 4; r < 34; r += 5) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * 2.2, r * 0.7, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function clone(s: PenState): PenState {
  return JSON.parse(JSON.stringify(s));
}
