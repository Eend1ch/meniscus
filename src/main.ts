import './styles.css';
import { App } from './app';
import { createGL, readCaps } from './gl/core';

const NO_FLOAT = 'This GPU runs WebGL2 but cannot render to floating-point textures, which the glass needs.';

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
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
