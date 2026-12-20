// Liquid simulation in CSS pixels and seconds, stepped at a fixed rate.
//
// Drops are circles of conserved area whose outline carries two capillary modes:
// n = 2 (elongation) and n = 3 (teardrop), integrated as damped oscillators whose
// frequency follows Rayleigh's law for a 2D drop: omega_n^2 ~ n(n^2-1) sigma / (rho R^3).
//
// A bond joins two drops. While their outlines overlap it is a coalescence: the neck
// opens, the centres are pulled together and the pair becomes one drop, which keeps the
// approach as a jiggle. Once the outlines separate it is a thread that holds its own
// liquid: stretching thins the waist (area / length) until it tears, leaving a satellite
// droplet and two stubs that snap back into their drops.
// Every interaction conserves the total liquid area of drops, threads and stubs.

import type { Params } from '../params';
import { MAX_DROPS, MAX_NECKS, SCENE_OFFSETS } from '../render/layout';

export const STEP = 1 / 240;
/** Drops smaller than this move as a whole instead of growing a tendril. */
const BUD_MIN_R = 34;
/** A second finger on a held drop can pull a tendril from smaller drops. */
const BUD_MIN_R_SECOND = 20;
const SAT_MIN_R = 2.4;
/** Steepest flare of a thread or stub end, in px of radius per px of length. */
const FLARE = 0.5;

export interface Grab {
  pointerId: number;
  ox: number; // grab point relative to the drop centre
  oy: number;
  tx: number; // pointer position
  ty: number;
}

export interface Drop {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  area: number;
  m2x: number;
  m2y: number;
  v2x: number;
  v2y: number;
  m3x: number;
  m3y: number;
  v3x: number;
  v3y: number;
  appear: number;
  appearV: number;
  hue: number;
  grab: Grab | null;
  /** Seconds before it may start a new coalescence. */
  cool: number;
  /** Render-only scale that hides the area lost where coalescing outlines overlap. */
  inflate: number;
  // Per-step accumulators: external acceleration, pointer acceleration, lean harmonics.
  ax: number;
  ay: number;
  qx: number;
  qy: number;
  l2x: number;
  l2y: number;
  l3x: number;
  l3y: number;
}

export interface Bond {
  a: Drop;
  b: Drop;
  /** false: coalescence (outlines overlap); true: thread between separated outlines. */
  thread: boolean;
  /** Coalescence: neck opening, 0..1. */
  m: number;
  /** Liquid area held by the thread. */
  area: number;
  /** Rendered waist half-width (smoothed) and its target from the geometry. */
  w: number;
  wt: number;
  /** Seconds of split push left. */
  drive: number;
  /** `b` is a tendril tip being pulled out of `a`. */
  bud: boolean;
  /** Bud: base tip area, which grows with the pull. */
  feed: number;
  /** Coalescence: area-preserving scale of both outlines. */
  s: number;
  /** Thread: widest waist allowed, set from the neck it grew out of. */
  cap: number;
  /** Thread: progress of a Rayleigh-Plateau pinch, 0..1 (tears at 1). */
  pinch: number;
}

export interface Stub {
  d: Drop;
  ux: number;
  uy: number;
  /** Tip distance beyond the drop's surface. */
  len: number;
  /** Liquid still in the stub; it drains into the drop as the stub shortens. */
  area: number;
  /** Area at the tear, which sets the wobble when the stub lands. */
  a0: number;
  w: number;
}

interface Press {
  pending: boolean;
  drop: Drop;
  x0: number;
  y0: number;
}

export const radiusOf = (area: number) => Math.sqrt(Math.max(area, 0) / Math.PI);
export const areaOf = (r: number) => Math.PI * r * r;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sat = (v: number) => clamp(v, 0, 1);

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Area of the intersection of two circles at distance d. */
export function lensArea(d: number, r1: number, r2: number): number {
  if (d >= r1 + r2) return 0;
  const rs = Math.min(r1, r2);
  if (d <= Math.abs(r1 - r2)) return Math.PI * rs * rs;
  const a = r1 * r1 * Math.acos(clamp((d * d + r1 * r1 - r2 * r2) / (2 * d * r1), -1, 1));
  const b = r2 * r2 * Math.acos(clamp((d * d + r2 * r2 - r1 * r1) / (2 * d * r2), -1, 1));
  const c = 0.5 * Math.sqrt(Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2)));
  return a + b - c;
}

/** Scale for both radii such that the union of the two circles keeps their total area. */
export function inflation(d: number, r1: number, r2: number, guess = 1): number {
  const tot = Math.PI * (r1 * r1 + r2 * r2);
  if (tot <= 0) return 1;
  let s = Math.max(1, guess);
  for (let i = 0; i < 10; i++) s = Math.sqrt(1 + lensArea(d, s * r1, s * r2) / tot);
  return s;
}

const harm2 = (ux: number, uy: number): [number, number] => [ux * ux - uy * uy, 2 * ux * uy];
const harm3 = (ux: number, uy: number): [number, number] => [ux * (4 * ux * ux - 3), uy * (3 - 4 * uy * uy)];

export interface Bounds {
  w: number;
  h: number;
}

/** A rounded rectangle drops cannot enter (toolbar, menus). Centre, half size, corner radius, padding. */
export interface Obstacle {
  x: number;
  y: number;
  hw: number;
  hh: number;
  r: number;
  pad: number;
}

export class World {
  drops: Drop[] = [];
  bonds: Bond[] = [];
  stubs: Stub[] = [];
  bounds: Bounds = { w: 1, h: 1 };
  obstacles: Obstacle[] = [];
  time = 0;
  reducedMotion = false;
  private nextId = 1;
  private acc = 0;
  private presses = new Map<number, Press>();
  readonly random: () => number;

  constructor(
    public params: Params,
    seed = 1,
  ) {
    this.random = rng(seed);
  }

  addDrop(x: number, y: number, r: number, appear = 1): Drop {
    const d: Drop = {
      id: this.nextId++, x, y, vx: 0, vy: 0, area: areaOf(r),
      m2x: 0, m2y: 0, v2x: 0, v2y: 0, m3x: 0, m3y: 0, v3x: 0, v3y: 0,
      appear, appearV: 0, hue: this.random(), grab: null, cool: 0, inflate: 1,
      ax: 0, ay: 0, qx: 0, qy: 0, l2x: 0, l2y: 0, l3x: 0, l3y: 0,
    };
    this.drops.push(d);
    return d;
  }

  /** Remove every drop, thread and stub (reset). */
  clear() {
    this.drops = [];
    this.bonds = [];
    this.stubs = [];
    this.presses.clear();
  }

  /** Total liquid area: drops, threads and stubs. Conserved by every interaction. */
  totalArea(): number {
    let s = 0;
    for (const d of this.drops) s += d.area;
    for (const b of this.bonds) s += b.area;
    for (const t of this.stubs) s += t.area;
    return s;
  }

  private dropRoom(extra = 1) {
    return this.drops.length + extra <= MAX_DROPS;
  }

  private neckRoom(extra = 1) {
    return this.bonds.length + this.stubs.length + extra <= MAX_NECKS;
  }

  private bonded(a: Drop, b: Drop): boolean {
    for (const bd of this.bonds) if ((bd.a === a && bd.b === b) || (bd.a === b && bd.b === a)) return true;
    return false;
  }

  private makeBond(a: Drop, b: Drop, o: Partial<Bond> = {}): Bond {
    return { a, b, thread: false, m: 0, area: 0, w: 0, wt: 0, drive: 0, bud: false, feed: 0, s: 1, cap: Infinity, pinch: 0, ...o };
  }

  private removeBond(bd: Bond) {
    const i = this.bonds.indexOf(bd);
    if (i >= 0) this.bonds.splice(i, 1);
  }

  // ------------------------------------------------------------ input

  pick(x: number, y: number, slop: number): Drop | null {
    let best: Drop | null = null;
    let bestD = Infinity;
    for (const d of this.drops) {
      const dist = Math.hypot(x - d.x, y - d.y) - radiusOf(d.area);
      if (dist < slop && dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    return best;
  }

  /**
   * Pointer down. Returns the drop under the pointer, or null. Near the rim of a large drop,
   * or with a second finger on a held drop, it arms a tendril pull that starts when the
   * pointer moves; anywhere else the whole drop follows the pointer.
   */
  press(pointerId: number, x: number, y: number, slop: number): Drop | null {
    const d = this.pick(x, y, slop);
    if (!d) return null;
    const r = radiusOf(d.area);
    const rho = Math.hypot(x - d.x, y - d.y);
    const held = d.grab !== null && d.grab.pointerId !== pointerId;
    const zone = Math.max(this.params.budZone * r, r - 46);
    const room = this.dropRoom() && this.neckRoom();
    if (room && (held ? r >= BUD_MIN_R_SECOND : r >= BUD_MIN_R && rho >= zone)) {
      this.presses.set(pointerId, { pending: true, drop: d, x0: x, y0: y });
      this.poke(d, x, y);
      return d;
    }
    if (held) return null;
    this.grab(d, pointerId, x, y);
    this.presses.set(pointerId, { pending: false, drop: d, x0: x, y0: y });
    return d;
  }

  grab(d: Drop, pointerId: number, x: number, y: number) {
    d.grab = { pointerId, ox: x - d.x, oy: y - d.y, tx: x, ty: y };
    this.poke(d, x, y);
  }

  /** A finger landing on a drop dents it there; the outline springs back, so a tap jiggles it. */
  private poke(d: Drop, x: number, y: number) {
    const r = radiusOf(d.area);
    const dx = x - d.x;
    const dy = y - d.y;
    const rho = Math.hypot(dx, dy);
    if (rho < 0.2 * r) return;
    const k = sat(rho / r) * (this.reducedMotion ? 0.3 : 1);
    this.squash(d, dx / rho, dy / rho, 560 * k, r);
    const [c3, s3] = harm3(dx / rho, dy / rho);
    d.v3x -= 2.6 * k * c3;
    d.v3y -= 2.6 * k * s3;
  }

  moveGrab(pointerId: number, x: number, y: number) {
    const pr = this.presses.get(pointerId);
    if (pr?.pending && Math.hypot(x - pr.x0, y - pr.y0) > 4) {
      pr.pending = false;
      if (this.drops.includes(pr.drop)) {
        const bud = this.startBud(pr.drop, pr.x0, pr.y0);
        if (bud) {
          this.grab(bud, pointerId, pr.x0, pr.y0);
          pr.drop = bud;
        } else if (!pr.drop.grab) this.grab(pr.drop, pointerId, pr.x0, pr.y0);
      }
    }
    for (const d of this.drops) {
      if (d.grab?.pointerId === pointerId) {
        d.grab.tx = x;
        d.grab.ty = y;
      }
    }
  }

  release(pointerId: number, vx: number, vy: number) {
    this.presses.delete(pointerId);
    for (const d of this.drops) {
      if (d.grab?.pointerId === pointerId) {
        d.grab = null;
        const s = Math.hypot(vx, vy);
        const k = s > 3200 ? 3200 / s : 1;
        // Blend toward the pointer's release velocity: flicks keep their momentum.
        d.vx = d.vx * 0.4 + vx * k * 0.6;
        d.vy = d.vy * 0.4 + vy * k * 0.6;
      }
    }
  }

  grabbedBy(pointerId: number): Drop | null {
    return this.drops.find((d) => d.grab?.pointerId === pointerId) ?? null;
  }

  /** The drop a pointer holds or has armed for a pull. */
  touching(pointerId: number): Drop | null {
    const g = this.grabbedBy(pointerId);
    if (g) return g;
    const pr = this.presses.get(pointerId);
    return pr && this.drops.includes(pr.drop) ? pr.drop : null;
  }

  /** Starts a tendril: a tip drop inside the parent near the press point, joined by a wide neck. */
  private startBud(parent: Drop, x: number, y: number): Drop | null {
    if (!this.dropRoom() || !this.neckRoom()) return null;
    const r = radiusOf(parent.area);
    const r0 = clamp(0.26 * r, 9, 40);
    let ux = x - parent.x;
    let uy = y - parent.y;
    const rho = Math.hypot(ux, uy);
    if (rho < 1e-3) { ux = 1; uy = 0; } else { ux /= rho; uy /= rho; }
    const dist = Math.min(rho, r - 0.2 * r0);
    const tip = this.addDrop(parent.x + ux * dist, parent.y + uy * dist, 2.5, parent.appear);
    parent.area -= tip.area;
    tip.hue = parent.hue;
    tip.vx = parent.vx;
    tip.vy = parent.vy;
    tip.cool = 0.3;
    this.bonds.push(this.makeBond(parent, tip, { m: 1, bud: true, feed: areaOf(r0) }));
    return tip;
  }

  /** Adds new liquid (the only action that changes the total area). */
  spawn(x: number, y: number, r: number): Drop | null {
    if (!this.dropRoom()) return null;
    const { w, h } = this.bounds;
    return this.addDrop(clamp(x, r, Math.max(r, w - r)), clamp(y, r, Math.max(r, h - r)), r, 0);
  }

  /** Splits a drop into halves that pull apart, neck down and tear. */
  split(target: Drop): boolean {
    if (!this.drops.includes(target) || !this.dropRoom() || !this.neckRoom()) return false;
    const d = this.absorbBonds(target);
    const r = radiusOf(d.area);
    if (r < 12) return false;
    let ang: number;
    if (Math.hypot(d.m2x, d.m2y) > 0.02) ang = Math.atan2(d.m2y, d.m2x) / 2;
    else ang = this.random() * Math.PI;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const half = d.area / 2;
    const e = this.addDrop(d.x + ux * 0.5, d.y + uy * 0.5, 1, d.appear);
    e.area = half;
    d.area = half;
    d.x -= ux * 0.5;
    d.y -= uy * 0.5;
    e.vx = d.vx;
    e.vy = d.vy;
    e.hue = d.hue;
    e.m2x = d.m2x; e.m2y = d.m2y; e.m3x = d.m3x; e.m3y = d.m3y;
    d.cool = e.cool = 0.6;
    const s = inflation(1, radiusOf(half), radiusOf(half), Math.SQRT2);
    const w0 = 0.9 * radiusOf(half) * s;
    this.bonds.push(this.makeBond(d, e, { m: 1, drive: 2.2, s, w: w0, wt: w0 }));
    return true;
  }

  // ------------------------------------------------------------ simulation

  advance(dt: number) {
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= STEP && n < 48) {
      this.step(STEP);
      this.acc -= STEP;
      n++;
    }
    if (n === 48) this.acc = 0;
  }

  step(dt: number) {
    this.time += dt;
    for (const d of this.drops) {
      d.ax = d.ay = d.qx = d.qy = 0;
      d.l2x = d.l2y = d.l3x = d.l3y = 0;
      d.cool = Math.max(0, d.cool - dt);
    }
    this.pairForces();
    this.bondForces();
    for (const d of this.drops) this.integrate(d, dt);
    this.collide();
    this.threadContacts();
    this.updateBonds(dt);
    this.updateStubs(dt);
    for (const d of this.drops) {
      this.modes(d, radiusOf(d.area), dt);
      // Materialize: lensing ramps in with a soft spring instead of a fade.
      const wa = 2 * Math.PI * 2.2;
      const den = 1 + 2 * 0.8 * wa * dt + wa * wa * dt * dt;
      d.appearV = (d.appearV + wa * wa * (1 - d.appear) * dt) / den;
      d.appear += d.appearV * dt;
    }
  }

  private lean(d: Drop, ux: number, uy: number, c: number) {
    const [c2, s2] = harm2(ux, uy);
    const [c3, s3] = harm3(ux, uy);
    d.l2x += c * c2;
    d.l2y += c * s2;
    d.l3x += c * c3;
    d.l3y += c * s3;
  }

  /** Nearby free drops reach for each other and drift together. */
  private pairForces() {
    const p = this.params;
    const ds = this.drops;
    for (let i = 0; i < ds.length; i++) {
      const A = ds[i];
      const rA = radiusOf(A.area);
      for (let j = i + 1; j < ds.length; j++) {
        const B = ds[j];
        const rB = radiusOf(B.area);
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const L = Math.hypot(dx, dy);
        const gap = L - rA - rB;
        const G = p.reach + 0.6 * Math.min(rA, rB);
        if (gap <= 0 || gap >= G) continue;
        if (this.bonded(A, B)) continue;
        const ux = dx / L;
        const uy = dy / L;
        const c = 1 - gap / G;
        const F = p.attraction * 320 * c * c * Math.min(A.area, B.area);
        A.ax += (F * ux) / A.area;
        A.ay += (F * uy) / A.area;
        B.ax -= (F * ux) / B.area;
        B.ay -= (F * uy) / B.area;
        this.lean(A, ux, uy, 0.6 * c);
        this.lean(B, -ux, -uy, 0.6 * c);
      }
    }
  }

  private mergeOmega(rS: number) {
    const p = this.params;
    return Math.min(40, ((3.2 / p.mergeTime) * Math.pow(60 / Math.max(rS, 3), 0.35)) / (1 + 1.5 * p.viscosity));
  }

  private openTime(rS: number) {
    const p = this.params;
    return Math.max(0.03, 0.35 * p.mergeTime * Math.pow(Math.max(rS, 3) / 60, 0.3) * (1 + p.viscosity));
  }

  private bondForces() {
    const p = this.params;
    for (const bd of this.bonds) {
      const A = bd.a;
      const B = bd.b;
      const rS = Math.min(radiusOf(A.area), radiusOf(B.area));
      let dx = B.x - A.x;
      let dy = B.y - A.y;
      let L = Math.hypot(dx, dy);
      if (L < 1e-6) { dx = 1; dy = 0; L = 1; }
      const ux = dx / L;
      const uy = dy / L;
      const vr = (B.vx - A.vx) * ux + (B.vy - A.vy) * uy;
      const mA = A.area;
      const mB = B.area;
      const mS = Math.min(mA, mB);
      const mu = (mA * mB) / (mA + mB);
      const held = bd.bud && B.grab !== null;
      let F = 0; // along +u on B and -u on A
      let lean = 1;
      if (bd.drive > 0) {
        // A split pulls the halves apart at a set speed until the thread tears.
        F = mu * 14 * (p.splitSpeed - vr);
      } else if (bd.thread) {
        const open = sat(bd.w / (0.85 * rS));
        F = -p.threadPull * mS * (0.35 + 0.65 * open) - (0.8 + 6 * p.viscosity) * vr * mS;
        lean = 0.45 + 0.55 * open;
      } else if (!held) {
        // Surface tension pulls the two masses to one centre: critically damped, so the pair
        // closes without bouncing apart and the merged drop keeps only a slight wobble.
        const w = this.mergeOmega(rS);
        const sm = Math.sqrt(bd.m);
        F = mu * sm * (-w * w * L - 2 * w * vr);
        lean = bd.m;
      }
      A.ax -= (F * ux) / mA;
      A.ay -= (F * uy) / mA;
      B.ax += (F * ux) / mB;
      B.ay += (F * uy) / mB;
      this.lean(A, ux, uy, lean);
      this.lean(B, -ux, -uy, lean);
    }
  }

  private integrate(d: Drop, dt: number) {
    const p = this.params;
    if (d.grab) {
      const w = 2 * Math.PI * p.dragStiffness;
      const z = p.dragDamping;
      const tx = d.grab.tx - d.grab.ox;
      const ty = d.grab.ty - d.grab.oy;
      // Implicit spring step: unconditionally stable.
      const den = 1 + 2 * z * w * dt + w * w * dt * dt;
      const nvx = (d.vx + (w * w * (tx - d.x) + d.ax) * dt) / den;
      const nvy = (d.vy + (w * w * (ty - d.y) + d.ay) * dt) / den;
      d.qx = (nvx - d.vx) / dt;
      d.qy = (nvy - d.vy) / dt;
      d.vx = nvx;
      d.vy = nvy;
    } else {
      d.vx += d.ax * dt;
      d.vy += d.ay * dt;
      if (!this.reducedMotion && p.drift > 0) {
        const t = this.time * 0.13;
        const s = 0.006;
        const fx = Math.sin(d.y * s + t * 1.7 + d.hue * 6.28) + Math.sin((d.x + d.y) * s * 0.7 - t);
        const fy = Math.cos(d.x * s - t * 1.3 + d.hue * 3.1) + Math.cos((d.x - d.y) * s * 0.6 + t * 0.8);
        d.vx += fx * p.drift * 9 * dt;
        d.vy += fy * p.drift * 9 * dt;
      }
      const f = Math.exp(-p.friction * dt);
      d.vx *= f;
      d.vy *= f;
    }
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    this.walls(d, radiusOf(d.area));
  }

  private squash(d: Drop, nx: number, ny: number, speed: number, r: number) {
    // Squash along the contact normal: negative n=2 amplitude along the normal axis.
    const s = Math.min(0.5, (speed / Math.max(r, 8)) * 0.012) * (this.reducedMotion ? 0.3 : 1);
    const [c2, s2] = harm2(nx, ny);
    d.v2x -= s * c2 * 8;
    d.v2y -= s * s2 * 8;
  }

  private walls(d: Drop, r: number) {
    const e = this.params.restitution;
    const { w, h } = this.bounds;
    if (d.x < r) { if (d.vx < 0) { this.squash(d, 1, 0, -d.vx, r); d.vx = -d.vx * e; } d.x = r; }
    if (d.x > w - r) { if (d.vx > 0) { this.squash(d, 1, 0, d.vx, r); d.vx = -d.vx * e; } d.x = w - r; }
    if (d.y < r) { if (d.vy < 0) { this.squash(d, 0, 1, -d.vy, r); d.vy = -d.vy * e; } d.y = r; }
    if (d.y > h - r) { if (d.vy > 0) { this.squash(d, 0, 1, d.vy, r); d.vy = -d.vy * e; } d.y = h - r; }
    for (const o of this.obstacles) {
      // Signed distance from the drop centre to the rounded rectangle, and its normal.
      const lx = d.x - o.x;
      const ly = d.y - o.y;
      const rr = Math.min(o.r, o.hw, o.hh);
      const qx = Math.abs(lx) - o.hw + rr;
      const qy = Math.abs(ly) - o.hh + rr;
      const mx = Math.max(qx, 0);
      const my = Math.max(qy, 0);
      const outer = Math.hypot(mx, my);
      const dist = outer + Math.min(Math.max(qx, qy), 0) - rr;
      const need = r + o.pad;
      if (dist >= need) continue;
      let nx: number;
      let ny: number;
      if (qx > 0 && qy > 0) { nx = (Math.sign(lx) * mx) / outer; ny = (Math.sign(ly) * my) / outer; }
      else if (qx > qy) { nx = Math.sign(lx) || 1; ny = 0; }
      else { nx = 0; ny = Math.sign(ly) || -1; }
      d.x += nx * (need - dist);
      d.y += ny * (need - dist);
      const vn = d.vx * nx + d.vy * ny;
      if (vn < 0) {
        this.squash(d, nx, ny, -vn, r);
        d.vx -= (1 + e) * vn * nx;
        d.vy -= (1 + e) * vn * ny;
      }
    }
  }

  /** Touching free drops coalesce when they meet gently and bounce when they meet hard. */
  private collide() {
    const p = this.params;
    const ds = this.drops;
    for (let i = 0; i < ds.length; i++) {
      const A = ds[i];
      const rA = radiusOf(A.area);
      for (let j = i + 1; j < ds.length; j++) {
        const B = ds[j];
        const rB = radiusOf(B.area);
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const L2 = dx * dx + dy * dy;
        const R = rA + rB;
        if (L2 >= R * R || this.bonded(A, B)) continue;
        const L = Math.sqrt(L2);
        const ux = L > 1e-6 ? dx / L : 1;
        const uy = L > 1e-6 ? dy / L : 0;
        const vn = (B.vx - A.vx) * ux + (B.vy - A.vy) * uy;
        if (A.cool <= 0 && B.cool <= 0 && -vn < p.bounceSpeed && this.neckRoom()) {
          this.bonds.push(this.makeBond(A, B));
          continue;
        }
        const ia = 1 / A.area;
        const ib = 1 / B.area;
        if (vn < 0) {
          const jn = (-(1 + p.restitution) * vn) / (ia + ib);
          A.vx -= jn * ia * ux;
          A.vy -= jn * ia * uy;
          B.vx += jn * ib * ux;
          B.vy += jn * ib * uy;
          this.squash(A, ux, uy, -vn, rA);
          this.squash(B, ux, uy, -vn, rB);
        }
        const pen = R - L;
        A.x -= (pen * ux * ia) / (ia + ib);
        A.y -= (pen * uy * ia) / (ia + ib);
        B.x += (pen * ux * ib) / (ia + ib);
        B.y += (pen * uy * ib) / (ia + ib);
      }
    }
  }

  /**
   * A drop that crosses a thread cuts it: the liquid it crosses joins the drop and the two ends
   * snap back into their drops, as after a tear. No new bond forms, so drops never chain up.
   * A droplet thinner than the thread is absorbed by it; a young thread still thicker than the
   * drop is left alone, and the drop meets one of its ends and merges as usual.
   */
  private threadContacts() {
    for (const bd of this.bonds.slice()) {
      if (!bd.thread || !this.bonds.includes(bd)) continue;
      const A = bd.a;
      const B = bd.b;
      const rA = radiusOf(A.area);
      const rB = radiusOf(B.area);
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const L = Math.hypot(dx, dy);
      const Lt = L - rA - rB;
      if (Lt <= 1) continue;
      const ux = dx / L;
      const uy = dy / L;
      const w = Math.max(bd.w, 1);
      for (const C of this.drops) {
        if (C === A || C === B) continue;
        const cx = C.x - A.x;
        const cy = C.y - A.y;
        // Along the exposed thread, from A's surface; across it, from its axis.
        const along = cx * ux + cy * uy - rA;
        if (along <= 0 || along >= Lt) continue;
        const rC = radiusOf(C.area);
        const off = Math.abs(cy * ux - cx * uy);
        const reach = rC + w;
        if (off >= reach) continue;
        // A drop already joined to either end is part of the same body of liquid.
        if (this.bonded(A, C) || this.bonded(B, C)) continue;
        if (rC <= Math.min(w, 6)) {
          if (this.free(C)) {
            bd.area += C.area;
            this.drops.splice(this.drops.indexOf(C), 1);
          }
          continue;
        }
        if (w > 0.6 * rC) continue;
        this.cut(bd, C, along / Lt, Math.min(Lt, 2 * Math.sqrt(reach * reach - off * off)), Lt, ux, uy);
        break;
      }
    }
  }

  /** True when nothing else refers to a drop: no bond, stub, grab or armed press. */
  private free(d: Drop): boolean {
    if (d.grab) return false;
    for (const bd of this.bonds) if (bd.a === d || bd.b === d) return false;
    for (const st of this.stubs) if (st.d === d) return false;
    for (const pr of this.presses.values()) if (pr.drop === d) return false;
    return true;
  }

  /** Drop C cuts thread bd at fraction t of its exposed length Lt; `chord` px of it lie inside C. */
  private cut(bd: Bond, C: Drop, t: number, chord: number, Lt: number, ux: number, uy: number) {
    const A = bd.a;
    const B = bd.b;
    this.removeBond(bd);
    const inside = (bd.area * chord) / Lt;
    // The crossed liquid moves with the thread at that point.
    const vx = A.vx * (1 - t) + B.vx * t;
    const vy = A.vy * (1 - t) + B.vy * t;
    C.vx = (C.vx * C.area + vx * inside) / (C.area + inside);
    C.vy = (C.vy * C.area + vy * inside) / (C.area + inside);
    C.area += inside;
    this.bump(C, -uy, ux, inside);
    // The ends run from each drop to the edges of the cut, and snap back like a torn thread's.
    const la = Math.max(0, t * Lt - chord / 2);
    const lb = Math.max(0, (1 - t) * Lt - chord / 2);
    const rest = bd.area - inside;
    const sa = la + lb > 0 ? (rest * la) / (la + lb) : rest / 2;
    this.addStub(A, ux, uy, la, sa);
    this.addStub(B, -ux, -uy, lb, rest - sa);
    A.cool = Math.max(A.cool, 0.3);
    B.cool = Math.max(B.cool, 0.3);
  }

  private updateBonds(dt: number) {
    const p = this.params;
    for (const bd of this.bonds.slice()) {
      if (!this.bonds.includes(bd)) continue;
      const A = bd.a;
      const B = bd.b;
      const rA = radiusOf(A.area);
      const rB = radiusOf(B.area);
      const rS = Math.min(rA, rB);
      let dx = B.x - A.x;
      let dy = B.y - A.y;
      let L = Math.hypot(dx, dy);
      if (L < 1e-6) { dx = 1e-6; dy = 0; L = 1e-6; }
      const ux = dx / L;
      const uy = dy / L;
      const Lt = L - rA - rB;
      const held = bd.bud && B.grab !== null;
      if (held) this.feedBud(bd, rB, Lt, dt);
      if (bd.drive > 0) bd.drive -= dt;
      if (bd.thread) {
        if (Lt <= 0) {
          // The outlines touch again: the thread's liquid rejoins the drops and they coalesce.
          this.returnThread(bd);
          bd.thread = false;
          bd.m = clamp((bd.w / (0.9 * rS)) ** 2, 0.05, 1);
          bd.s = 1;
          bd.cap = Infinity;
        } else {
          bd.wt = Math.min(bd.cap, 0.85 * rS, bd.area / (2 * Lt));
          // Rayleigh-Plateau: a liquid thread longer than about pi times its width is unstable and
          // pinches within a capillary time, ~ w^1.5. Viscosity lengthens both the thread that
          // survives and the pinch (honey still draws long threads). The waist necks down over
          // the pinch, so even a slow stretch ends in a visible pinch, not a click.
          const v = p.viscosity;
          const unstable = Lt > Math.PI * (1 + 10 * v * v) * 2 * bd.wt;
          const tau = 0.09 * Math.pow(Math.max(bd.wt, 1) / 6, 1.5) * (1 + 12 * v * v);
          bd.pinch = unstable ? bd.pinch + dt / tau : Math.max(0, bd.pinch - dt / tau);
          bd.wt *= 1 - 0.55 * sat(bd.pinch);
          if (bd.pinch >= 1 || bd.wt < Math.max(1.1, rS / p.neckStretch)) {
            this.tear(bd, rA, ux, uy, Lt);
            continue;
          }
        }
      } else {
        bd.m = Math.min(1, bd.m + dt / this.openTime(rS));
        bd.s = inflation(L, rA, rB, bd.s);
        if (Lt > 0.02 * (rA + rB)) {
          // The outlines separated: the neck becomes a thread that holds its own liquid.
          if (bd.area <= 0) this.fillThread(bd, rS);
          bd.thread = true;
          bd.pinch = 0;
          bd.s = 1;
          bd.cap = Math.max(bd.w, 2);
          bd.wt = Math.min(bd.cap, 0.85 * rS, bd.area / (2 * Lt));
        } else {
          bd.wt = 0.9 * Math.sqrt(bd.m) * rS * bd.s;
          // A tendril being pulled keeps a neck thinner than its tip, so the tip reads as a drop
          // hanging from a funnel; let go, the neck opens as it merges back.
          if (held) bd.wt = Math.min(bd.wt, 0.55 * rS * bd.s);
          // A split pinches in the middle as the halves part, like a dividing cell.
          if (bd.drive > 0) bd.wt *= 1 - 0.6 * Math.pow(sat(L / (rA + rB)), 1.5);
          const rBig = Math.max(rA, rB);
          const inside = L + bd.s * rS <= bd.s * (rBig + 0.1 * rS);
          if (!held && bd.drive <= 0 && (inside || L < 0.18 * (rA + rB))) {
            this.complete(bd, L, ux, uy);
            continue;
          }
        }
      }
      bd.w += (bd.wt - bd.w) * (1 - Math.exp(-dt / 0.02));
    }
  }

  /** A tendril being pulled: the tip swells and the parent feeds the short neck. */
  private feedBud(bd: Bond, rTip: number, Lt: number, dt: number) {
    const P = bd.a;
    const T = bd.b;
    const r0 = radiusOf(bd.feed);
    const keep = areaOf(r0);
    const target = Math.min(bd.feed * (1 + 1.5 * sat(Lt / (3 * r0))), 0.45 * (P.area + T.area));
    let flow = Math.max(0, (target - T.area) * (1 - Math.exp(-dt / 0.09)));
    flow = Math.min(flow, Math.max(0, P.area - keep));
    P.area -= flow;
    T.area += flow;
    if (Lt < 1.2 * rTip) {
      // A modest reserve: a large one kept a pulled tendril's thread alive far past pinch-off.
      const want = 0.35 * rTip * rTip * (1 + 3 * this.params.viscosity);
      let f = Math.max(0, (want - bd.area) * (1 - Math.exp(-dt / 0.12)));
      f = Math.min(f, Math.max(0, P.area - keep));
      P.area -= f;
      bd.area += f;
    }
  }

  /** A neck pulled apart without a pre-fed thread draws a little liquid from both drops. */
  private fillThread(bd: Bond, rS: number) {
    // A split's thread is lean, so the halves part cleanly; a neck pulled apart by hand holds more.
    const feed = bd.drive > 0 ? 0.06 : 0.14;
    const want = 2 * Math.max(bd.w, 1.5) * feed * rS * (1 + 2 * this.params.viscosity);
    const A = bd.a;
    const B = bd.b;
    const tot = A.area + B.area;
    const take = Math.min(want, 0.08 * tot);
    A.area -= take * (A.area / tot);
    B.area -= take * (B.area / tot);
    bd.area += take;
  }

  private returnThread(bd: Bond) {
    const A = bd.a;
    const B = bd.b;
    const wa = A.area / (A.area + B.area);
    A.area += bd.area * wa;
    B.area += bd.area * (1 - wa);
    bd.area = 0;
  }

  /** The thread pinches: a satellite beads up in the middle and the ends snap back. */
  private tear(bd: Bond, rA: number, ux: number, uy: number, Lt: number) {
    const p = this.params;
    const A = bd.a;
    const B = bd.b;
    this.removeBond(bd);
    let satArea = bd.area * p.satellite;
    let satR = radiusOf(satArea);
    if (satR < SAT_MIN_R || !this.dropRoom() || satR * 2 > Lt * 0.8) {
      satArea = 0;
      satR = 0;
    }
    if (satArea > 0) {
      const mid = rA + Lt * 0.5;
      const s = this.addDrop(A.x + ux * mid, A.y + uy * mid, satR, Math.min(A.appear, B.appear));
      s.area = satArea;
      const wa = A.area / (A.area + B.area);
      const side = (this.random() - 0.5) * 30;
      s.vx = A.vx * wa + B.vx * (1 - wa) - uy * side;
      s.vy = A.vy * wa + B.vy * (1 - wa) + ux * side;
      s.hue = (A.hue + B.hue) * 0.5;
      s.cool = 0.35;
      const [c2, s2] = harm2(ux, uy);
      s.m2x = 0.14 * c2;
      s.m2y = 0.14 * s2;
    }
    const rest = (bd.area - satArea) * 0.5;
    const len = Math.max(0, Lt * 0.5 - satR - 1);
    this.addStub(A, ux, uy, len, rest);
    this.addStub(B, -ux, -uy, len, rest);
    A.cool = Math.max(A.cool, 0.3);
    B.cool = Math.max(B.cool, 0.3);
  }

  private addStub(d: Drop, ux: number, uy: number, len: number, area: number) {
    if (len < 2 || !this.neckRoom()) {
      d.area += area;
      this.bump(d, ux, uy, area);
      return;
    }
    const w = clamp(area / (2 * len), 0.8, 0.3 * radiusOf(d.area));
    this.stubs.push({ d, ux, uy, len, area, a0: area, w });
  }

  /** A stub's liquid arriving at the surface sets the outline wobbling toward it. */
  private bump(d: Drop, ux: number, uy: number, area: number) {
    const k = Math.sqrt(area / Math.max(d.area, 1)) * (this.reducedMotion ? 0.3 : 1);
    const [c2, s2] = harm2(ux, uy);
    const [c3, s3] = harm3(ux, uy);
    d.v2x += 3.2 * k * c2;
    d.v2y += 3.2 * k * s2;
    d.v3x += 4.5 * k * c3;
    d.v3y += 4.5 * k * s3;
  }

  private updateStubs(dt: number) {
    const tau = 0.03 + 0.25 * this.params.viscosity;
    for (let i = this.stubs.length - 1; i >= 0; i--) {
      const st = this.stubs[i];
      const len = st.len - (st.len / tau + 90) * dt;
      if (len <= 1) {
        st.d.area += st.area;
        this.bump(st.d, st.ux, st.uy, st.a0);
        this.stubs.splice(i, 1);
        continue;
      }
      // The tail keeps its width; the liquid of the retracted length is back in the drop.
      const back = st.area * (1 - len / st.len);
      st.area -= back;
      st.d.area += back;
      st.len = len;
      st.w = Math.min(st.w, 0.3 * radiusOf(st.d.area));
    }
  }

  /** Two coalescing drops become one; the approach carries on as a jiggle. */
  private complete(bd: Bond, L: number, ux: number, uy: number): Drop {
    const A = bd.a;
    const B = bd.b;
    const big = A.area >= B.area ? A : B;
    const small = big === A ? B : A;
    const rA = radiusOf(A.area);
    const rB = radiusOf(B.area);
    const tot = A.area + B.area + bd.area;
    const Rn = radiusOf(tot);
    const [c2, s2] = harm2(ux, uy);
    const [c3, s3] = harm3(ux, uy);
    const s = bd.s;
    // Keep the outline continuous: the union's half-length along the axis becomes an n=2 elongation.
    const along = (d: Drop) => d.m2x * c2 + d.m2y * s2;
    const tri = (d: Drop) => d.m3x * c3 + d.m3y * s3;
    const hl = (L + s * rA * (1 + along(A) - tri(A)) + s * rB * (1 + along(B) + tri(B))) / 2;
    const e = clamp(hl / Rn - 1, -0.15, 0.3);
    const wa = A.area / (A.area + B.area);
    const wb = 1 - wa;
    const shear = (d: Drop) => -d.m2x * s2 + d.m2y * c2;
    const q = shear(A) * wa + shear(B) * wb;
    const vr = (B.vx - A.vx) * ux + (B.vy - A.vy) * uy;
    const jig = ((this.reducedMotion ? 0.1 : 0.35) * vr) / (2 * Rn);
    const nx = A.x * wa + B.x * wb;
    const ny = A.y * wa + B.y * wb;
    const nvx = A.vx * wa + B.vx * wb;
    const nvy = A.vy * wa + B.vy * wb;
    const v2x = A.v2x * wa + B.v2x * wb + jig * c2;
    const v2y = A.v2y * wa + B.v2y * wb + jig * s2;
    const m3x = A.m3x * wa + B.m3x * wb;
    const m3y = A.m3y * wa + B.m3y * wb;
    const v3x = A.v3x * wa + B.v3x * wb;
    const v3y = A.v3y * wa + B.v3y * wb;
    big.x = nx;
    big.y = ny;
    big.vx = nvx;
    big.vy = nvy;
    big.m2x = e * c2 - q * s2;
    big.m2y = e * s2 + q * c2;
    big.v2x = v2x;
    big.v2y = v2y;
    big.m3x = m3x;
    big.m3y = m3y;
    big.v3x = v3x;
    big.v3y = v3y;
    big.area = tot;
    big.appear = Math.max(A.appear, B.appear);
    big.cool = Math.max(big.cool, 0.1);
    bd.area = 0;
    if (small.grab && !big.grab) big.grab = small.grab;
    if (big.grab) {
      big.grab.ox = big.grab.tx - nx;
      big.grab.oy = big.grab.ty - ny;
    }
    for (const pr of this.presses.values()) if (pr.drop === small) pr.drop = big;
    this.removeBond(bd);
    this.replaceDrop(small, big);
    return big;
  }

  private replaceDrop(old: Drop, by: Drop) {
    for (let i = this.stubs.length - 1; i >= 0; i--) {
      const st = this.stubs[i];
      if (st.d !== old) continue;
      by.area += st.area;
      this.stubs.splice(i, 1);
    }
    for (const bd of this.bonds.slice()) {
      if (bd.a === old) bd.a = by;
      if (bd.b === old) bd.b = by;
      if (bd.a !== by && bd.b !== by) continue;
      const dup = this.bonds.some((o) => o !== bd && this.bonds.includes(o) && ((o.a === bd.a && o.b === bd.b) || (o.a === bd.b && o.b === bd.a)));
      if (bd.a === bd.b || dup) {
        by.area += bd.area;
        this.removeBond(bd);
      }
    }
    const i = this.drops.indexOf(old);
    if (i >= 0) this.drops.splice(i, 1);
  }

  /** Finishes every coalescence involving a drop at once; returns the drop that holds it now. */
  private absorbBonds(d: Drop): Drop {
    let cur = d;
    for (let guard = 0; guard < MAX_NECKS; guard++) {
      const bd = this.bonds.find((b) => !b.thread && (b.a === cur || b.b === cur));
      if (!bd) break;
      let dx = bd.b.x - bd.a.x;
      let dy = bd.b.y - bd.a.y;
      let L = Math.hypot(dx, dy);
      if (L < 1e-6) { dx = 1; dy = 0; L = 1; }
      cur = this.complete(bd, L, dx / L, dy / L);
    }
    return cur;
  }

  private modes(d: Drop, r: number, dt: number) {
    const p = this.params;
    const rm = this.reducedMotion;
    const w2 = Math.min(2 * Math.PI * p.tension * Math.pow(60 / Math.max(r, 4), 1.5), 2 * Math.PI * 22);
    const w3 = Math.min(w2 * 2, 2 * Math.PI * 30);
    // Even the thinnest liquid loses a wobble within a few swings: a merged or bounced drop rounds
    // out with a slight oscillation instead of quivering like jelly.
    const z2 = Math.min(1.2, rm ? Math.max(0.14 + 0.9 * p.viscosity, 0.7) : 0.14 + 0.9 * p.viscosity);
    const z3 = Math.min(1.2, z2 * 1.4);
    // Targets: stretch along velocity, a slight teardrop behind fast motion, a small inertial
    // squash from the pointer's pull (the liquid lags the force that moves it), and a lean
    // toward neighbours and bonds.
    const s = Math.hypot(d.vx, d.vy);
    let t2x = 0, t2y = 0, t3x = 0, t3y = 0;
    if (s > 1) {
      const c = d.vx / s;
      const sn = d.vy / s;
      const e = (p.stretch * s) / (s + 650);
      const [c2, s2] = harm2(c, sn);
      const [c3, s3] = harm3(c, sn);
      t2x = e * c2;
      t2y = e * s2;
      const td = (p.teardrop * s) / (s + 900);
      t3x = -td * c3;
      t3y = -td * s3;
    }
    const am = Math.hypot(d.qx, d.qy);
    if (am > 1) {
      const e = Math.min(0.12, am / 60000) * (p.stretch / 0.2);
      const [c2, s2] = harm2(d.qx / am, d.qy / am);
      t2x -= e * c2;
      t2y -= e * s2;
    }
    const k2 = 0.3 * p.stretch;
    const k3 = p.teardrop;
    t2x += k2 * clamp(d.l2x, -1.5, 1.5);
    t2y += k2 * clamp(d.l2y, -1.5, 1.5);
    t3x += k3 * clamp(d.l3x, -1.5, 1.5);
    t3y += k3 * clamp(d.l3y, -1.5, 1.5);
    if (rm) { t2x *= 0.4; t2y *= 0.4; t3x *= 0.3; t3y *= 0.3; }
    const step = (a: number, v: number, t: number, w: number, z: number) =>
      (v + w * w * (t - a) * dt) / (1 + 2 * z * w * dt + w * w * dt * dt);
    d.v2x = step(d.m2x, d.v2x, t2x, w2, z2);
    d.v2y = step(d.m2y, d.v2y, t2y, w2, z2);
    d.v3x = step(d.m3x, d.v3x, t3x, w3, z3);
    d.v3y = step(d.m3y, d.v3y, t3y, w3, z3);
    d.m2x += d.v2x * dt;
    d.m2y += d.v2y * dt;
    d.m3x += d.v3x * dt;
    d.m3y += d.v3y * dt;
    const a2 = Math.hypot(d.m2x, d.m2y);
    if (a2 > 0.3) { d.m2x *= 0.3 / a2; d.m2y *= 0.3 / a2; }
    // n = 3 stays below the amplitude that flattens the ellipse's flattest side (the shader
    // holds the same limit), so a wobble never reads as a triangle or a bell.
    const a3 = Math.hypot(d.m3x, d.m3y);
    const a3max = 0.075 * Math.exp(-4 * Math.min(Math.hypot(d.m2x, d.m2y), 0.3));
    if (a3 > a3max) { d.m3x *= a3max / a3; d.m3y *= a3max / a3; }
  }

  // ------------------------------------------------------------ packing for the GPU

  pack(out: Float32Array, reach: number) {
    const O = SCENE_OFFSETS;
    for (const d of this.drops) d.inflate = 1;
    for (const bd of this.bonds) {
      if (bd.thread) continue;
      bd.a.inflate = Math.max(bd.a.inflate, bd.s);
      bd.b.inflate = Math.max(bd.b.inflate, bd.s);
    }
    const hsOf = (d: Drop) => clamp(d.appear, 0, 1.15);
    const n = Math.min(this.drops.length, MAX_DROPS);
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      const r = radiusOf(d.area) * d.inflate;
      out.set([d.x, d.y, r, hsOf(d)], (O.drop + i) * 4);
      out.set([d.m2x, d.m2y, d.m3x, d.m3y], (O.mode + i) * 4);
      const bound = r * Math.exp(Math.hypot(d.m2x, d.m2y)) * (1 + Math.hypot(d.m3x, d.m3y)) + 2;
      out.set([d.hue, 0, bound, 0], (O.attr + i) * 4);
    }
    let k = 0;
    const neck = (
      ax: number, ay: number, bx: number, by: number,
      fa: number, fb: number, w: number, kk: number,
      Ra: number, Rb: number, hsA: number, hsB: number,
      hueA: number, hueB: number, nExp: number, tw: number, t0: number, t1: number, thin = 1,
    ) => {
      if (k >= MAX_NECKS) return;
      out.set([ax, ay, bx, by], (O.neckA + k) * 4);
      out.set([fa, fb, w, kk], (O.neckB + k) * 4);
      out.set([Ra, Rb, hsA, hsB], (O.neckC + k) * 4);
      out.set([hueA, hueB, nExp, tw], (O.neckD + k) * 4);
      out.set([t0, t1, thin, 0], (O.neckE + k) * 4);
      k++;
    };
    for (const bd of this.bonds) {
      const A = bd.a;
      const B = bd.b;
      const rA = radiusOf(A.area) * A.inflate;
      const rB = radiusOf(B.area) * B.inflate;
      const rS = Math.min(rA, rB);
      const L = Math.max(Math.hypot(B.x - A.x, B.y - A.y), 1e-3);
      const w = Math.max(bd.w, 0);
      // How much the neck lowers the glass toward a round tube: only thin ones do. A wide neck
      // lowered between full-height drops made a band with steep edges across the waist.
      const q = sat((0.42 - w / Math.max(rS, 1)) / 0.24);
      const thin = q * q * q * (q * (q * 6 - 15) + 10);
      if (!bd.thread) {
        // Waist on the radical line, where the two outlines cross. The neck only fills the notch:
        // each half flares over about one and a half waists and ends just inside its circle, at the
        // circle's own half-width there, so it meets the drop tangentially. Spanning centre to
        // centre at 0.9 of the smaller radius, it drew a straight tube with parallel walls (a
        // pulled tendril looked like a bulb on a cylinder) and a collar where it met the larger drop.
        const tw = clamp((L * L + rA * rA - rB * rB) / (2 * L * L), 0.08, 0.92);
        const wn = Math.min(w, 0.9 * rS);
        const eA = Math.min(tw * L, Math.max(1.5 * wn, 6));
        const eB = Math.min((1 - tw) * L, Math.max(1.5 * wn, 6));
        const half = (r: number, x: number) => Math.sqrt(Math.max(r * r - x * x, 0));
        const fA = clamp(0.96 * half(rA, tw * L - eA), wn, 0.9 * rA);
        const fB = clamp(0.96 * half(rB, (1 - tw) * L - eB), wn, 0.9 * rB);
        neck(A.x, A.y, B.x, B.y, fA, fB, wn, clamp(0.3 * w + 5, 4, Math.max(4, 0.35 * rS)), rA, rB, hsOf(A), hsOf(B),
          A.hue, B.hue, 2, tw, tw - eA / L, tw + eB / L, thin);
      } else {
        const t0 = rA / L;
        const t1 = 1 - rB / L;
        const half = Math.max(0, (t1 - t0) * L * 0.5);
        // Ends never narrower than the waist: a fresh, wide thread is a bridge, not a fin.
        // At most one px of flare per px of span: a steeper flare bends the surface so sharply that
        // the junction read as a crease even with a smooth field.
        const flare = (r: number) => Math.max(w, Math.min(0.6 * r, 2.2 * w + 3, w + FLARE * half));
        // The fillet where a thread meets its drop scales with the flare, or the flare met the wall
        // almost square-on and showed a collar.
        const fa = flare(rA);
        const fb = flare(rB);
        neck(A.x, A.y, B.x, B.y, fa, fb, w, clamp(Math.max(0.5 * w + 4, 0.45 * Math.max(fa, fb)), 3, Math.max(3, 0.35 * rS)),
          rA, rB, hsOf(A), hsOf(B), A.hue, B.hue, 2.5, (t0 + t1) / 2, t0, t1, thin);
      }
    }
    for (const st of this.stubs) {
      const d = st.d;
      const r = radiusOf(d.area) * d.inflate;
      const L = r + st.len;
      const half = st.len * 0.5;
      // A stub tapers to a rounded tip no wider than its middle: a tip wider than the waist read as
      // a thick chopped stump.
      const fb = Math.max(0.8, Math.min(0.5 * r, 0.8 * st.w));
      const fa = Math.min(0.6 * r, 2.2 * st.w + 3, st.w + FLARE * half);
      const t0 = r / L;
      neck(d.x, d.y, d.x + st.ux * L, d.y + st.uy * L, fa, fb, st.w,
        clamp(Math.max(0.5 * st.w + 4, 0.45 * fa), 3, Math.max(3, 0.35 * r)), r, 2 * fb, hsOf(d), hsOf(d), d.hue, d.hue, 2, (t0 + 1) / 2, t0, 1);
    }
    out[O.info * 4 + 0] = n;
    out[O.info * 4 + 1] = k;
    out[O.info * 4 + 2] = 0;
    out[O.info * 4 + 3] = reach;
  }
}
