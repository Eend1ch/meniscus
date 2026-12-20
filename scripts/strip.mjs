// Deterministic frame strips of scripted interactions (Chromium + SwiftShader WebGL2).
// Usage: node scripts/strip.mjs <scenario> [extra query]   scenarios: tendril, merge, split, tear
// Env: W, H, DPR, BASE (default http://127.0.0.1:5173/), OUT (default captures/), FRAMES (comma list of seconds)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const W = Number(process.env.W ?? 1440);
const H = Number(process.env.H ?? 900);
const DPR = Number(process.env.DPR ?? 1);
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const OUT = process.env.OUT ?? 'captures';
const name = process.argv[2] ?? 'tendril';
const extra = process.argv[3] ?? '';
mkdirSync(OUT, { recursive: true });

// In-page scenario library: init(M) once, tick(M, t) before every 1/240 s step.
const LIB = `
window.__scen = {
  tendril: {
    frames: [0.2, 0.45, 0.7, 0.95, 1.2, 1.6],
    init(M) {
      const d = M.world.drops[0], r = Math.sqrt(d.area / Math.PI);
      this.x0 = d.x + 0.8 * r; this.y0 = d.y - 0.12 * r;
      M.pointer('down', this.x0, this.y0, 1, 0);
    },
    tick(M, t) {
      const k = Math.min(t / 1.3, 1), e = k * k * (3 - 2 * k);
      if (t < 1.45) M.pointer('move', this.x0 + 470 * e, this.y0 - 70 * e, 1, t * 1000);
      else if (!this.up) { this.up = true; M.pointer('up', this.x0 + 470, this.y0 - 70, 1, t * 1000); }
    },
  },
  merge: {
    frames: [0.08, 0.16, 0.26, 0.38, 0.55, 0.8],
    init(M) {
      const w = M.world, W = w.bounds.w, H = w.bounds.h;
      w.drops.length = 0;
      w.addDrop(W * 0.45, H * 0.5, 120);
      const b = w.addDrop(W * 0.45 + 120 + 85 + 14, H * 0.47, 85);
      b.vx = -150;
    },
    tick() {},
  },
  split: {
    frames: [0.1, 0.3, 0.5, 0.65, 0.8, 1.1],
    init(M) { const d = M.world.drops[0]; M.split(d.x, d.y); },
    tick() {},
  },
};
`;

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
await page.goto(`${BASE}?freeze=1&drops=1&${extra}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__meniscus?.ready === true, null, { timeout: 60000 });
await page.evaluate(LIB);
const frames = process.env.FRAMES ? process.env.FRAMES.split(',').map(Number) : await page.evaluate((n) => window.__scen[n].frames, name);
await page.evaluate((n) => {
  const S = window.__scen[n];
  S.t = 0;
  S.init(window.__meniscus);
  window.__meniscus.render();
}, name);
for (const T of frames) {
  const info = await page.evaluate(([n, T]) => {
    const M = window.__meniscus, S = window.__scen[n];
    while (S.t < T - 1e-9) { S.tick(M, S.t); M.step(1 / 240); S.t += 1 / 240; }
    M.render();
    const st = M.stats();
    return `drops=${st.drops} bonds=${st.bonds} stubs=${st.stubs} area=${Math.round(st.area)}`;
  }, [name, T]);
  const file = `${OUT}/${name}-${T.toFixed(2)}.jpg`;
  await page.screenshot({ path: file, type: 'jpeg', quality: 84 });
  console.log(file, info);
}
if (errors.length) console.log('console:\n' + errors.slice(0, 20).join('\n'));
await browser.close();
