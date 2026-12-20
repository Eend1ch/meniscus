// Grid: a Swiss-style modular poster. Hairline baseline and column rules show exactly how the
// glass bends straight lines; one vermilion disc and heavy type give it weight.
// Text coverage comes from a Canvas2D mask: r = headline, g = small text, b = accent text.

#include "common"
#include "bg-common"

uniform sampler2D uMask;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uRed;
uniform vec4 uFrame;     // framed area in CSS px: left, top, right, bottom (inside the safe area)
uniform vec4 uGrid;      // column width, gutter, baseline, unused
uniform vec4 uCols;      // column count, rule y, rule height, unused
uniform vec4 uDisc;      // cx, cy, r, unused
uniform vec3 uAlpha;     // baseline, column, frame line strength

float ppc() { return uRes.x / uViewCss.x; }

// Coverage of a line of width w (device px) at distance d (device px); thinner lines fade.
float lineCov(float d, float w) {
  return sat(0.5 * max(w, 1.0) + 0.5 - abs(d)) * min(w, 1.0);
}

void main() {
  vec2 p = scenePos();
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 m = texture(uMask, uv);
  float k = ppc();
  float colW = uGrid.x;
  float gut = uGrid.y;
  float base = uGrid.z;
  vec2 lo = uFrame.xy;
  vec2 hi = uFrame.zw;
  bool inside = all(greaterThan(p, lo - 0.5)) && all(lessThan(p, hi + 0.5));

  vec3 col = uPaper;
  vec2 c = p / uViewCss - vec2(0.3, 0.15);
  col *= 1.0 - 0.05 * dot(c, c) * (1.0 - uTheme);
  col += uGrain * paper(p) * mix(1.0, 0.35, uTheme);

  // Vermilion disc.
  float dd = (length(p - uDisc.xy) - uDisc.z) * k;
  col = mix(col, uRed, sat(0.5 - dd));

  // Heavy rule under the column numbers.
  float ry = uCols.y;
  float rh = uCols.z;
  float rule = sat(0.5 + (0.5 * rh - abs(p.y - ry)) * k) * step(lo.x, p.x) * step(p.x, hi.x);
  col = mix(col, uInk, rule);

  // Hairlines: baseline grid, column edges, frame.
  float lines = 0.0;
  if (inside) {
    float yb = mod(p.y - lo.y + 0.5 * base, base) - 0.5 * base;
    lines = max(lines, lineCov(yb * k, 1.0) * uAlpha.x);
    float pitch = colW + gut;
    float xc = p.x - lo.x;
    float cell = floor(xc / pitch);
    if (cell >= 0.0 && cell < uCols.x) {
      float fx = xc - cell * pitch;
      float dEdge = min(abs(fx), abs(fx - colW));
      lines = max(lines, lineCov(dEdge * k, 1.0) * uAlpha.y);
    }
  }
  vec2 fd = min(abs(p - lo), abs(p - hi));
  bool spanX = p.x > lo.x - 1.0 && p.x < hi.x + 1.0;
  bool spanY = p.y > lo.y - 1.0 && p.y < hi.y + 1.0;
  float frame = max(spanY ? lineCov(fd.x * k, 1.0) : 0.0, spanX ? lineCov(fd.y * k, 1.0) : 0.0);
  lines = max(lines, frame * uAlpha.z);
  col = mix(col, uInk, lines);

  col = mix(col, uInk, m.g * 0.86);
  col = mix(col, uRed, m.b);
  col = mix(col, uInk, m.r);
  fragColor = vec4(max(col, 0.0), 1.0);
}
