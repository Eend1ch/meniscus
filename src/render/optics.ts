// CPU-side optics: spectral tap weights and material packing for the glass shader.

import { hueSat } from '../color';
import type { Params } from '../params';

export const MAX_TAPS = 12;

// Analytic fit of the CIE 1931 color matching functions (Wyman, Sloan & Shirley 2013).
function g(x: number, mu: number, s1: number, s2: number) {
  const t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}
function cie(l: number): [number, number, number] {
  const x = 1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2);
  const y = 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1);
  const z = 1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8);
  return [x, y, z];
}

/** Cauchy dispersion term B/lambda^2 relative to 550 nm, for B = 0.06 um^2 (scaled by the dispersion param in the shader). */
function cauchy(lnm: number) {
  const um = lnm / 1000;
  return 0.06 * (1 / (um * um) - 1 / (0.55 * 0.55));
}

export interface Taps {
  weights: Float32Array; // MAX_TAPS * vec4 (rgb weight, interpolation position)
  span: [number, number];
  count: number;
}

export function computeTaps(n: number): Taps {
  n = Math.max(3, Math.min(MAX_TAPS, Math.round(n)));
  const weights = new Float32Array(MAX_TAPS * 4);
  const lam: number[] = [];
  for (let i = 0; i < n; i++) lam.push(410 + ((i + 0.5) / n) * 280);
  const rgb = lam.map((l) => {
    const [X, Y, Z] = cie(l);
    return [
      Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z),
      Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z),
      Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z),
    ];
  });
  const sum = [0, 0, 0];
  rgb.forEach((c) => c.forEach((v, k) => (sum[k] += v)));
  const first = cauchy(lam[0]);
  const last = cauchy(lam[n - 1]);
  for (let i = 0; i < n; i++) {
    weights[i * 4 + 0] = rgb[i][0] / sum[0];
    weights[i * 4 + 1] = rgb[i][1] / sum[1];
    weights[i * 4 + 2] = rgb[i][2] / sum[2];
    weights[i * 4 + 3] = (cauchy(lam[i]) - first) / (last - first);
  }
  return { weights, span: [first, last], count: n };
}

/** Drop material, laid out as the shader's Mat struct (8 vec4). */
export function packDropMaterial(p: Params, out = new Float32Array(32)): Float32Array {
  const liquid = hueSat(p.liquidHue, p.liquidSat);
  out.set([
    p.ior, p.dispersion, p.thickness, p.capillary,
    p.profile, p.rimWidth, p.rimCurve, p.floatHeight,
    p.frost, p.edgeClarity, p.density, p.vibrancy,
    liquid[0], liquid[1], liquid[2], p.tintAmount,
    p.brightness, p.fresnel, p.reflection, p.spill,
    p.specular, p.roughness, p.rimLight, p.glow,
    p.metal, p.film, p.edgeDark, p.scatter,
    p.crown, 0, 0, 0,
  ]);
  return out;
}

/** Toolbar glass: a frosted slab of fixed thickness (cap = 1 makes height independent of size). */
export function packUiMaterial(p: Params, out = new Float32Array(32)): Float32Array {
  out.set([
    1.5, 0.12, p.uiThickness, 1,
    0, p.uiRimWidth, 2.2, 3,
    p.uiFrost, 0.75, 0, 0.28,
    1, 1, 1, p.uiTint,
    0.02, 1, 0.65, 0.5,
    0.8, 0.12, 0.9, 0.9,
    0, 0, 0.1, 0,
    0, 0, 0, 0,
  ]);
  return out;
}

export function lightVector(azDeg: number, elDeg: number): [number, number, number] {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.cos(az), -Math.cos(el) * Math.sin(az), Math.sin(el)];
}
