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
  vec4 sNeckE[MAX_NECKS];     // t0, t1 (span ends along a->b), thinness (0..1: lowers R), spare
  vec4 sBoxA[MAX_BOXES];      // cx, cy, half width, half height
  vec4 sBoxB[MAX_BOXES];      // corner radius, k, height scale, material mix
  vec4 sBoxC[MAX_BOXES];      // panel (menus get more frost and tint), spare x3
};

struct Hit {
  float d;    // signed distance, negative inside (CSS px)
  vec2 g;     // gradient of d (unit where the field is a true distance, shorter inside blends)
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
  // n = 2 is an exact ellipse of the same area, semi-axes R e^±ε along the mode's axis. The
  // linear mode R(1 + ε cos 2φ) agrees for small ε but its sides go straight at ε = 0.2 (a
  // rounded rectangle) and cave in beyond; an ellipse stays convex however far it stretches.
  float eps = length(M.xy);
  float a2 = M.x * c2 + M.y * s2;      // ε cos 2φ, φ from the long axis
  float b2 = M.y * c2 - M.x * s2;      // ε sin 2φ, half its θ-derivative
  float ex = exp(2.0 * eps);
  float ch = 0.5 * (ex + 1.0 / ex);
  float K = eps > 1e-4 ? 0.5 * (ex - 1.0 / ex) / eps : 2.0;
  float Dn = max(ch - K * a2, 1e-3);
  float r2 = R * inversesqrt(Dn);
  float dr2 = r2 * K * b2 / Dn;
  // n = 3 scales it, held below the amplitude that would flatten the ellipse's flattest side.
  vec2 m3 = M.zw;
  float l3 = length(m3);
  float c3max = 0.075 * exp(-4.0 * eps);
  if (l3 > c3max) m3 *= c3max / l3;
  float f3 = 1.0 + m3.x * c3 + m3.y * s3;
  float df3 = 3.0 * (m3.y * c3 - m3.x * s3);
  float r = r2 * f3;
  float dr = dr2 * f3 + r2 * df3;
  // Within e of the centre the radial distance is rounded (a C2 smooth |x|) and the outline's
  // angular shape fades to the mean radius, so the field and its gradient are continuous there.
  // A fold at the centre is hidden by a single drop's flat top, but where two drops of different
  // size blend, the height follows their radii and the fold showed as a dark mark.
  float e = 0.5 * R;
  float sr = rho;
  float srp = 1.0;
  float wc = 1.0;
  float dwc = 0.0;
  float wcr = 1.0 / max(rho, e);   // wc / rho, finite at the centre
  if (rho < e) {
    float v = rho / e;
    sr = e * (0.375 + 0.75 * v * v - 0.125 * v * v * v * v);
    srp = 1.5 * v - 0.5 * v * v * v;
    wc = v * v * v * (v * (v * 6.0 - 15.0) + 10.0);
    dwc = 30.0 * v * v * (1.0 - v) * (1.0 - v) / e;
    wcr = v * v * (v * (v * 6.0 - 15.0) + 10.0) / e;
  }
  float re = R + (r - R) * wc;
  vec2 grad = (srp - (r - R) * dwc) * u - (dr * wcr) * vec2(-s, c);
  // The scale makes it a first-order distance at the outline, where it is never below 1; a
  // smooth floor, so the field has no kink where it starts to apply.
  float wg;
  float gm = smax3(length(grad), 1.0, 0.25, wg);
  d = (sr - re) / gm;
  g = grad / gm;
}

// Neck: a capsule from a to b whose radius narrows to the waist w at tw and widens to fa / fb
// at the span ends t0 / t1; outside the span the radius stays at fa / fb.
// Coalescences and threads span between their drops; stubs from their drop to the tip.
// Every piece is C2: the radius follows a quintic step (zero slope and curvature at the waist
// and at the span ends, so the two halves join without a crease whatever their lengths); within
// e of the axis the distance to it is rounded by a C2 smooth |x| (a plain capsule folds along its
// axis, drawing a ridge down every neck); the far-field bound is a cubic smooth max.
void neckField(int i, vec2 p, out float d, out vec2 g, out float t, out float rl, out vec2 tg, out vec2 rlg) {
  vec4 A = sNeckA[i];
  vec4 B = sNeckB[i];
  vec4 E = sNeckD[i];
  vec4 S = sNeckE[i];
  vec2 a = A.xy;
  vec2 ba = A.zw - a;
  float L2 = max(dot(ba, ba), 1e-3);
  float tt = dot(p - a, ba) / L2;
  t = sat(tt);
  vec2 dv = p - (a + ba * t);
  float dl = length(dv);
  float tw = E.w;
  float xr = t - tw;
  bool left = xr < 0.0;
  float span = max(left ? tw - S.x : S.y - tw, 1e-4);
  float rEnd = left ? B.x : B.y;
  float ax = min(abs(xr) / span, 1.0);
  rl = B.z + (rEnd - B.z) * ax * ax * ax * (ax * (ax * 6.0 - 15.0) + 10.0);
  float drdt = (rEnd - B.z) * 30.0 * ax * ax * (1.0 - ax) * (1.0 - ax) * sign(xr) / span;
  tg = (tt > 0.0 && tt < 1.0) ? ba / L2 : vec2(0.0);
  rlg = drdt * tg;
  float e = max(0.8 * B.z, 0.3);
  float sd;
  vec2 sg;
  if (dl >= e) {
    sd = dl;
    sg = dv / dl;
  } else {
    float u = dl / e;
    sd = e * (0.375 + 0.75 * u * u - 0.125 * u * u * u * u);
    sg = dv * ((1.5 - 0.5 * u * u) / e);
  }
  // Distance estimate: (sd - rl) scaled by each half's mean steepness, blended along the whole
  // neck, never below 1 and smoothly capped at 4. A local scale dips where the outline turns
  // steeply and bends the far field.
  float L = sqrt(L2);
  float kL = (B.x - B.z) / (max(tw - S.x, 1e-4) * L);
  float kR = (B.y - B.z) / (max(S.y - tw, 1e-4) * L);
  float qa = step5((t - S.x) / max(S.y - S.x, 1e-4));
  float wq;
  float gm = smin3(sqrt(1.0 + mix(kL * kL, kR * kR, qa)), 4.0, 0.5, wq);
  d = (sd - rl) / gm;
  g = (sg - rlg) / gm;
  // The neck lies inside the capsule of its widest radius: a lower bound far from the surface.
  float far = dl - max(max(B.x, B.y), B.z);
  float wf;
  d = smax3(d, far, 6.0, wf);
  g = mix(g, dl > 1e-4 ? dv / dl : vec2(0.0), wf);
}

void neckField(int i, vec2 p, out float d, out vec2 g, out float t, out float rl) {
  vec2 tg; vec2 rlg;
  neckField(i, p, d, g, t, rl, tg, rlg);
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

// Adds one shape to the union with a cubic (C2) smooth minimum over 1.5 k, which bulges as far as
// the old quadratic one over k did. Attributes blend over their own reach ka with a quintic
// step, so R, which sets the height, changes with continuous slope and curvature. The normal is
// taken from the final height by finite differences, so these are the only things it depends on.
void unite(inout Hit h, float d, vec2 g, float k, float ka, float R, float hs, float mat, float hue, float panel) {
  float w;
  float ws = step5(0.5 + 0.5 * (h.d - d) / max(ka, 0.5));
  float dn = smin3(h.d, d, 1.5 * k, w);
  h.R = mix(h.R, R, ws);
  h.hs = mix(h.hs, hs, ws);
  h.mat = mix(h.mat, mat, ws);
  h.hue = mix(h.hue, hue, ws);
  h.panel = mix(h.panel, panel, ws);
  h.g = mix(h.g, g, w);
  h.d = dn;
}

Hit sceneField(vec2 p) {
  Hit h = Hit(1e4, vec2(0.0, -1.0), 1.0, 0.0, 0.0, 0.0, 0.0);
  int nd = int(sInfo.x);
  int nn = int(sInfo.y);
  int nb = int(sInfo.z);
  float k = sInfo.w;
  // Toolbar glass first: bar and menus blend with each other at their own k, while drops meet
  // them at the drops' smaller reach, so a menu never swallows a drop. (Boxes keep the quadratic
  // blend the toolbar was designed with; they are flat slabs, so it has no crease to show.)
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
    h.hue = mix(h.hue, 0.0, ws);
    h.panel = mix(h.panel, sBoxC[i].x, ws);
  }
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= nd) break;
    vec4 D = sDrop[i];
    vec4 X = sAttr[i];
    float ka = max(2.0 * k, 0.5);
    // Bounded: beyond the larger of both reaches it cannot change the union. A deformed drop's
    // distance estimate divides by its gradient's length (up to about 1.6), so the cheap bound is
    // scaled to stay below it; a cull inside the attribute reach cut the blend off in a line.
    if ((length(p - D.xy) - X.z) / 1.6 > h.d + max(ka, 1.5 * k)) continue;
    float d; vec2 g;
    dropField(i, p, d, g);
    unite(h, d, g, k, ka, D.z, D.w, X.y, X.x, 0.0);
  }
  for (int i = 0; i < MAX_NECKS; i++) {
    if (i >= nn) break;
    float d; vec2 g; float t; float rl; vec2 tg; vec2 rlg;
    neckField(i, p, d, g, t, rl, tg, rlg);
    vec4 B = sNeckB[i];
    float ka = 2.5 * B.w;
    if (d > h.d + ka) continue;
    vec4 C = sNeckC[i];
    vec4 E = sNeckD[i];
    vec4 S = sNeckE[i];
    // A thin thread stands about as tall as it is wide, not as tall as its drops: R follows the
    // thickness the neck stands for. That is its radius along the span, growing past the span's
    // ends (inside the drops it joins, which it must not dent), and never less than the depth of
    // the union. All clamps are cubic smooth min / max.
    float L = length(sNeckA[i].zw - sNeckA[i].xy);
    vec2 ba = sNeckA[i].zw - sNeckA[i].xy;
    float tt = dot(p - sNeckA[i].xy, ba) / max(dot(ba, ba), 1e-3);
    // Clamps on R are weighted blends, not smooth minima: a smooth minimum dips below both of its
    // inputs where they are close, and that dented the height where a thread meets its drop.
    float wx;
    float past = smax3(L * (S.x - tt), 0.0, 0.9 * B.x + 4.0, wx) + smax3(L * (tt - S.y), 0.0, 0.9 * B.y + 4.0, wx);
    float wc;
    float dn = smin3(h.d, d, 1.5 * B.w, wc);
    float rho = blendMax(rl + past, -dn, 0.5 * rl + 4.0);
    float ta = step5(t);
    float Rd = mix(C.x, C.y, ta);
    float Rn = blendMin(2.2 * rho, Rd, 0.5 * Rd + 2.0);
    Rn = mix(Rd, blendMax(Rn, 4.0, 3.0), S.z);
    unite(h, d, g, B.w, ka, Rn, mix(C.z, C.w, ta), 0.0, mix(E.x, E.y, ta), 0.0);
  }
  return h;
}
