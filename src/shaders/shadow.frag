// Shadow pass, toolbar part: the boxes moved away from the light by their own height. Drops follow,
// one quad each (drop-shadow.frag). Runs at reduced resolution because the shadows are soft.
// out = (d, local radius, height scale, lens: 1 for drops, 0 for flat UI glass)

#include "common"
#include "scene"

uniform vec2 uViewCss;
uniform vec2 uRes;
uniform vec3 uShadowDir;   // xy: unit vector toward the light, z: offset per px of height
uniform vec4 uHeightUi;    // thickness, capillary length, float height

out vec4 o;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss;
  float hd = 1e4;
  float hR = 1.0;
  float hh = 0.0;
  int nb = int(sInfo.z);
  float w;
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= nb) break;
    vec4 A = sBoxA[i];
    vec4 B = sBoxB[i];
    float R = min(A.z, A.w);
    float H = 0.75 * uHeightUi.x * uHeightUi.y * tanhSafe(R / max(uHeightUi.y, 1.0)) + uHeightUi.z * (0.3 + 0.7 * sat(R / 90.0));
    vec2 q = p + uShadowDir.xy * (uShadowDir.z * H * B.z);
    float d; vec2 g;
    boxField(i, q, d, g);
    if (d > hd + B.y) continue;
    hd = smin(hd, d, B.y, w);
    hR = mix(hR, R, w);
    hh = mix(hh, B.z, w);
  }
  o = vec4(clamp(hd, -4000.0, 4000.0), hR, hh, 0.0);
  gl_FragDepth = clamp(0.5 + hd * 1e-4, 0.0, 1.0);
}
