// Shared helpers. Positions are CSS pixels with the origin at the top-left, y down.

const float PI = 3.14159265359;

float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 sat3(vec3 x) { return clamp(x, 0.0, 1.0); }

vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, 0.0), vec3(2.4)), step(0.04045, c));
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// PCG integer hash (Jarzynski & Olano 2020), written out here.
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}

float hash21(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 65536);
  return float(pcg(q.x ^ pcg(q.y))) * (1.0 / 4294967295.0);
}

vec2 hash22(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 65536);
  uint a = pcg(q.x ^ pcg(q.y));
  uint b = pcg(a ^ 0x9E3779B9u);
  return vec2(float(a), float(b)) * (1.0 / 4294967295.0);
}

// Smooth value noise with quintic fade.
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p;
    a *= 0.5;
  }
  return s;
}

// Quadratic polynomial smooth minimum. Returns the blended distance and, in w, the weight of b.
// The exact gradient of the result is mix(grad a, grad b, w), so attributes blend with w as well.
// tanh that cannot overflow: some drivers build it from exp(x), which is inf past x = 88 in fp32.
float tanhSafe(float x) {
  float e = exp(2.0 * clamp(x, -9.0, 9.0));
  return (e - 1.0) / (e + 1.0);
}

float smin(float a, float b, float k, out float w) {
  if (k < 1e-3) {
    w = b < a ? 1.0 : 0.0;
    return min(a, b);
  }
  w = sat(0.5 + 0.5 * (a - b) / k);
  return mix(a, b, w) - k * w * (1.0 - w);
}

// HSV-ish hue to RGB (smooth, used for tints and films).
vec3 hue3(float h) {
  return sat3(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0);
}

// Cubic smooth minimum: C2 (continuous to the second derivative), unlike the quadratic one, so
// nothing built on it shows a crease or a kink in a highlight. w is the weight of b: the exact
// gradient is mix(grad a, grad b, w). It bulges by at most k / 6.
float smin3(float a, float b, float k, out float w) {
  if (k < 1e-3) {
    w = b < a ? 1.0 : 0.0;
    return min(a, b);
  }
  float h = max(k - abs(a - b), 0.0) / k;
  float c = 0.5 * h * h;
  w = a < b ? c : 1.0 - c;
  return min(a, b) - h * h * h * k / 6.0;
}

float smax3(float a, float b, float k, out float w) {
  float r = -smin3(-a, -b, k, w);
  return r;
}

// Quintic step: zero first and second derivatives at both ends.
float step5(float x) {
  x = sat(x);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

// Smooth choice between two values without overshoot: a quintic-weighted blend that is a when a
// is well below b and b when well above, never outside [min, max]. A smooth minimum dips below
// both near a = b, which put dents into attributes such as the local radius.
float blendMin(float a, float b, float k) {
  return mix(b, a, step5(0.5 + 0.5 * (b - a) / max(k, 1e-3)));
}

float blendMax(float a, float b, float k) {
  return mix(b, a, step5(0.5 + 0.5 * (a - b) / max(k, 1e-3)));
}
