import './styles.css';
import { App } from './app';
import { createGL, readCaps } from './gl/core';

const NO_FLOAT = 'This GPU runs WebGL2 but cannot render to floating-point textures, which the glass needs.';

/** Vite links the stylesheet after this module, and WebKit can run the module before the sheet
 *  applies: the canvas would then measure at its default 300×150 and the opening drops would be laid
 *  out for that size. Wait, at most 5 s, until the canvas is styled. */
async function stylesApplied(canvas: HTMLCanvasElement) {
  const t0 = performance.now();
  while (getComputedStyle(canvas).position !== 'fixed' && performance.now() - t0 < 5000) {
    await new Promise((done) => setTimeout(done, 16));
  }
}

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  await stylesApplied(canvas);
  const url = new URLSearchParams(location.search);
  const theme = url.get('theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  const gl = url.get('fallback') === '1' ? null : createGL(canvas);
  if (!gl) {
    const { startFallback } = await import('./fallback/fallback');
    startFallback(canvas, 'WebGL2 is not available in this browser.');
    return;
  }
  if (!readCaps(gl).halfFloatTargets) {
    const { startFallback } = await import('./fallback/fallback');
    startFallback(canvas, NO_FLOAT);
    return;
  }
  try {
    const app = new App(canvas, gl, url);
    await app.init();
    app.start();
  } catch (err) {
    console.error(err);
    const { startFallback } = await import('./fallback/fallback');
    startFallback(canvas, 'The glass renderer could not start on this device.');
  }
}

boot();
