import { describe, expect, it } from 'vitest';
import { LADDER, QualityController, startRung, type DeviceClass } from '../src/quality';

function controller(cls: DeviceClass) {
  const applied: string[] = [];
  const q = new QualityController({ cls, coarse: cls !== 'desktop', hover: cls === 'desktop', shortSide: 400 }, startRung(cls), true, () =>
    applied.push(q.name),
  );
  return { q, applied };
}

/** Feeds frames of `ms` (a number or a function of the current rung) for `seconds`. */
function run(q: QualityController, t0: number, seconds: number, ms: number | ((rung: number) => number)) {
  let t = t0;
  while (t < t0 + seconds * 1000) {
    const dt = typeof ms === 'number' ? ms : ms(q.rung);
    t += dt;
    q.frame(t, dt);
  }
  return t;
}

describe('quality ladder', () => {
  it('every rung is no more expensive than the one above it', () => {
    for (let i = 1; i < LADDER.length; i++) {
      const a = LADDER[i - 1];
      const b = LADDER[i];
      const px = (r: typeof a) => (Math.min(2, r.dprCap) * r.renderScale) ** 2;
      expect(px(b)).toBeLessThanOrEqual(px(a));
      expect(b.taps).toBeLessThanOrEqual(a.taps);
      expect(b.fieldScale).toBeLessThanOrEqual(a.fieldScale);
      expect(b.shadowRes).toBeLessThanOrEqual(a.shadowRes);
      expect(b.bgRate).toBeLessThanOrEqual(a.bgRate);
    }
  });

  it('desktop starts at the full desktop look', () => {
    expect(LADDER[startRung('desktop')].name).toBe('desktop');
    expect(LADDER[startRung('desktop')]).toMatchObject({ dprCap: 2, renderScale: 1, taps: 8, fieldScale: 1 });
  });
});

describe('quality controller', () => {
  it('a fast desktop probes one rung up and keeps it', () => {
    const { q } = controller('desktop');
    run(q, 0, 8, 16.6);
    expect(q.name).toBe('ultra');
  });

  it('a phone that holds 60 fps climbs to its ceiling and no further', () => {
    const { q } = controller('phone');
    run(q, 0, 20, 16.6);
    expect(q.rung).toBe(2);
  });

  it('a slow desktop steps down until it holds the frame rate', () => {
    const { q } = controller('desktop');
    // Cost falls by a third per rung below the start: 30 ms, 20 ms, 13 ms...
    run(q, 0, 12, (r) => (r <= 1 ? 30 : 30 * Math.pow(2 / 3, r - 1)));
    expect(q.rung).toBe(3);
    const r = q.rung;
    run(q, 12000, 10, (k) => 30 * Math.pow(2 / 3, k - 1));
    expect(q.rung).toBe(r);
  });

  it('a probe that misses goes back down and climbing stops', () => {
    const { q } = controller('phone');
    run(q, 0, 20, (r) => (r < 4 ? 24 : 16.6));
    expect(q.rung).toBe(4);
    expect(q.log.some((l) => l.startsWith('probe missed'))).toBe(true);
  });

  it('very slow frames drop two rungs at a time', () => {
    const { q } = controller('desktop');
    run(q, 0, 2.2, 50);
    expect(q.rung).toBe(3);
  });

  it('ignores pauses and hitches longer than 250 ms', () => {
    const { q } = controller('desktop');
    let t = 0;
    for (let i = 0; i < 40; i++) {
      t += 400;
      q.frame(t, 400);
    }
    expect(q.rung).toBe(1);
  });

  it('does nothing when pinned', () => {
    const { q } = controller('desktop');
    q.setAuto(false, 0);
    run(q, 0, 10, 60);
    expect(q.rung).toBe(1);
  });
});
