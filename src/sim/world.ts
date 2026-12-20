// Liquid simulation in CSS pixels and seconds, stepped at a fixed rate.
// A drop is a circle of conserved area whose outline carries two capillary modes:
// n = 2 (elongation) and n = 3 (teardrop), integrated as damped oscillators whose
// frequency follows Rayleigh's law for a 2D drop: omega_n^2 ~ n(n^2-1) sigma / (rho R^3).

import type { Params } from '../params';
import { MAX_DROPS, SCENE_OFFSETS } from '../render/renderer';

export const STEP = 1 / 240;

export interface Grab {
  pointerId: number;
  ox: number; // grab point relative to the drop center at grab time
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
}

export const radiusOf = (area: number) => Math.sqrt(area / Math.PI);
export const areaOf = (r: number) => Math.PI * r * r;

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

export interface Bounds {
  w: number;
  h: number;
}

export class World {
  drops: Drop[] = [];
  bounds: Bounds = { w: 1, h: 1 };
  time = 0;
  reducedMotion = false;
  private nextId = 1;
  private acc = 0;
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
      appear, appearV: 0, hue: this.random(), grab: null,
    };
    this.drops.push(d);
    return d;
  }

  /** Total liquid area (conserved by every interaction). */
  totalArea(): number {
    return this.drops.reduce((s, d) => s + d.area, 0);
  }

  // ------------------------------------------------------------ input

  pick(x: number, y: number, slop: number): Drop | null {
    let best: Drop | null = null;
    let bestD = Infinity;
    for (const d of this.drops) {
      const r = radiusOf(d.area);
      const dist = Math.hypot(x - d.x, y - d.y) - r;
      if (dist < slop && dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    return best;
  }

  grab(d: Drop, pointerId: number, x: number, y: number) {
    d.grab = { pointerId, ox: x - d.x, oy: y - d.y, tx: x, ty: y };
  }

  moveGrab(pointerId: number, x: number, y: number) {
    for (const d of this.drops) {
      if (d.grab?.pointerId === pointerId) {
        d.grab.tx = x;
        d.grab.ty = y;
      }
    }
  }

  release(pointerId: number, vx: number, vy: number) {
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
    const p = this.params;
    this.time += dt;
    const rm = this.reducedMotion;
    for (const d of this.drops) {
      const r = radiusOf(d.area);
      let ax = 0;
      let ay = 0;
      if (d.grab) {
        const w = 2 * Math.PI * p.dragStiffness;
        const z = p.dragDamping;
        const tx = d.grab.tx - d.grab.ox;
        const ty = d.grab.ty - d.grab.oy;
        // Implicit spring step: unconditionally stable.
        const den = 1 + 2 * z * w * dt + w * w * dt * dt;
        const nvx = (d.vx + w * w * (tx - d.x) * dt) / den;
        const nvy = (d.vy + w * w * (ty - d.y) * dt) / den;
        ax = (nvx - d.vx) / dt;
        ay = (nvy - d.vy) / dt;
        d.vx = nvx;
        d.vy = nvy;
      } else {
        const f = Math.exp(-p.friction * dt);
        if (!rm && p.drift > 0) {
          const t = this.time * 0.13;
          const s = 0.006;
          const fx = Math.sin(d.y * s + t * 1.7 + d.hue * 6.28) + Math.sin((d.x + d.y) * s * 0.7 - t);
          const fy = Math.cos(d.x * s - t * 1.3 + d.hue * 3.1) + Math.cos((d.x - d.y) * s * 0.6 + t * 0.8);
          d.vx += fx * p.drift * 9 * dt;
          d.vy += fy * p.drift * 9 * dt;
        }
        d.vx *= f;
        d.vy *= f;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      this.walls(d, r);
      this.modes(d, r, ax, ay, dt);
      // Materialize: lensing ramps in with a soft spring instead of a fade.
      const wa = 2 * Math.PI * 2.2;
      const den = 1 + 2 * 0.8 * wa * dt + wa * wa * dt * dt;
      d.appearV = (d.appearV + wa * wa * (1 - d.appear) * dt) / den;
      d.appear += d.appearV * dt;
    }
  }

  private walls(d: Drop, r: number) {
    const p = this.params;
    const { w, h } = this.bounds;
    const e = p.restitution;
    const kick = (nx: number, ny: number, vn: number) => {
      // Squash along the wall normal: negative n=2 amplitude along the normal axis.
      const s = Math.min(0.5, (Math.abs(vn) / Math.max(r, 8)) * 0.012);
      const c2 = nx * nx - ny * ny;
      const s2 = 2 * nx * ny;
      d.v2x -= s * c2 * 8;
      d.v2y -= s * s2 * 8;
    };
    if (d.x < r) { if (d.vx < 0) { kick(1, 0, d.vx); d.vx = -d.vx * e; } d.x = r; }
    if (d.x > w - r) { if (d.vx > 0) { kick(1, 0, d.vx); d.vx = -d.vx * e; } d.x = w - r; }
    if (d.y < r) { if (d.vy < 0) { kick(0, 1, d.vy); d.vy = -d.vy * e; } d.y = r; }
    if (d.y > h - r) { if (d.vy > 0) { kick(0, 1, d.vy); d.vy = -d.vy * e; } d.y = h - r; }
  }

  private modes(d: Drop, r: number, ax: number, ay: number, dt: number) {
    const p = this.params;
    const rm = this.reducedMotion;
    const w2 = Math.min(2 * Math.PI * p.tension * Math.pow(60 / Math.max(r, 4), 1.5), 2 * Math.PI * 22);
    const w3 = Math.min(w2 * 2, 2 * Math.PI * 30);
    const z2 = rm ? Math.max(p.viscosity, 0.7) : p.viscosity;
    const z3 = Math.min(1.2, z2 * 1.4);
    // Targets: stretch along velocity, a slight teardrop behind fast motion, and a small
    // inertial squash from acceleration (the liquid lags the force that moves it).
    const s = Math.hypot(d.vx, d.vy);
    let t2x = 0, t2y = 0, t3x = 0, t3y = 0;
    if (s > 1) {
      const c = d.vx / s;
      const sn = d.vy / s;
      const e = (p.stretch * s) / (s + 650);
      t2x = e * (c * c - sn * sn);
      t2y = e * (2 * c * sn);
      const td = (p.teardrop * s) / (s + 900);
      t3x = -td * (c * (4 * c * c - 3));
      t3y = -td * (sn * (3 - 4 * sn * sn));
    }
    const am = Math.hypot(ax, ay);
    if (am > 1) {
      const c = ax / am;
      const sn = ay / am;
      const e = Math.min(0.12, am / 60000) * (p.stretch / 0.2);
      t2x -= e * (c * c - sn * sn);
      t2y -= e * (2 * c * sn);
    }
    if (rm) { t2x *= 0.4; t2y *= 0.4; t3x *= 0.3; t3y *= 0.3; }
    const step = (a: number, v: number, t: number, w: number, z: number) => {
      const nv = (v + w * w * (t - a) * dt) / (1 + 2 * z * w * dt + w * w * dt * dt);
      return nv;
    };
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
    const a3 = Math.hypot(d.m3x, d.m3y);
    if (a3 > 0.11) { d.m3x *= 0.11 / a3; d.m3y *= 0.11 / a3; }
  }

  // ------------------------------------------------------------ packing for the GPU

  pack(out: Float32Array, reach: number) {
    const O = SCENE_OFFSETS;
    const n = Math.min(this.drops.length, MAX_DROPS);
    out[O.info * 4 + 0] = n;
    out[O.info * 4 + 1] = 0;
    out[O.info * 4 + 2] = 0;
    out[O.info * 4 + 3] = reach;
    for (let i = 0; i < n; i++) {
      const d = this.drops[i];
      const r = radiusOf(d.area);
      const hs = Math.max(0, Math.min(1.15, d.appear));
      out.set([d.x, d.y, r, hs], (O.drop + i) * 4);
      out.set([d.m2x, d.m2y, d.m3x, d.m3y], (O.mode + i) * 4);
      const bound = r * (1 + Math.hypot(d.m2x, d.m2y) + Math.hypot(d.m3x, d.m3y)) + 2;
      out.set([d.hue, 0, bound, 0], (O.attr + i) * 4);
    }
  }
}
