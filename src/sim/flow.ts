// Flow inside a drop, solved on its outline alone.
//
// The liquid is incompressible and irrotational, so its velocity is the gradient of a potential f
// that is harmonic inside, and f on the outline decides everything. Its rate of change there is
// Bernoulli's law:   Df/Dt = |u|^2 / 2 - pressure(tension, contact) + potential of outside forces.
// The matching outward speed comes from a boundary-element solve: f = S q, u_n = B q for a source
// strength q along the outline (S: single layer, B: its normal derivative, taken from inside).
// That is what makes a drop behave like liquid and not like a rubber band: pushing one end has to
// move the liquid in between, a narrow waist resists the flow, and momentum is exact.
//
// Tension, viscosity and contact are implicit in the same solve, so it is stable at any stiffness.

export interface FlowNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Velocity potential. */
  f: number;
  /** Outward unit normal and share of the outline's length. */
  nx: number;
  ny: number;
  m: number;
  /** Half-width of the liquid behind this point. */
  w: number;
  /** Contact this step: speed at which to back out of an overlap, normal speed of the surface it rests
   *  on, and stiffness in px (many times the drop's radius holds firm, 0 is free). */
  co: number;
  cu: number;
  ck: number;
  /** Whether that surface is another drop. */
  on: boolean;
  /** Suction of a drop close by, px^2/s^2. */
  pl: number;
}

/** Fastest an outline point may move against the drop as a whole, px/s. A few points reach it for an
 *  instant when drops first join; when much of the outline does, the step is refused. */
const SPEED = 2600;

/** Most outline points one drop may have. */
export const MAX_NODES = 360;

const MM = new Float64Array(MAX_NODES * MAX_NODES);
const S = new Float64Array(MAX_NODES * MAX_NODES);
const B = new Float64Array(MAX_NODES * MAX_NODES);
/** Second derivative of S along the outline. */
const D = new Float64Array(MAX_NODES * MAX_NODES);
const X = new Float64Array(MAX_NODES);
const Y = new Float64Array(MAX_NODES);
const NX = new Float64Array(MAX_NODES);
const NY = new Float64Array(MAX_NODES);
const M = new Float64Array(MAX_NODES);
const H = new Float64Array(MAX_NODES);   // edge to the next node
const K = new Float64Array(MAX_NODES);
const Q = new Float64Array(MAX_NODES);
const F = new Float64Array(MAX_NODES);
const UN = new Float64Array(MAX_NODES);
const THIN = new Float64Array(MAX_NODES);
const VX = new Float64Array(MAX_NODES);
const VY = new Float64Array(MAX_NODES);
const PR = new Int32Array(MAX_NODES);
const NE = new Int32Array(MAX_NODES);
const nodes: FlowNode[] = [];
const I2PI = 1 / (2 * Math.PI);

let segS = 0;
let segX = 0;
let segY = 0;
/** Adds the exact integral of ln r and its gradient at (x, y) over the segment a-b. */
function segment(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const l = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
  if (l < 1e-9) return;
  const tx = (bx - ax) / l, ty = (by - ay) / l;
  const s1 = (ax - x) * tx + (ay - y) * ty;
  const s2 = s1 + l;
  // Normal (ty, -tx); d is the point's signed offset from the segment's line.
  const d = (x - ax) * ty - (y - ay) * tx;
  const r1 = Math.max(s1 * s1 + d * d, 1e-12), r2 = Math.max(s2 * s2 + d * d, 1e-12);
  const l1 = 0.5 * Math.log(r1), l2 = 0.5 * Math.log(r2);
  const an = Math.abs(d) > 1e-9 ? Math.atan2(s2, Math.abs(d)) - Math.atan2(s1, Math.abs(d)) : 0;
  segS += s2 * l2 - s1 * l1 - l + Math.abs(d) * an;
  const gt = l1 - l2;
  const gn = Math.sign(d) * an;
  segX += tx * gt + ty * gn;
  segY += ty * gt - tx * gn;
}

/** Geometry of the outline: normals, lengths, curvature. Returns the node count, or 0 if it is too fine. */
function gather(loops: FlowNode[][]): number {
  let n = 0;
  nodes.length = 0;
  for (const l of loops) {
    if (n + l.length > MAX_NODES) return 0;
    for (let i = 0; i < l.length; i++) {
      nodes.push(l[i]);
      X[n + i] = l[i].x;
      Y[n + i] = l[i].y;
      PR[n + i] = n + ((i + l.length - 1) % l.length);
      NE[n + i] = n + ((i + 1) % l.length);
    }
    n += l.length;
  }
  for (let i = 0; i < n; i++) H[i] = Math.max(Math.hypot(X[NE[i]] - X[i], Y[NE[i]] - Y[i]), 0.05);
  for (let i = 0; i < n; i++) {
    const p = PR[i], e = NE[i];
    const ax = (X[i] - X[p]) / H[p], ay = (Y[i] - Y[p]) / H[p];
    const bx = (X[e] - X[i]) / H[i], by = (Y[e] - Y[i]) / H[i];
    // Tangent of the circle through three points: the nearer neighbour counts more.
    let tx = ax * H[i] + bx * H[p], ty = ay * H[i] + by * H[p];
    const tl = Math.max(Math.hypot(tx, ty), 1e-9);
    tx /= tl; ty /= tl;
    NX[i] = ty;
    NY[i] = -tx;
    M[i] = (H[p] + H[i]) / 2;
    K[i] = Math.atan2(ax * by - ay * bx, ax * bx + ay * by) / M[i];
    const v = nodes[i];
    v.nx = NX[i]; v.ny = NY[i]; v.m = M[i];
  }
  return n;
}

export interface Forces {
  /** Surface tension over density, px^3/s^2, and the weight of the neck's round cross-section. */
  sigma: number;
  pinch: number;
  /** Radius of curvature under which tension stops growing, px: the finest detail the outline has. */
  soft: number;
  /** Viscosity, px^2/s, and drag of the desk, 1/s. */
  nu: number;
  drag: number;
  /** Velocity of the drop as a whole (a step leaves the new one here), and the fastest its liquid may stream inside it, px/s. */
  ux: number;
  uy: number;
  quick: number;
  /** Out: push of other drops during the step, times area. */
  jx: number;
  jy: number;
  /** Potential of outside forces at a point: its gradient is an acceleration. */
  field: (x: number, y: number) => number;
}

/** The part of a point's potential that carries the drop along whole. */
const glide = (v: FlowNode, fx: Forces) => fx.ux * v.x + fx.uy * v.y;

/** One step: updates f, velocities and positions. False, with nothing changed, when the outline is past what the solve can follow. */
export function flow(loops: FlowNode[][], dt: number, fx: Forces): boolean {
  const n = gather(loops);
  if (!n) return false;
  // Lengths are measured in units of the drop's size: the log kernel has no solution at capacity 1.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
  const lnL = Math.log(2 * (x1 - x0 + y1 - y0) + 1);
  for (let i = 0; i < n; i++) {
    const xi = X[i], yi = Y[i], nx = NX[i], ny = NY[i];
    const row = i * n;
    let thin = 0;
    for (let j = 0; j < n; j++) {
      const m = M[j];
      if (j === i) {
        const a = H[PR[i]] / 2, b = H[i] / 2;
        S[row + j] = -I2PI * (a * (Math.log(a) - 1) + b * (Math.log(b) - 1) - m * lnL);
        B[row + j] = 0.5 - (K[i] * m * I2PI) / 2;
        continue;
      }
      const dx = xi - X[j], dy = yi - Y[j];
      const r2 = dx * dx + dy * dy;
      // The same both ways round, so each logarithm is taken once (kept in D until D is needed).
      const ln = j < i ? D[j * n + i] : (D[row + j] = Math.log(r2));
      // Thickness of the liquid behind the point, as an integral over the outline facing it: 1 / w
      // for a thread of half-width w, constant on a circle, and smooth everywhere. (A ray to the
      // far side jumps where a thread meets its drop, and that jump tore the flow.)
      const a = nx * dx + ny * dy;
      const b = -(NX[j] * dx + NY[j] * dy);
      if (a > 0 && b > 0 && j !== PR[i] && j !== NE[i]) thin += (m * a * b) / (r2 * r2);
      if (r2 > 9 * m * m) {
        S[row + j] = -I2PI * m * (0.5 * ln - lnL);
        B[row + j] = (-I2PI * m * a) / r2;
      } else {
        segS = 0; segX = 0; segY = 0;
        const p = PR[j], e = NE[j];
        segment(xi, yi, (X[p] + X[j]) / 2, (Y[p] + Y[j]) / 2, X[j], Y[j]);
        segment(xi, yi, X[j], Y[j], (X[e] + X[j]) / 2, (Y[e] + Y[j]) / 2);
        S[row + j] = -I2PI * (segS - m * lnL);
        B[row + j] = -I2PI * (nx * segX + ny * segY);
      }
    }
    THIN[i] = (4 / Math.PI) * thin;
  }
  // The step is solved in a frame that travels with the drop: there only the motion inside is left, so
  // a small drop carried fast is as steady as one that rests. (On the page's own frame its travel,
  // hundreds of times what tension moves, would leave its rounding errors to the outline.)
  // (S + implicit tension, viscosity and contact) q = potential after this step.
  const ts = dt * dt * fx.sigma;
  // Normal stress of a potential flow: -2 nu f_nn = 2 nu (f_ss + K f_n). It leaves plain gliding alone.
  const tn = 2 * dt * fx.nu;
  const keep = Math.exp(-fx.drag * dt);
  const wx = fx.ux * keep, wy = fx.uy * keep;
  // Streaming faster than `quick` loses the excess to eddies, all of the flow alike so it stays a flow.
  let stir = 0;
  for (let i = 0; i < n; i++) stir = Math.max(stir, Math.hypot(nodes[i].vx - fx.ux, nodes[i].vy - fx.uy));
  const calm = Math.exp((-4 * dt * Math.max(0, stir - fx.quick)) / Math.max(x1 - x0, y1 - y0) * 2);
  for (let i = 0; i < n; i++) {
    const p = PR[i], e = NE[i];
    const cp = 1 / (H[p] * M[i]), ce = 1 / (H[i] * M[i]), cc = cp + ce;
    const a = i * n, b = p * n, c = e * n;
    for (let j = 0; j < n; j++) D[a + j] = S[b + j] * cp + S[c + j] * ce - S[a + j] * cc;
  }
  for (let i = 0; i < n; i++) {
    const p = PR[i], e = NE[i];
    const cp = 1 / (H[p] * M[i]), ce = 1 / (H[i] * M[i]), cc = cp + ce;
    const v = nodes[i];
    const con = v.ck;
    const g = 1 + Math.abs(K[i]) * fx.soft;
    const ti = ts / (g * g);
    const kv = K[i] / g;
    // Bernoulli's u^2 / 2 of the motion inside the drop levels off at `quick`: a jet feeds on that
    // term, and past the speed tension can drive it is only a drawing error feeding itself.
    const rx = v.vx - fx.ux, ry = v.vy - fx.uy, r2 = rx * rx + ry * ry;
    const u2 = r2 / (1 + r2 / (fx.quick * fx.quick));
    const a = i * n, b = p * n, c = e * n;
    for (let j = 0; j < n; j++) {
      MM[a + j] = S[a + j] + con * B[a + j]
        - ti * (B[b + j] * cp + B[c + j] * ce - B[a + j] * cc)
        - tn * (D[a + j] + kv * B[a + j]);
    }
    F[i] = (v.f - glide(v, fx)) * calm * keep + dt * (0.5 * u2 + v.pl + fx.field(X[i], Y[i])
      - fx.sigma * (K[i] / g + (fx.pinch * THIN[i]) / (1 + THIN[i] * fx.soft))) - con * (v.co - v.cu + wx * NX[i] + wy * NY[i]);
    Q[i] = F[i];
  }
  if (!solve(n)) return false;
  let flux = 0, len = 0, mean = 0;
  for (let i = 0; i < n; i++) {
    let s = 0, u = 0;
    const a = i * n;
    for (let j = 0; j < n; j++) { s += S[a + j] * Q[j]; u += B[a + j] * Q[j]; }
    F[i] = s;
    UN[i] = u;
    flux += u * M[i];
    mean += s * M[i];
    len += M[i];
  }
  flux /= len;
  mean /= len;
  // The drop's new velocity as a whole: the mean of a gradient is a boundary integral.
  let area = 0, ux = 0, uy = 0, wild = 0;
  for (let i = 0; i < n; i++) {
    const e = NE[i], f = (F[i] + F[e]) / 2;
    area += ((X[i] - X[0]) * (Y[e] - Y[0]) - (X[e] - X[0]) * (Y[i] - Y[0])) / 2;
    ux += f * (Y[e] - Y[i]);
    uy -= f * (X[e] - X[i]);
  }
  if (!(area > 1)) return false;
  ux = ux / area + wx;
  uy = uy / area + wy;
  // What goes on inside a drop cannot push it along: only outside forces and contact change its
  // velocity as a whole. Softened curvature, the neck's pressure and the limits on streaming do not
  // cancel exactly around the outline, so the balance is kept here and the caller holds the drop to
  // it once the outline has moved.
  let px = 0, py = 0, jx = 0, jy = 0;
  for (let i = 0; i < n; i++) {
    const v = nodes[i];
    const pull = dt * fx.field(X[i], Y[i]) * M[i], rest = -v.ck * (UN[i] + wx * NX[i] + wy * NY[i] + v.co - v.cu) * M[i], suck = dt * v.pl * M[i];
    px += (pull + rest + suck) * NX[i];
    py += (pull + rest + suck) * NY[i];
    const mate = (v.on ? rest : 0) + suck;
    jx += mate * NX[i]; jy += mate * NY[i];
  }
  for (let i = 0; i < n; i++) {
    const p = PR[i], e = NE[i];
    const un = UN[i] - flux;
    const a = H[p], b = H[i];
    const ut = (((F[e] - F[i]) / b) * a + ((F[i] - F[p]) / a) * b) / (a + b);
    VX[i] = wx + un * NX[i] - ut * NY[i];
    VY[i] = wy + un * NY[i] + ut * NX[i];
    const rx = VX[i] - ux, ry = VY[i] - uy, q = Math.hypot(rx, ry);
    if (!(q < 1e6)) return false;
    if (q > SPEED) { wild += M[i]; VX[i] = ux + (rx * SPEED) / q; VY[i] = uy + (ry * SPEED) / q; }
  }
  if (wild > 0.15 * len) return false;
  fx.ux = fx.ux * keep + px / area;
  fx.uy = fx.uy * keep + py / area;
  fx.jx = jx;
  fx.jy = jy;
  for (let i = 0; i < n; i++) {
    const v = nodes[i];
    v.vx = VX[i]; v.vy = VY[i];
    v.x += VX[i] * dt;
    v.y += VY[i] * dt;
    v.f = F[i] - mean + wx * v.x + wy * v.y;
  }
  return true;
}

/**
 * Removes point-to-point zigzag from an outline and its potential (the five-point filter of
 * Longuet-Higgins and Cokelet, 1976). A free surface drawn by points always grows some, since
 * neither tension nor viscosity reaches the shortest wave. Waves over eight points or so pass.
 */
export function unzigzag(l: FlowNode[], amount: number) {
  const n = l.length;
  if (n < 8) return;
  const k = amount / 16;
  for (let i = 0; i < n; i++) { const v = l[i]; X[i] = v.x; Y[i] = v.y; F[i] = v.f; }
  for (let i = 0; i < n; i++) {
    const a = (i + n - 2) % n, b = (i + n - 1) % n, c = (i + 1) % n, d = (i + 2) % n;
    const v = l[i];
    v.x -= k * (X[a] - 4 * X[b] + 6 * X[i] - 4 * X[c] + X[d]);
    v.y -= k * (Y[a] - 4 * Y[b] + 6 * Y[i] - 4 * Y[c] + Y[d]);
    v.f -= k * (F[a] - 4 * F[b] + 6 * F[i] - 4 * F[c] + F[d]);
  }
}

/** Brings the largest entry of column c, from row c down, onto the diagonal. Rows move from column `from` on. */
function pivot(n: number, c: number, from: number): boolean {
  let p = c, best = Math.abs(MM[c * n + c]);
  for (let i = c + 1; i < n; i++) { const a = Math.abs(MM[i * n + c]); if (a > best) { best = a; p = i; } }
  if (!(best > 1e-14)) return false;
  if (p !== c) {
    const a = c * n, b = p * n;
    for (let j = from; j < n; j++) { const t = MM[a + j]; MM[a + j] = MM[b + j]; MM[b + j] = t; }
    const t = Q[c]; Q[c] = Q[p]; Q[p] = t;
  }
  return true;
}

/** Gaussian elimination with partial pivoting on MM, right side and result in Q. Two columns and two
 *  rows are cleared at a time, which touches memory a quarter as often as one by one. */
function solve(n: number): boolean {
  let k = 0;
  for (; k + 1 < n; k += 2) {
    const g = k + 1, kr = k * n, gr = kr + n;
    if (!pivot(n, k, k)) return false;
    const d = 1 / MM[kr + k], top = MM[kr + g];
    for (let i = g; i < n; i++) { const a = i * n; MM[a + g] -= (MM[a + k] *= d) * top; }
    if (!pivot(n, g, k)) return false;
    const e = 1 / MM[gr + g], l = MM[gr + k];
    for (let j = k + 2; j < n; j++) MM[gr + j] -= l * MM[kr + j];
    Q[g] -= l * Q[k];
    const qk = Q[k], qg = Q[g];
    let i = k + 2;
    for (; i + 1 < n; i += 2) {
      const a = i * n, b = a + n;
      const ak = MM[a + k], ag = MM[a + g] * e, bk = MM[b + k], bg = MM[b + g] * e;
      for (let j = k + 2; j < n; j++) {
        const t = MM[kr + j], u = MM[gr + j];
        MM[a + j] -= ak * t + ag * u;
        MM[b + j] -= bk * t + bg * u;
      }
      Q[i] -= ak * qk + ag * qg;
      Q[i + 1] -= bk * qk + bg * qg;
    }
    if (i < n) {
      const a = i * n, ak = MM[a + k], ag = MM[a + g] * e;
      for (let j = k + 2; j < n; j++) MM[a + j] -= ak * MM[kr + j] + ag * MM[gr + j];
      Q[i] -= ak * qk + ag * qg;
    }
  }
  if (k < n && !(Math.abs(MM[k * n + k]) > 1e-14)) return false;
  for (let i = n - 1; i >= 0; i--) {
    let s = Q[i];
    const a = i * n;
    for (let j = i + 1; j < n; j++) s -= MM[a + j] * Q[j];
    Q[i] = s / MM[a + i];
  }
  return true;
}
