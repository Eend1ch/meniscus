// Photo: the user's image or live camera, cover-fitted. Until one is chosen, a calm gradient
// with a short note on how to add one.

#include "common"
#include "bg-common"

uniform sampler2D uImage;
uniform sampler2D uMask;   // placeholder text: r = title, g = body
uniform vec4 uFit;         // uv scale x, y, offset x, y
uniform vec4 uState;       // has image, mirror, dim, unused
uniform vec3 uPaper;
uniform vec3 uPaper2;
uniform vec3 uInk;

void main() {
  vec2 p = scenePos();
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 col;
  if (uState.x > 0.5) {
    vec2 q = (uv - 0.5) * uFit.xy + 0.5 + uFit.zw;
    q.y = 1.0 - q.y; // the image's first row is its top; gl_FragCoord counts from the bottom
    if (uState.y > 0.5) q.x = 1.0 - q.x;
    col = texture(uImage, q).rgb * uState.z;
  } else {
    vec2 c = p / uViewCss;
    col = mix(uPaper, uPaper2, smoothstep(0.0, 1.0, c.y * 0.8 + c.x * 0.2));
    vec4 m = texture(uMask, uv);
    col = mix(col, uInk, m.g * 0.7);
    col = mix(col, uInk, m.r);
    col += uGrain * paper(p);
  }
  fragColor = vec4(max(col, 0.0), 1.0);
}
