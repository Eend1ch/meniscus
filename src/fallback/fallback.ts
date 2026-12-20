// Fallback without WebGL2 (rule 4): the Type poster in plain CSS, with draggable glass circles made
// from backdrop-filter. They are thrown, bounce and nudge each other, but cannot merge or bend light.

import './fallback.css';
import { clockString, dateString } from '../scenes/type-mask';

interface Disc {
  el: HTMLElement;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  held: boolean;
}

export function startFallback(canvas: HTMLCanvasElement, reason: string) {
  canvas.style.display = 'none';
  const ui = document.getElementById('ui')!;
  ui.replaceChildren();
  document.body.classList.add('fb-mode');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const root = document.createElement('div');
  root.className = 'fb';
  root.innerHTML = `
    <div class="fb-poster" aria-hidden="true">
      <div class="fb-ruler"></div>
      <div class="fb-date"></div>
      <div class="fb-clock"></div>
      <div class="fb-line"><span>Read at the bottom of the meniscus</span><span>Water at 20 °C: 72.8 mN/m</span></div>
    </div>
    <section class="fb-note" role="status">
      <h1>A simplified version</h1>
      <p class="fb-reason"></p>
      <p>These drops are CSS glass: you can throw them around, but they do not bend light, merge or tear.
      A current Chrome, Edge, Firefox or Safari with hardware acceleration turned on shows the full version.</p>
    </section>`;
  ui.append(root);
  root.querySelector('.fb-reason')!.textContent = reason;

  const clock = root.querySelector<HTMLElement>('.fb-clock')!;
  const date = root.querySelector<HTMLElement>('.fb-date')!;
  // Same pinned clock as the WebGL poster for frozen captures (`clock=HH:MM` or `freeze=1`).
  const url = new URLSearchParams(location.search);
  const pinned = url.get('clock') ?? (url.get('freeze') === '1' ? '13:47' : null);
  const tick = () => {
    const now = new Date();
    clock.textContent = pinned ?? clockString(now);
    date.textContent = dateString(now);
  };
  tick();
  window.setInterval(tick, 15000);

  // Drops: a hero and two companions on a diagonal, as in the WebGL opening.
  const discs: Disc[] = [];
  const place = () => {
    const w = innerWidth;
    const h = innerHeight;
    const base = Math.min(w, h);
    return [
      [w * 0.56, h * 0.47, base * 0.17],
      [w * 0.56 - base * 0.3, h * 0.47 + base * 0.16, base * 0.075],
      [w * 0.56 + base * 0.27, h * 0.47 - base * 0.18, base * 0.04],
    ];
  };
  for (const [x, y, r] of place()) {
    const el = document.createElement('div');
    el.className = 'fb-drop';
    el.setAttribute('aria-hidden', 'true');
    root.append(el);
    const d: Disc = { el, x, y, r, vx: 0, vy: 0, held: false };
    discs.push(d);
    drag(d);
  }

  function drag(d: Disc) {
    let ox = 0;
    let oy = 0;
    let lx = 0;
    let ly = 0;
    let lt = 0;
    d.el.addEventListener('pointerdown', (e) => {
      d.el.setPointerCapture(e.pointerId);
      d.held = true;
      d.el.classList.add('held');
      ox = e.clientX - d.x;
      oy = e.clientY - d.y;
      lx = e.clientX;
      ly = e.clientY;
      lt = e.timeStamp;
      d.vx = d.vy = 0;
      e.preventDefault();
    });
    d.el.addEventListener('pointermove', (e) => {
      if (!d.held) return;
      d.x = e.clientX - ox;
      d.y = e.clientY - oy;
      const dt = Math.max(1, e.timeStamp - lt) / 1000;
      // Smoothed release velocity.
      d.vx = d.vx * 0.6 + ((e.clientX - lx) / dt) * 0.4;
      d.vy = d.vy * 0.6 + ((e.clientY - ly) / dt) * 0.4;
      lx = e.clientX;
      ly = e.clientY;
      lt = e.timeStamp;
    });
    const up = (e: PointerEvent) => {
      if (!d.held) return;
      d.held = false;
      d.el.classList.remove('held');
      if (e.timeStamp - lt > 80 || reduced.matches) d.vx = d.vy = 0;
    };
    d.el.addEventListener('pointerup', up);
    d.el.addEventListener('pointercancel', up);
  }

  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const w = innerWidth;
    const h = innerHeight;
    for (const d of discs) {
      if (!d.held) {
        const k = Math.exp(-dt * 1.6);
        d.vx *= k;
        d.vy *= k;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
      }
      if (d.x < d.r) { d.x = d.r; d.vx = Math.abs(d.vx) * 0.6; }
      if (d.x > w - d.r) { d.x = w - d.r; d.vx = -Math.abs(d.vx) * 0.6; }
      if (d.y < d.r) { d.y = d.r; d.vy = Math.abs(d.vy) * 0.6; }
      if (d.y > h - d.r) { d.y = h - d.r; d.vy = -Math.abs(d.vy) * 0.6; }
    }
    // Drops cannot merge here, so they nudge each other apart instead of overlapping.
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const a = discs[i];
        const b = discs[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const overlap = a.r + b.r + 6 - dist;
        if (overlap <= 0) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const wa = a.held ? 0 : b.held ? 1 : 0.5;
        const wb = 1 - wa;
        a.x -= nx * overlap * wa;
        a.y -= ny * overlap * wa;
        b.x += nx * overlap * wb;
        b.y += ny * overlap * wb;
      }
    }
    for (const d of discs) {
      d.el.style.width = d.el.style.height = `${(d.r * 2).toFixed(1)}px`;
      d.el.style.transform = `translate3d(${(d.x - d.r).toFixed(1)}px, ${(d.y - d.r).toFixed(1)}px, 0)`;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
