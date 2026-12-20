// Materials: presets over the glass, color, light, shadow and liquid parameters. Each preset
// starts from the defaults (Clear), so switching always lands on the same look; the app morphs
// between them so glass can turn to honey or mercury in place.

import { defaultParams, PARAM_KEYS, type ParamKey, type Params } from './params';

export interface Material {
  id: string;
  label: string;
  note: string;
  /** CSS background of the menu swatch. */
  swatch: string;
  values: Partial<Params>;
}

export const MATERIALS: Material[] = [
  {
    id: 'clear',
    label: 'Clear',
    note: 'Crisp glass',
    swatch: 'radial-gradient(circle at 34% 30%, #fff 0 14%, rgba(255,255,255,0) 34%), radial-gradient(circle at 60% 66%, rgba(140,160,200,0.18), rgba(140,160,200,0.04) 70%)',
    values: {},
  },
  {
    id: 'frost',
    label: 'Frost',
    note: 'Blurred, soft light',
    swatch: 'radial-gradient(circle at 36% 30%, #fff 0 18%, #eef1f4 46%, #d7dce2 100%)',
    values: {
      frost: 2.4, edgeClarity: 0.82, dispersion: 0.22, tintAmount: 0.16, vibrancy: 0.25, brightness: 0.05,
      reflection: 0.75, spill: 0.55, roughness: 0.12, specular: 0.9, edgeDark: 0.08, profile: 0.18, scatter: 0.22,
      thickness: 0.42, caustics: 0.25, shadow: 0.24,
    },
  },
  {
    id: 'water',
    label: 'Water',
    note: 'Light and quick',
    swatch: 'radial-gradient(circle at 34% 30%, #fff 0 12%, #bfe6ff 36%, #5fb4ea 100%)',
    values: {
      ior: 1.333, dispersion: 0.18, thickness: 0.36, profile: 0.32, liquidHue: 192, liquidSat: 0.35, density: 0.22,
      tintAmount: 0, vibrancy: 0.12, reflection: 1, roughness: 0.04, specular: 1.6, edgeDark: 0.1, caustics: 0.8,
      tension: 3.4, viscosity: 0.07, mergeTime: 0.13, neckStretch: 8, satellite: 0.55, threadPull: 2200,
      bounceSpeed: 500, friction: 0.7, restitution: 0.64, stretch: 0.24,
    },
  },
  {
    id: 'honey',
    label: 'Honey',
    note: 'Slow, long golden threads',
    swatch: 'radial-gradient(circle at 34% 30%, #fff6d8 0 10%, #ffc24a 38%, #b86a00 100%)',
    values: {
      ior: 1.49, dispersion: 0.35, thickness: 0.5, profile: 0.3, liquidHue: 36, liquidSat: 0.92, density: 1.5, scatter: 0.55,
      tintAmount: 0.02, vibrancy: 0.3, brightness: 0.04, reflection: 0.85, roughness: 0.07, specular: 1.4,
      edgeDark: 0.22, caustics: 0.75,
      tension: 1.5, viscosity: 0.62, mergeTime: 0.55, neckStretch: 50, threadPull: 500, satellite: 0.12, splitSpeed: 260,
      dragStiffness: 6.5, dragDamping: 1, stretch: 0.12, teardrop: 0.02, friction: 3.2, restitution: 0.12,
      bounceSpeed: 2600, attraction: 0.4, drift: 0.12,
    },
  },
  {
    id: 'mercury',
    label: 'Mercury',
    note: 'Liquid metal beads',
    swatch: 'radial-gradient(circle at 34% 28%, #fff 0 10%, #c9ced6 30%, #5d636c 72%, #c3c8d0 100%)',
    values: {
      metal: 1, dispersion: 0, thickness: 0.62, profile: 0.7, reflection: 1.15, specular: 2.4, roughness: 0.035,
      rimLight: 0.5, edgeDark: 0, tintAmount: 0, glow: 0.35, shadow: 0.42, caustics: 0, contact: 0.35,
      tension: 4.2, viscosity: 0.09, mergeTime: 0.1, neckStretch: 6, satellite: 0.62, threadPull: 3500,
      bounceSpeed: 440, restitution: 0.7, friction: 0.6, stretch: 0.16, attraction: 0.55, reach: 16,
    },
  },
  {
    id: 'bubble',
    label: 'Bubble',
    note: 'Soap film, nearly weightless',
    swatch: 'conic-gradient(from 200deg, #ffd0f0, #c8f0ff, #e0ffd0, #fff0c0, #ffd0f0)',
    values: {
      film: 1, ior: 1.04, dispersion: 0, thickness: 0.9, profile: 1, rimWidth: 12, fresnel: 1.35, reflection: 0.55,
      spill: 0.3, edgeDark: 0, tintAmount: 0, specular: 1.6, roughness: 0.03, rimLight: 0.9, shadow: 0.08,
      caustics: 0.12, contact: 0.05, floatHeight: 30,
      tension: 1.8, viscosity: 0.05, mergeTime: 0.12, neckStretch: 5, satellite: 0, bounceSpeed: 380,
      restitution: 0.78, friction: 0.5, drift: 0.7, stretch: 0.18, attraction: 0.1,
    },
  },
];

/** Every key some material sets: switching materials resets these to the preset's values. */
export const MATERIAL_KEYS: ParamKey[] = PARAM_KEYS.filter((k) => MATERIALS.some((m) => k in m.values));

export function materialById(id: string): Material | undefined {
  return MATERIALS.find((m) => m.id === id);
}

/** Full target values of a material for the keys materials control. */
export function materialTarget(m: Material): Partial<Params> {
  const base = defaultParams();
  const out: Partial<Params> = {};
  for (const k of MATERIAL_KEYS) out[k] = m.values[k] ?? base[k];
  return out;
}

/** Smoothly moves params toward a material over `duration` seconds. */
export class MaterialMorph {
  private from: Partial<Params> = {};
  private to: Partial<Params> = {};
  private t = 1;
  private duration = 0.5;

  start(params: Params, target: Partial<Params>, duration: number) {
    this.from = {};
    for (const k of Object.keys(target) as ParamKey[]) this.from[k] = params[k];
    this.to = target;
    this.duration = Math.max(1e-3, duration);
    this.t = duration <= 0 ? 1 : 0;
    if (this.t >= 1) Object.assign(params, target);
  }

  get active() {
    return this.t < 1;
  }

  step(params: Params, dt: number) {
    if (this.t >= 1) return;
    this.t = Math.min(1, this.t + dt / this.duration);
    const e = this.t < 1 ? 1 - Math.pow(1 - this.t, 3) : 1;
    for (const k of Object.keys(this.to) as ParamKey[]) {
      const a = this.from[k]!;
      const b = this.to[k]!;
      params[k] = a + (b - a) * e;
    }
  }

  cancel() {
    this.t = 1;
  }

  /** Stop animating one key (the user took it over in the debug panel). */
  exclude(k: ParamKey) {
    delete this.to[k];
  }
}
