// Copy pass: draws a texture with a constant alpha (used to cross-fade backgrounds).

uniform sampler2D uSrc;
uniform vec2 uRes;
uniform float uAlpha;

out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  fragColor = vec4(textureLod(uSrc, uv, 0.0).rgb, uAlpha);
}
