// Aurora: curtains of light printed through a halftone screen over a mountain ridge. Under
// glass the dots swell into discs, so every lens reads at a glance; a soft glow underneath
// keeps the night sky luminous.

#include "common"
#include "bg-common"

uniform vec3 uSky0;      // zenith
uniform vec3 uSky1;      // horizon
uniform vec3 uRidge;     // near mountain ridge
uniform vec3 uRidge2;    // far mountain ridge
uniform vec3 uInkA;      // hem colour
uniform vec3 uInkB;      // curtain colour
uniform vec3 uInkC;      // high accent
uniform vec4 uScreen;    // pitch px, angle rad, dot gain, glow
uniform vec4 uMode;      // 0 = luminous (dark), 1 = printed (light); stars; ridge height; ink gain

float ppc() { return uRes.x / uViewCss.x; }

// Emission at p (CSS px): curtains with a sharp lower hem that fade upwards, broken into rays.
vec3 aurora(vec2 p) {
  float H = uViewCss.y;
  vec2 q = p / H;
  float t = uTime * 0.06;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float hem = 0.5 + 0.09 * fi
      + 0.07 * sin(q.x * (1.1 + 0.35 * fi) + t * (1.0 + 0.4 * fi) + fi * 2.1)
      + 0.06 * (vnoise(vec2(q.x * 1.7 + fi * 7.3, t * 0.9 + fi * 3.0)) - 0.5);
    float y = q.y - hem;
    float fall = y > 0.0 ? exp(-y * 46.0) : exp(y * (3.0 + 1.5 * fi));
    float rays = 0.4 + 0.6 * vnoise(vec2(q.x * 24.0 + fi * 11.0 + t * 1.4, fi * 5.0));
    rays *= 0.65 + 0.35 * vnoise(vec2(q.x * 6.0 - t * 0.7, 3.0 + fi));
    float hgt = sat(-y * 2.4);
    vec3 c = mix(uInkA, uInkB, smoothstep(0.02, 0.5, hgt));
    c = mix(c, uInkC, smoothstep(0.55, 1.0, hgt) * 0.8);
    acc += c * fall * rays * (1.0 - 0.2 * fi);
  }
  return acc;
}

float ridgeY(float x, float base, float amp, float seed) {
  float H = uViewCss.y;
  float q = x / H;
  float r = base + amp * (0.035 * sin(q * 2.3 + 0.6 + seed) + 0.06 * (fbm(vec2(q * 1.4 + seed, 7.0)) - 0.5) + 0.016 * (vnoise(vec2(q * 9.0, 2.0 + seed)) - 0.5));
  return r * H;
}

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, s, -s, c);
}

void main() {
  vec2 p = scenePos();
  float k = ppc();
  float H = uViewCss.y;
  float printed = uMode.x;

  vec3 sky = mix(uSky0, uSky1, smoothstep(0.0, 0.9, p.y / H));

  // Halftone: one dot per screen cell, sized by the emission at the cell centre.
  float pitch = uScreen.x;
  mat2 R = rot(uScreen.y);
  vec2 g = R * p / pitch;
  vec2 cell = floor(g) + 0.5;
  vec2 cp = transpose(R) * (cell * pitch);
  vec3 e = aurora(cp);
  float I = sat(max(e.r, max(e.g, e.b)) * uMode.w);
  float ridgeAtCell = ridgeY(cp.x, uMode.z - 0.05, 1.3, 4.0);
  I *= 1.0 - smoothstep(ridgeAtCell - 6.0, ridgeAtCell + 2.0, cp.y);
  float rad = 0.5 * sqrt(I) * uScreen.z;
  float dd = (length(g - cell) - rad) * pitch * k;
  float dotCov = sat(0.5 - dd) * step(0.02, rad);
  vec3 hue = e / max(max(e.r, max(e.g, e.b)), 1e-3);

  vec3 glow = aurora(p);
  vec3 col;
  if (printed > 0.5) {
    // Printed: ink dots on paper, with a faint wash of the same inks.
    col = sky * (1.0 - uScreen.w * sat(luma(glow)) * (1.0 - hue * 0.9));
    col = mix(col, hue * 0.7, dotCov * 0.97);
  } else {
    col = sky + glow * uScreen.w + hue * (0.35 + 1.1 * I) * dotCov;
    // A few stars, faint enough to sit behind the curtains.
    vec2 sc = floor(p / 3.0);
    float st = hash21(sc + 31.0);
    if (st > 0.9965) {
      vec2 sp = (sc + 0.5 + (hash22(sc) - 0.5) * 0.6) * 3.0;
      float tw = 0.65 + 0.35 * sin(uTime * (0.7 + st * 3.0) + st * 40.0);
      col += vec3(0.9, 0.93, 1.0) * uMode.y * tw * sat(1.2 - length(p - sp) * k * 0.8) * (1.0 - smoothstep(0.35, 0.8, p.y / H));
    }
  }

  // Two mountain ridges in front of everything: a hazy far one and a solid near one.
  float ry2 = ridgeY(p.x, uMode.z - 0.05, 1.3, 4.0);
  float far = sat(0.5 + (p.y - ry2) * k);
  vec3 farCol = uRidge2;
  if (printed < 0.5) farCol += glow * 0.06 * exp(-(p.y - ry2) * 0.05);
  col = mix(col, farCol, far);
  float ry = ridgeY(p.x, uMode.z, 1.0, 0.0);
  float land = sat(0.5 + (p.y - ry) * k);
  vec3 ridgeCol = uRidge;
  if (printed < 0.5) ridgeCol += glow * 0.04 * exp(-(p.y - ry) * 0.08);
  col = mix(col, ridgeCol, land);

  col += uGrain * paper(p) * mix(0.7, 0.25, 1.0 - printed);
  fragColor = vec4(max(col, 0.0), 1.0);
}
