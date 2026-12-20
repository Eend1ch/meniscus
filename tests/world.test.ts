import { describe, expect, it } from 'vitest';
import { defaultParams } from '../src/params';
import { inflation, lensArea, radiusOf, rng, STEP, World } from '../src/sim/world';

function makeWorld(seed = 1) {
  const p = defaultParams();
  p.drift = 0;
  const w = new World(p, seed);
  w.bounds = { w: 1600, h: 1000 };
  return w;
}

const run = (w: World, seconds: number) => {
  for (let i = 0, n = Math.round(seconds / STEP); i < n; i++) w.step(STEP);
};

const expectClose = (a: number, b: number, rel = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

/** Drags pointer `id` from its current spot by (dx, dy) over `seconds`, stepping the world. */
function drag(w: World, id: number, x0: number, y0: number, dx: number, dy: number, seconds: number, check?: () => void) {
  const n = Math.round(seconds / STEP);
  for (let i = 1; i <= n; i++) {
    w.moveGrab(id, x0 + (dx * i) / n, y0 + (dy * i) / n);
    w.step(STEP);
    check?.();
  }
}

describe('geometry', () => {
  it('lens area has the right limits', () => {
    expect(lensArea(120, 50, 60)).toBe(0);
    expectClose(lensArea(0, 50, 60), Math.PI * 2500);
    expectClose(lensArea(40, 30, 50), lensArea(40, 50, 30));
  });

  it('inflation keeps the union of two overlapping circles at their total area', () => {
    for (const [d, r1, r2] of [[0, 50, 50], [20, 50, 50], [60, 40, 70], [100, 50, 50], [10, 80, 20]]) {
      const s = inflation(d, r1, r2);
      const union = Math.PI * s * s * (r1 * r1 + r2 * r2) - lensArea(d, s * r1, s * r2);
      expectClose(union, Math.PI * (r1 * r1 + r2 * r2), 2e-3);
    }
  });
});

describe('coalescence', () => {
  it('two drops that meet gently merge into one and keep their area', () => {
    const w = makeWorld();
    w.addDrop(700, 500, 60);
    const b = w.addDrop(818, 500, 55);
    b.vx = -80;
    const a0 = w.totalArea();
    run(w, 2);
    expect(w.drops.length).toBe(1);
    expect(w.bonds.length).toBe(0);
    expectClose(w.totalArea(), a0);
    expectClose(radiusOf(w.drops[0].area), Math.hypot(60, 55), 1e-9);
  });

  it('touching drops become one round drop within a fraction of a second, with a slight wobble', () => {
    const w = makeWorld();
    w.addDrop(700, 500, 62);
    w.addDrop(700 + 62 + 46 - 1, 500, 46);
    let done = -1;
    let peak = 0;
    for (let i = 0, n = Math.round(1.6 / STEP); i < n; i++) {
      w.step(STEP);
      if (done < 0 && w.drops.length === 1) done = w.time;
      if (done >= 0 && w.time > done + 0.05) peak = Math.max(peak, Math.hypot(w.drops[0].m2x, w.drops[0].m2y));
    }
    expect(done).toBeGreaterThan(0);
    expect(done).toBeLessThan(0.3);
    // A swing or two, then round.
    expect(peak).toBeLessThan(0.12);
    expect(Math.hypot(w.drops[0].m2x, w.drops[0].m2y)).toBeLessThan(0.01);
  });

  it('a press dents a drop and the outline springs back', () => {
    const w = makeWorld();
    const d = w.addDrop(700, 500, 60);
    w.press(1, 750, 500, 6);
    run(w, 0.05);
    const dent = Math.hypot(d.m2x, d.m2y) + Math.hypot(d.m3x, d.m3y);
    expect(dent).toBeGreaterThan(0.01);
    w.release(1, 0, 0);
    run(w, 1.5);
    expect(Math.hypot(d.m2x, d.m2y) + Math.hypot(d.m3x, d.m3y)).toBeLessThan(0.005);
  });

  it('a stretched water thread pinches off once it is longer than a few widths, after necking down', () => {
    const p = defaultParams();
    p.drift = 0;
    p.viscosity = 0.07;
    const w = new World(p, 2);
    w.bounds = { w: 1600, h: 1000 };
    w.addDrop(500, 500, 74);
    w.press(1, 570, 500, 6);
    let maxAspect = 0;
    let minW = Infinity;
    let tore = false;
    for (let i = 1; i <= Math.round(2 / STEP) && !tore; i++) {
      w.moveGrab(1, 570 + i * 0.5, 500);
      w.step(STEP);
      for (const b of w.bonds) {
        if (!b.thread) continue;
        const Lt = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - radiusOf(b.a.area) - radiusOf(b.b.area);
        maxAspect = Math.max(maxAspect, Lt / (2 * Math.max(b.wt, 0.5)));
        minW = Math.min(minW, b.w);
      }
      if (maxAspect > 0 && !w.bonds.some((b) => b.thread)) tore = true;
    }
    expect(tore).toBe(true);
    // It tore near the Rayleigh-Plateau length, not as a long rubber band.
    expect(maxAspect).toBeLessThan(8);
    expect(minW).toBeGreaterThan(0.5);
  });

  it('fast impacts bounce instead of merging', () => {
    const w = makeWorld();
    const a = w.addDrop(600, 500, 50);
    const b = w.addDrop(720, 500, 50);
    a.vx = 1400;
    b.vx = -1400;
    run(w, 0.12);
    expect(w.drops.length).toBe(2);
    expect(a.vx).toBeLessThan(0);
    expect(b.vx).toBeGreaterThan(0);
  });
});

describe('tendrils', () => {
  it('pulling from the rim grows a tip, thins the thread and tears it', () => {
    const w = makeWorld();
    const d = w.addDrop(700, 500, 150);
    const a0 = w.totalArea();
    expect(w.press(1, 830, 500, 6)).toBe(d);
    let maxBonds = 0;
    drag(w, 1, 830, 500, 520, 0, 1.6, () => {
      maxBonds = Math.max(maxBonds, w.bonds.length);
      expectClose(w.totalArea(), a0);
    });
    const tip = w.grabbedBy(1);
    expect(maxBonds).toBeGreaterThan(0);
    expect(tip).not.toBeNull();
    expect(tip).not.toBe(d);
    expect(w.bonds.some((b) => (b.a === d && b.b === tip) || (b.a === tip && b.b === d))).toBe(false);
    expect(radiusOf(tip!.area)).toBeGreaterThan(20);
    w.release(1, 0, 0);
    run(w, 1.5);
    expect(w.stubs.length).toBe(0);
    expectClose(w.totalArea(), a0);
  });

  it('a short pull that is let go snaps back into the drop', () => {
    const w = makeWorld();
    w.addDrop(700, 500, 150);
    const a0 = w.totalArea();
    w.press(1, 830, 500, 6);
    drag(w, 1, 830, 500, 70, 0, 0.3);
    expect(w.drops.length).toBe(2);
    w.release(1, 0, 0);
    run(w, 2.5);
    expect(w.drops.length).toBe(1);
    expect(w.bonds.length).toBe(0);
    expectClose(w.totalArea(), a0);
  });

  it('a drop that crosses a thread cuts it, and a droplet is absorbed by it', () => {
    const w = makeWorld();
    // Thick enough that the thread outlives the pull (a thin one pinches off before 70 px).
    w.params.viscosity = 0.5;
    const d = w.addDrop(500, 500, 150);
    w.press(1, 630, 500, 6);
    // Pull until the tendril is a long thread that is not pinching, then keep holding the tip.
    let thread = null as (typeof w.bonds)[number] | null;
    const span = (b: (typeof w.bonds)[number]) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - radiusOf(b.a.area) - radiusOf(b.b.area);
    const n = Math.round(1.2 / STEP);
    for (let i = 1; i <= n && !thread; i++) {
      w.moveGrab(1, 630 + (420 * i) / n, 500);
      w.step(STEP);
      thread = w.bonds.find((b) => b.thread && span(b) > 70 && b.pinch === 0) ?? null;
    }
    expect(thread).not.toBeNull();
    const tip = w.grabbedBy(1)!;
    // A droplet thinner than the thread disappears into it.
    const tiny = w.addDrop(d.x + radiusOf(d.area) + 8, 500, Math.max(1, Math.min(0.5 * thread!.w, 5)));
    const a1 = w.totalArea();
    w.step(STEP);
    expect(w.drops.includes(tiny)).toBe(false);
    expect(w.bonds.includes(thread!)).toBe(true);
    expectClose(w.totalArea(), a1);
    // A drop placed across the thread cuts it: no bond survives or forms, the ends retract.
    const xb = (d.x + radiusOf(d.area) + tip.x - radiusOf(tip.area)) / 2;
    const knife = w.addDrop(xb, 500 + 6, 24);
    const before = knife.area;
    const a2 = w.totalArea();
    w.step(STEP);
    expect(w.bonds.length).toBe(0);
    expect(knife.area).toBeGreaterThan(before);
    expect(w.stubs.length).toBeGreaterThan(0);
    expectClose(w.totalArea(), a2);
    w.release(1, 0, 0);
    run(w, 1.5);
    expect(w.stubs.length).toBe(0);
    for (const dr of w.drops) expect(Number.isFinite(dr.x) && Number.isFinite(dr.y)).toBe(true);
    expectClose(w.totalArea(), a2);
  });

  it('a press in the centre moves the whole drop', () => {
    const w = makeWorld();
    const d = w.addDrop(700, 500, 150);
    w.press(1, 710, 505, 6);
    drag(w, 1, 710, 505, 200, 0, 0.5);
    run(w, 0.3);
    expect(w.drops.length).toBe(1);
    expect(d.x).toBeGreaterThan(850);
  });
});

describe('split', () => {
  it('splits a drop into separate drops and keeps the area', () => {
    const w = makeWorld();
    const d = w.addDrop(800, 500, 120);
    const a0 = w.totalArea();
    expect(w.split(d)).toBe(true);
    let tore = false;
    for (let i = 0; i < 2.5 / STEP; i++) {
      w.step(STEP);
      if (w.bonds.length === 0 && w.drops.length >= 2) tore = true;
    }
    expect(tore).toBe(true);
    expect(w.drops.length).toBeGreaterThanOrEqual(2);
    expectClose(w.totalArea(), a0);
  });
});

describe('stability', () => {
  function busy(seed: number) {
    const w = makeWorld(seed);
    const r = rng(seed * 31 + 7);
    for (let i = 0; i < 24; i++) w.addDrop(100 + r() * 1400, 100 + r() * 800, 18 + r() * 70);
    const a0 = w.totalArea();
    for (let k = 0; k < 30; k++) {
      const pickDrop = w.drops[Math.floor(r() * w.drops.length)];
      if (!pickDrop) break;
      if (r() < 0.25) {
        w.split(pickDrop);
        run(w, 0.4);
        continue;
      }
      const rad = radiusOf(pickDrop.area);
      const ang = r() * Math.PI * 2;
      const at = r() < 0.5 ? 0.2 : 0.85;
      const x = pickDrop.x + Math.cos(ang) * rad * at;
      const y = pickDrop.y + Math.sin(ang) * rad * at;
      const id = 1 + (k % 3);
      w.press(id, x, y, 6);
      const sp = 300 + r() * 900;
      const dir = r() * Math.PI * 2;
      drag(w, id, x, y, Math.cos(dir) * sp * 0.4, Math.sin(dir) * sp * 0.4, 0.4);
      w.release(id, Math.cos(dir) * sp, Math.sin(dir) * sp);
      run(w, 0.25);
    }
    run(w, 3);
    return { w, a0 };
  }

  it('a busy scene stays finite, inside the walls and conserves area', () => {
    const { w, a0 } = busy(3);
    for (const d of w.drops) {
      for (const v of [d.x, d.y, d.vx, d.vy, d.area, d.m2x, d.m2y, d.m3x, d.m3y]) expect(Number.isFinite(v)).toBe(true);
      const r = radiusOf(d.area);
      expect(d.x).toBeGreaterThanOrEqual(r - 1);
      expect(d.x).toBeLessThanOrEqual(w.bounds.w - r + 1);
      expect(d.area).toBeGreaterThan(0);
    }
    for (const b of w.bonds) expect(Number.isFinite(b.w)).toBe(true);
    expectClose(w.totalArea(), a0, 1e-7);
  });

  it('is deterministic for a seed', () => {
    const snap = (w: World) => JSON.stringify(w.drops.map((d) => [d.x.toFixed(6), d.y.toFixed(6), d.area.toFixed(6)]));
    expect(snap(busy(5).w)).toBe(snap(busy(5).w));
  });
});

describe('toolbar obstacles', () => {
  it('a drop thrown at a menu stops outside it and keeps its area', () => {
    const w = makeWorld(7);
    const menu = { x: 800, y: 700, hw: 130, hh: 160, r: 26, pad: 13 };
    w.obstacles = [menu];
    const d = w.addDrop(800, 300, 60);
    const a0 = w.totalArea();
    d.vy = 900;
    run(w, 1.5);
    const r = radiusOf(d.area);
    const dy = menu.y - menu.hh - d.y;
    expect(dy).toBeGreaterThanOrEqual(r + menu.pad * 0.5);
    expectClose(w.totalArea(), a0, 1e-9);
  });

  it('a drop dropped inside an obstacle is pushed out of it', () => {
    const w = makeWorld(8);
    const o = { x: 800, y: 500, hw: 200, hh: 60, r: 30, pad: 10 };
    w.obstacles = [o];
    const d = w.addDrop(760, 520, 40);
    run(w, 1);
    const outX = Math.abs(d.x - o.x) - o.hw;
    const outY = Math.abs(d.y - o.y) - o.hh;
    expect(Math.max(outX, outY)).toBeGreaterThanOrEqual(radiusOf(d.area) - 1);
  });

  it('clear() empties the world', () => {
    const w = makeWorld(9);
    w.addDrop(400, 400, 50);
    w.addDrop(470, 400, 50);
    run(w, 0.3);
    w.clear();
    expect(w.drops.length).toBe(0);
    expect(w.bonds.length).toBe(0);
    expect(w.totalArea()).toBe(0);
  });
});
