// Shared uniforms of background scenes. Scenes output linear color.
uniform vec2 uViewCss;
uniform vec2 uRes;
uniform float uTime;
uniform float uTheme;   // 0 light, 1 dark
uniform float uSeed;
uniform float uGrain;

out vec4 fragColor;

vec2 scenePos() {
  vec2 uv = gl_FragCoord.xy / uRes;
  return vec2(uv.x, 1.0 - uv.y) * uViewCss;
}

// Fine paper tooth: static, resolution independent.
float paper(vec2 p) {
  float fiber = fbm(p * vec2(0.9, 0.35) + uSeed) - 0.5;
  float tooth = hash21(gl_FragCoord.xy) - 0.5;
  return fiber * 0.012 + tooth * 0.02;
}
