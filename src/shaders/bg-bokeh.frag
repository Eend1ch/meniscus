// Bokeh: city lights thrown out of focus. Three layers of soft discs, slightly brighter toward
// their rims, drift at different speeds; under glass they swim and fringe into colour.
// At night they add light; by day they tint like coloured glass over paper.

#include "common"
#include "bg-common"

uniform vec3 uSky0;      // top
uniform vec3 uSky1;      // band
uniform vec3 uSky2;      // bottom
uniform vec4 uBand;      // band centre (fraction of height), half-height, gain, mode (0 lights, 1 tint)
uniform vec3 uPal[6];

void layer(vec2 p, float cell, vec2 rr, float speed, float seed, float dens, float gain, float bandW,
           inout vec3 light, inout vec3 filt) {
  float H = uViewCss.y;
  vec2 drift = vec2(uTime * speed, sin(uTime * 0.05 + seed) * speed * 2.0);
  vec2 q = (p + drift) / cell;
  vec2 ci = floor(q);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 c = ci + vec2(float(i), float(j));
      vec2 h = hash22(c * 1.31 + seed);
      vec2 centre = (c + 0.2 + 0.6 * h) * cell - drift;
      float yN = centre.y / H;
      float bz = (yN - uBand.x) / uBand.y;
      float band = exp(-bz * bz);
      float keep = dens * mix(1.0, band, bandW);
      if (hash21(c * 2.17 + seed + 3.1) > keep) continue;
      float r = mix(rr.x, rr.y, pow(hash21(c + seed + 7.7), 1.6));
      float rho = length(p - centre);
      float d = rho - r;
      float edge = 1.4 + r * 0.06;
      float disc = sat(0.5 - d / edge);
      if (disc <= 0.0) continue;
      // Spherical aberration: a defocused disc is a little brighter toward its rim.
      float body = 0.55 + 0.45 * pow(sat(rho / r), 3.0);
      float rim = exp(-abs(d + edge) / (0.06 * r + 0.8));
      float tw = 0.9 + 0.1 * sin(uTime * (0.4 + h.x * 1.3) + h.y * 6.28);
      // Weighted palette: mostly sodium and warm white, a few cool, red and green lights.
      float u = hash21(c + seed + 11.0);
      int pi = u < 0.34 ? 0 : u < 0.58 ? 1 : u < 0.72 ? 2 : u < 0.84 ? 3 : u < 0.93 ? 4 : 5;
      vec3 col = uPal[pi];
      float lum = (0.35 + 0.65 * hash21(c + seed + 19.0)) * gain * tw * mix(0.5, 1.0, band);
      light += col * lum * disc * (0.5 * body + 0.3 * rim);
      filt *= mix(vec3(1.0), col, sat(lum * disc * (0.75 * body + 0.25 * rim)));
    }
  }
}

void main() {
  vec2 p = scenePos();
  float H = uViewCss.y;
  float y = p.y / H;
  vec3 sky = mix(uSky0, uSky1, smoothstep(0.0, uBand.x, y));
  sky = mix(sky, uSky2, smoothstep(uBand.x, 1.0, y));
  // City haze under the band.
  float hz = (y - uBand.x - 0.04) / (uBand.y * 1.4);
  sky += uSky1 * 0.6 * exp(-hz * hz) * (1.0 - uBand.w);

  vec3 light = vec3(0.0);
  vec3 filt = vec3(1.0);
  layer(p, 64.0, vec2(9.0, 20.0), 3.0, 1.0, 0.5, 1.0, 1.0, light, filt);
  layer(p, 150.0, vec2(24.0, 62.0), 6.5, 5.0, 0.5, 0.7, 0.85, light, filt);
  layer(p, 320.0, vec2(70.0, 160.0), 11.0, 9.0, 0.45, 0.4, 0.5, light, filt);

  vec3 col;
  if (uBand.w > 0.5) {
    col = sky * mix(vec3(1.0), filt, uBand.z) + light * 0.12;
  } else {
    col = sky + light * uBand.z;
  }
  col += uGrain * paper(p) * 0.35;
  fragColor = vec4(max(col, 0.0), 1.0);
}
