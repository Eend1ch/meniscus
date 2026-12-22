// Every tunable number lives here. The debug panel (key D) is generated from this schema,
// materials and quality profiles override subsets, and "copy as JSON" serializes it.

export type Group = 'Glass' | 'Color' | 'Light' | 'Shadow' | 'Liquid' | 'Toolbar' | 'Render';

export interface ParamDef {
  group: Group;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  hint?: string;
}

const p = (group: Group, label: string, value: number, min: number, max: number, step: number, hint?: string): ParamDef => ({
  group, label, value, min, max, step, hint,
});

export const SCHEMA = {
  // --- Glass: geometry and optics of the drops
  ior: p('Glass', 'Index of refraction', 1.47, 1.0, 2.4, 0.01, 'Water 1.33, glass 1.5, diamond 2.4'),
  dispersion: p('Glass', 'Dispersion', 0.45, 0, 1, 0.01, 'Spread of IOR across wavelengths'),
  thickness: p('Glass', 'Thickness', 0.46, 0, 1.6, 0.01, 'Height as a fraction of the capillary length'),
  capillary: p('Glass', 'Capillary length', 110, 10, 400, 1, 'px; bigger drops flatten into slabs beyond this'),
  profile: p('Glass', 'Dome', 0.22, 0, 1, 0.01, '0 = slab with a rim, 1 = full dome'),
  rimWidth: p('Glass', 'Rim width', 18, 2, 90, 1, 'px of bevel for the slab profile'),
  rimCurve: p('Glass', 'Rim curvature', 2.4, 1.2, 6, 0.05, 'Superellipse exponent of the bevel'),
  crown: p('Glass', 'Crown', 0.24, 0, 1, 0.01, 'Share of the height in a gentle dome: the middle magnifies like a lens instead of a flat plate'),
  floatHeight: p('Glass', 'Float height', 14, 0, 90, 1, 'px gap between glass and background'),
  frost: p('Glass', 'Frost', 0, 0, 6, 0.05, 'Blur level seen through the glass'),
  edgeClarity: p('Glass', 'Edge clarity', 0.6, 0, 1, 0.01, 'How much sharper the rim stays when frosted'),
  fresnel: p('Glass', 'Fresnel', 1, 0, 2, 0.01),
  reflection: p('Glass', 'Reflection', 0.9, 0, 2, 0.01, 'Studio environment seen in the surface'),
  spill: p('Glass', 'Content spill', 0.4, 0, 1, 0.01, 'Colors of nearby content caught in the rim'),
  metal: p('Glass', 'Metal', 0, 0, 1, 0.01, 'Mirror-like liquid metal'),
  film: p('Glass', 'Thin film', 0, 0, 1, 0.01, 'Soap-bubble interference colors'),
  edgeDark: p('Glass', 'Edge darkening', 0.14, 0, 1, 0.01, 'Internal reflection darkens the steep rim'),

  // --- Color
  liquidHue: p('Color', 'Liquid hue', 200, 0, 360, 1),
  liquidSat: p('Color', 'Liquid saturation', 0, 0, 1, 0.01),
  density: p('Color', 'Absorption', 0, 0, 3, 0.01, 'Beer-Lambert density: thicker parts get deeper color'),
  scatter: p('Color', 'Scatter', 0, 0, 1, 0.01, 'Light scattered inside a turbid liquid; keeps honey amber over black'),
  tintAmount: p('Color', 'Tint', 0.012, 0, 1, 0.01, 'Mix toward the theme glass tint'),
  vibrancy: p('Color', 'Vibrancy', 0.08, -1, 1, 0.01, 'Saturation of content under glass'),
  brightness: p('Color', 'Brightness', 0.02, -0.5, 0.5, 0.01),

  // --- Light
  lightAz: p('Light', 'Light direction', 122, 0, 360, 1, 'Degrees; 90 is the top of the screen'),
  lightEl: p('Light', 'Light elevation', 52, 5, 89, 1),
  specular: p('Light', 'Specular', 1.3, 0, 4, 0.01),
  roughness: p('Light', 'Roughness', 0.06, 0.02, 0.6, 0.005),
  rimLight: p('Light', 'Rim light', 0.75, 0, 2, 0.01),
  envIntensity: p('Light', 'Environment', 1, 0, 2, 0.01),
  lightFollow: p('Light', 'Follow pointer', 0.22, 0, 1, 0.01, 'Highlights drift with the pointer'),
  glow: p('Light', 'Touch glow', 0.7, 0, 2, 0.01, 'Light that blooms inside glass under a finger'),

  // --- Shadow
  shadow: p('Shadow', 'Shadow', 0.28, 0, 1, 0.01),
  shadowSoft: p('Shadow', 'Softness', 16, 1, 60, 0.5, 'px'),
  shadowDist: p('Shadow', 'Distance', 0.8, 0, 2, 0.01, 'Offset as a fraction of drop height'),
  caustics: p('Shadow', 'Caustics', 0.55, 0, 2, 0.01, 'Light focused by the drop onto the surface'),
  contact: p('Shadow', 'Contact shadow', 0.22, 0, 1, 0.01),

  // --- Liquid: physics
  tension: p('Liquid', 'Wobble frequency', 2.6, 0.5, 8, 0.05, 'Hz for a 60 px drop; smaller drops quiver faster'),
  viscosity: p('Liquid', 'Viscosity', 0.16, 0.02, 1, 0.01, 'Thick liquids merge, wobble and thin out slowly'),
  dragStiffness: p('Liquid', 'Drag stiffness', 11, 2, 30, 0.1, 'Hz of the spring that follows the pointer'),
  dragDamping: p('Liquid', 'Drag damping', 0.78, 0.2, 1.4, 0.01),
  softness: p('Liquid', 'Softness', 5, 1, 20, 0.5, 'px; tension stops growing at bends tighter than this, so joints and breaks flow instead of snapping'),
  pinch: p('Liquid', 'Pinch', 0.9, 0, 1.6, 0.01, 'How strongly a thin neck collapses: its round cross-section squeezes harder the thinner it gets'),
  ease: p('Liquid', 'Joint ease', 1.5, 0, 4, 0.05, 'Extra viscosity right after a merge or a break, so the new corners flow out instead of snapping'),
  settle: p('Liquid', 'Joint settle', 0.14, 0.02, 0.6, 0.01, 's; how long that lasts'),
  airFilm: p('Liquid', 'Air film', 0.35, 0, 1.5, 0.01, 's; drops that touch stay apart until a firm push has squeezed the air out from between them for this long; 0 merges at a touch'),
  firm: p('Liquid', 'Firm push', 0.72, 0.1, 1.5, 0.01, 'How flat drops must press on each other for the film to thin, as a share of the smaller radius'),
  squash: p('Liquid', 'Squash', 0.8, 0.2, 2, 0.05, 'How hard drops may hit each other, as a share of the speed their tension can take up; the rest of a blow sends them off whole'),
  press: p('Liquid', 'Press force', 2, 0.3, 10, 0.1, 'Most a finger can push one drop into another before its own drop slips behind it'),
  rub: p('Liquid', 'Rub', 5, 0, 20, 0.5, '1/s; drops resting against each other stop sliding and rolling this fast'),
  attract: p('Liquid', 'Attraction', 0.5, 0, 3, 0.05, 'Pull between drops that come close: they lean over, touch and cling, but stay two'),
  reach: p('Liquid', 'Attraction reach', 16, 0, 60, 1, 'px; how far that pull is felt'),
  shove: p('Liquid', 'Shove speed', 220, 40, 1000, 10, 'px/s; a drop pushed slower than this slides along in front of the other, faster it is squeezed'),
  tear: p('Liquid', 'Tear ease', 3, 0, 10, 0.1, 'How much harder a neck collapses while the drop is pulled long: higher tears sooner'),
  undo: p('Liquid', 'Second thoughts', 1.2, 0, 4, 0.1, 's after a merge during which the drop under the finger can be pulled straight out again'),
  jelly: p('Liquid', 'Jelly', 0.6, 0, 1, 0.01, 'How far a quick drop stretches along its way; it wobbles back when it stops'),
  tap: p('Liquid', 'Tap jiggle', 130, 0, 400, 5, 'px/s; how hard a tap sets a drop quivering'),
  pullZone: p('Liquid', 'Pull zone', 0.62, 0.2, 1, 0.01, 'Grabbing beyond this share of the radius pulls out a tongue instead of the whole drop'),
  rush: p('Liquid', 'Rush', 0.4, 0.2, 2, 0.05, 'Fastest the liquid streams inside a drop, as a share of what tension can drive'),
  grip: p('Liquid', 'Grip', 8, 1, 40, 0.5, 'Pull a finger can put on a part of a drop before the liquid slips behind it'),
  cling: p('Liquid', 'Cling', 0.8, 0, 2, 0.01, 'How firmly the rest of a drop stays put while its rim is pulled'),
  splitSpeed: p('Liquid', 'Split speed', 480, 100, 2000, 10, 'px/s; how fast the halves of a split pull apart'),
  friction: p('Liquid', 'Friction', 0.85, 0, 8, 0.05, '1/s'),
  drift: p('Liquid', 'Idle drift', 0.32, 0, 1, 0.01),

  // --- Toolbar glass
  uiFrost: p('Toolbar', 'Frost', 3.2, 0, 6, 0.05),
  uiTint: p('Toolbar', 'Tint', 0.34, 0, 1, 0.01),
  uiThickness: p('Toolbar', 'Thickness', 16, 2, 60, 0.5, 'px'),
  uiRimWidth: p('Toolbar', 'Rim width', 14, 2, 40, 0.5, 'px'),
  uiReach: p('Toolbar', 'Reach', 22, 0, 60, 0.5, 'px; how the bar and its menus melt into each other'),
  menuTint: p('Toolbar', 'Menu tint', 0.56, 0, 1, 0.01, 'Menus carry text, so they are more opaque than the bar'),
  menuFrost: p('Toolbar', 'Menu frost', 4.2, 0, 6, 0.05),

  // --- Render
  taps: p('Render', 'Spectral taps', 8, 3, 12, 1, 'Wavelengths sampled for dispersion'),
  renderScale: p('Render', 'Render scale', 1, 0.4, 1, 0.05),
  fieldScale: p('Render', 'Field scale', 1, 0.25, 1, 0.05, 'Resolution of the distance field'),
  shadowRes: p('Render', 'Shadow resolution', 0.5, 0.2, 1, 0.05, 'Texels per CSS px of the soft shadow field'),
  dprCap: p('Render', 'DPR cap', 2, 1, 3, 0.25),
  bgRate: p('Render', 'Background rate', 1, 0.25, 1, 0.05, 'Fraction of each animated background\'s frame rate'),
  autoQuality: p('Render', 'Auto quality', 1, 0, 1, 1, '1: resolution and taps follow the measured frame time'),
  exposure: p('Render', 'Exposure', 1, 0.5, 2, 0.01),
  grain: p('Render', 'Grain', 0.35, 0, 2, 0.01),
  view: p('Render', 'View', 0, 0, 4, 1, '0 final, 1 field, 2 normals, 3 height, 4 refraction'),
} satisfies Record<string, ParamDef>;

export type ParamKey = keyof typeof SCHEMA;
export type Params = Record<ParamKey, number>;

export const PARAM_KEYS = Object.keys(SCHEMA) as ParamKey[];

export function defaultParams(): Params {
  const out = {} as Params;
  for (const k of PARAM_KEYS) out[k] = SCHEMA[k].value;
  return out;
}

export function clampParam(k: ParamKey, v: number): number {
  const d = SCHEMA[k];
  return Math.min(d.max, Math.max(d.min, v));
}

/** Overwrite known keys from a loose object (e.g. pasted JSON); ignores unknown keys and non-numbers. */
export function assignParams(target: Params, src: Record<string, unknown>): number {
  let n = 0;
  for (const k of PARAM_KEYS) {
    const v = src[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      target[k] = clampParam(k, v);
      n++;
    }
  }
  return n;
}
