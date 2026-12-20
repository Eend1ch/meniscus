// Glass materials and the height of the glass. Shared by the field pass, which computes the
// height and its gradient, and the glass pass, which shades with them.

uniform vec4 uMatA[8];       // drop material
uniform vec4 uMatB[8];       // toolbar material

struct Mat {
  float ior; float disp; float thick; float cap;
  float profile; float rimW; float rimCurve; float floatH;
  float frost; float edgeClarity; float density; float vibrancy;
  vec3 liquid; float tintAmt;
  float bright; float fresnel; float refl; float spill;
  float spec; float rough; float rimLight; float glow;
  float metal; float film; float edgeDark; float scatter;
  float crown;
};

Mat material(float m) {
  vec4 a = mix(uMatA[0], uMatB[0], m);
  vec4 b = mix(uMatA[1], uMatB[1], m);
  vec4 c = mix(uMatA[2], uMatB[2], m);
  vec4 d = mix(uMatA[3], uMatB[3], m);
  vec4 e = mix(uMatA[4], uMatB[4], m);
  vec4 f = mix(uMatA[5], uMatB[5], m);
  vec4 g = mix(uMatA[6], uMatB[6], m);
  vec4 k = mix(uMatA[7], uMatB[7], m);
  return Mat(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w, c.x, c.y, c.z, c.w,
             d.xyz, d.w, e.x, e.y, e.z, e.w, f.x, f.y, f.z, f.w, g.x, g.y, g.z, g.w, k.x);
}

// Bevel width: a rim band that never covers the whole drop, so even small drops keep a clear
// window in the middle. Smooth in R: R varies across blends, and a corner here was a crease there.
float bevelOf(float R, Mat m) {
  float w;
  float b = smin3(0.72 * R, m.rimW + m.profile * R, 0.12 * R + 2.0, w);
  return smax3(b, 1.0, 1.0, w);
}

// Height of the glass at depth t inside the edge, for local radius R. Small drops are domes and
// large ones slabs with a rim. Every piece is smooth in t and R, so the height over the union is
// as smooth as the field: the normal, taken from its gradient, has no folds.
float heightProfile(float t, float R, Mat m) {
  float c = max(m.cap, 1.0);
  float H = m.thick * m.cap * tanhSafe(R / c);
  float b = bevelOf(R, m);
  // Superellipse bevel: slope and curvature both vanish where it meets the flat top.
  float u = sat(t / b);
  float pe = m.rimCurve;
  float f = pow(max(1.0 - pow(1.0 - u, pe), 0.0), 1.0 / pe);
  // The crown: a share of the height rises as a dome over the whole drop, so the top magnifies
  // like a lens. Drops well under the capillary length are mostly dome.
  float sc = step5((R - 0.15 * c) / (0.75 * c));
  float cr = mix(max(m.crown, 0.7), m.crown, sc);
  float v = sat(t / R);
  float dome = 1.0 - (1.0 - v) * (1.0 - v) * (1.0 - v);
  return H * mix(f, dome, cr);
}
