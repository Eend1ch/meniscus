// Liquid simulation in CSS pixels and seconds, stepped at a fixed rate.
//
// A drop is one closed outline (plus inner outlines when it encloses a hole) around a body of
// incompressible liquid. There is no neck, thread or stub object: those are only shapes the outline
// takes. What moves it is the flow inside (flow.ts), driven by the pressure of the surface: tension
// times its two curvatures, the one in the plane and that of a round neck, 1 / half-width, which is
// what makes a stretched waist collapse (Rayleigh-Plateau).
//
// Merging and tearing are the same operation, a reconnection: two facing edges swap ends. Across a
// gap that joins two drops, across a neck it cuts one in two. It moves no point, so nothing pops.

import { flow, unzigzag, type FlowNode, type Forces } from './flow';
import type { Params } from '../params';

export const STEP = 1 / 120;
/** Most separate drops a tap can pour. */
export const MAX_DROPS = 48;
/** Most outline segments the renderer takes. */
export const MAX_SEGS = 8192;
/** Segments come in groups of this many, which the shader takes together from afar. */
const GROUP = 8;
const MAX_GROUPS = 2048;
/** Shortest and longest edge of an outline, px, and the most points one drop is drawn with. */
const DS_MIN = 2.2;
const DS_MAX = 24;
const POINTS = 110;
/** Finest detail of a drop of radius r: big drops break at a slightly thicker neck. */
const finest = (r: number) => clamp(0.034 * r, DS_MIN, 5);
/** Fastest a drop travels, px/s, and the most closing speed a fresh joint takes in as a squash. */
const TOP = 2400;
const JOIN = 420;
/** Outlines closer than this touch. */
const TOUCH = 1.6;
/** Air between two drops thinner than this is gone once they join. */
const FILM = 2.4;
/** A neck thinner than this many of its finest edges breaks. */
const BREAK = 1.4;
/** Smallest piece that counts, px^2: a break may not leave less, and a crumb or a trapped bubble
 *  of air below it closes up, its liquid staying with the drop. */
const DUST = 36;
/** Below this radius a drop is a bead: too small for its flow to be resolved, or seen. */
const BEAD = 7;
/** How much a quick pull adds to the give of a neck. */
const YANK = 3;
/** Share of the flow inside a drop that outlives the snap of its neck. */
const RECOIL = 0.7;
/** Seconds in which the squeeze of a neck comes back after it broke. */
const STUB = 0.1;
/** Most tension that help may stand for, px^3/s^2. */
const HELP = 1.1e8;
/** Seconds of stillness after which a drop's shape is taken as settled. */
const CALM = 0.25;
/** How fast point spacing may grow along the outline, px per px. */
const GRADE = 0.18;

export type Vertex = FlowNode;

export type Loop = Vertex[];

/**
 * A hold on a lump of a drop's liquid: a damped spring from the lump to a target, applied as a
 * force field inside the liquid. A finger is one. So is the grip of the desk on the far side of a
 * drop whose rim is pulled, and so are the two ends of a drop being split; those have no finger
 * and end when the drop breaks.
 */
interface Hold {
  id: number;
  drop: Drop;
  /** The finger a desk grip belongs to. */
  owner?: number;
  /** For a desk grip after a merge: how far in the finger has pushed, and the grip's full strength. */
  from?: { x: number; y: number; stiff: number };
  /** Seconds left, of a split or of a desk grip after a merge. */
  ttl?: number;
  stiff: number;
  /** Target, its velocity, and its offset from the lump's mean position. */
  tx: number;
  ty: number;
  mx: number;
  my: number;
  ox: number;
  oy: number;
  /** Centre of the lump as an offset from that mean, and its radius (Infinity: the whole drop). */
  cx: number;
  cy: number;
  size: number;
  /** When and where a finger came down. */
  since?: { t: number; x: number; y: number };
  /** Holds only a part of the drop. */
  part: boolean;
  /** How much of the lump each outline point stands for. Points come and go as the outline
   *  stretches, but the amount they stand for together does not. */
  weights: Map<Vertex, number>;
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

export interface Bounds {
  w: number;
  h: number;
}

/** One drawable drop: a run of segments in the packed buffer and its bounding box. */
export interface DrawItem {
  start: number;
  count: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Radius that sets how high the shadow caster sits; eases after a merge. */
  liftR: number;
  /** Its groups of segments. */
  first: number;
  groups: number;
  /** 0 to 1: how far a freshly poured drop has risen to its full height. */
  rise: number;
  hue: number;
  /** The drop it is about to join, and how far the film between them is gone. */
  mate: DrawItem | null;
  join: number;
}

export const radiusOf = (area: number) => Math.sqrt(Math.max(area, 0) / Math.PI);
export const areaOf = (r: number) => Math.PI * r * r;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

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

/** Signed area of a loop: positive for an outer outline, negative for a hole. */
export function loopArea(l: Loop): number {
  let s = 0;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) s += l[j].x * l[i].y - l[i].x * l[j].y;
  return s / 2;
}

function inLoop(l: Loop, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const a = l[i];
    const b = l[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

export class Drop {
  /** Liquid area: what the drop holds. */
  area: number;
  /** Area the outline encloses now; grows to `area` while a new drop is poured. */
  shown: number;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  x0 = 0;
  y0 = 0;
  x1 = 0;
  y1 = 0;
  /** Seconds its shape has been at rest. */
  calm = 0;
  /** Seconds before it may merge again. */
  cool = 0;
  /** Presses on another drop: 1, then fades. */
  load = 0;
  /** Desk grip while a held drop pushes it: 1, then fades. */
  brace = 0;
  /** Push of other drops during this step, times area. */
  jx = 0;
  jy = 0;
  /** Seconds before it may break again: one break at a time. */
  whole = 0;
  /** The drop whose idle drift it shares, while it rests against others. */
  lead: Drop = this;
  /** Seconds left of a fresh joint or cut, whose corners need the finest steps. */
  fresh = 0;
  /** 1 at a joint or a cut, then fades: the liquid is thicker while its new corners flow out. */
  thick = 0;
  /** 1 after a break, then fades: what is left of the neck is a stub now, and nothing squeezes it. */
  snap = 0;
  /** Seconds left in which a merge can still be pulled apart again. */
  young = 0;
  /** Set while it rounds up as one body because its flow could not be followed. */
  mending = false;
  hue: number;
  liftR: number;

  constructor(
    readonly id: number,
    public loops: Loop[],
    area: number,
    hue: number,
  ) {
    this.area = area;
    this.shown = area;
    this.hue = hue;
    this.liftR = radiusOf(area);
    this.measure();
  }

  get r() {
    return radiusOf(this.shown);
  }

  /** Centre of area, velocity of the liquid as a whole and bounding box. */
  measure() {
    let a = 0, cx = 0, cy = 0, vx = 0, vy = 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const o = this.loops[0][0];
    for (const l of this.loops) {
      for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        const p = l[j];
        const q = l[i];
        const px = p.x - o.x, py = p.y - o.y, qx = q.x - o.x, qy = q.y - o.y;
        const c = px * qy - qx * py;
        a += c;
        cx += (px + qx) * c;
        cy += (py + qy) * c;
        // Mean of a gradient over a region is a boundary integral of the potential.
        const f = l === this.loops[0] ? (p.f + q.f) / 2 : 0;
        vx += f * (qy - py);
        vy -= f * (qx - px);
        if (q.x < x0) x0 = q.x;
        if (q.x > x1) x1 = q.x;
        if (q.y < y0) y0 = q.y;
        if (q.y > y1) y1 = q.y;
      }
    }
    if (Math.abs(a) > 1e-9) {
      this.x = o.x + cx / (3 * a);
      this.y = o.y + cy / (3 * a);
      const body = loopArea(this.loops[0]);
      this.vx = vx / body;
      this.vy = vy / body;
    }
    this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
  }

  /** Area enclosed by the outlines right now. */
  outlineArea(): number {
    let s = 0;
    for (const l of this.loops) s += loopArea(l);
    return s;
  }

  contains(x: number, y: number): boolean {
    let c = false;
    for (const l of this.loops) if (inLoop(l, x, y)) c = !c;
    return c;
  }

  /** Distance from a point to the liquid, 0 inside. */
  distance(x: number, y: number): number {
    if (this.contains(x, y)) return 0;
    let best = Infinity;
    for (const l of this.loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) best = Math.min(best, nearest(l[j], l[i], x, y).d);
    return best;
  }

  each(f: (v: Vertex) => void) {
    for (const l of this.loops) for (const v of l) f(v);
  }

  move(dx: number, dy: number) {
    this.each((v) => { v.x += dx; v.y += dy; });
    this.measure();
  }

  /** Puts the centre and the velocity of the whole where they belong after the outline was redrawn. */
  settle(x: number, y: number, vx: number, vy: number) {
    this.measure();
    const dx = x - this.x, dy = y - this.y;
    this.each((v) => { v.x += dx; v.y += dy; });
    this.x = x; this.y = y;
    this.x0 += dx; this.x1 += dx; this.y0 += dy; this.y1 += dy;
    this.push(vx - this.vx, vy - this.vy);
  }

  /** Leaves only a share of the motion inside the drop; the drop as a whole goes on as it was. */
  still(keep: number) {
    this.each((v) => {
      const f = this.vx * (v.x - this.x) + this.vy * (v.y - this.y);
      v.f = f + (v.f - f) * keep;
      v.vx = this.vx + (v.vx - this.vx) * keep; v.vy = this.vy + (v.vy - this.vy) * keep;
    });
  }

  push(dvx: number, dvy: number) {
    this.each((v) => { v.vx += dvx; v.vy += dvy; v.f += dvx * (v.x - this.x) + dvy * (v.y - this.y); });
    this.vx += dvx;
    this.vy += dvy;
  }
}

const hit = { d: 0, s: 0, x: 0, y: 0 };
/** Nearest point of segment ab to (x, y). The result object is reused. */
function nearest(a: Vertex, b: Vertex, x: number, y: number) {
  const ex = b.x - a.x;
  const ey = b.y - a.y;
  const s = clamp(((x - a.x) * ex + (y - a.y) * ey) / Math.max(ex * ex + ey * ey, 1e-12), 0, 1);
  hit.s = s;
  hit.x = a.x + ex * s;
  hit.y = a.y + ey * s;
  hit.d = Math.sqrt((x - hit.x) * (x - hit.x) + (y - hit.y) * (y - hit.y));
  return hit;
}

/**
 * A new point in the middle of edge i, on the cubic through its neighbours, in place and in potential
 * alike: a straight average of either is a kink, and the flow would tear at it.
 */
function between(l: Loop, i: number): Vertex {
  const n = l.length;
  const p = l[(i + n - 1) % n], a = l[i], b = l[(i + 1) % n], q = l[(i + 2) % n];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const lp = Math.hypot(a.x - p.x, a.y - p.y), lq = Math.hypot(q.x - b.x, q.y - b.y);
  const k = len / 8;
  const tx = (b.x - p.x) / (lp + len) - (q.x - a.x) / (lq + len);
  const ty = (b.y - p.y) / (lp + len) - (q.y - a.y) / (lq + len);
  const tf = (b.f - p.f) / (lp + len) - (q.f - a.f) / (lq + len);
  return {
    x: (a.x + b.x) / 2 + tx * k, y: (a.y + b.y) / 2 + ty * k,
    vx: (a.vx + b.vx) / 2, vy: (a.vy + b.vy) / 2, f: (a.f + b.f) / 2 + tf * k, nx: a.nx, ny: a.ny, m: len / 2, w: (a.w + b.w) / 2,
    co: 0, cu: 0, ck: 0, on: false, pl: 0,
  };
}

/** Two edges of an outline that cut through each other, if any. */
function crossing(l: Loop): Facing | null {
  const n = l.length;
  for (let i = 0; i < n; i++) {
    const a = l[i], b = l[(i + 1) % n];
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    for (let j = i + 2; j < n; j++) {
      const p = l[j], q = l[(j + 1) % n];
      if ((p.x < x0 && q.x < x0) || (p.x > x1 && q.x > x1) || (p.y < y0 && q.y < y0) || (p.y > y1 && q.y > y1)) continue;
      if (q === a) continue;
      const s1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      const s2 = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      if (s1 > 0 === s2 > 0) continue;
      const s3 = (q.x - p.x) * (a.y - p.y) - (q.y - p.y) * (a.x - p.x);
      const s4 = (q.x - p.x) * (b.y - p.y) - (q.y - p.y) * (b.x - p.x);
      if (s3 > 0 === s4 > 0) continue;
      return { i: (i + 1) % n, j, d: 0 };
    }
  }
  return null;
}

interface Touch {
  v: Vertex;
  u: Vertex;
  w: Vertex;
  s: number;
  d: number;
  onA: boolean;
}

const box = { d: 0, nx: 0, ny: 0 };
/** Distance to a rounded box and the way out of it. The result object is reused. */
function boxAt(o: Obstacle, x: number, y: number) {
  const lx = x - o.x, ly = y - o.y;
  const rr = Math.min(o.r, o.hw, o.hh);
  const qx = Math.abs(lx) - o.hw + rr, qy = Math.abs(ly) - o.hh + rr;
  const mx = Math.max(qx, 0), my = Math.max(qy, 0);
  const out = Math.hypot(mx, my);
  box.d = out + Math.min(Math.max(qx, qy), 0) - rr;
  box.nx = 0; box.ny = 0;
  if (qx > 0 && qy > 0) { box.nx = (Math.sign(lx) * mx) / out; box.ny = (Math.sign(ly) * my) / out; }
  else if (qx > qy) box.nx = Math.sign(lx) || 1;
  else box.ny = Math.sign(ly) || -1;
  return box;
}

/** Marks an outline point of a drop of radius r as pressed: overlap in px, normal speed of what it rests on. */
function lean(v: Vertex, r: number, overlap: number, speed: number, on: boolean) {
  const back = (clamp(overlap, -6, 6) * 0.25) / STEP;
  if (v.ck > 0 && v.co >= back) return;
  v.ck = 12 * Math.max(r, 8);
  v.co = back;
  v.cu = speed;
  v.on = on;
}

/** Potential of an acceleration (ax, ay) that fills a lump of radius `size` and fades outside it. */
function lumpField(x: number, y: number, size: number, ax: number, ay: number): number {
  const q = Math.hypot(x, y) / size;
  return (x * ax + y * ay) * (q > 1e-4 ? Math.tanh(q) / q : 1);
}

/** Two drops within reach of each other. */
interface Pair {
  a: Drop;
  b: Drop;
  /** How much of the air film between them is gone: 0 whole, 1 they join. */
  gone: number;
  /** World time it was last in reach. */
  seen: number;
}

/** What is left between two outlines that touch at film state `gone`: the gap closes as the film thins. */
const gapAt = (gone: number) => TOUCH * (1 - 0.6 * gone);

/** Two facing places of one outline: point i, and the edge from j to j + 1. */
interface Facing {
  i: number;
  j: number;
  d: number;
}

export class World {
  drops: Drop[] = [];
  bounds: Bounds = { w: 1, h: 1 };
  obstacles: Obstacle[] = [];
  reducedMotion = false;
  time = 0;
  readonly random: () => number;
  private acc = 0;
  private nextId = 1;
  private grabs = new Map<number, Hold>();
  private holdId = -1;
  /** Times a drop's flow could not be followed and it was rounded up instead. */
  repairs = 0;
  /** Pairs in reach of each other, by their ids. */
  private pairs = new Map<string, Pair>();
  /** Pairs that push or pull on each other this step. */
  private resting: [Drop, Drop][] = [];
  private spacing = new Float64Array(2048);
  private forces: Forces = { sigma: 0, pinch: 0, soft: 0, nu: 0, drag: 0, ux: 0, uy: 0, quick: 1, jx: 0, jy: 0, field: () => 0 };

  constructor(
    public params: Params,
    seed = 1,
  ) {
    this.random = rng(seed);
  }

  // ------------------------------------------------------------ drops

  addDrop(x: number, y: number, r: number): Drop {
    const n = Math.max(14, Math.round((2 * Math.PI * r) / clamp(0.15 * r, DS_MIN, DS_MAX)));
    // A polygon of n sides needs a slightly larger radius to hold the circle's area.
    const rr = r * Math.sqrt((2 * Math.PI) / n / Math.sin((2 * Math.PI) / n));
    const l: Loop = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      l.push({ x: x + rr * Math.cos(a), y: y + rr * Math.sin(a), vx: 0, vy: 0, f: 0, nx: Math.cos(a), ny: Math.sin(a), m: (2 * Math.PI * r) / n, w: r, co: 0, cu: 0, ck: 0, on: false, pl: 0 });
    }
    const d = new Drop(this.nextId++, [l], areaOf(r), this.random());
    this.drops.push(d);
    return d;
  }

  /** Pours a drop: it swells from a bead to its full size. */
  spawn(x: number, y: number, r: number): Drop | null {
    if (this.drops.length >= MAX_DROPS) return null;
    const px = clamp(x, r, Math.max(r, this.bounds.w - r));
    const py = clamp(y, r, Math.max(r, this.bounds.h - r));
    const d = this.addDrop(px, py, Math.max(4, 0.3 * r));
    d.area = areaOf(r);
    return d;
  }

  clear() {
    this.drops = [];
    this.grabs.clear();
    this.pairs.clear();
  }

  /** Total liquid. Merging, stretching, tearing and splitting never change it. */
  totalArea(): number {
    let s = 0;
    for (const d of this.drops) s += d.area;
    return s;
  }

  /** Shoves a drop and sets it wobbling (Shake). `wobble` is the speed of the rim. */
  kick(d: Drop, vx: number, vy: number, wobble: number, a = this.random() * Math.PI) {
    const c = Math.cos(2 * a), s = Math.sin(2 * a), k = wobble / (2 * Math.max(d.r, 1));
    d.each((v) => { const x = v.x - d.x, y = v.y - d.y; v.f += k * ((x * x - y * y) * c + 2 * x * y * s); });
    d.push(vx, vy);
    d.calm = 0;
  }

  // ------------------------------------------------------------ input

  pick(x: number, y: number, slop: number): Drop | null {
    let best: Drop | null = null;
    let bd = slop;
    for (const d of this.drops) {
      if (x < d.x0 - slop || x > d.x1 + slop || y < d.y0 - slop || y > d.y1 + slop) continue;
      const q = d.distance(x, y);
      if (q < bd || (q === 0 && !best)) { best = d; bd = q; }
    }
    return best;
  }

  /**
   * Holds the liquid under a finger. In the middle of a drop that is all of it, so the drop comes
   * along whole; near the rim, or in a small part of a stretched one, only what is close, so the
   * pull draws out a tongue. Several fingers can hold one drop and stretch it between them.
   */
  press(id: number, x: number, y: number, slop: number): Drop | null {
    const d = this.pick(x, y, slop);
    if (!d) return null;
    const R = Math.max(d.r, 1);
    this.drop(id);
    const second = [...this.grabs.values()].some((g) => g.drop === d && g.id >= 0);
    const local = second ? 1 : R < 26 ? 0 : smooth(this.params.pullZone, Math.min(this.params.pullZone + 0.35, 1.05), Math.hypot(x - d.x, y - d.y) / R);
    this.grip(d, x, y, local, { id, since: { t: this.time, x, y }, tx: x, ty: y, mx: 0, my: 0, stiff: 1 });
    if (local > 0 && !second && this.params.cling > 0) {
      // The far side clings to the desk, so a pull stretches the drop instead of towing it.
      let far = d.loops[0][0], q = -1;
      d.each((v) => { const e = Math.hypot(v.x - x, v.y - y); if (e > q) { q = e; far = v; } });
      this.grip(d, far.x, far.y, 1, { id: this.holdId--, owner: id, tx: far.x, ty: far.y, mx: 0, my: 0, stiff: this.params.cling * local });
    }
    // The finger dents the drop where it lands.
    const sig = Math.max(0.42 * R, 14);
    const k = (this.reducedMotion ? 30 : 110) * smooth(0.2, 0.8, Math.hypot(x - d.x, y - d.y) / R);
    if (k > 0) d.each((v) => { v.f -= k * sig * Math.exp(-((v.x - x) ** 2 + (v.y - y) ** 2) / (2 * sig * sig)); });
    return d;
  }

  /**
   * Takes hold of the lump of liquid just inside the rim nearest to (x, y); `local` 0 widens it to
   * the whole drop. All of the lump's outline moves as one: moving only the skin at the fingertip
   * would draw a spike.
   */
  private grip(d: Drop, x: number, y: number, local: number, h: Omit<Hold, 'drop' | 'ox' | 'oy' | 'cx' | 'cy' | 'size' | 'part' | 'weights'>) {
    let near = d.loops[0][0];
    let q = Infinity;
    d.each((v) => { const e = Math.hypot(v.x - x, v.y - y); if (e < q) { q = e; near = v; } });
    const deep = clamp(near.w, 6, 0.55 * Math.max(d.r, 1));
    const lx = near.x - near.nx * deep, ly = near.y - near.ny * deep;
    const lump = Math.max(1.2 * deep, 8);
    const weights = new Map<Vertex, number>();
    for (const v of d.loops[0]) weights.set(v, v.m * (1 - local + local * (1 - smooth(0.85 * lump, 1.35 * lump, Math.hypot(v.x - lx, v.y - ly)))));
    const g: Hold = { ...h, drop: d, ox: 0, oy: 0, cx: 0, cy: 0, size: local > 0 ? lump / local : Infinity, part: local > 0, weights };
    const m = this.held(g);
    g.ox = g.tx - m.x;
    g.oy = g.ty - m.y;
    g.cx = local > 0 ? lx - m.x : d.x - m.x;
    g.cy = local > 0 ? ly - m.y : d.y - m.y;
    this.grabs.set(g.id, g);
    d.calm = 0;
  }

  /** Ends a hold, and the cling that came with it. */
  private drop(id: number) {
    this.grabs.delete(id);
    for (const g of [...this.grabs.values()]) if (g.owner === id) this.grabs.delete(g.id);
  }

  /** Mean position and velocity of the held liquid. */
  private held(g: Hold) {
    let s = 0, x = 0, y = 0, vx = 0, vy = 0;
    for (const [v, k] of g.weights) {
      s += k; x += v.x * k; y += v.y * k; vx += v.vx * k; vy += v.vy * k;
    }
    s = Math.max(s, 1e-9);
    return { x: x / s, y: y / s, vx: vx / s, vy: vy / s };
  }

  moveGrab(id: number, x: number, y: number) {
    const g = this.grabs.get(id);
    if (g) { g.tx = x; g.ty = y; }
  }

  release(id: number, vx: number, vy: number) {
    const g = this.grabs.get(id);
    if (!g) return;
    this.drop(id);
    const s = Math.hypot(vx, vy);
    const p = g.since;
    if (p && s < 80 && this.time - p.t < 0.25 && Math.hypot(g.tx - p.x, g.ty - p.y) < 6) {
      // A tap: the drop quivers, squeezed along the line from its middle to the finger.
      const d = g.drop;
      this.kick(d, 0, 0, -this.params.tap * (this.reducedMotion ? 0.2 : 1), Math.atan2(p.y - d.y, p.x - d.x));
      return;
    }
    if (s < 1) return;
    const k = Math.min(1, 2600 / s);
    // The held liquid leaves with the finger's speed.
    const m = this.held(g);
    const ax = (vx * k - m.vx) * 0.7, ay = (vy * k - m.vy) * 0.7;
    g.drop.each((v) => { v.f += lumpField(v.x - m.x - g.cx, v.y - m.y - g.cy, g.size, ax, ay); });
  }

  /** The drop a pointer holds. */
  touching(id: number): Drop | null {
    return this.grabs.get(id)?.drop ?? null;
  }

  /** Double tap: pulls the drop apart along its longer axis until its waist breaks. */
  split(d: Drop): boolean {
    if (!this.drops.includes(d) || this.drops.length >= MAX_DROPS || d.r < 9) return false;
    for (const g of this.grabs.values()) if (g.drop === d && g.ttl !== undefined && g.owner === undefined) return false;
    let xx = 0, xy = 0, yy = 0;
    d.each((v) => { const x = v.x - d.x, y = v.y - d.y; xx += x * x * v.m; xy += x * y * v.m; yy += y * y * v.m; });
    const round = Math.hypot(xx - yy, 2 * xy) < 0.04 * (xx + yy);
    const a = round ? (this.random() - 0.5) * 0.9 : 0.5 * Math.atan2(2 * xy, xx - yy);
    const ux = Math.cos(a), uy = Math.sin(a);
    const R = Math.max(d.r, 1);
    for (const side of [1, -1]) {
      const x = d.x + side * ux * 2 * R, y = d.y + side * uy * 2 * R, v = side * this.params.splitSpeed;
      this.grip(d, x, y, 1, { id: this.holdId--, ttl: 1.5, tx: x, ty: y, mx: d.vx + v * ux, my: d.vy + v * uy, stiff: 0.7 });
    }
    return true;
  }

  // ------------------------------------------------------------ simulation

  advance(dt: number) {
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    // Too much going on for this device: time slows a little instead of the picture stalling.
    const until = performance.now() + 12;
    while (this.acc >= STEP && n < 30 && performance.now() < until) {
      this.step(STEP);
      this.acc -= STEP;
      n++;
    }
    if (this.acc >= STEP) this.acc = 0;
  }

  step(dt: number) {
    this.time += dt;
    for (const g of [...this.grabs.values()]) {
      g.tx += g.mx * dt;
      g.ty += g.my * dt;
      if (g.from) this.resist(g, g.from);
      if (g.ttl !== undefined && (g.ttl -= dt) <= 0) this.grabs.delete(g.id);
    }
    for (const d of this.drops) {
      d.cool = Math.max(0, d.cool - dt);
      d.whole = Math.max(0, d.whole - dt);
      d.young = Math.max(0, d.young - dt);
      d.thick *= Math.exp(-dt / Math.max(this.params.settle, 0.01));
      if (d.shown < d.area) {
        const was = d.shown;
        d.shown = Math.min(d.area, d.shown + Math.max((d.area - d.shown) * 14 * dt, d.area * 0.002));
        const k = Math.sqrt(d.shown / was);
        d.each((v) => { v.x = d.x + (v.x - d.x) * k; v.y = d.y + (v.y - d.y) * k; });
        d.calm = 0;
      }
      d.liftR += (d.r - d.liftR) * (1 - Math.exp(-dt / 0.12));
      if (d.calm < CALM) this.redraw(d);
      d.snap *= Math.exp(-dt / STUB);
      d.brace *= Math.exp(-dt / 0.12);
      d.load *= Math.exp(-dt / 0.03);
      d.each((v) => { v.ck = 0; v.pl = 0; });
      d.jx = d.jy = 0;
      d.lead = d;
    }
    this.resting.length = 0;
    for (const d of this.drops.slice()) if (d.calm < CALM) this.selfContact(d);
    this.contacts(dt);
    this.cluster();
    for (const d of this.drops) this.walls(d, dt);
    for (const d of this.drops.slice()) {
      // Where the liquid is quick (a break, a fresh joint) the step is cut so no point outruns it.
      let top = 0;
      if (d.calm < CALM) d.each((v) => { top = Math.max(top, Math.hypot(v.vx - d.vx, v.vy - d.vy)); });
      const n = clamp(Math.ceil((top * dt) / (0.7 * finest(d.r))), d.fresh > 0 ? 4 : 1, 6);
      d.fresh = Math.max(0, d.fresh - dt);
      for (let k = 0; k < n; k++) {
        if (k > 0) {
          this.redraw(d);
          this.selfContact(d);
          if (!this.drops.includes(d)) break;
        }
        this.integrate(d, dt / n);
        d.measure();
      }
    }
    this.balance();
  }

  /** Drops that lean on each other push back equally: whatever is left over goes back to all of them. */
  private balance() {
    const pairs = this.resting.filter(([a, b]) => this.drops.includes(a) && this.drops.includes(b));
    while (pairs.length) {
      const group = this.gather(pairs);
      let m = 0, x = 0, y = 0;
      for (const d of group) { m += d.shown; x += d.jx; y += d.jy; }
      if (x || y) for (const d of group) d.push(-x / m, -y / m);
    }
  }

  /** Liquid constants of a drop: tension over density and viscosity. */
  private liquid(d: Drop) {
    const p = this.params;
    const R = Math.max(d.r, 3);
    // Rayleigh: the wobble slows as R^-1.5. Capped where it would only be a blur.
    const w2 = Math.min(2 * Math.PI * p.tension * Math.pow(60 / R, 1.5), 2 * Math.PI * 12);
    const v = p.viscosity;
    const zeta = Math.max(0.1 + 0.3 * v + 2.2 * v * v + 0.8 * smooth(12, 4, R), this.reducedMotion ? 0.8 : 0);
    // Thick liquid is slow to pull itself together where it is thin: that is what lets it spin threads.
    const soft = p.softness * (1 + v * v);
    return { sigma: (w2 * w2 * R * R * R * (1 + soft / R) ** 2) / 6, nu: ((zeta + p.ease * d.thick) * w2 * R * R) / 2, soft, quick: (p.rush * w2 * R) / (0.5 + zeta) };
  }

  /** Friction of the desk under a drop that a held one pushes, 1/s: it gives way at the shove speed. */
  private brace(d: Drop): number {
    if (d.brace < 0.01) return 0;
    return d.brace * Math.min((0.43 * this.liquid(d).sigma) / (d.r * d.r * this.params.shove), 40);
  }

  /** Redraws the outline with points where they are needed, the liquid left as it was. */
  private redraw(d: Drop) {
    const { x, y, vx, vy } = d;
    for (const l of d.loops) this.remesh(d, l);
    d.settle(x, y, vx, vy);
  }

  /** Keeps edges short where the liquid is thin or sharply curved and long where it is not. */
  private remesh(d: Drop, l: Loop) {
    const low = finest(d.r);
    const top = clamp(0.15 * d.r, low, DS_MAX);
    const ds = this.spacing;
    const n0 = l.length;
    for (let i = 0; i < n0; i++) {
      const a = l[(i + n0 - 1) % n0], b = l[i], c = l[(i + 1) % n0];
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
      const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      const bend = ((Math.hypot(ux, uy) + Math.hypot(vx, vy)) * 0.5) / Math.max(Math.abs(turn), 1e-3);
      // Flow is fastest around an inward corner, so those are drawn finer.
      ds[i] = clamp(Math.min(0.6 * b.w, (turn < 0 ? 0.25 : 0.4) * bend), low, top);
      // So is the flat where it touches or nears another drop, or the contact would be a few points.
      if (b.pl > 0 || b.ck > 0 && b.on) ds[i] = Math.min(ds[i], Math.max(0.07 * d.r, low));
    }
    // Spacing changes gradually along the outline: a jump would feed false energy to the flow.
    for (let k = 1; k < 2 * n0; k++) {
      const i = k % n0, h = (k - 1) % n0;
      ds[i] = Math.min(ds[i], ds[h] + GRADE * Math.hypot(l[i].x - l[h].x, l[i].y - l[h].y));
    }
    for (let k = 2 * n0 - 1; k > 0; k--) {
      const i = (k - 1) % n0, h = k % n0;
      ds[i] = Math.min(ds[i], ds[h] + GRADE * Math.hypot(l[i].x - l[h].x, l[i].y - l[h].y));
    }
    // The solve costs the cube of the point count: past the budget everything is drawn coarser.
    let count = 0;
    for (let i = 0; i < n0; i++) count += Math.hypot(l[(i + 1) % n0].x - l[i].x, l[(i + 1) % n0].y - l[i].y) / ds[i];
    const loose = Math.max(1, count / POINTS, n0 / (1.25 * POINTS));
    const want = new Map<Vertex, number>();
    for (let i = 0; i < n0; i++) want.set(l[i], ds[i] * loose);
    for (let i = 0; i < l.length; i++) {
      const n = l.length;
      const a = l[i], b = l[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const h = Math.min(want.get(a) ?? top, want.get(b) ?? top);
      if (len > 1.5 * h && n < 300) {
        const v = between(l, i);
        this.shareHold(d, a, b, v);
        l.splice(i + 1, 0, v);
        i++;
      } else if (len < 0.5 * h && n > 10) {
        for (const g of this.grabs.values()) if (g.drop === d) {
          const c = l[(i + 2) % n], wb = g.weights.get(b) ?? 0;
          g.weights.set(a, (g.weights.get(a) ?? 0) + wb / 2);
          g.weights.set(c, (g.weights.get(c) ?? 0) + wb / 2);
          g.weights.delete(b);
        }
        l.splice((i + 1) % n, 1);
      }
    }
  }

  /**
   * Looks from every point straight in, for the width of the liquid behind it, and straight out,
   * for liquid of the same drop closing in. Breaks the thinnest neck and closes the tightest gap.
   */
  private selfContact(d: Drop) {
    if (d.r < BEAD || d.mending) { d.each((v) => { v.w = d.r; }); return; }
    for (let k = 0; k < 4; k++) {
      const x = crossing(d.loops[0]);
      if (!x || !this.reconnect(d, x, false)) break;
      if (!this.drops.includes(d)) return;
    }
    const l = d.loops[0], n = l.length;
    let neck: Facing | null = null;
    let gap: Facing | null = null;
    const R = Math.max(d.r, 2);
    const thin = BREAK * finest(d.r);
    for (let i = 0; i < n; i++) {
      const p = l[i], a = l[(i + n - 1) % n], b = l[(i + 1) % n];
      const tl = Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1e-9);
      const nx = (b.y - a.y) / tl, ny = -(b.x - a.x) / tl;
      let inside = Infinity, outside = 6, ij = 0, oj = -1;
      for (let j = 0, k = n - 1; j < n; k = j++) {
        const u = l[k], v = l[j];
        if (u === p || v === p) continue;
        const ux = u.x - p.x, uy = u.y - p.y, vx = v.x - p.x, vy = v.y - p.y;
        // Side of the normal line each end lies on.
        const su = ux * ny - uy * nx, sv = vx * ny - vy * nx;
        if (su > 0 === sv > 0) continue;
        const f = su / (su - sv);
        const t = (ux + (vx - ux) * f) * nx + (uy + (vy - uy) * f) * ny;
        if (t < 0 && -t < inside) { inside = -t; ij = k; }
        else if (t > 0 && t < outside) { outside = t; oj = k; }
      }
      p.w = clamp(inside / 2, 0.5, 1.5 * R);
      if (inside < thin && (!neck || inside < neck.d) && this.apart(l, i, ij, 18)) neck = { i, j: ij, d: inside };
      if (oj >= 0 && outside < TOUCH && (!gap || outside < gap.d) && this.apart(l, i, oj, 24)) gap = { i, j: oj, d: outside };
    }
    // Point spacing follows the width, so it must not jump from one point to the next.
    for (let pass = 0; pass < 2; pass++) {
      let prev = l[n - 1].w;
      const first = l[0].w;
      for (let i = 0; i < n; i++) {
        const cur = l[i].w;
        const next = i + 1 < n ? l[i + 1].w : first;
        l[i].w = 1 / ((1 / prev + 2 / cur + 1 / next) / 4);
        prev = cur;
      }
    }
    if (neck && d.whole <= 0 && this.drops.length < MAX_DROPS && this.reconnect(d, neck, true)) return;
    if (gap) this.reconnect(d, gap, false);
  }

  /** True when edges i and j lie at least `min` px apart along the outline, both ways round. */
  private apart(l: Loop, i: number, j: number, min: number): boolean {
    const n = l.length;
    const walk = (a: number, b: number) => {
      let s = 0;
      for (let k = a; k !== b && s < min; k = (k + 1) % n) s += Math.hypot(l[(k + 1) % n].x - l[k].x, l[(k + 1) % n].y - l[k].y);
      return s >= min;
    };
    return walk(i, j) && walk((j + 1) % n, i);
  }

  /**
   * Edges i-1→i and j→j+1 of an outline swap ends, which makes it two: a neck becomes two drops, a
   * closing gap leaves a pocket of air.
   */
  private reconnect(d: Drop, f: Facing, tearing: boolean): boolean {
    const l = d.loops[0], n = l.length;
    const run = (a: number, b: number) => { const o: Loop = []; for (let k = a; ; k = (k + 1) % n) { o.push(l[k]); if (k === b) break; } return o; };
    const i = (f.i + n - 1) % n;
    const one = run((i + 1) % n, f.j), two = run((f.j + 1) % n, i);
    if (one.length < 4 || two.length < 4) return false;
    const s1 = loopArea(one), s2 = loopArea(two);
    const least = areaOf(Math.max(BEAD, 0.12 * d.r));
    const holes = d.loops.slice(1);
    if (Math.min(s1, s2) < least) {
      if (tearing || Math.max(s1, s2) < least) return false;
      // A pocket of air, or a sliver of an outline that crossed itself: too little to be a drop.
      const rest = s1 > s2 ? two : one, s = Math.min(s1, s2);
      d.loops = [s1 > s2 ? one : two, ...holes];
      if (s < -DUST) d.loops.push(rest);
      d.whole = Math.max(d.whole, 0.01);
      this.keepWeights(d);
      return true;
    }
    // A joint just made does not cut itself through again.
    if (!tearing && d.whole > 0) return false;
    // Two drops now; together they hold exactly what the one held.
    const born = [one, two].map((o, k) => {
      const share = (k ? s2 : s1) / (s1 + s2);
      const c = new Drop(this.nextId++, [o, ...holes.filter((h) => inLoop(o, h[0].x, h[0].y))], d.area * share, d.hue);
      c.shown = d.shown * share;
      c.liftR = d.liftR;
      c.cool = 0.25;
      c.fresh = 0.03;
      c.thick = 0.3;
      if (tearing) c.snap = 1;
      return c;
    });
    this.drops.splice(this.drops.indexOf(d), 1, ...born);
    // A hold keeps the piece that has most of what it held.
    for (const g of this.grabs.values()) {
      if (g.drop !== d) continue;
      const share = born.map((c) => { let s = 0; for (const v of c.loops[0]) s += g.weights.get(v) ?? 0; return s; });
      g.drop = born[share[1] > share[0] ? 1 : 0];
    }
    // The pull of a split has done its part: it brings each piece to a stop instead of letting it fly.
    for (const g of this.grabs.values()) {
      if (g.id >= 0 || !born.includes(g.drop) || (!g.mx && !g.my)) continue;
      const v = Math.hypot(g.drop.vx, g.drop.vy), h = this.held(g), far = (0.5 * d.r) / Math.max(v, 1);
      g.tx = h.x + g.ox + g.drop.vx * far; g.ty = h.y + g.oy + g.drop.vy * far;
      g.mx = g.my = 0;
      g.stiff = 0.35;
      g.ttl = 0.5;
    }
    const px = born.reduce((q, c) => q + c.vx * c.shown, 0) / d.shown, py = born.reduce((q, c) => q + c.vy * c.shown, 0) / d.shown;
    for (const c of born) {
      // The snap spends most of what the neck was streaming with, or the stub would punch into its drop.
      if (tearing) c.still(RECOIL);
      c.push(d.vx - px, d.vy - py);
      this.keepWeights(c);
    }
    return true;
  }

  /** Drops the weights of points that are gone. The pull goes on from where it was. */
  private keepWeights(d: Drop) {
    for (const g of this.grabs.values()) {
      if (g.drop !== d) continue;
      const was = this.held(g);
      const w = new Map<Vertex, number>();
      let s = 0;
      for (const v of d.loops[0]) { const k = g.weights.get(v) ?? 0; w.set(v, k); s += k; }
      if (s < 1e-6) for (const v of d.loops[0]) w.set(v, v.m);
      g.weights = w;
      const is = this.held(g);
      g.ox -= is.x - was.x; g.oy -= is.y - was.y;
      g.cx -= is.x - was.x; g.cy -= is.y - was.y;
    }
  }

  /** A pocket of air trapped in a drop rides along and closes within a few frames. */
  private closeHoles(d: Drop, dt: number) {
    if (d.loops.length < 2) return;
    d.calm = 0;
    const o = d.loops[0];
    d.loops = [o, ...d.loops.slice(1).filter((h) => {
      const area = -loopArea(h);
      if (area < DUST || h.some((v) => !inLoop(o, v.x, v.y))) return false;
      let x = 0, y = 0;
      for (const v of h) { x += v.x; y += v.y; }
      x /= h.length; y /= h.length;
      const r = radiusOf(area), k = Math.max(0, 1 - (18 + 90 / r) * dt);
      // Rounds up as it shrinks.
      for (const v of h) {
        const q = Math.max(Math.hypot(v.x - x, v.y - y), 1e-6), t = (k * (q + (r - q) * 0.12)) / q;
        v.x = x + (v.x - x) * t + d.vx * dt; v.y = y + (v.y - y) * t + d.vy * dt;
      }
      return true;
    })];
  }

  /**
   * Drops close to each other lean over and touch, and stay two: a film of air keeps them apart.
   * Only a firm push squeezes it out, and it comes back when the push ends.
   */
  private contacts(dt: number) {
    const p = this.params;
    const fingers = new Set<Drop>();
    for (const g of this.grabs.values()) if (g.id >= 0) fingers.add(g.drop);
    const due: { pair: Pair; x: number; y: number; speed: number }[] = [];
    for (let a = 0; a < this.drops.length; a++) {
      for (let b = a + 1; b < this.drops.length; b++) {
        const A = this.drops[a], B = this.drops[b];
        const small = Math.min(A.r, B.r);
        // Small drops feel each other less far.
        const far = p.attract > 0 && small >= BEAD ? p.reach * Math.min(1, small / 40) : 0;
        const quick = (Math.hypot(A.vx, A.vy) + Math.hypot(B.vx, B.vy)) * dt;
        const reach = Math.max(TOUCH + quick + 2, far);
        if (A.x0 > B.x1 + reach || B.x0 > A.x1 + reach || A.y0 > B.y1 + reach || B.y0 > A.y1 + reach) continue;
        const key = A.id + ':' + B.id;
        const pair = this.pairs.get(key) ?? { a: A, b: B, gone: 0, seen: -1 };
        const touch = gapAt(pair.gone);
        // Pieces of one drop that just broke do not feel each other yet.
        const suck = far > 0 ? (p.attract * Math.min(this.liquid(A).sigma, this.liquid(B).sigma) / small) * (1 - smooth(0, 0.4, Math.max(A.cool, B.cool))) * (1 - smooth(150, 500, Math.hypot(A.vx - B.vx, A.vy - B.vy))) : 0;
        let best = Infinity, vn = 0;
        const touches: Touch[] = [];
        const scan = (P: Drop, Q: Drop, onA: boolean) => {
          const l = Q.loops[0];
          // Only edges that come near the other drop's box can be close to any of its points.
          const near: number[] = [], m = reach + 6;
          for (let e = 0; e < l.length; e++) {
            const u = l[e], w = l[(e + 1) % l.length];
            if (Math.max(u.x, w.x) > P.x0 - m && Math.min(u.x, w.x) < P.x1 + m && Math.max(u.y, w.y) > P.y0 - m && Math.min(u.y, w.y) < P.y1 + m) near.push(e);
          }
          for (const v of P.loops[0]) {
            if (v.x < Q.x0 - reach || v.x > Q.x1 + reach || v.y < Q.y0 - reach || v.y > Q.y1 + reach) continue;
            let dm = Infinity, qk = 0, qs = 0, qx = 0, qy = 0;
            for (const e of near) {
              const h = nearest(l[e], l[(e + 1) % l.length], v.x, v.y);
              if (h.d < dm) { dm = h.d; qk = e; qs = h.s; qx = h.x; qy = h.y; }
            }
            if (dm > reach + 6) continue;
            const u = l[qk], w = l[(qk + 1) % l.length];
            // Outward normal of Q's edge.
            const el = Math.max(Math.hypot(w.x - u.x, w.y - u.y), 1e-9);
            const nx = (w.y - u.y) / el, ny = -(w.x - u.x) / el;
            const sd = (v.x - qx) * nx + (v.y - qy) * ny < 0 && Q.contains(v.x, v.y) ? -dm : dm;
            const rv = (v.vx - u.vx * (1 - qs) - w.vx * qs) * nx + (v.vy - u.vy * (1 - qs) - w.vy * qs) * ny;
            if (sd < best) { best = sd; vn = rv; }
            // Contact only pushes: surfaces on their way apart are free of each other.
            if (sd < touch - rv * dt) touches.push({ v, u, w, s: qs, d: sd, onA });
            // The pull fades out with the gap; only surfaces that face each other feel it.
            if (suck > 0 && sd < far) v.pl = Math.max(v.pl, suck * (1 - smooth(touch, far, sd)) * smooth(0, 0.6, -(v.nx * nx + v.ny * ny)));
          }
        };
        scan(A, B, true);
        scan(B, A, false);
        if (best >= Math.max(far, touch + Math.max(0, -vn) * dt)) continue;
        if (pair.seen < 0) { this.pairs.set(key, pair); A.calm = B.calm = 0; }
        pair.seen = this.time;
        this.resting.push([A, B]);
        if (!touches.length) { this.thin(pair, 0, dt); continue; }
        // How flat they press on each other: the length of the contact against the smaller drop.
        const tx = -(B.y - A.y), ty = B.x - A.x, tl = Math.max(Math.hypot(tx, ty), 1e-6);
        let lo = Infinity, hi = -Infinity, cx = 0, cy = 0, nx = 0, ny = 0;
        for (const { v, onA } of touches) {
          nx += onA ? v.nx : -v.nx; ny += onA ? v.ny : -v.ny;
          const s = (v.x * tx + v.y * ty) / tl;
          lo = Math.min(lo, s); hi = Math.max(hi, s);
          cx += v.x / touches.length; cy += v.y / touches.length;
        }
        this.knock(A, B, nx, ny);
        this.rub(A, B, dt);
        A.load = B.load = 1;
        if (fingers.has(A) !== fingers.has(B)) (fingers.has(A) ? B : A).brace = 1;
        this.thin(pair, (hi - lo) / small, dt);
        if (pair.gone >= 1 && A.cool <= 0 && B.cool <= 0) due.push({ pair, x: cx, y: cy, speed: -vn });
        else this.lean(A, B, touches, touch);
      }
    }
    for (const { pair, x, y, speed } of due) {
      if (this.drops.includes(pair.a) && this.drops.includes(pair.b)) this.merge(pair.a, pair.b, x, y, speed);
    }
    for (const [key, q] of this.pairs) {
      if (q.seen === this.time) continue;
      this.thin(q, 0, dt);
      if (q.gone <= 0 || !this.drops.includes(q.a) || !this.drops.includes(q.b)) this.pairs.delete(key);
    }
  }

  /**
   * A blow harder than tension can take up would splash the drops flat. What is over is passed on
   * between them whole, as between billiard balls; (nx, ny) points from A to B.
   */
  private knock(A: Drop, B: Drop, nx: number, ny: number) {
    const l = Math.hypot(nx, ny);
    if (l < 1e-6) return;
    nx /= l; ny /= l;
    const most = this.params.squash * Math.sqrt(Math.min(this.liquid(A).sigma, this.liquid(B).sigma) / Math.min(A.r, B.r));
    const over = (A.vx - B.vx) * nx + (A.vy - B.vy) * ny - most;
    if (over <= 0) return;
    const m = A.shown + B.shown, a = (over * B.shown) / m, b = (over * A.shown) / m;
    A.push(-a * nx, -a * ny);
    B.push(b * nx, b * ny);
  }

  /** Drops that lie against each other rub: slow sliding and rolling dies out, quick passes hardly feel it. */
  private rub(A: Drop, B: Drop, dt: number) {
    const x = A.vx - B.vx, y = A.vy - B.vy, m = A.shown + B.shown;
    const k = 1 - Math.exp(-this.params.rub * (1 - smooth(40, 200, Math.hypot(x, y))) * dt);
    A.push((-x * k * B.shown) / m, (-y * k * B.shown) / m);
    B.push((x * k * A.shown) / m, (y * k * A.shown) / m);
  }

  /** Moves the film between two drops on: `flat` is how hard they press. */
  private thin(q: Pair, flat: number, dt: number) {
    const p = this.params;
    if (flat > 0 && p.airFilm < 0.01) { q.gone = 1; return; }
    // The further it has thinned the less it takes to finish.
    const firm = p.firm * (1 - 0.3 * q.gone), press = smooth(firm, firm + 0.3, flat);
    // Beads have next to no film: crumbs of a break are taken up at a touch.
    const time = Math.max(p.airFilm * smooth(BEAD, 20, Math.min(q.a.r, q.b.r)), 0.05);
    const bead = flat > 0 ? 1 - smooth(BEAD, 14, Math.min(q.a.r, q.b.r)) : 0;
    const go = Math.max(press, bead);
    q.gone = clamp(q.gone + dt * (go / time - (1 - go) / 0.3), 0, 1);
  }

  /** Drops at rest against each other move as one, or their own idle drifts would rub them. */
  private cluster() {
    const pairs = this.resting.slice();
    while (pairs.length) {
      const group = this.gather(pairs);
      let calm = Infinity, m = 0, vx = 0, vy = 0;
      for (const d of group) {
        calm = Math.min(calm, d.calm);
        m += d.shown; vx += d.vx * d.shown; vy += d.vy * d.shown;
      }
      for (const d of group) d.calm = calm;
      if (calm < CALM) continue;
      const lead = [...group][0];
      for (const d of group) { d.vx = vx / m; d.vy = vy / m; d.lead = lead; }
    }
  }

  /** Takes one group of drops that hang together out of a list of pairs. */
  private gather(pairs: [Drop, Drop][]): Set<Drop> {
    const group = new Set(pairs.pop()!);
    for (let k = pairs.length - 1; k >= 0; k--) {
      if (!group.has(pairs[k][0]) && !group.has(pairs[k][1])) continue;
      for (const d of pairs.splice(k, 1)[0]) group.add(d);
      k = pairs.length;
    }
    return group;
  }

  private merge(A: Drop, B: Drop, x: number, y: number, speed: number) {
    const P = A.loops[0], Q = B.loops[0];
    // The two flows must agree along the seam or they shear the new body apart there: sliding past
    // each other ends at once, closing in goes on as a squash. Momentum is kept.
    const m = A.shown + B.shown;
    const ux = (A.vx * A.shown + B.vx * B.shown) / m, uy = (A.vy * A.shown + B.vy * B.shown) / m;
    const cl = Math.max(Math.hypot(B.x - A.x, B.y - A.y), 1e-6);
    const nx = (B.x - A.x) / cl, ny = (B.y - A.y) / cl;
    const wx = A.vx - B.vx, wy = A.vy - B.vy;
    const keep = clamp(wx * nx + wy * ny, -JOIN, JOIN);
    const dx = wx - keep * nx, dy = wy - keep * ny;
    A.push((-dx * B.shown) / m, (-dy * B.shown) / m);
    B.push((dx * A.shown) / m, (dy * A.shown) / m);
    // Fine outlines around the contact, so the joint opens at its true width and no wider.
    // (A hard hit flattens them against each other at once; there is nothing fine to see.)
    if (speed < 600) { this.refine(A, x, y); this.refine(B, x, y); }
    // A narrow facing edge on each outline, centred on the point of contact: the bridge starts there.
    const bi = this.facet(P, x, y), bj = this.facet(Q, x, y);
    // Only differences of the potential mean anything: line the two up where the drops meet.
    const lift = (P[bi].f + P[(bi + 1) % P.length].f - Q[bj].f - Q[(bj + 1) % Q.length].f) / 2;
    B.each((v) => { v.f += lift; });
    // The new outline is that of both together: what lay against or inside the other is gone.
    const open = (l: Loop, e: number, D: Drop) => {
      const o = [...l.slice(e + 1), ...l.slice(0, e + 1)];
      const shut = (v: Vertex) => D.distance(v.x, v.y) < FILM;
      const most = Math.floor(0.45 * o.length);
      let a = 0, b = 0;
      while (a < most && shut(o[a])) a++;
      while (b < most && shut(o[o.length - 1 - b])) b++;
      return o.slice(a, o.length - b);
    };
    const joined = [...open(P, bi, B), ...open(Q, bj, A)];
    const area = A.area + B.area;
    const big = A.area >= B.area ? A : B;
    const liftR = (A.liftR * A.area + B.liftR * B.area) / area;
    const shown = A.shown + B.shown;
    const holds = [...this.grabs.values()].filter((g) => g.id >= 0 && (g.drop === A || g.drop === B));
    const parts = [A, B].map((d) => ({ loop: d.loops[0], x: d.x, y: d.y, r: d.r, g: holds.find((g) => g.drop === d) }));
    big.loops = [joined, ...A.loops.slice(1), ...B.loops.slice(1)];
    big.area = area;
    big.shown = shown;
    big.liftR = liftR;
    big.whole = 0.06;
    big.fresh = 0.04;
    big.young = holds.length ? this.params.undo : 0;
    big.thick = 1 - smooth(200, 700, speed);
    const small = big === A ? B : A;
    for (const g of this.grabs.values()) if (g.drop === small) g.drop = big;
    this.keepWeights(big);
    big.each((v) => { v.ck = 0; v.pl = 0; });
    this.drops.splice(this.drops.indexOf(small), 1);
    big.calm = 0;
    big.measure();
    big.push(ux - big.vx, uy - big.vy);
    // Second thoughts: a finger keeps hold of its own half, and for a moment the desk keeps the other,
    // so pulling back takes the drop out again.
    if (!holds.length || this.params.undo <= 0) return;
    const finger = holds[0].id;
    for (const { loop, x: hx, y: hy, r, g } of parts) {
      if (g) this.half(g, hx, hy, r);
      else {
        const weights = new Map<Vertex, number>();
        for (const v of loop) if (joined.includes(v)) weights.set(v, v.m);
        if (!weights.size) continue;
        const h: Hold = { id: this.holdId--, drop: big, owner: finger, ttl: this.params.undo, stiff: this.params.cling, tx: hx, ty: hy, mx: 0, my: 0, ox: 0, oy: 0, cx: 0, cy: 0, size: r, part: true, weights };
        const m = this.held(h);
        h.ox = h.tx - m.x; h.oy = h.ty - m.y;
        this.half(h, hx, hy, r);
        h.from = { x: holds[0].tx, y: holds[0].ty, stiff: h.stiff };
        this.grabs.set(h.id, h);
      }
    }
  }

  /** A desk grip after a merge lets the liquid be until the finger pulls back, and then holds against it. */
  private resist(g: Hold, from: NonNullable<Hold['from']>) {
    const f = this.grabs.get(g.owner!);
    if (!f) return;
    const h = this.held(g), m = this.held(f);
    const x = h.x + g.cx - m.x - f.cx, y = h.y + g.cy - m.y - f.cy, l = Math.max(Math.hypot(x, y), 1);
    const back = ((from.x - f.tx) * x + (from.y - f.ty) * y) / l;
    if (back <= 0) { from.x = f.tx; from.y = f.ty; }
    g.stiff = from.stiff * smooth(3, 18, back);
    if (g.stiff > 0) return;
    g.tx = h.x + g.ox; g.ty = h.y + g.oy;
  }

  /** Narrows a hold to the half of a fresh merge around (x, y) that was a drop of radius r. */
  private half(g: Hold, x: number, y: number, r: number) {
    const m = this.held(g);
    g.size = 0.7 * r; g.part = true;
    g.cx = x - m.x; g.cy = y - m.y;
  }

  /** Adds points around (x, y) until the outline there is as fine as it gets. */
  private refine(d: Drop, x: number, y: number) {
    const l = d.loops[0], reach = Math.max(0.45 * d.r, 8);
    for (let i = 0; i < l.length && l.length < 280; i++) {
      const a = l[i], b = l[(i + 1) % l.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1.5 * DS_MIN || nearest(a, b, x, y).d > reach) continue;
      const v = between(l, i);
      this.shareHold(d, a, b, v);
      l.splice(i + 1, 0, v);
      i--;
    }
  }

  /** A new point between a and b takes a third of each one's share of any hold. */
  private shareHold(d: Drop, a: Vertex, b: Vertex, v: Vertex) {
    for (const g of this.grabs.values()) if (g.drop === d) {
      const wa = g.weights.get(a) ?? 0, wb = g.weights.get(b) ?? 0;
      g.weights.set(v, (wa + wb) / 3);
      g.weights.set(a, (wa * 2) / 3);
      g.weights.set(b, (wb * 2) / 3);
    }
  }

  /**
   * Cuts a short edge into an outline, centred on its nearest point to (x, y), and returns the
   * edge's index. The points it replaces lie within half its length.
   */
  private facet(l: Loop, x: number, y: number): number {
    let e = 0, s = 0, q = Infinity;
    for (let i = 0; i < l.length; i++) {
      const h = nearest(l[i], l[(i + 1) % l.length], x, y);
      if (h.d < q) { q = h.d; e = i; s = h.s; }
    }
    const n = l.length;
    const half = 1.6;
    // Walk from the nearest point half an edge each way.
    const walk = (dir: 1 | -1) => {
      let i = dir > 0 ? e : (e + 1) % n, t = dir > 0 ? s : 1 - s, left = half;
      for (let k = 0; k < n; k++) {
        const a = l[i], b = l[(i + dir + n) % n];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len * (1 - t) > left) { t += left / len; break; }
        left -= len * (1 - t);
        t = 0;
        i = (i + dir + n) % n;
      }
      const a = l[i], b = l[(i + dir + n) % n];
      const mix = (u: number, w: number) => u + (w - u) * t;
      const v: Vertex = {
        x: mix(a.x, b.x), y: mix(a.y, b.y), vx: mix(a.vx, b.vx), vy: mix(a.vy, b.vy), f: mix(a.f, b.f),
        nx: a.nx, ny: a.ny, m: a.m, w: a.w, co: 0, cu: 0, ck: 0, on: false, pl: 0,
      };
      return { v, next: b };
    };
    const back = walk(-1), fore = walk(1);
    // Keep everything from the point after the edge round to the point before it.
    const i0 = l.indexOf(fore.next), kept: Loop = [];
    for (let k = 0; k < n; k++) { const v = l[(i0 + k) % n]; kept.push(v); if (v === back.next) break; }
    l.splice(0, l.length, fore.v, ...kept, back.v);
    return l.length - 1;
  }

  /** Drops that touch without joining press on each other's outline. */
  private lean(A: Drop, B: Drop, touches: Touch[], gap: number) {
    const a = A.r / (A.r + B.r);
    for (const { v, u, w, s, d, onA } of touches) {
      // The surface they share moves at a speed between theirs, nearer the heavier one's.
      const vu = v.vx * v.nx + v.vy * v.ny;
      const vo = (u.vx * (1 - s) + w.vx * s) * v.nx + (u.vy * (1 - s) + w.vy * s) * v.ny;
      const k = onA ? a : 1 - a;
      lean(v, onA ? A.r : B.r, gap - d, vu * k + vo * (1 - k), true);
    }
  }

  private integrate(d: Drop, dt: number) {
    const p = this.params;
    const holds = [...this.grabs.values()].filter((g) => g.drop === d);
    let ax = 0, ay = 0;
    if (!holds.some((g) => g.id >= 0) && !this.reducedMotion && p.drift > 0) {
      const t = this.time * 0.13;
      const q = 0.006, e = d.lead;
      ax = (Math.sin(e.y * q + t * 1.7 + e.hue * 6.28) + Math.sin((e.x + e.y) * q * 0.7 - t)) * p.drift * 9;
      ay = (Math.cos(e.x * q - t * 1.3 + e.hue * 3.1) + Math.cos((e.x - e.y) * q * 0.6 + t * 0.8)) * p.drift * 9;
    }
    // A drop at rest in its own shape only glides: no solve, and nothing that could make it tremble.
    if (d.calm >= CALM) {
      const k = Math.exp(-p.friction * dt);
      const vx = (d.vx + ax * dt) * k, vy = (d.vy + ay * dt) * k;
      d.each((v) => { v.vx = vx; v.vy = vy; v.f = vx * (v.x - d.x) + vy * (v.y - d.y); v.x += vx * dt; v.y += vy * dt; });
      return;
    }
    if (d.r < BEAD || d.mending) {
      this.bead(d, dt, ax, ay, holds);
      return;
    }
    const { sigma, nu, soft, quick } = this.liquid(d);
    // Holds: damped springs whose acceleration fills the part they hold. A grip is only so firm:
    // past some pressure on the lump it slips, and the liquid catches up.
    const firm = (p.grip * sigma) / Math.max(d.r, 3);
    const pulls = holds.map((g) => {
      const w = 2 * Math.PI * p.dragStiffness * g.stiff;
      const h = this.held(g);
      const den = 1 + 2 * p.dragDamping * w * dt + w * w * dt * dt;
      const k = w * w, c = 2 * p.dragDamping * w;
      const [tx, ty] = this.within(d, g.tx - g.ox, g.ty - g.oy, Math.min(0.85 * d.r, 0.6 * g.size));
      const px = (k * (tx - h.x) + c * (g.mx - h.vx)) / den;
      const py = (k * (ty - h.y) + c * (g.my - h.vy)) / den;
      const force = Math.hypot(px, py), most = (p.press * sigma) / (d.r * d.r * Math.max(d.load, 1e-3));
      const f = Math.min(g.part ? firm / Math.max(force * g.size, firm) : 1, g.id >= 0 ? most / Math.max(force, most) : 1);
      // A finger far ahead of its drop does not yank it past the top speed.
      const nx = h.vx + px * f * dt, ny = h.vy + py * f * dt;
      const q = Math.min(1, TOP / Math.max(Math.hypot(nx, ny), 1));
      return { g, h, ax: (nx * q - h.vx) / dt, ay: (ny * q - h.vy) / dt };
    });
    // A quick drop stretches along its way: `long` of its radius, held against tension, which pulls it
    // round again (as the wobble it is) when it slows down or hits something.
    const v2 = d.vx * d.vx + d.vy * d.vy;
    const long = this.reducedMotion ? 0 : 0.35 * p.jelly * (1 - d.load);
    let far = 0;
    if (long > 0 && v2 > 100) for (const v of d.loops[0]) far = Math.max(far, Math.hypot(v.x - d.x, v.y - d.y));
    const s = ((1 - smooth(long + 0.1, long + 0.35, far / d.r - 1)) * long * 6 * sigma) / (d.r * (d.r + soft) ** 2) / (v2 + 700 * 700);
    const sx = (s * (d.vx * d.vx - d.vy * d.vy)) / 2, sy = s * d.vx * d.vy;
    const field = (x: number, y: number) => {
      const qx = x - d.x, qy = y - d.y;
      let f = ax * qx + ay * qy + sx * (qx * qx - qy * qy) + 2 * sy * qx * qy;
      for (const { g, h, ax: gx, ay: gy } of pulls) {
        f += lumpField(x - h.x - g.cx, y - h.y - g.cy, g.size, gx, gy);
      }
      return f;
    };
    // Drawn out, thick liquid also gets thinner, or honey would never let go.
    // (No more pressure than a step can follow: a liquid of high tension needs little help.)
    const give = Math.min(p.tear * this.stretch(d, holds, sigma), HELP / sigma);
    this.forces.sigma = sigma;
    this.forces.nu = nu / (1 + 0.5 * give);
    this.forces.pinch = p.pinch * (1 + give) * (1 - d.snap);
    this.forces.soft = soft;
    this.forces.drag = p.friction + this.brace(d) + 10 * smooth(1200, TOP, Math.hypot(d.vx, d.vy));
    this.forces.ux = d.vx;
    this.forces.uy = d.vy;
    this.forces.quick = quick;
    this.forces.field = field;
    const outer = d.loops[0], body = [outer];
    const before = loopArea(outer), was = outer.map((v) => [v.x, v.y]);
    const ok = flow(body, dt, this.forces);
    if (!ok || Math.abs(loopArea(outer) - before) > 0.05 * d.shown + 20) {
      // Rare: a scrap torn thin, or a very rough throw. It rounds up as one body, smoothly.
      this.repairs++;
      d.mending = true;
      return;
    }
    d.jx += this.forces.jx;
    d.jy += this.forces.jy;
    const { ux, uy } = this.forces, x = d.x + ux * dt, y = d.y + uy * dt;
    unzigzag(outer, 1);
    this.closeHoles(d, dt);
    // Whatever area the step gained or lost by rounding goes back in evenly along the outline.
    let len = 0;
    for (const v of outer) len += v.m;
    const fix = clamp((d.shown - d.outlineArea()) / Math.max(len, 1), -1, 1);
    for (const v of outer) { v.x += v.nx * fix; v.y += v.ny * fix; }
    d.settle(x, y, ux, uy);
    // How fast the shape itself changes: sliding of points along it is nothing to see.
    let stir = 0;
    outer.forEach((v, i) => { stir = Math.max(stir, Math.abs(((v.x - was[i][0]) / dt - ux) * v.nx + ((v.y - was[i][1]) / dt - uy) * v.ny)); });
    d.calm = stir < (d.load > 0.01 ? 1.5 : 0.6) && !holds.length ? d.calm + dt : 0;
  }

  /**
   * How much a pull helps the neck give way: from 0 up to 1 as the drop is drawn out past the length
   * two drops have that just joined, more when it is yanked. While a merge is young, pulling back
   * out counts from the start.
   */
  private stretch(d: Drop, holds: Hold[], sigma: number): number {
    let far = 0, out = 0, fast = 0;
    for (const g of holds) if (g.part) {
      if (!far) for (const v of d.loops[0]) far = Math.max(far, Math.hypot(v.x - d.x, v.y - d.y) / d.r);
      const h = this.held(g), x = h.x + g.cx - d.x, y = h.y + g.cy - d.y;
      const away = ((h.vx - d.vx) * x + (h.vy - d.vy) * y) / Math.max(Math.hypot(x, y), 1);
      fast = Math.max(fast, away);
      if (g.id >= 0) out = Math.max(out, smooth(0, 60, away) * smooth(0, 0.3, d.young));
    }
    // Against the speed at which tension closes a neck by itself.
    const yank = Math.min((YANK * fast) / Math.sqrt(sigma / d.r), 3);
    return Math.max(smooth(1.4, 1.8, far), out * smooth(1.05, 1.3, far)) * (1 + yank);
  }

  /** Where a drop pulled towards (x, y) can get, keeping `gap` from every wall: a finger presses it
   *  against the glass, not through it, and it stays on its own side until the way is clear. */
  private within(d: Drop, x: number, y: number, gap: number): [number, number] {
    const { w, h } = this.bounds;
    for (const o of this.obstacles) {
      let shut = false;
      for (let k = 1; k <= 12 && !shut; k++) shut = boxAt(o, d.x + ((x - d.x) * k) / 12, d.y + ((y - d.y) * k) / 12).d < o.pad + 0.8 * gap;
      if (!shut) continue;
      const b = boxAt(o, d.x, d.y), flat = Math.abs(b.ny) >= Math.abs(b.nx);
      const sx = flat ? 0 : Math.sign(b.nx), sy = flat ? Math.sign(b.ny) : 0;
      const short = (flat ? o.hh : o.hw) + o.pad + gap - ((x - o.x) * sx + (y - o.y) * sy);
      if (short > 0) { x += sx * short; y += sy * short; }
    }
    return [clamp(x, Math.min(gap, w / 2), Math.max(w - gap, w / 2)), clamp(y, Math.min(gap, h / 2), Math.max(h - gap, h / 2))];
  }

  /** A bead moves as one body and rounds up smoothly from whatever shape it broke off in. */
  private bead(d: Drop, dt: number, ax: number, ay: number, holds: Hold[]) {
    const p = this.params;
    const f = Math.exp(-(p.friction + this.brace(d)) * dt);
    let vx = (d.vx + ax * dt) * f, vy = (d.vy + ay * dt) * f;
    for (const g of holds) {
      const w = 2 * Math.PI * p.dragStiffness;
      const den = 1 + 2 * p.dragDamping * w * dt + w * w * dt * dt;
      vx = (vx + w * w * (g.tx - d.x) * dt) / den;
      vy = (vy + w * w * (g.ty - d.y) * dt) / den;
    }
    // Pressed from several sides at once, the answers must not add up to a leap.
    const wx = vx, wy = vy;
    let on = false;
    d.each((v) => {
      if (v.ck <= 0) return;
      const over = vx * v.nx + vy * v.ny - v.cu + v.co;
      if (over <= 0) return;
      vx -= over * v.nx; vy -= over * v.ny;
      on ||= v.on;
    });
    const leap = Math.min(1, (Math.hypot(wx, wy) * 2 + 200) / Math.max(Math.hypot(vx - wx, vy - wy), 1));
    vx = wx + (vx - wx) * leap; vy = wy + (vy - wy) * leap;
    if (on) { d.jx += (vx - wx) * d.shown; d.jy += (vy - wy) * d.shown; }
    const q = Math.hypot(vx, vy);
    if (q > TOP) { vx *= TOP / q; vy *= TOP / q; }
    // Each point heads for its own place on the circle, by its share of the way round.
    const l = d.loops[0];
    d.loops = [l];
    let len = 0;
    for (let i = 0; i < l.length; i++) len += Math.hypot(l[(i + 1) % l.length].x - l[i].x, l[(i + 1) % l.length].y - l[i].y);
    let c = 0, s = 0, t = 0;
    const turn = l.map((v, i) => {
      const a = (2 * Math.PI * t) / Math.max(len, 1e-6);
      const x = v.x - d.x, y = v.y - d.y;
      c += x * Math.cos(a) + y * Math.sin(a);
      s += y * Math.cos(a) - x * Math.sin(a);
      t += Math.hypot(l[(i + 1) % l.length].x - v.x, l[(i + 1) % l.length].y - v.y);
      return a;
    });
    const a0 = Math.atan2(s, c), k = 1 - Math.exp(-dt * Math.min(60, 1200 / d.r)), r = d.r;
    let off = 0;
    l.forEach((v, i) => {
      const x = d.x + r * Math.cos(a0 + turn[i]), y = d.y + r * Math.sin(a0 + turn[i]);
      off = Math.max(off, Math.hypot(x - v.x, y - v.y));
      v.x += (x - v.x) * k + vx * dt;
      v.y += (y - v.y) * k + vy * dt;
      v.vx = vx; v.vy = vy;
      v.f = vx * (v.x - d.x) + vy * (v.y - d.y);
      v.nx = Math.cos(a0 + turn[i]); v.ny = Math.sin(a0 + turn[i]);
      v.m = len / l.length;
    });
    if (off < 0.3) d.mending = false;
    d.calm = 0;
  }

  /** Screen edges and toolbar glass press on the outline that reaches them. */
  private walls(d: Drop, dt: number) {
    const { w, h } = this.bounds;
    // Past an edge by more than a graze (a resize, a hard throw): the drop comes back whole.
    const back = (over: number) => Math.max(0, over - 5);
    const bx = d.x1 - d.x0 < w ? back(-d.x0) - back(d.x1 - w) : 0;
    const by = d.y1 - d.y0 < h ? back(-d.y0) - back(d.y1 - h) : 0;
    if (bx || by) {
      d.move(clamp(bx, -24, 24), clamp(by, -24, 24));
      d.push(bx * d.vx < 0 ? -d.vx : 0, by * d.vy < 0 ? -d.vy : 0);
      d.calm = 0;
    }
    const far = Math.max(Math.hypot(d.vx, d.vy), 200) * dt + 4;
    const near = this.obstacles.filter((o) => d.x0 < o.x + o.hw + o.pad + far && d.x1 > o.x - o.hw - o.pad - far && d.y0 < o.y + o.hh + o.pad + far && d.y1 > o.y - o.hh - o.pad - far);
    if (!near.length && d.x0 > far && d.y0 > far && d.x1 < w - far && d.y1 < h - far) return;
    // (nx, ny) points out of the wall; depth is how far past it the point is.
    const stop = (v: Vertex, nx: number, ny: number, depth: number) => {
      const vn = v.vx * nx + v.vy * ny;
      if (depth - vn * dt < 0) return;
      d.calm = 0;
      if (-(v.nx * nx + v.ny * ny) > 0.15) { lean(v, d.r, depth, 0, false); d.load = 1; }
    };
    d.each((v) => {
      stop(v, 1, 0, -v.x);
      stop(v, -1, 0, v.x - w);
      stop(v, 0, 1, -v.y);
      stop(v, 0, -1, v.y - h);
    });
    for (const o of near) {
      let deep = 0;
      d.each((v) => { deep = Math.max(deep, o.pad - boxAt(o, v.x, v.y).d); });
      // Caught under a menu that opened over it: the whole drop slides out, in its own shape.
      if (deep > 10 || d.contains(o.x, o.y)) {
        const b = boxAt(o, d.x, d.y);
        // Out of the nearest side that has room for it.
        let nx = b.nx, ny = b.ny;
        const up = o.y - o.hh - o.pad > d.y1 - d.y0, down = h - o.y - o.hh - o.pad > d.y1 - d.y0;
        if (nx > 0.7 && o.x + o.hw + o.pad + d.x1 - d.x0 > w || nx < -0.7 && o.x - o.hw - o.pad - d.x1 + d.x0 < 0 || ny > 0.7 && !down) { nx = 0; ny = up || !down ? -1 : 1; }
        // As fast as it is still deep, so it comes to rest beside the glass and is not flung away.
        const vn = d.vx * nx + d.vy * ny, by = clamp(8 * deep, 0, 700) - vn;
        d.push(nx * by * 0.2, ny * by * 0.2);
        d.calm = 0;
        continue;
      }
      d.each((v) => { const b = boxAt(o, v.x, v.y); stop(v, b.nx, b.ny, o.pad - b.d); });
    }
  }

  // ------------------------------------------------------------ packing for the GPU

  /**
   * Writes every outline as segments (x0, y0, x1, y1), refined along the cubic through its points
   * so the glass edge has no facets, and returns one entry per drop.
   */
  pack(out: Float32Array): DrawItem[] {
    const items: DrawItem[] = [];
    const G = MAX_SEGS * 4;
    let k = 0, g = 0;
    // A group: centre and radius of the circle around it, first segment * 16 + count.
    const group = (from: number, to: number) => {
      const i = from * 4, j = (to - 1) * 4 + 2;
      const cx = (out[i] + out[j]) / 2, cy = (out[i + 1] + out[j + 1]) / 2;
      let r = 0;
      for (let s = from; s < to; s++) r = Math.max(r, Math.hypot(out[s * 4] - cx, out[s * 4 + 1] - cy));
      out.set([cx, cy, r, from * 16 + to - from], G + g++ * 4);
    };
    for (const d of this.drops) {
      const start = k, first = g;
      for (const l of d.loops) {
        let open = k;
        const n = l.length;
        for (let i = 0; i < n; i++) {
          const p = l[(i + n - 1) % n], a = l[i], b = l[(i + 1) % n], q = l[(i + 2) % n];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          const lp = Math.hypot(a.x - p.x, a.y - p.y), lq = Math.hypot(q.x - b.x, q.y - b.y);
          const ta = len / Math.max(lp + len, 1e-6), tb = len / Math.max(lq + len, 1e-6);
          const ax = (b.x - p.x) * ta, ay = (b.y - p.y) * ta, bx = (q.x - a.x) * tb, by = (q.y - a.y) * tb;
          // Short enough that its chord strays less than 1/40 px from the curve.
          const bend = Math.hypot(ax - bx, ay - by) / Math.max(len, 1e-6);
          const m = clamp(Math.ceil(Math.sqrt(len * bend * 5)), 1, 8);
          let px = a.x, py = a.y;
          for (let s = 1; s <= m && k < MAX_SEGS; s++) {
            const t = s / m, t2 = t * t, t3 = t2 * t;
            const h0 = 2 * t3 - 3 * t2 + 1, h1 = t3 - 2 * t2 + t, h2 = 3 * t2 - 2 * t3, h3 = t3 - t2;
            const x = s === m ? b.x : h0 * a.x + h1 * ax + h2 * b.x + h3 * bx;
            const y = s === m ? b.y : h0 * a.y + h1 * ay + h2 * b.y + h3 * by;
            out[k * 4] = px; out[k * 4 + 1] = py; out[k * 4 + 2] = x; out[k * 4 + 3] = y;
            px = x; py = y;
            k++;
            if (k - open === GROUP && g < MAX_GROUPS) { group(open, k); open = k; }
          }
        }
        if (k > open && g < MAX_GROUPS) group(open, k);
      }
      items.push({ start, count: k - start, first, groups: g - first, x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, liftR: Math.max(d.liftR, 1), rise: smooth(0, 1, d.shown / d.area), hue: d.hue, mate: null, join: 0 });
    }
    // Drops about to join take on the look of the drop they will be, each with the neighbour it is
    // closest to joining.
    for (const q of [...this.pairs.values()].sort((a, b) => b.gone - a.gone)) {
      const i = this.drops.indexOf(q.a), j = this.drops.indexOf(q.b);
      if (q.gone <= 0 || i < 0 || j < 0 || items[i].mate || items[j].mate) continue;
      const A = items[i], B = items[j];
      // The crease is as wide as 1 - k, so it narrows evenly to nothing.
      const k = 1 - (1 - q.gone) ** 2;
      const r = Math.max((q.a.liftR * q.a.area + q.b.liftR * q.b.area) / (q.a.area + q.b.area), 1);
      const hue = q.a.area >= q.b.area ? A.hue : B.hue;
      A.mate = B; B.mate = A;
      for (const o of [A, B]) { o.join = k; o.liftR += (r - o.liftR) * k; o.hue += (hue - o.hue) * k; }
    }
    return items;
  }
}
