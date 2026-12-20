// Color helpers. All shader inputs are linear sRGB.

export type RGB = [number, number, number];

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hex(h: string): RGB {
  const n = parseInt(h.replace('#', ''), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Hue (deg) + saturation to a linear color of fixed luminance-ish brightness, for liquid tints. */
export function hueSat(hueDeg: number, s: number): RGB {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const f = (k: number) => {
    const x = (k + h) % 6;
    return 1 - Math.max(0, Math.min(x, 4 - x, 1));
  };
  const rgb: RGB = [f(5), f(3), f(1)];
  return [1 - s * (1 - rgb[0]), 1 - s * (1 - rgb[1]), 1 - s * (1 - rgb[2])];
}
