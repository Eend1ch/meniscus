// Shadow pass for one drop: its outline moved away from the light by its own height.
// Output matches shadow.frag.

#include "common"
#include "outline"

uniform vec2 uViewCss;
uniform vec2 uRes;
uniform vec4 uDrop;      // radius, height scale
uniform vec2 uLift;      // offset of the shadow, CSS px

out vec4 o;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss + uLift;
  float R = max(uDrop.x, 1.0);
  float d = signedDepth(outlineDepth(p), R);
  o = vec4(clamp(d, -4000.0, 4000.0), R, uDrop.y, 1.0);
  gl_FragDepth = clamp(0.5 + d * 1e-4, 0.0, 1.0);
}
