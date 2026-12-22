// Field pass for one drop, drawn as a quad over the toolbar field; the depth buffer keeps whichever
// shape is nearer. Outputs match field.frag.

#include "common"
#include "material"
#include "outline"

uniform vec2 uViewCss;
uniform vec2 uRes;
uniform vec4 uDrop;      // radius (eases after a merge or a break), height scale, hue

layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss;
  float R = max(uDrop.x, 1.0);
  Depth o = outlineDepth(p);
  float d = signedDepth(o, R);
  float h = 0.0;
  vec2 gh = vec2(0.0);
  float e = 0.5 * uViewCss.x / uRes.x;
  if (d < 2.0 * e) {
    // The height is one smooth function of 2 / W, and the normal is its exact gradient; only its
    // slope along 2 / W is a difference, over a texel, which tames the vertical edge.
    Mat m = material(0.0);
    float t = max(o.tau, 0.0), t0 = max(o.tau - e, 0.0), t1 = max(o.tau, 0.0) + e;
    h = uDrop.y * heightProfile(depthOf(t, R), R, m);
    float s = uDrop.y * (heightProfile(depthOf(t1, R), R, m) - heightProfile(depthOf(t0, R), R, m)) / (t1 - t0);
    gh = s * o.g;
  }
  o0 = vec4(clamp(d, -4000.0, 4000.0), clamp(gh, -500.0, 500.0), h);
  o1 = vec4(uDrop.y, 0.0, uDrop.z, 0.0);
  o2 = vec4(-o.g * min(1.0, 4.0 / max(length(o.g), 1e-6)), R, 0.0);
  gl_FragDepth = clamp(0.5 + d * 1e-4, 0.0, 1.0);
}
