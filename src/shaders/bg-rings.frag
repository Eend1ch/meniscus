// Rings: an op-art field of concentric rings whose stroke weight swells over a slowly drifting
// bulge, so the flat sheet seems to bend. Under glass every ring shows the lens.

#include "common"
#include "bg-common"

uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uAccent;
uniform vec4 uRings;     // cx, cy, period px, outward speed px/s
uniform vec4 uBulge;     // radius px, strength, path radius x, path radius y

// Stripe of duty `duty` at phase `ph` (one period = 1), box-filtered over `fw` phase units.
float stripe(float ph, float duty, float fw) {
  float dist = abs(fract(ph - 0.5 * duty + 0.5) - 0.5);
  float cov = sat((0.5 * duty - dist) / max(fw, 1e-4) + 0.5);
  return mix(cov, duty, sat(fw * 1.6 - 0.35));
}

void main() {
  vec2 p = scenePos();
  float t = uTime;
  vec2 c = uRings.xy;
  float period = uRings.z;
  float r = length(p - c);
  float ph = r / period - t * uRings.w / period;
  float fw = fwidth(ph) * 0.9;

  // The bulge wanders on a slow Lissajous path around the ring centre.
  vec2 bc = c + vec2(uBulge.z * sin(t * 0.071 + 1.3), uBulge.w * sin(t * 0.053));
  vec2 bq = (p - bc) / uBulge.x;
  float b = exp(-dot(bq, bq));
  // A second, weaker swell on the far side keeps the field from looking like a single dimple.
  vec2 bc2 = c - vec2(uBulge.z * 0.8 * cos(t * 0.047), uBulge.w * 1.2 * cos(t * 0.061 + 0.7));
  vec2 bq2 = (p - bc2) / (uBulge.x * 0.7);
  b = max(b, 0.6 * exp(-dot(bq2, bq2)));
  float duty = mix(0.16, 0.16 + 0.66 * uBulge.y, b);

  float ink = stripe(ph, duty, fw);
  vec3 col = mix(uPaper, uInk, ink);

  // A small accent disc marks the centre.
  float dc = (r - period * 0.9) * (uRes.x / uViewCss.x);
  col = mix(col, uAccent, sat(0.5 - dc));

  // Gentle vignette.
  vec2 v = p / uViewCss - 0.5;
  col *= 1.0 - mix(0.05, 0.32, uTheme) * dot(v, v) * 2.0;
  col += uGrain * paper(p) * mix(0.8, 0.3, uTheme);
  fragColor = vec4(max(col, 0.0), 1.0);
}
