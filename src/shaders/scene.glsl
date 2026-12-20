// Analytic signed distance field of every glass shape: drops (circles deformed by n=2,3
// capillary modes), necks (tapered threads between drops) and toolbar boxes.
// Union by quadratic smooth-min; gradients and attributes blend with the same weights.

layout(std140) uniform Scene {
  vec4 sInfo;                 // drops, necks, boxes, drop-drop reach k
  vec4 sDrop[MAX_DROPS];      // cx, cy, R, height scale (materialize)
  vec4 sMode[MAX_DROPS];      // a2x, a2y, a3x, a3y
  vec4 sAttr[MAX_DROPS];      // hue, material mix, bounding radius, spare
  vec4 sNeckA[MAX_NECKS];     // ax, ay, bx, by (drop centers)
  vec4 sNeckB[MAX_NECKS];     // ra, rb (end radii), waist half-width, k
  vec4 sNeckC[MAX_NECKS];     // Ra, Rb (drop radii), hsA, hsB
  vec4 sNeckD[MAX_NECKS];     // hueA, hueB, profile exponent, spare
  vec4 sBoxA[MAX_BOXES];      // cx, cy, half width, half height
  vec4 sBoxB[MAX_BOXES];      // corner radius, k, height scale, material mix
};

struct Hit {
  float d;    // signed distance, negative inside (CSS px)
  vec2 g;     // gradient of d (unit where the field is a true distance)
  float R;    // local drop radius (drives height and bevel)
  float hs;   // height scale (materialize / lensing ramp)
  float mat;  // 0 = drop material, 1 = toolbar material
  float hue;  // per-drop hue offset (films)
};

void dropField(int i, vec2 p, out float d, out vec2 g) {
  vec4 D = sDrop[i];
  vec4 M = sMode[i];
  vec2 q = p - D.xy;
  float rho = length(q);
  vec2 u = rho > 1e-3 ? q / rho : vec2(1.0, 0.0);
  float c = u.x;
  float s = u.y;
  float c2 = c * c - s * s;
  float s2 = 2.0 * c * s;
  float c3 = c * (4.0 * c * c - 3.0);
  float s3 = s * (3.0 - 4.0 * s * s);
  float R = D.z;
  float r = R * (1.0 + M.x * c2 + M.y * s2 + M.z * c3 + M.w * s3);
  float dr = R * (-2.0 * M.x * s2 + 2.0 * M.y * c2 - 3.0 * M.z * s3 + 3.0 * M.w * c3);
  vec2 grad = u - (dr / max(rho, 0.5 * R)) * vec2(-s, c);
  float gm = length(grad);
  d = (rho - r) / gm;
  g = grad / gm;
}

void neckField(int i, vec2 p, out float d, out vec2 g, out float t) {
  vec4 A = sNeckA[i];
  vec4 B = sNeckB[i];
  float n = max(sNeckD[i].z, 1.0);
  vec2 a = A.xy;
  vec2 ba = A.zw - a;
  float L2 = max(dot(ba, ba), 1e-3);
  float tt = dot(p - a, ba) / L2;
  t = sat(tt);
  vec2 dv = p - (a + ba * t);
  float dl = length(dv);
  float x = 2.0 * t - 1.0;
  float ax = abs(x);
  float sx = pow(ax, n);
  float rEnd = mix(B.x, B.y, t);
  float r = B.z + (rEnd - B.z) * sx;
  float drdt = (B.y - B.x) * sx + (rEnd - B.z) * 2.0 * n * pow(max(ax, 1e-4), n - 1.0) * sign(x);
  vec2 nrm = dl > 1e-4 ? dv / dl : vec2(0.0);
  vec2 dtdp = (tt > 0.0 && tt < 1.0) ? ba / L2 : vec2(0.0);
  vec2 grad = nrm - drdt * dtdp;
  float gm = max(length(grad), 1e-3);
  d = (dl - r) / gm;
  g = grad / gm;
}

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
  Hit h = Hit(1e4, vec2(0.0, -1.0), 1.0, 0.0, 0.0, 0.0);
  int nd = int(sInfo.x);
  int nn = int(sInfo.y);
  int nb = int(sInfo.z);
  float k = sInfo.w;
  float w;
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= nd) break;
    vec4 D = sDrop[i];
    vec4 X = sAttr[i];
    if (length(p - D.xy) - X.z > h.d + k) continue; // bounded: cannot change the union
    float d; vec2 g;
    dropField(i, p, d, g);
    h.d = smin(h.d, d, k, w);
    h.g = mix(h.g, g, w);
    h.R = mix(h.R, D.z, w);
    h.hs = mix(h.hs, D.w, w);
    h.mat = mix(h.mat, X.y, w);
    h.hue = mix(h.hue, X.x, w);
  }
  for (int i = 0; i < MAX_NECKS; i++) {
    if (i >= nn) break;
    float d; vec2 g; float t;
    neckField(i, p, d, g, t);
    vec4 B = sNeckB[i];
    if (d > h.d + B.w) continue;
    vec4 C = sNeckC[i];
    vec4 E = sNeckD[i];
    h.d = smin(h.d, d, B.w, w);
    h.g = mix(h.g, g, w);
    h.R = mix(h.R, mix(C.x, C.y, t), w);
    h.hs = mix(h.hs, mix(C.z, C.w, t), w);
    h.mat = mix(h.mat, 0.0, w);
    h.hue = mix(h.hue, mix(E.x, E.y, t), w);
  }
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= nb) break;
    float d; vec2 g;
    boxField(i, p, d, g);
    vec4 B = sBoxB[i];
    if (d > h.d + B.y) continue;
    h.d = smin(h.d, d, B.y, w);
    h.g = mix(h.g, g, w);
    h.R = mix(h.R, min(sBoxA[i].z, sBoxA[i].w), w);
    h.hs = mix(h.hs, B.z, w);
    h.mat = mix(h.mat, B.w, w);
    h.hue = mix(h.hue, 0.0, w);
  }
  return h;
}
