// Field pass, toolbar part: clears the field and writes the bar and its menus. Drops follow, one
// quad each (drop.frag).
// out0 = (d, gradient of the height x, y, height), out1 = (height scale, material mix, hue, panel),
// out2 = (gradient of d x, y, local radius, unused).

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
  float hc = 0.0;
  vec2 gh = vec2(0.0);
  vec2 e = 0.5 * uViewCss / uRes;
  if (h.d < 4.0 * max(e.x, e.y)) {
    hc = heightAt(p);
    gh = vec2(heightAt(p + vec2(e.x, 0.0)) - hc, heightAt(p + vec2(0.0, e.y)) - hc) / e;
  }
  o0 = vec4(clamp(h.d, -4000.0, 4000.0), clamp(gh, -500.0, 500.0), hc);
  o1 = vec4(h.hs, h.mat, 0.0, h.panel);
  o2 = vec4(h.g, h.R, 0.0);
  gl_FragDepth = clamp(0.5 + h.d * 1e-4, 0.0, 1.0);
}
