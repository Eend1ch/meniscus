// Blur pyramid: 13-tap downsample (box-weighted, after Jimenez 2014) from mip level uSrcLevel.

uniform sampler2D uSrc;
uniform float uSrcLevel;
uniform vec2 uDstRes;

out vec4 fragColor;

vec3 s(vec2 uv) { return textureLod(uSrc, uv, uSrcLevel).rgb; }

void main() {
  vec2 uv = gl_FragCoord.xy / uDstRes;
  vec2 t = 1.0 / vec2(textureSize(uSrc, int(uSrcLevel)));
  vec3 a = s(uv + t * vec2(-2.0, 2.0));
  vec3 b = s(uv + t * vec2(0.0, 2.0));
  vec3 c = s(uv + t * vec2(2.0, 2.0));
  vec3 d = s(uv + t * vec2(-1.0, 1.0));
  vec3 e = s(uv + t * vec2(1.0, 1.0));
  vec3 f = s(uv + t * vec2(-2.0, 0.0));
  vec3 g = s(uv);
  vec3 h = s(uv + t * vec2(2.0, 0.0));
  vec3 i = s(uv + t * vec2(-1.0, -1.0));
  vec3 j = s(uv + t * vec2(1.0, -1.0));
  vec3 k = s(uv + t * vec2(-2.0, -2.0));
  vec3 l = s(uv + t * vec2(0.0, -2.0));
  vec3 m = s(uv + t * vec2(2.0, -2.0));
  vec3 col = (d + e + i + j) * 0.125 + (a + c + k + m) * 0.03125 + (b + f + h + l) * 0.0625 + g * 0.125;
  fragColor = vec4(col, 1.0);
}
