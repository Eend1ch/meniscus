// Hero capture for the README: the opening drop is pulled into a neck until it tears, then the
// torn piece is carried back and pressed in until it merges. Real renderer output, stepped at a fixed rate.
// Usage: node scripts/capture-hero.mjs  (app served at BASE; frames go to OUT as PNG), then
//        python3 scripts/make-gif.py captures/hero docs/hero.gif  (needs Pillow)
// Env: BASE (default http://127.0.0.1:5173/), OUT (default captures/hero), FPS (default 20), QUERY,
//      SECONDS, PATH_KEYS. The return point of the default path lands the drop within a few px of its start.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const pw = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const OUT = process.env.OUT ?? 'captures/hero';
const FPS = Number(process.env.FPS ?? 20);
const QUERY = process.env.QUERY ?? 'freeze=1&bg=type&theme=dark';
const SECONDS = Number(process.env.SECONDS ?? 5.4);
mkdirSync(OUT, { recursive: true });

// Pointer path in viewport fractions: [time s, x, y]; down at the first key, up at the last.
const PATH = JSON.parse(process.env.PATH_KEYS ?? '[[0.4,0.66,0.47],[1.3,0.9,0.54],[1.75,0.9,0.54],[2.8,0.585,0.47],[3.3,0.585,0.47]]');

const browser = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await page.goto(`${BASE}?${QUERY}`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__meniscus?.ready);
await page.evaluate(({ path }) => {
  const M = window.__meniscus;
  const ease = (u) => u * u * (3 - 2 * u);
  const at = (t) => {
    for (let i = 0; i < path.length - 1; i++) {
      const [t0, x0, y0] = path[i];
      const [t1, x1, y1] = path[i + 1];
      if (t <= t1) { const u = ease(Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))); return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u]; }
    }
    return path[path.length - 1].slice(1);
  };
  let t = 0;
  let down = false;
  window.__hero = (dt) => {
    const sub = 4;
    for (let k = 0; k < sub; k++) {
      t += dt / sub;
      const [px, py] = at(t);
      const x = px * innerWidth, y = py * innerHeight;
      if (!down && t >= path[0][0] && t < path[path.length - 1][0]) { M.pointer('down', x, y, 7); down = true; }
      else if (down && t >= path[path.length - 1][0]) { M.pointer('up', x, y, 7); down = false; }
      else if (down) M.pointer('move', x, y, 7);
      M.step(dt / sub);
      M.ui(dt / sub);
    }
    return M.stats().drops;
  };
}, { path: PATH });
const n = Math.round(SECONDS * FPS);
const counts = [];
for (let f = 0; f < n; f++) {
  counts.push(await page.evaluate((dt) => window.__hero(dt), 1 / FPS));
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => { window.__meniscus.render(); requestAnimationFrame(() => done()); })));
  await page.screenshot({ path: `${OUT}/f${String(f).padStart(3, '0')}.png` });
}
console.log('frames', n, 'drops per frame', counts.join(''));
await browser.close();
