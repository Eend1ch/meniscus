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
  vec2 g;     // gradient of d (unit where the field is a true distance, shorter inside blends)
  float R;    // local drop radius (drives height and bevel)
  vec2 Rg;    // gradient of R: where a neck dips below its drops the normal must follow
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
    wc = v * v * (3.0 - 2.0 * v);
    dwc = 6.0 * v * (1.0 - v) / e;
    wcr = v * (3.0 - 2.0 * v) / e;
  }
  float re = R + (r - R) * wc;
  vec2 grad = (srp - (r - R) * dwc) * u - (dr * wcr) * vec2(-s, c);
  // The scale makes it a first-order distance at the outline, where it is never below 1.
  float gm = max(length(grad), 1.0);
  d = (sr - re) / gm;
  g = grad / gm;
}

// Neck: a capsule from a to b whose radius narrows to the waist w at tw and widens to fa / fb
// at the span ends t0 / t1; outside the span the radius stays at fa / fb.
// Coalescences span centre to centre; threads and stubs span the exposed length.
// Within e of the axis the distance to it is rounded (a C2 smooth |x|): a plain capsule folds
// along its axis, which drew a seam down every neck and made threads look like gables.
// Also returns the gradients of t and of the local radius rl.
void neckField(int i, vec2 p, out float d, out vec2 g, out float t, out float rl, out vec2 tg, out vec2 rlg) {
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
  // f(a) = (n+1) a^n - n a^(n+1): flat at the waist and at the span ends, so the gradient is
  // continuous everywhere and the first-order distance below has no seams. Each side has its
  // own span and end radius, so the two halves curve differently at the waist; a C2 step
  // between them keeps the outline's curvature continuous (a mirror shows any jump as a line).
  float sL = max(tw - S.x, 1e-4);
  float sR = max(S.y - tw, 1e-4);
  float xr = t - tw;
  float sx = sign(xr);
  float aL = min(abs(xr) / sL, 1.0);
  float aR = min(abs(xr) / sR, 1.0);
  float pL = pow(max(aL, 1e-4), n - 1.0);
  float pR = pow(max(aR, 1e-4), n - 1.0);
  float rLf = B.z + (B.x - B.z) * pL * aL * ((n + 1.0) - n * aL);
  float rRf = B.z + (B.y - B.z) * pR * aR * ((n + 1.0) - n * aR);
  float dL = (B.x - B.z) * n * (n + 1.0) * pL * (1.0 - aL) * sx / sL;
  float dR = (B.y - B.z) * n * (n + 1.0) * pR * (1.0 - aR) * sx / sR;
  float ep = 0.35 * min(sL, sR);
  float q = sat(0.5 + 0.5 * xr / ep);
  float sw = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  float dsw = (q > 0.0 && q < 1.0) ? 15.0 * q * q * (1.0 - q) * (1.0 - q) / ep : 0.0;
  rl = mix(rLf, rRf, sw);
  float drdt = mix(dL, dR, sw) + (rRf - rLf) * dsw;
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
  // neck. A local scale (the gradient's length at the point) dips wherever the outline turns
  // steeply, and a scale that switches at the waist steps; either way the far field bent, and
  // pulled bumps and lines into the union. Never below 1, so the field cannot blow up near the axis.
  float L = sqrt(L2);
  float kL = (B.x - B.z) / (sL * L);
  float kR = (B.y - B.z) / (sR * L);
  float qa = sat((t - S.x) / max(S.y - S.x, 1e-4));
  float gm = min(sqrt(1.0 + mix(kL * kL, kR * kR, qa * qa * (3.0 - 2.0 * qa))), 4.0);
  d = (sd - rl) / gm;
  g = (sg - rlg) / gm;
  // Far from the surface the first-order estimate can fall below a hard bound: the neck lies
  // inside the capsule of its widest radius. A smooth max keeps the field free of creases.
  float far = dl - max(max(B.x, B.y), B.z);
  float wf;
  d = -smin(-d, -far, 4.0, wf);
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

// Adds one shape to the union. smin's weight w gives the exact distance and gradient. The
// attributes blend over their own reach ka >= k with a C1 weight, so R (which sets the height)
// changes gently where a neck meets its drop and its gradient, which the normal takes, stays
// continuous.
void unite(inout Hit h, float d, vec2 g, float k, float ka, float R, vec2 Rg, float hs, float mat, float hue, float panel) {
  float w;
  ka = max(ka, 0.5);
  float wa = sat(0.5 + 0.5 * (h.d - d) / ka);
  vec2 gw = (wa > 0.0 && wa < 1.0) ? (0.5 / ka) * (h.g - g) : vec2(0.0);
  float dn = smin(h.d, d, k, w);
  float ws = wa * wa * (3.0 - 2.0 * wa);
  h.Rg = mix(h.Rg, Rg, ws) + (R - h.R) * (6.0 * wa * (1.0 - wa)) * gw;
  h.R = mix(h.R, R, ws);
  h.hs = mix(h.hs, hs, ws);
  h.mat = mix(h.mat, mat, ws);
  h.hue = mix(h.hue, hue, ws);
  h.panel = mix(h.panel, panel, ws);
  h.g = mix(h.g, g, w);
  h.d = dn;
}

Hit sceneField(vec2 p) {
  Hit h = Hit(1e4, vec2(0.0, -1.0), 1.0, vec2(0.0), 0.0, 0.0, 0.0, 0.0);
  int nd = int(sInfo.x);
  int nn = int(sInfo.y);
  int nb = int(sInfo.z);
  float k = sInfo.w;
  // Toolbar glass first: bar and menus blend with each other at their own k, while drops meet
  // them at the drops' smaller reach, so a menu never swallows a drop.
  for (int i = 0; i < MAX_BOXES; i++) {
    if (i >= nb) break;
    float d; vec2 g;
    boxField(i, p, d, g);
    vec4 B = sBoxB[i];
    if (d > h.d + B.y) continue;
    unite(h, d, g, B.y, B.y, min(sBoxA[i].z, sBoxA[i].w), vec2(0.0), B.z, B.w, 0.0, sBoxC[i].x);
  }
  for (int i = 0; i < MAX_DROPS; i++) {
    if (i >= nd) break;
    vec4 D = sDrop[i];
    vec4 X = sAttr[i];
    float ka = max(2.0 * k, 0.5);
    if (length(p - D.xy) - X.z > h.d + ka) continue; // bounded: cannot change the union
    float d; vec2 g;
    dropField(i, p, d, g);
    unite(h, d, g, k, ka, D.z, vec2(0.0), D.w, X.y, X.x, 0.0);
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
    // thickness the neck stands for. That is its radius along the exposed span, growing fast past
    // the span's ends (inside the drops it joins, which it must not dent), and never less than
    // the depth of the union (where a third drop fills the gap, the neck is no longer thin).
    // Every clamp is smooth, so R has no kinks.
    float L = length(sNeckA[i].zw - sNeckA[i].xy);
    float wc;
    // px past each end of the span, each smoothed over its junction's own size (the thread meets
    // the drop's wall a little inside the rim; a faster climb shows as a stripe across the neck).
    // Two separate terms: the larger of the two would fold in the middle of a short thread.
    // Measured on the unclamped axis: t stops at the drop centres, and a slope cut off there drew
    // a line across merging drops.
    vec2 ba = sNeckA[i].zw - sNeckA[i].xy;
    vec2 ttg = ba / max(dot(ba, ba), 1e-3);
    float tt = dot(p - sNeckA[i].xy, ttg);
    float wa; float wb;
    float past = -smin(L * (tt - S.x), 0.0, 0.6 * B.x + 3.0, wa) - smin(L * (S.y - tt), 0.0, 0.6 * B.y + 3.0, wb);
    float rho = rl + past;
    vec2 rhog = rlg + L * (wa - wb) * ttg;
    float dn = smin(h.d, d, B.w, wc);
    vec2 gn = mix(h.g, g, wc);
    rho = -smin(-rho, dn, 0.25 * rl + 2.0, wc);
    rhog = mix(rhog, -gn, wc);
    // Drop-to-drop attributes follow a smoothstep of t: t is clamped at the drop centres, and a
    // linear ramp would put a kink in R there, which a mirror shows as a line.
    float ta = t * t * (3.0 - 2.0 * t);
    float Rd = mix(C.x, C.y, ta);
    vec2 Rdg = (C.y - C.x) * 6.0 * t * (1.0 - t) * tg;
    float Rn = smin(2.2 * rho, Rd, 0.3 * Rd + 1.0, wc);
    vec2 Rng = mix(2.2 * rhog, Rdg, wc);
    Rn = -smin(-Rn, -4.0, 2.0, wc);
    Rng *= 1.0 - wc;
    unite(h, d, g, B.w, ka, Rn, Rng, mix(C.z, C.w, ta), 0.0, mix(E.x, E.y, ta), 0.0);
  }
  return h;
}
