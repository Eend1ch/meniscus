import './styles.css';
import { App } from './app';
import { createGL } from './gl/core';

async function boot() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const url = new URLSearchParams(location.search);
  const gl = url.get('fallback') === '1' ? null : createGL(canvas);
  if (!gl) {
    const { startFallback } = await import('./fallback/fallback');
    startFallback(canvas, 'WebGL2 is not available in this browser.');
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
