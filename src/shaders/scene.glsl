// Analytic signed distance field of every glass shape: drops (circles deformed by n=2,3
// capillary modes), necks (tapered threads between drops) and toolbar boxes.
// Union by quadratic smooth-min; gradients and attributes blend with the same weights.

layout(std140) uniform Scene {
  vec4 sInfo;                 // drops, necks, boxes, drop-drop reach k
  vec4 sDrop[MAX_DROPS];      // cx, cy, R, height scale (materialize)
  vec4 sMode[MAX_DROPS];      // a2x, a2y, a3x, a3y
  vec4 sAttr[MAX_DROPS];      // hue, material mix, bounding radius, spare
  vec4 sNeckA[MAX_NECKS];     // ax, ay, bx, by (drop centers)
  vec4 sNeckB[MAX_NECKS];     // fa, fb (radii at the span ends), waist half-width, k
  vec4 sNeckC[MAX_NECKS];     // Ra, Rb (drop radii, drive height), hsA, hsB
  vec4 sNeckD[MAX_NECKS];     // hueA, hueB, profile exponent, waist position tw
  vec4 sNeckE[MAX_NECKS];     // t0, t1 (span ends along a->b), spare, spare
  vec4 sBoxA[MAX_BOXES];      // cx, cy, half width, half height
  vec4 sBoxB[MAX_BOXES];      // corner radius, k, height scale, material mix
  vec4 sBoxC[MAX_BOXES];      // panel (menus get more frost and tint), spare x3
};

struct Hit {
  float d;    // signed distance, negative inside (CSS px)
  vec2 g;     // gradient of d (unit where the field is a true distance)
  float R;    // local drop radius (drives height and bevel)
  float hs;   // height scale (materialize / lensing ramp)
  float mat;  // 0 = drop material, 1 = toolbar material
  float hue;  // per-drop hue offset (films)
  float panel; // 1 inside menus and other text panels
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

// Neck: a capsule from a to b whose radius narrows to the waist w at tw and widens to fa / fb
// at the span ends t0 / t1; outside the span the radius stays at fa / fb.
// Coalescences span centre to centre; threads and stubs span the exposed length.
void neckField(int i, vec2 p, out float d, out vec2 g, out float t, out float rl) {
  vec4 A = sNeckA[i];
  vec4 B = sNeckB[i];
  vec4 E = sNeckD[i];
  vec4 S = sNeckE[i];
  float n = max(E.z, 1.0);
  vec2 a = A.xy;
  vec2 ba = A.zw - a;
  float L2 = max(dot(ba, ba), 1e-3);
  float tt = dot(p - a, ba) / L2;
  t = sat(tt);
  vec2 dv = p - (a + ba * t);
  float dl = length(dv);
  float tw = E.w;
  bool left = t < tw;
  float span = max(left ? tw - S.x : S.y - tw, 1e-4);
  float x = (t - tw) / span;
  float ax = min(abs(x), 1.0);
  float rEnd = left ? B.x : B.y;
  // f(a) = (n+1) a^n - n a^(n+1): flat at the waist and at the span ends, so the gradient is
  // continuous everywhere and the first-order distance below has no seams.
  float an1 = pow(max(ax, 1e-4), n - 1.0);
  rl = B.z + (rEnd - B.z) * an1 * ax * ((n + 1.0) - n * ax);
  float drdt = (rEnd - B.z) * n * (n + 1.0) * an1 * (1.0 - ax) * sign(x) / span;
  vec2 nrm = dl > 1e-4 ? dv / dl : vec2(0.0);
  vec2 dtdp = (tt > 0.0 && tt < 1.0) ? ba / L2 : vec2(0.0);
  vec2 grad = nrm - drdt * dtdp;
  // Capping the correction keeps any steep remnant from collapsing the far field.
  float gm = clamp(length(grad), 1e-3, 4.0);
  d = (dl - rl) / gm;
  g = grad / gm;
  // Far from the surface the first-order estimate can fall below a hard bound: the neck lies
  // inside the capsule of its widest radius.
  float far = dl - max(max(B.x, B.y), B.z);
  if (far > d) { d = far; g = nrm; }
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
  Hit h = Hit(1e4, vec2(0.0, -1.0), 1.0, 0.0, 0.0, 0.0, 0.0);
  int nd = int(sInfo.x);
  int nn = int(sInfo.y);
  int nb = int(sInfo.z);
  float k = sInfo.w;
  float w;
  // Toolbar glass first: bar and menus blend with each other at their own k, while drops meet
  // them at the drops' smaller reach, so a menu never swallows a drop.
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
    h.panel = mix(h.panel, sBoxC[i].x, w);
  }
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
    h.panel = mix(h.panel, 0.0, w);
  }
  for (int i = 0; i < MAX_NECKS; i++) {
    if (i >= nn) break;
    float d; vec2 g; float t; float rl;
    neckField(i, p, d, g, t, rl);
    vec4 B = sNeckB[i];
    if (d > h.d + B.w) continue;
    vec4 C = sNeckC[i];
    vec4 E = sNeckD[i];
    h.d = smin(h.d, d, B.w, w);
    h.g = mix(h.g, g, w);
    // A thin thread stands about as tall as it is wide, not as tall as its drops.
    h.R = mix(h.R, clamp(2.2 * rl, 4.0, max(mix(C.x, C.y, t), 4.0)), w);
    h.hs = mix(h.hs, mix(C.z, C.w, t), w);
    h.mat = mix(h.mat, 0.0, w);
    h.hue = mix(h.hue, mix(E.x, E.y, t), w);
    h.panel = mix(h.panel, 0.0, w);
  }
  return h;
}
