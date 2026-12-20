// Field pass: evaluates the scene SDF once per field texel.
// out0 = (d, grad.x, grad.y, local radius), out1 = (height scale, material mix, hue, panel),
// out2 = (grad of the local radius, unused, unused)

#include "common"
#include "scene"

uniform vec2 uViewCss;   // viewport size in CSS px
uniform vec2 uRes;       // target size in texels

layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss;
  Hit h = sceneField(p);
  float d = clamp(h.d, -4000.0, 4000.0);
  o0 = vec4(d, h.g, h.R);
  o1 = vec4(h.hs, h.mat, h.hue, h.panel);
  o2 = vec4(clamp(h.Rg, -60.0, 60.0), 0.0, 0.0);
}
