// Type: giant live-clock numerals, graduations of lab glassware and a few lines of text.
// Glyph coverage comes from a Canvas2D texture: r = numerals, g = text, b = graduations.

#include "common"
#include "bg-common"

uniform sampler2D uMask;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uText;
uniform vec3 uRule;

void main() {
  vec2 p = scenePos();
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 m = texture(uMask, uv);
  vec3 col = uPaper;
  // Very soft light falloff across the sheet.
  vec2 c = p / uViewCss - vec2(0.35, 0.2);
  col *= 1.0 - 0.06 * dot(c, c) * mix(1.0, 0.0, uTheme);
  col += uGrain * paper(p) * mix(1.0, 0.35, uTheme);
  col = mix(col, uRule, m.b);
  col = mix(col, uText, m.g);
  col = mix(col, uInk, m.r);
  fragColor = vec4(max(col, 0.0), 1.0);
}
