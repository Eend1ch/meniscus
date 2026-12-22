// Signed distance field of the toolbar glass: rounded boxes that melt into each other by quadratic
// smooth-min. Gradients and attributes blend with the same weights.

layout(std140) uniform Scene {
  vec4 sInfo;                 // unused, unused, boxes, unused
  vec4 sBoxA[MAX_BOXES];      // cx, cy, half width, half height
  vec4 sBoxB[MAX_BOXES];      // corner radius, k, height scale, material mix
  vec4 sBoxC[MAX_BOXES];      // panel (menus get more frost and tint), spare x3
};

struct Hit {
  float d;    // signed distance, negative inside (CSS px)
  vec2 g;     // gradient of d
  float R;    // local radius (drives height and bevel)
  float hs;   // height scale (menus materialize)
  float mat;  // 0 = drop material, 1 = toolbar material
  float panel; // 1 inside menus and other text panels
};

void boxField(int i, vec2 p, out float d, out vec2 g) {
  vec4 A = sBoxA[i];
  float rad = min(sBoxB[i].x, min(A.z, A.w));
  vec2 lp = p - A.xy;
  vec2 sg = vec2(lp.x < 0.0 ? -1.0 : 1.0, lp.y < 0.0 ? -1.0 : 1.0);
  vec2 q = abs(lp) - A.zw + rad;
  vec2 mq = max(q, 0.0);
  float outer = length(mq);
  d = outer + min(max(q.x, q.y), 0.0) - rad;
  if (q.x > 0.0 && q.y > 0.0) g = sg * mq / max(outer, 1e-4);
  else if (q.x > q.y) g = vec2(sg.x, 0.0);
  else g = vec2(0.0, sg.y);
}

Hit sceneField(vec2 p) {
  Hit h = Hit(1e4, vec2(0.0, -1.0), 1.0, 0.0, 1.0, 0.0);
  int nb = int(sInfo.z);
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= nb) break;
    float d; vec2 g;
    boxField(i, p, d, g);
    vec4 B = sBoxB[i];
    if (d > h.d + B.y) continue;
    float w;
    float ws = step5(0.5 + 0.5 * (h.d - d) / max(B.y, 0.5));
    h.d = smin(h.d, d, B.y, w);
    h.g = mix(h.g, g, w);
    h.R = mix(h.R, min(sBoxA[i].z, sBoxA[i].w), ws);
    h.hs = mix(h.hs, B.z, ws);
    h.mat = mix(h.mat, B.w, ws);
    h.panel = mix(h.panel, sBoxC[i].x, ws);
  }
  return h;
}
