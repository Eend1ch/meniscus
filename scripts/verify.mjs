// Verification matrix: the same scenes in Chromium, WebKit and Firefox, light and dark.
// Usage: node scripts/verify.mjs [chromium,webkit,firefox]
// Env: BASE (default http://127.0.0.1:5173/), OUT (default captures/verify),
//      WEBKIT_PATH / FIREFOX_PATH (executables, when not using Playwright's own downloads),
//      FIREFOX_HEADFUL=1 (run Firefox with a window, e.g. under xvfb-run: headless Firefox has no WebGL here).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const pw = require('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:5173/';
const OUT = process.env.OUT ?? 'captures/verify';
mkdirSync(OUT, { recursive: true });
const engines = (process.argv[2] ?? 'chromium,webkit,firefox').split(',');

const desktop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
// The opening hero drop (see seedDrops in src/app.ts), landscape layout.
const hero = 'const x = innerWidth * 0.56, y = innerHeight * 0.47, r = Math.max(56, Math.min(170, Math.min(innerWidth, innerHeight) * 0.19));';
const CASES = [
  ['type-light', 'freeze=1&bg=type&theme=light'],
  ['type-dark', 'freeze=1&bg=type&theme=dark'],
  ['grid-light-bubble', 'freeze=1&bg=grid&theme=light&material=bubble'],
  ['grid-dark-menu', 'freeze=1&bg=grid&theme=dark', "M.openMenu('mat'); M.ui(0.6); M.step(1); M.ui(0.6);"],
  ['rings-light-water', 'freeze=1&bg=rings&theme=light&material=water'],
  ['aurora-dark-mercury', 'freeze=1&bg=aurora&theme=dark&material=mercury'],
  ['bokeh-dark-frost', 'freeze=1&bg=bokeh&theme=dark&material=frost'],
  ['type-light-honey-panel', 'freeze=1&bg=type&theme=light&material=honey', 'M.debugPanel(true); M.ui(0.5);'],
  ['type-light-split', 'freeze=1&bg=type&theme=light', `${hero} M.split(x, y); M.step(0.42);`],
  ['type-dark-pull', 'freeze=1&bg=type&theme=dark', `${hero} M.pointer('down', x + r * 0.9, y, 3); for (let i = 1; i <= 30; i++) { M.pointer('move', x + r * 0.9 + i * 5, y - i * 1.5, 3); M.step(1 / 60); }`],
  // A dropped photo must appear upright: red band on top, green on the left (an ImageBitmap
  // ignores UNPACK_FLIP_Y_WEBGL, which once turned photos upside down).
  ['photo-orientation', 'freeze=1&bg=photo&theme=dark', `
    const c = document.createElement('canvas'); c.width = 600; c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#2838dc'; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#e62828'; g.fillRect(0, 0, 600, 150);
    g.fillStyle = '#28c850'; g.fillRect(0, 0, 150, 400);
    const blob = await new Promise((done) => c.toBlob(done, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'orientation.png', { type: 'image/png' }));
    for (const d of M.world.drops) d.move(innerWidth * 0.55 - d.x, innerHeight * 0.5 - d.y);
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 1000));
    M.render();
    const gc = document.getElementById('scene');
    const k = document.createElement('canvas'); k.width = gc.width; k.height = gc.height;
    const kx = k.getContext('2d'); kx.drawImage(gc, 0, 0);
    const px = (fx, fy) => Array.from(kx.getImageData(Math.round(fx * k.width), Math.round(fy * k.height), 1, 1).data);
    const top = px(0.8, 0.04), bottom = px(0.8, 0.95), left = px(0.08, 0.5);
    const red = (q) => q[0] > 140 && q[1] < 110 && q[2] < 110;
    const green = (q) => q[1] > 120 && q[0] < 110 && q[2] < 130;
    const blue = (q) => q[2] > 140 && q[0] < 110 && q[1] < 120;
    if (!(red(top) && blue(bottom) && green(left))) console.error('photo orientation wrong: top ' + top + ', bottom ' + bottom + ', left ' + left);
  `],
  ['fallback-light', 'fallback=1&freeze=1&theme=light'],
  ['fallback-dark', 'fallback=1&freeze=1&theme=dark'],
  ['phone-dark', 'freeze=1&bg=aurora&theme=dark', '', 'phone'],
  ['phone-light-menu', 'freeze=1&bg=grid&theme=light', "M.openMenu('bg'); M.ui(0.6); M.step(1); M.ui(0.6);", 'phone'],
];

function launchOptions(engine) {
  if (engine === 'chromium') return { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };
  if (engine === 'webkit') return process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {};
  return {
    ...(process.env.FIREFOX_PATH ? { executablePath: process.env.FIREFOX_PATH } : {}),
    headless: process.env.FIREFOX_HEADFUL !== '1',
    firefoxUserPrefs: { 'webgl.force-enabled': true },
  };
}

function contextOptions(engine, kind) {
  if (kind !== 'phone') return desktop;
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true };
  // Firefox has no mobile emulation; the others also get a coarse pointer without hover.
  return engine === 'firefox' ? phone : { ...phone, isMobile: true };
}

const summary = {};
for (const engine of engines) {
  const browser = await pw[engine].launch({ timeout: 90000, ...launchOptions(engine) });
  const rows = [];
  for (const [name, query, js = '', kind = 'desktop'] of CASES) {
    const ctx = await browser.newContext(contextOptions(engine, kind));
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    const t0 = Date.now();
    await page.goto(`${BASE}?${query}`, { waitUntil: 'load', timeout: 90000 });
    const fallback = query.includes('fallback=1');
    if (fallback) await page.waitForSelector('.fb-drop', { timeout: 30000 });
    else await page.waitForFunction(() => window.__meniscus?.ready || document.querySelector('.fb-note'), null, { timeout: 90000 });
    const state = await page.evaluate(async (code) => {
      const M = window.__meniscus;
      if (!M) return { app: false, fallback: !!document.querySelector('.fb-note') };
      if (code) await new Function('M', `return (async () => { ${code} })()`)(M);
      // Draw a dozen frames inside requestAnimationFrame, as the live loop does: headless WebKit
      // shows a new WebGL frame only after several presented ones, so a single M.render() looks stale.
      await new Promise((done) => { let n = 0; const f = () => { M.render(); if (++n < 12) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
      const s = M.stats();
      return { app: true, canvas: s.canvas, quality: s.quality.name, device: s.quality.device.cls, renderer: s.caps.renderer, halfFloat: s.caps.halfFloatTargets };
    }, js);
    await page.waitForTimeout(js.includes('openMenu') || js.includes('debugPanel') ? 700 : 250);
    await page.screenshot({ path: `${OUT}/${engine}-${name}.jpg`, type: 'jpeg', quality: 82 });
    rows.push({ name, ms: Date.now() - t0, ...state, errors });
    console.log(`${engine} ${name} ${Date.now() - t0}ms ${JSON.stringify(state)}${errors.length ? ' ERRORS ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
  summary[engine] = { version: browser.version(), rows };
  await browser.close();
}
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2));
