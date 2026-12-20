// Glass pass: shades every pixel of the canvas.
// Background pixels get the drops' shadows and caustics; glass pixels refract the background
// through a height profile derived from the SDF, with spectral dispersion, frost, absorption,
// Fresnel reflection of a studio environment, highlights, rim light and touch glow.

#include "common"

uniform sampler2D uBg;       // background, linear color, mip chain = blur pyramid
uniform sampler2D uField0;   // d, grad, R
uniform sampler2D uField1;   // height scale, material mix, hue
uniform sampler2D uField2;   // gradient of the local radius
uniform sampler2D uShadow;   // shadow field: d of shapes moved by their own height, R, height scale
uniform vec2 uViewCss;
uniform vec2 uRes;
uniform float uPxPerCss;
uniform float uBgMaxLod;

uniform vec4 uMatA[8];       // drop material
uniform vec4 uMatB[8];       // toolbar material
uniform vec2 uPanel;         // menu tint, menu frost

uniform int uTaps;
uniform vec4 uTapW[MAX_TAPS];    // rgb weight, w = position between the extreme IORs
uniform vec2 uIorSpan;           // IOR offsets of the first and last tap

uniform vec3 uLight;             // direction toward the key light (x right, y down, z to viewer)
uniform vec3 uLightColor;
uniform vec4 uShadowA;           // strength, softness px, caustics, contact
uniform vec4 uShadowB;           // contact radius px, unused
uniform vec4 uEnv;               // intensity, theme (0 light, 1 dark), time, unused
uniform vec3 uTintColor;         // theme glass tint (linear)
uniform vec4 uGlow[4];           // x, y, radius, intensity
uniform int uGlowCount;
uniform float uExposure;
uniform int uP3;
uniform int uView;

out vec4 fragColor;

struct Mat {
  float ior; float disp; float thick; float cap;
  float profile; float rimW; float rimCurve; float floatH;
  float frost; float edgeClarity; float density; float vibrancy;
  vec3 liquid; float tintAmt;
  float bright; float fresnel; float refl; float spill;
  float spec; float rough; float rimLight; float glow;
  float metal; float film; float edgeDark; float scatter;
  float crown;
};

Mat material(float m) {
  vec4 a = mix(uMatA[0], uMatB[0], m);
  vec4 b = mix(uMatA[1], uMatB[1], m);
  vec4 c = mix(uMatA[2], uMatB[2], m);
  vec4 d = mix(uMatA[3], uMatB[3], m);
  vec4 e = mix(uMatA[4], uMatB[4], m);
  vec4 f = mix(uMatA[5], uMatB[5], m);
  vec4 g = mix(uMatA[6], uMatB[6], m);
  vec4 k = mix(uMatA[7], uMatB[7], m);
  return Mat(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w, c.x, c.y, c.z, c.w,
             d.xyz, d.w, e.x, e.y, e.z, e.w, f.x, f.y, f.z, f.w, g.x, g.y, g.z, g.w, k.x);
}

vec2 uvOf(vec2 q) {
  vec2 uv = q / uViewCss;
  return vec2(uv.x, 1.0 - uv.y);
}

// Cubic B-spline filtered fetch of one mip level from four bilinear taps.
vec3 bicubicLevel(vec2 uv, float level) {
  vec2 size = vec2(textureSize(uBg, int(level)));
  vec2 st = uv * size - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / size;
  vec2 h1 = (i + 1.5 + w3 / g1) / size;
  vec3 a = textureLod(uBg, vec2(h0.x, h0.y), level).rgb;
  vec3 b = textureLod(uBg, vec2(h1.x, h0.y), level).rgb;
  vec3 c = textureLod(uBg, vec2(h0.x, h1.y), level).rgb;
  vec3 d = textureLod(uBg, vec2(h1.x, h1.y), level).rgb;
  return g0.y * (g0.x * a + g1.x * b) + g1.y * (g0.x * c + g1.x * d);
}

vec3 bg(vec2 q, float lod) {
  vec2 uv = uvOf(q);
  if (lod < 0.6) return textureLod(uBg, uv, lod).rgb;
  lod = min(lod, uBgMaxLod);
  float l0 = floor(lod);
  vec3 a = bicubicLevel(uv, l0);
  float fr = lod - l0;
  if (fr < 0.02 || l0 + 1.0 > uBgMaxLod) return a;
  return mix(a, bicubicLevel(uv, l0 + 1.0), fr);
}

// Light reaching the background at q: glass shadow ring, focused caustic core, contact shadow.
vec3 surfaceLight(vec2 q, vec3 liquid, float density) {
  float dc = texture(uField0, uvOf(q)).x;
  vec4 sh = texture(uShadow, uvOf(q));
  float hs = sh.z;
  float ds = sh.x;
  float Rs = max(sh.y, 4.0);
  float soft = uShadowA.y;
  float outer = 1.0 - smoothstep(-0.25 * soft, soft, ds);
  float inner = smoothstep(-0.32 * Rs, 0.0, ds);
  // Under a drop the shadow is a ring (light passes through the lens); under flat UI glass it is
  // an even veil, so a rectangle never shows mitred corners in its shadow.
  float ring = outer * mix(0.3, mix(0.12, 1.0, inner * inner), sh.w) * hs;
  float depthN = sat(-ds / Rs);
  // Only curved drops focus light; flat UI slabs would show their medial axis as a cross.
  float core = pow(depthN, 7.0) * hs * sh.w;
  float contact = uShadowA.w * exp(-abs(dc) / uShadowB.x) * smoothstep(-2.0, 0.5, dc);
  float shade = max(1.0 - uShadowA.x * ring - contact, 0.0);
  vec3 tint = mix(vec3(1.0), liquid, sat(density * 0.6));
  return vec3(shade) + uShadowA.z * core * tint * uLightColor * 0.9;
}

vec3 envMap(vec3 r) {
  float theme = uEnv.y;
  float up = -r.y;
  vec3 sky = mix(vec3(1.0, 1.0, 1.0), vec3(0.03, 0.032, 0.04), theme);
  vec3 ground = mix(vec3(0.8, 0.81, 0.82), vec3(0.004, 0.004, 0.006), theme);
  float hz = smoothstep(-0.45, 0.6, up * 0.9 + r.z * 0.35);
  vec3 c = mix(ground, sky, hz);
  // The viewer sits above the desk: the zenith reflection is a dim ceiling, which keeps the centre calm.
  vec3 zenith = mix(vec3(0.3, 0.31, 0.33), vec3(0.008, 0.009, 0.012), theme);
  c = mix(c, zenith, smoothstep(0.55, 0.98, r.z));
  // Strip softbox along the key light, small fill opposite.
  vec3 L = uLight;
  vec3 T = normalize(vec3(-L.y, L.x, 0.0));
  vec3 B = cross(L, T);
  float fwd = dot(r, L);
  vec2 lc = vec2(dot(r, T), dot(r, B));
  float box = (1.0 - smoothstep(0.42, 0.62, abs(lc.x))) * (1.0 - smoothstep(0.08, 0.16, abs(lc.y))) * step(0.0, fwd);
  c += uLightColor * (box * mix(3.2, 4.2, theme) + pow(max(fwd, 0.0), 24.0) * mix(0.3, 0.12, theme));
  vec3 L2 = normalize(vec3(-L.xy, L.z * 0.5));
  float fd = max(dot(r, L2), 0.0);
  c += vec3(pow(fd, 24.0)) * mix(0.9, 1.4, theme);
  return c * uEnv.x;
}

float ggx(float ndh, float a) {
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

// Bevel width: a rim band that never covers the whole drop, so even small drops keep a clear
// window in the middle.
float bevelOf(float R, Mat m) {
  return max(min(0.72 * R, m.rimW + m.profile * R), 1.0);
}

// Height h, slope dh/dt at depth t inside the edge, and dh/dR at that depth.
// Small drops are domes, big ones slabs.
vec3 heightProfile(float t, float R, Mat m) {
  float c = max(m.cap, 1.0);
  float th = tanhSafe(R / c);
  float H = m.thick * m.cap * th;
  float dH = m.thick * m.cap * (1.0 - th * th) / c;
  float bb = m.rimW + m.profile * R;
  float b = max(min(0.72 * R, bb), 1.0);
  float db = b <= 1.0 ? 0.0 : (0.72 * R < bb ? 0.72 : m.profile);
  float u = sat(t / b);
  float om = 1.0 - u;
  float pe = m.rimCurve;
  float s = 1.0 - pow(om, pe);
  float f = pow(max(s, 0.0), 1.0 / pe);
  float fu = pow(max(s, 1e-6), 1.0 / pe - 1.0) * pow(om, pe - 1.0);
  // The crown: a share of the height rises as a gentle dome over the whole drop (depth over
  // radius), so the flat top magnifies what lies under it like a lens. Without it the middle was a
  // flat plate and text under it looked printed on top of the drop.
  // Drops well under the capillary length are domes, as real small drops are; larger ones keep
  // only the crown share and flatten into the slab with a rim.
  float qc = sat((R - 0.15 * c) / (0.75 * c));
  float sc = qc * qc * (3.0 - 2.0 * qc);
  float crSmall = max(m.crown, 0.7);
  float cr = mix(crSmall, m.crown, sc);
  float dcr = (qc > 0.0 && qc < 1.0) ? (m.crown - crSmall) * 6.0 * qc * (1.0 - qc) / (0.75 * c) : 0.0;
  float v = min(t / R, 1.0);
  float dome = 1.0 - (1.0 - v) * (1.0 - v);
  float ddome = t < R ? 2.0 * (1.0 - v) : 0.0;
  float shape = mix(f, dome, cr);
  float slope = H * ((1.0 - cr) * fu / b + cr * ddome / R);
  // A wider bevel moves the same depth to a lower point of the rim; a wider dome rises slower.
  float dhdR = dH * shape - H * ((1.0 - cr) * fu * u * db / b + cr * ddome * v / R) + H * (dome - f) * dcr;
  return vec3(H * shape, min(slope, 14.0), dhdR);
}

vec2 refractOffset(vec3 n, float ior, float h, float gap) {
  vec3 r = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / ior);
  float rz = min(r.z, -0.05);
  vec2 off = r.xy / -rz * h;
  vec3 e = refract(r, vec3(0.0, 0.0, 1.0), ior);
  if (e.z < -0.05) off += e.xy / -e.z * gap;
  else off += r.xy / -rz * gap * 1.6;   // total internal reflection at the flat face
  return off;
}

vec3 tonemap(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  const float t = 0.8;
  if (m > t) {
    float nm = t + (1.0 - t) * (1.0 - exp(-(m - t) / (1.0 - t)));
    c *= nm / m;
  }
  return c;
}

vec3 thinFilm(float cosT, float thicknessNm) {
  // Reflectance of a thin soap film at three wavelengths.
  vec3 lambda = vec3(650.0, 532.0, 450.0);
  vec3 ph = 4.0 * PI * 1.33 * thicknessNm * cosT / lambda;
  return 0.5 - 0.5 * cos(ph);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p = vec2(frag.x, uRes.y - frag.y) / uPxPerCss;
  vec2 uv = uvOf(p);
  vec4 f0 = texture(uField0, uv);
  vec4 f1 = texture(uField1, uv);
  float d = f0.x;
  Mat m = material(sat(f1.y));
  // Menus and the hint carry text: more frost and tint than the bar, for legibility anywhere.
  float panel = sat(f1.w);
  m.tintAmt = mix(m.tintAmt, uPanel.x, panel);
  m.frost = mix(m.frost, uPanel.y, panel);
  vec3 liquid = m.liquid;

  vec3 outside = bg(p, 0.0) * surfaceLight(p, liquid, m.density);
  vec3 col = outside;

  float aaW = 0.75 / uPxPerCss;
  if (d < aaW * 2.0) {
    float t = max(-d, 0.0);
    float R = max(f0.w, 1.0);
    // The normal takes the field's own gradient, whose length falls inside blends and on a
    // neck's axis: normalising it would put the creases back. Rim effects take its direction.
    vec2 gr = f0.yz;
    float gl = length(gr);
    vec2 g = gl > 1e-4 ? gr / gl : vec2(0.0, -1.0);
    vec2 Rg = f0.w > 1.0 ? texture(uField2, uv).xy : vec2(0.0);
    float hs = sat(f1.x);

    vec3 hp = heightProfile(t, R, m) * hs;
    float h = hp.x;
    vec3 n = normalize(vec3(gr * hp.y - Rg * hp.z, 1.0));
    float b = bevelOf(R, m);
    float rimF = 1.0 - sat(t / b);

    // Spectral refraction: offsets for the extreme IORs, interpolated per tap.
    // Small drops float lower, so their lensing stays local.
    float gap = m.floatH * hs * (0.3 + 0.7 * sat(R / 90.0));
    vec2 o0 = refractOffset(n, m.ior + uIorSpan.x * m.disp, h, gap);
    vec2 o1 = refractOffset(n, m.ior + uIorSpan.y * m.disp, h, gap);
    float lim = 2.5 * R + 40.0;
    o0 = clamp(o0, vec2(-lim), vec2(lim));
    o1 = clamp(o1, vec2(-lim), vec2(lim));
    float lod = m.frost * (1.0 - m.edgeClarity * rimF);
    vec3 trans = vec3(0.0);
    for (int i = 0; i < MAX_TAPS; i++) {
      if (i >= uTaps) break;
      vec4 tw = uTapW[i];
      trans += tw.rgb * bg(p + mix(o0, o1, tw.w), lod);
    }
    vec2 oc = 0.5 * (o0 + o1);
    trans *= surfaceLight(p + oc, liquid, m.density);

    // Absorption through the liquid (Beer-Lambert), vibrancy, theme tint, brightness.
    vec3 sigma = (1.0 - liquid) * m.density * 0.018;
    trans *= exp(-sigma * (h + 2.0));
    // Turbid liquids glow with light scattered inside them: thickest in the middle and on the
    // side away from the key light, where the light leaves after crossing the drop.
    if (m.scatter > 0.001) {
      float thickN = 1.0 - exp(-(h + 2.0) * (m.density + 0.3) * 0.022);
      vec2 ld0 = normalize(uLight.xy + 1e-5);
      float exitRim = rimF * sat(0.25 - 0.85 * dot(g, ld0));
      vec3 lightIn = mix(vec3(0.92), uLightColor, 0.6) * mix(0.85, 0.5, uEnv.y);
      trans += liquid * sqrt(liquid) * m.scatter * (0.75 * thickN + 0.9 * exitRim) * lightIn;
    }
    trans = max(mix(vec3(luma(trans)), trans, 1.0 + m.vibrancy), 0.0);
    trans = mix(trans, uTintColor, m.tintAmt);
    trans *= 1.0 + m.bright;
    trans *= 1.0 - m.edgeDark * pow(rimF, 2.5);

    // Fresnel reflection of the studio plus colors spilled from nearby content.
    vec3 I = vec3(0.0, 0.0, -1.0);
    vec3 rd = reflect(I, n);
    float cosV = n.z;
    float grazing = max(1.0 - cosV, 0.0);   // rounding can put n.z a hair above 1: pow of a negative is undefined
    float f0r = (m.ior - 1.0) / (m.ior + 1.0);
    float F0 = f0r * f0r;
    float F = (F0 + (1.0 - F0) * pow(grazing, 5.0)) * m.fresnel;
    vec3 envR = envMap(rd);
    // Nearby content only shows up in reflections that skim the desk, i.e. towards the rim.
    float spillW = m.spill * (1.0 - smoothstep(0.35, 0.95, rd.z));
    vec3 spill = spillW > 0.001 ? bg(p + g * (t + 18.0) + rd.xy * 24.0, 3.5) * spillW : vec3(0.0);
    vec3 glassCol = trans * (1.0 - min(F, 1.0)) + (envR * m.refl + spill) * F;

    // Soap-film interference on the reflection.
    if (m.film > 0.001) {
      float filmT = 260.0 + 520.0 * fbm(p * 0.004 + vec2(f1.z * 7.0, uEnv.z * 0.03)) + 180.0 * rimF;
      vec3 film = thinFilm(mix(cosV, 1.0, 0.4), filmT);
      glassCol += film * m.film * (0.25 + 2.25 * F) * mix(1.0, 0.6, uEnv.y);
    }
    col = glassCol;

    // Liquid metal: mirror of studio and surroundings instead of transmission.
    if (m.metal > 0.001) {
      vec3 metalRefl = envR * 0.9 + bg(p + rd.xy * (R * 0.9 + 20.0), 1.5 + rimF * 2.0) * 0.55;
      vec3 metalCol = metalRefl * mix(vec3(0.86, 0.88, 0.9), vec3(1.0), pow(grazing, 3.0));
      col = mix(glassCol, metalCol, m.metal);
    }

    // Highlights: key light and an internal reflection on the opposite rim.
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 H1 = normalize(uLight + V);
    vec3 L2 = normalize(vec3(-uLight.xy, uLight.z));
    vec3 H2 = normalize(L2 + V);
    float a = m.rough;
    float sp = ggx(max(dot(n, H1), 0.0), a) * 0.04 + 0.3 * ggx(max(dot(n, H2), 0.0), a * 1.4) * 0.04;
    col += uLightColor * sp * m.spec * hs;

    // Thin rim light, brightest along the light axis on both sides.
    vec2 ld = normalize(uLight.xy + 1e-5);
    float axis = abs(dot(g, ld));
    float rim = exp(-t * uPxPerCss / 1.6) * (0.35 + 0.65 * axis);
    float rimSoft = exp(-t / max(b * 0.35, 1.0)) * 0.18 * (0.3 + 0.7 * max(dot(g, ld), 0.0));
    col += (rim + rimSoft) * m.rimLight * mix(vec3(1.0), uLightColor, 0.5) * hs;

    // Touch glow: light that blooms inside the glass under a finger.
    float glow = 0.0;
    for (int i = 0; i < 4; i++) {
      if (i >= uGlowCount) break;
      vec4 G = uGlow[i];
      vec2 dg = (p - G.xy) / max(G.z, 1.0);
      glow += G.w * exp(-dot(dg, dg));
    }
    // On a drop it is a thin, faint glint along the edge: spread over the body it read as a grey
    // matte fill under the finger, and it greyed the neighbouring lobe of a merging pair.
    float glowShape = mix(0.6 * exp(-t / 2.2), 0.35 + 0.65 * rimF, sat(f1.y));
    col += glow * m.glow * glowShape * mix(vec3(1.0, 0.98, 0.95), vec3(0.85, 0.9, 1.0), uEnv.y) * 0.5;

    float cover = sat(0.5 - d / aaW);
    col = mix(outside, col, cover);

    if (uView == 1) col = vec3(0.5 + 0.5 * sin(d * 0.35)) * (d < 0.0 ? vec3(0.4, 0.7, 1.0) : vec3(1.0, 0.7, 0.4));
    else if (uView == 2) col = n * 0.5 + 0.5;
    else if (uView == 3) col = vec3(h / max(m.thick * m.cap, 1.0));
    else if (uView == 4) col = vec3(length(oc) / 40.0, length(o1 - o0) / 4.0, 0.0);
  } else if (uView == 1) {
    col = vec3(0.5 + 0.5 * sin(d * 0.35)) * vec3(1.0, 0.7, 0.4);
  }

  col = tonemap(col * uExposure);
  if (uP3 == 1) {
    col = mat3(0.8225, 0.0332, 0.0171, 0.1774, 0.9669, 0.0724, 0.0, 0.0, 0.9108) * col;
  }
  vec3 enc = linearToSrgb(col);
  enc += (hash21(frag) - 0.5) / 255.0;
  fragColor = vec4(enc, 1.0);
}
