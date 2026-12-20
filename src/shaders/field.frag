// Field pass: evaluates the scene SDF and the height of the glass per field texel.
// out0 = (d, gradient of the height x, y, height), out1 = (height scale, material mix, hue, panel),
// out2 = (gradient of d x, y, local radius, unused).
// The height's gradient is a finite difference of the final height h(p) itself, the same
// function the glass refracts through, so lighting and refraction share one normal and any
// smoothness of h carries over to it.

#include "common"
#include "scene"
#include "material"

uniform vec2 uViewCss;   // viewport size in CSS px
uniform vec2 uRes;       // target size in texels

layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;

float heightAt(vec2 p) {
  Hit h = sceneField(p);
  return sat(h.hs) * heightProfile(max(-h.d, 0.0), max(h.R, 1.0), material(sat(h.mat)));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uViewCss;
  Hit h = sceneField(p);
  float hc = sat(h.hs) * heightProfile(max(-h.d, 0.0), max(h.R, 1.0), material(sat(h.mat)));
  // Forward differences over half a texel: two extra evaluations instead of four, and the
  // quarter-texel offset they imply is far below what the field resolves.
  vec2 e = 0.5 * uViewCss / uRes;
  vec2 gh = vec2(0.0);
  // Far outside every shape the height is flat zero: skip the extra evaluations there.
  if (h.d < 4.0 * max(e.x, e.y)) {
    gh = vec2(heightAt(p + vec2(e.x, 0.0)) - hc, heightAt(p + vec2(0.0, e.y)) - hc) / e;
  }
  o0 = vec4(clamp(h.d, -4000.0, 4000.0), clamp(gh, -500.0, 500.0), hc);
  o1 = vec4(h.hs, h.mat, h.hue, h.panel);
  o2 = vec4(h.g, h.R, 0.0);
}
