// Headless captures of the running app (Chromium + SwiftShader WebGL2).
// Usage: node scripts/shoot.mjs <name>=<query>[|<js>] [...]   e.g. light="bg=type&theme=light&t=1"
// The optional <js> runs in the page after start (window.M is the debug API), then the frame is redrawn.
// Options via env: W, H, DPR, BASE (default http://127.0.0.1:5173/), OUT (default captures/)
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const W = Number(process.env.W ?? 1440);
const H = Number(process.env.H ?? 900);
const DPR = Number(process.env.DPR ?? 1);
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const OUT = process.env.OUT ?? 'captures';
mkdirSync(OUT, { recursive: true });

const shots = process.argv.slice(2).map((a) => {
  const i = a.indexOf('=');
  const rest = a.slice(i + 1);
  const j = rest.indexOf('|');
  return { name: a.slice(0, i), query: j < 0 ? rest : rest.slice(0, j), js: j < 0 ? '' : rest.slice(j + 1) };
});

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));

for (const s of shots) {
  const t0 = Date.now();
  await page.goto(BASE + '?' + s.query, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__meniscus?.ready === true, null, { timeout: 60000 }).catch(() => errors.push('not ready: ' + s.name));
  if (s.js) {
    await page.evaluate(async (code) => {
      const M = window.__meniscus;
      window.M = M;
      await new Function('M', `return (async () => { ${code} })()`)(M);
      M.render();
    }, s.js).catch((e) => errors.push('[js] ' + e.message));
  }
  await page.waitForTimeout(Number(process.env.WAIT ?? 250));
  const file = `${OUT}/${s.name}.jpg`;
  await page.screenshot({ path: file, type: 'jpeg', quality: 84 });
  const stats = await page.evaluate(() => window.__meniscus?.stats?.());
  console.log(file, `${Date.now() - t0}ms`, JSON.stringify({ canvas: stats?.canvas, half: stats?.caps?.halfFloatTargets, gl: stats?.caps?.renderer }));
}
if (errors.length) console.log('console:\n' + errors.slice(0, 20).join('\n'));
await browser.close();
