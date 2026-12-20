// Shadow pass: the scene SDF with every shape moved away from the light by its own height, so
// low droplets cast tight shadows and tall drops long ones. Runs at reduced resolution because
// the shadows are soft. out = (d, local radius, height scale, lens: 1 for drops, 0 for flat UI glass)

#include "common"
#include "scene"

uniform vec2 uViewCss;
uniform vec2 uRes;
uniform vec3 uShadowDir;   // xy: unit vector toward the light, z: offset per px of height
uniform vec4 uHeightDrop;  // thickness, capillary length, float height
uniform vec4 uHeightUi;

out vec4 o;

// How far a caster of radius R sits above the desk, measured at three quarters of its height.
vec2 lift(float R, float hs, vec4 m) {
  float H = m.x * m.y * tanhSafe(R / max(m.y, 1.0));
  float h = 0.75 * H + m.z * (0.3 + 0.7 * sat(R / 90.0));
  return uShadowDir.xy * (uShadowDir.z * h * hs);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss;
  float hd = 1e4;
  float hR = 1.0;
  float hh = 0.0;
  float hl = 0.0;
  int nd = int(sInfo.x);
  int nn = int(sInfo.y);
  int nb = int(sInfo.z);
  float k = sInfo.w;
  float w;
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= nd) break;
    vec4 D = sDrop[i];
    vec2 q = p + lift(D.z, D.w, uHeightDrop);
    if (length(q - D.xy) - sAttr[i].z > hd + k) continue;
    float d; vec2 g;
    dropField(i, q, d, g);
    hd = smin(hd, d, k, w);
    hR = mix(hR, D.z, w);
    hh = mix(hh, D.w, w);
    hl = mix(hl, 1.0, w);
  }
  for (int i = 0; i < MAX_NECKS; i++) {
    if (i >= nn) break;
    vec4 A = sNeckA[i];
    vec4 C = sNeckC[i];
    vec2 ba = A.zw - A.xy;
    float t0 = sat(dot(p - A.xy, ba) / max(dot(ba, ba), 1e-3));
    vec2 q = p + mix(lift(C.x, C.z, uHeightDrop), lift(C.y, C.w, uHeightDrop), t0);
    float d; vec2 g; float t; float rl;
    neckField(i, q, d, g, t, rl);
    vec4 B = sNeckB[i];
    if (d > hd + B.w) continue;
    hd = smin(hd, d, B.w, w);
    hR = mix(hR, mix(C.x, C.y, t), w);
    hh = mix(hh, mix(C.z, C.w, t), w);
    hl = mix(hl, 1.0, w);
  }
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= nb) break;
    vec4 A = sBoxA[i];
    vec4 B = sBoxB[i];
    vec2 q = p + lift(min(A.z, A.w), B.z, uHeightUi);
    float d; vec2 g;
    boxField(i, q, d, g);
    if (d > hd + B.y) continue;
    hd = smin(hd, d, B.y, w);
    hR = mix(hR, min(A.z, A.w), w);
    hh = mix(hh, B.z, w);
    hl = mix(hl, 0.0, w);
  }
  o = vec4(clamp(hd, -4000.0, 4000.0), hR, hh, hl);
}
