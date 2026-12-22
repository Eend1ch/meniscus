import { describe, expect, it } from 'vitest';
import { materialById } from '../src/materials';
import { defaultParams } from '../src/params';
import { loopArea, MAX_SEGS, radiusOf, rng, STEP, World, type Drop } from '../src/sim/world';

function makeWorld(seed = 1, material = 'clear') {
  const w = new World({ ...defaultParams(), ...materialById(material)!.values, drift: 0 }, seed);
  w.bounds = { w: 1600, h: 1000 };
  return w;
}

const run = (w: World, seconds: number, check?: () => void) => {
  for (let i = 0, n = Math.round(seconds / STEP); i < n; i++) { w.step(STEP); check?.(); }
};

const expectClose = (a: number, b: number, rel = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

/** Drags pointer `id` by (dx, dy) over `seconds`, stepping the world. */
function drag(w: World, id: number, x0: number, y0: number, dx: number, dy: number, seconds: number, check?: () => void) {
  const n = Math.round(seconds / STEP);
  for (let i = 1; i <= n; i++) {
    w.moveGrab(id, x0 + (dx * i) / n, y0 + (dy * i) / n);
    w.step(STEP);
    check?.();
  }
}

/** Area inside the outlines as they are, which is what the screen shows. */
const outlined = (w: World) => w.drops.reduce((s, d) => s + d.loops.reduce((a, l) => a + loopArea(l), 0), 0);

/** How far a drop is from round: 0 for a circle. */
function unround(d: Drop) {
  let lo = Infinity, hi = 0;
  for (const v of d.loops[0]) { const r = Math.hypot(v.x - d.x, v.y - d.y); lo = Math.min(lo, r); hi = Math.max(hi, r); }
  return (hi - lo) / d.r;
}

/** Width of the liquid along the vertical line at x. */
function width(w: World, x: number) {
  let lo = Infinity, hi = -Infinity;
  for (const d of w.drops) d.loops[0].forEach((a, i, l) => {
    const b = l[(i + 1) % l.length];
    if (a.x > x === b.x > x) return;
    const y = a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  });
  return Math.max(0, hi - lo);
}

/** Largest move of any point of the liquid's edge in one step, by its extent. */
const extent = (w: World) => w.drops.flatMap((d) => [d.x0, d.y0, d.x1, d.y1]);

const MATERIALS = ['clear', 'water', 'honey', 'mercury', 'bubble', 'frost'];

/** Two drops side by side, `gap` apart, with a finger on the middle of the left one. */
function pair(material: string, gap: number, r = 60, q = 55) {
  const w = makeWorld(1, material);
  w.addDrop(700, 500, r);
  w.addDrop(700 + r + q + gap, 500, q);
  return w;
}

/** Pushes the left drop into the right one until they join; how far the finger went. */
function pushTogether(w: World, speed: number, check?: () => void) {
  w.press(1, 700, 500, 8);
  let x = 700;
  for (let i = 0; i < 3 / STEP && w.drops.length > 1; i++) {
    x += speed * STEP;
    w.moveGrab(1, x, 500);
    w.step(STEP);
    check?.();
  }
  return x;
}

describe('touching', () => {
  for (const material of MATERIALS) {
    it(`drops of ${material} nudged along stay two`, () => {
      const w = pair(material, 6);
      const a0 = w.totalArea();
      w.press(1, 700, 500, 8);
      drag(w, 1, 700, 500, 150, 0, 2.5, () => expect(w.drops.length).toBe(2));
      w.release(1, 0, 0);
      run(w, 2, () => expect(w.drops.length).toBe(2));
      expect(w.repairs).toBe(0);
      expectClose(w.totalArea(), a0);
    });
  }

  it('near drops lean together, touch, and still come apart', () => {
    const w = pair('clear', 8);
    const [a, b] = w.drops;
    run(w, 3);
    expect(w.drops.length).toBe(2);
    expect(b.x0 - a.x1).toBeLessThan(4);
    w.press(1, a.x, a.y, 8);
    drag(w, 1, a.x, a.y, -80, 0, 0.4);
    run(w, 0.3);
    expect(w.drops.length).toBe(2);
    expect(b.x0 - a.x1).toBeGreaterThan(20);
  });

  it('a touching pair comes to rest', () => {
    const w = pair('clear', 4);
    run(w, 8);
    const at = () => w.drops.flatMap((d) => d.loops[0].flatMap((v) => [v.x, v.y]));
    const before = at();
    run(w, 1);
    at().forEach((v, i) => expect(Math.abs(v - before[i])).toBeLessThan(0.02));
  });
});

describe('merging', () => {
  for (const material of MATERIALS) {
    it(`two drops of ${material} pressed together flow into one with no jump`, () => {
      const w = pair(material, 6);
      const a0 = w.totalArea();
      let last = extent(w);
      const check = () => {
        expectClose(outlined(w), a0, 1e-2);
        const e = extent(w);
        if (e.length === last.length) e.forEach((v, i) => expect(Math.abs(v - last[i])).toBeLessThan(8));
        else {
          // The joined drop fills the box its two halves filled.
          expect(Math.abs(e[0] - Math.min(last[0], last[4]))).toBeLessThan(8);
          expect(Math.abs(e[2] - Math.max(last[2], last[6]))).toBeLessThan(8);
        }
        last = e;
      };
      pushTogether(w, 300, check);
      expect(w.drops.length).toBe(1);
      let bridge = 0;
      run(w, 0.5, () => {
        check();
        const b = width(w, (w.drops[0].x0 + w.drops[0].x1) / 2);
        if (bridge) expect(Math.abs(b - bridge)).toBeLessThan(10);
        bridge = b;
      });
      w.release(1, 0, 0);
      expect(w.repairs).toBe(0);
      run(w, material === 'honey' ? 6 : 4);
      expect(w.drops.length).toBe(1);
      expect(unround(w.drops[0])).toBeLessThan(0.02);
      expectClose(w.totalArea(), a0);
      expectClose(radiusOf(w.drops[0].area), Math.hypot(60, 55));
    });
  }

  for (const material of ['clear', 'honey', 'mercury', 'bubble']) {
    it(`pulling back right after a merge of ${material} takes the drop out again`, () => {
      const w = pair(material, 6, 60, 60);
      const x = pushTogether(w, 300);
      expect(w.drops.length).toBe(1);
      drag(w, 1, x, 500, -240, 0, 1);
      expect(w.drops.length).toBeGreaterThan(1);
      const [a, b] = w.drops.map((d) => d.r).sort((p, q) => q - p);
      expect(a).toBeLessThan(68);
      expect(b).toBeGreaterThan(50);
    });
  }

  it('a bead merges at a touch, moving neither the centre of mass nor gaining speed', () => {
    const w = makeWorld(1);
    w.addDrop(700, 500, 60);
    w.addDrop(700 + 60 + 12 + 1, 500, 12);
    const c = (700 * 3600 + 773 * 144) / 3744;
    run(w, 2, () => {
      const a = w.drops.reduce((s, d) => s + d.area, 0);
      expect(Math.abs(w.drops.reduce((s, d) => s + d.x * d.area, 0) / a - c)).toBeLessThan(0.5);
    });
    expect(w.drops.length).toBe(1);
    expect(Math.hypot(w.drops[0].vx, w.drops[0].vy)).toBeLessThan(1e-3);
  });

  it('a split leaves the centre of mass near where it was', () => {
    const w = makeWorld(6);
    w.split(w.addDrop(800, 500, 90));
    run(w, 1.2);
    const a = w.drops.reduce((s, d) => s + d.area, 0);
    expect(w.drops.length).toBeGreaterThan(1);
    expect(Math.abs(w.drops.reduce((s, d) => s + d.x * d.area, 0) / a - 800)).toBeLessThan(30);
    expect(Math.abs(w.drops.reduce((s, d) => s + d.y * d.area, 0) / a - 500)).toBeLessThan(30);
  });

  it('fast impacts bounce instead of merging', () => {
    const w = makeWorld(3);
    const a = w.addDrop(500, 500, 60);
    const b = w.addDrop(800, 500, 60);
    w.kick(a, 1100, 0, 0);
    w.kick(b, -1100, 0, 0);
    run(w, 0.35);
    expect(w.drops.length).toBe(2);
  });
});

describe('stretching', () => {
  for (const material of ['clear', 'honey', 'mercury']) {
    it(`a pulled drop of ${material} necks down, then tears, keeping its area`, () => {
      const w = makeWorld(4, material);
      w.addDrop(500, 500, 68);
      const a0 = w.totalArea();
      w.press(1, 558, 500, 8);
      let thinnest = Infinity, whole = true;
      const check = () => {
        if (w.drops.length > 1) whole = false;
        else if (whole && w.drops[0].x1 - w.drops[0].x0 > 230) thinnest = Math.min(thinnest, width(w, (w.drops[0].x0 + w.drops[0].x1) / 2));
        expectClose(outlined(w), a0, 1e-2);
      };
      drag(w, 1, 558, 500, 420, 0, 0.84, check);
      run(w, 2.5, check);
      expect(w.drops.length).toBeGreaterThan(1);
      expect(thinnest).toBeLessThan(30);
      expectClose(w.totalArea(), a0);
    });
  }

  for (const material of MATERIALS) {
    it(`a drop of ${material} tears within two and a half of its radii past its rim`, () => {
      const w = makeWorld(4, material);
      w.addDrop(500, 500, 60);
      w.press(1, 552, 500, 8);
      let x = 552;
      while (w.drops.length < 2 && x < 900) { x += 200 * STEP; w.moveGrab(1, x, 500); w.step(STEP); }
      expect(x - 552).toBeLessThan(150);
    });
  }

  it('a short pull that is let go springs back into a round drop', () => {
    const w = makeWorld(5);
    const d = w.addDrop(500, 500, 70);
    w.press(1, 560, 500, 8);
    drag(w, 1, 560, 500, 50, 0, 0.15);
    expect(unround(d)).toBeGreaterThan(0.03);
    w.release(1, 0, 0);
    run(w, 3);
    expect(w.drops.length).toBe(1);
    expect(unround(w.drops[0])).toBeLessThan(0.01);
  });

  it('a split parts a drop into separate ones, round but for where they touch, and keeps the area', () => {
    const w = makeWorld(6);
    const d = w.addDrop(600, 500, 90);
    const a0 = w.totalArea();
    expect(w.split(d)).toBe(true);
    run(w, 5);
    expect(w.drops.length).toBeGreaterThanOrEqual(2);
    for (const q of w.drops) expect(unround(q)).toBeLessThan(0.08);
    expectClose(w.totalArea(), a0);
  });
});

describe('carrying', () => {
  for (const material of ['clear', 'honey', 'bubble']) {
    it(`a small drop of ${material} carried fast keeps its shape`, () => {
      for (const jelly of [0, 0.6]) {
        const w = makeWorld(3, material);
        w.params.jelly = jelly;
        w.bounds = { w: 4000, h: 900 };
        w.addDrop(450, 450, 15);
        w.press(1, 450, 450, 8);
        drag(w, 1, 450, 450, 1800, 0, 1, () => expect(unround(w.drops[0])).toBeLessThan(jelly ? 0.9 : 0.05));
        expect(w.drops.length).toBe(1);
        expect(w.repairs).toBe(0);
      }
    });
  }

  it('a tap makes a drop quiver in place, a slow press does not', () => {
    for (const hold of [0.05, 0.5]) {
      const w = makeWorld(1);
      const d = w.addDrop(500, 500, 60);
      w.press(1, 510, 500, 8);
      run(w, hold);
      w.release(1, 0, 0);
      let most = 0;
      run(w, 0.4, () => { most = Math.max(most, unround(d)); });
      if (hold < 0.25) expect(most).toBeGreaterThan(0.05); else expect(most).toBeLessThan(0.02);
      run(w, 3);
      expect(unround(d)).toBeLessThan(0.01);
      expect(Math.abs(d.x - 500)).toBeLessThan(3);
    }
  });
});

describe('at rest', () => {
  it('nothing moves', () => {
    const w = makeWorld(7);
    w.addDrop(400, 500, 60);
    w.addDrop(700, 500, 24);
    w.addDrop(1000, 500, 110);
    run(w, 1);
    const at = () => w.drops.flatMap((d) => d.loops[0].flatMap((v) => [v.x, v.y]));
    const before = at();
    run(w, 1, () => at().forEach((v, i) => expect(Math.abs(v - before[i])).toBeLessThan(1e-6)));
  });

  it('a merged drop comes to rest', () => {
    const w = pair('clear', 6);
    pushTogether(w, 300);
    w.release(1, 0, 0);
    run(w, 8);
    expect(w.drops.length).toBe(1);
    const d = w.drops[0];
    // What is left of the push is a glide that dies away; the shape itself is still.
    expect(Math.hypot(d.vx, d.vy)).toBeLessThan(0.5);
    expect(Math.max(...d.loops[0].map((v) => Math.hypot(v.vx - d.vx, v.vy - d.vy)))).toBeLessThan(1e-3);
  });

  it('idle drift is smooth', () => {
    const w = makeWorld(9);
    w.params.drift = 0.32;
    const d = w.addDrop(700, 500, 60);
    run(w, 1);
    let x = d.x, y = d.y, vx = NaN, vy = NaN;
    run(w, 4, () => {
      const nx = d.x - x, ny = d.y - y;
      if (!Number.isNaN(vx)) expect(Math.hypot(nx - vx, ny - vy)).toBeLessThan(2e-3);
      x = d.x; y = d.y; vx = nx; vy = ny;
    });
  });
});

describe('stability', () => {
  function busy(seed: number) {
    const w = makeWorld(seed);
    const r = rng(seed);
    for (let i = 0; i < 6; i++) w.addDrop(200 + 240 * i, 300 + 300 * r(), 30 + 50 * r());
    const a0 = w.totalArea();
    for (let i = 0; i < 6; i++) {
      const d = w.drops[Math.floor(r() * w.drops.length)];
      if (r() < 0.3) w.split(d);
      else if (w.press(1, d.x, d.y, 8)) {
        drag(w, 1, d.x, d.y, (r() - 0.5) * 900, (r() - 0.5) * 600, 0.25);
        w.release(1, (r() - 0.5) * 2000, (r() - 0.5) * 2000);
      }
      run(w, 0.2);
    }
    run(w, 1);
    return { w, a0 };
  }

  it('a busy scene stays finite, inside the walls and conserves area', () => {
    const { w, a0 } = busy(3);
    for (const d of w.drops) {
      for (const l of d.loops) for (const v of l) expect(Number.isFinite(v.x + v.y + v.vx + v.vy + v.f)).toBe(true);
      expect(Math.min(d.x0, d.y0)).toBeGreaterThan(-4);
      expect(d.x1).toBeLessThan(w.bounds.w + 4);
      expect(d.y1).toBeLessThan(w.bounds.h + 4);
    }
    expectClose(w.totalArea(), a0);
    expectClose(outlined(w), a0, 1e-2);
  });

  it('is deterministic for a seed', () => {
    const snap = (w: World) => JSON.stringify(w.drops.map((d) => [d.x.toFixed(6), d.y.toFixed(6), d.area.toFixed(6)]));
    expect(snap(busy(5).w)).toBe(snap(busy(5).w));
  });

  it('packs closed outlines whose groups cover every segment', () => {
    const { w } = busy(4);
    const out = new Float32Array((MAX_SEGS + 2048) * 4);
    let next = 0;
    for (const it of w.pack(out)) {
      let area = 0, n = 0;
      for (let g = it.first; g < it.first + it.groups; g++) {
        const id = out[(MAX_SEGS + g) * 4 + 3];
        expect(Math.floor(id / 16)).toBe(next);
        next += id % 16; n += id % 16;
      }
      expect(n).toBe(it.count);
      for (let i = it.start; i < it.start + it.count; i++) area += (out[i * 4] * out[i * 4 + 3] - out[i * 4 + 2] * out[i * 4 + 1]) / 2;
      expect(Math.abs(area)).toBeGreaterThan(1);
    }
  });
});

describe('toolbar obstacles', () => {
  it('a drop thrown at a menu stops outside it and keeps its area', () => {
    const w = makeWorld(7);
    const menu = { x: 800, y: 700, hw: 130, hh: 160, r: 26, pad: 13 };
    w.obstacles = [menu];
    const d = w.addDrop(800, 300, 60);
    const a0 = w.totalArea();
    w.kick(d, 0, 900, 0);
    run(w, 1.5);
    expect(w.drops.length).toBe(1);
    expect(w.drops[0].y1).toBeLessThan(menu.y - menu.hh);
    expectClose(w.totalArea(), a0);
  });

  it('a drop under a menu that opens is pushed out of it', () => {
    const w = makeWorld(8);
    const o = { x: 800, y: 500, hw: 200, hh: 60, r: 30, pad: 10 };
    const d = w.addDrop(760, 520, 40);
    w.obstacles = [o];
    run(w, 1.5);
    expect(Math.max(Math.abs(d.x - o.x) - o.hw, Math.abs(d.y - o.y) - o.hh)).toBeGreaterThanOrEqual(d.r - 2);
    // It slides out and rests there: it is not thrown across the page.
    expect(Math.hypot(d.x - 760, d.y - 520)).toBeLessThan(260);
  });

  it('clear() empties the world', () => {
    const w = makeWorld(9);
    w.addDrop(400, 400, 50);
    run(w, 0.3);
    w.clear();
    expect(w.drops.length).toBe(0);
  });
});
