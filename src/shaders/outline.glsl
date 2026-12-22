// Depth inside a drop, from its outline alone.
//
// For a point p, W(p) is the integral of 1 / r over all directions, r being the way to the outline.
// 2 / W is a distance: exactly zero on the outline with slope one there, and between edges it is an
// average over the whole outline, never the nearest edge, so it has no ridge, crease or seam
// anywhere inside, whatever shape the drop is in. One drop is one outline, so a neck, a thread or a
// fresh joint is not a separate piece that could show an edge of its own.

uniform sampler2D uSegs;     // outline segments: x0, y0, x1, y1 in CSS px, liquid on the left
uniform ivec2 uGroups;       // first group and count of this drop; a group is up to 8 segments in a row
uniform ivec2 uMate;         // the same of the drop it is about to join
uniform float uJoin;         // how far the film between them is gone

struct Depth {
  float tau;  // 2 / W: positive inside, negative outside
  vec2 g;     // its gradient
  float far;  // distance to the outline
};

vec4 seg(int i) { return texelFetch(uSegs, ivec2(i & (SEG_W - 1), i / SEG_W), 0); }

// Adds the segment a to b, both relative to the point.
void addEdge(vec2 a, vec2 b, inout float W, inout vec2 G, inout float near) {
  vec2 e = b - a;
  float L2 = max(dot(e, e), 1e-8);
  float ia = inversesqrt(max(dot(a, a), 1e-8)), ib = inversesqrt(max(dot(b, b), 1e-8));
  float L = sqrt(L2);
  vec2 t = e / L;
  vec2 n = vec2(t.y, -t.x);               // out of the liquid
  float h = dot(n, a);                    // distance to the segment's line
  // I = integral of ds / r^3 along the segment, in a form with no cancellation.
  float I = L * (ia + ib) / max(1.0 / (ia * ib) + dot(a, b), 1e-5);
  float a3 = ia * ia * ia, b3 = ib * ib * ib;
  W += h * I;
  G += n * (I + dot(t, b) * b3 - dot(t, a) * a3) + t * (h * (a3 - b3));
  vec2 c = a + e * clamp(-dot(a, e) / L2, 0.0, 1.0);
  near = min(near, dot(c, c));
}

// The same for a whole drop.
void addDrop(ivec2 groups, vec2 p, inout float W, inout vec2 G, inout float near) {
  int end = groups.x + groups.y;
  for (int k = groups.x; k < end; k++) {
    vec4 g = seg(SEG_W * SEG_ROWS + k);
    int id = int(g.w + 0.5);
    int i = id >> 4, n = id & 15;
    vec2 c = g.xy - p;
    if (n > 2 && dot(c, c) > FAR * FAR * g.z * g.z) {
      // From afar two chords do for the whole group: the outline strays from them by a hundredth of
      // the distance at most, and its ends stay where they are, so the turn adds up exactly.
      vec2 a = seg(i).xy - p, m = seg(i + (n >> 1)).xy - p, b = seg(i + n - 1).zw - p;
      addEdge(a, m, W, G, near);
      addEdge(m, b, W, G, near);
    } else {
      for (int s = i; s < i + n; s++) {
        vec4 e = seg(s);
        addEdge(e.xy - p, e.zw - p, W, G, near);
      }
    }
  }
}

Depth outlineDepth(vec2 p) {
  float W = 0.0;
  vec2 G = vec2(0.0);
  float near = 1e12;
  addDrop(uGroups, p, W, G, near);
  if (uJoin > 0.0 && W > 0.0) {
    // The integrals of two drops add up to that of the drop they become, so letting the other one in
    // by degrees heals the crease between them, and nothing changes at the moment they join.
    float V = 0.0, none = 0.0;
    vec2 H = vec2(0.0);
    addDrop(uMate, p, V, H, none);
    if (V < 0.0) { W = max(W + uJoin * V, 1e-6); G += uJoin * H; }
  }
  W = abs(W) < 1e-6 ? 1e-6 : W;
  Depth o;
  o.tau = 2.0 / W;
  o.g = -2.0 / (W * W) * G;
  o.far = sqrt(near);
  return o;
}

// Depth below the edge that a round drop of radius R has at the same 2 / W, so every setting of the
// glass profile means what it says on a round drop. (There 2 / W = R (1 - q) / (2 E(q)), q = share
// of the radius squared, E the complete elliptic integral; this inverts it to within 1 %.)
float depthOf(float tau, float R) {
  float x = min(PI * tau / R, 1.6);
  float q = (1.0 - x) * (1.0 + x * (0.3634 - 0.03 * x));
  q = 0.5 * (q + sqrt(q * q + 4e-4));       // rounds the very top
  return R * (1.0 - sqrt(min(q, 1.0)));
}

// Signed distance for edges, rims and shadows: negative inside. Outside it goes over from the
// smooth form at the edge to the true distance.
float signedDepth(Depth o, float R) {
  if (o.tau >= 0.0 && o.tau < 1e5) return -depthOf(o.tau, R);
  return mix(min(-o.tau, 2.0 * o.far + 1.0), o.far, smoothstep(0.0, 14.0, o.far));
}
