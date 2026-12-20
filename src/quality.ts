// Quality profiles (rule 7): a device class picks the starting rung of one quality ladder, then
// measured frame time moves along it. Desktop starts at full quality and only steps down when its
// hardware cannot hold the frame rate; phone tuning lives in its own rungs and never touches it.

import type { Params } from './params';

export const QUALITY_KEYS = ['dprCap', 'renderScale', 'taps', 'fieldScale', 'shadowRes', 'bgRate'] as const;
export type QualityKey = (typeof QUALITY_KEYS)[number];
type Rung = { name: string } & Pick<Params, QualityKey>;

/** Best first; every rung is cheaper than the one above it. */
export const LADDER: Rung[] = [
  { name: 'ultra', dprCap: 3, renderScale: 1, taps: 10, fieldScale: 1, shadowRes: 0.6, bgRate: 1 },
  { name: 'desktop', dprCap: 2, renderScale: 1, taps: 8, fieldScale: 1, shadowRes: 0.5, bgRate: 1 },
  { name: 'high', dprCap: 2, renderScale: 1, taps: 7, fieldScale: 0.75, shadowRes: 0.5, bgRate: 1 },
  { name: 'tablet', dprCap: 2, renderScale: 1, taps: 6, fieldScale: 0.6, shadowRes: 0.45, bgRate: 1 },
  { name: 'phone', dprCap: 2, renderScale: 1, taps: 6, fieldScale: 0.5, shadowRes: 0.4, bgRate: 0.67 },
  { name: 'phone-lite', dprCap: 2, renderScale: 0.85, taps: 5, fieldScale: 0.5, shadowRes: 0.35, bgRate: 0.67 },
  { name: 'low', dprCap: 1.5, renderScale: 0.85, taps: 4, fieldScale: 0.45, shadowRes: 0.3, bgRate: 0.5 },
  { name: 'minimum', dprCap: 1.25, renderScale: 0.8, taps: 3, fieldScale: 0.4, shadowRes: 0.25, bgRate: 0.5 },
];

export type DeviceClass = 'desktop' | 'tablet' | 'phone';

/** Starting rung and the best rung a class may climb to after a successful probe. */
// Touch devices start conservatively (rule 7) and climb only on measured headroom.
const START: Record<DeviceClass, number> = { desktop: 1, tablet: 4, phone: 5 };
const CEILING: Record<DeviceClass, number> = { desktop: 0, tablet: 1, phone: 2 };

export interface DeviceInfo {
  cls: DeviceClass;
  coarse: boolean;
  hover: boolean;
  shortSide: number;
}

export function detectDevice(): DeviceInfo {
  const mq = (q: string) => window.matchMedia(q).matches;
  // The primary pointer decides, never a touchscreen alone: hybrid laptops report a fine primary
  // pointer that can hover, even though `any-pointer: coarse` is true on them.
  const coarse = mq('(pointer: coarse)');
  const hover = mq('(hover: hover)');
  const sw = window.screen?.width || window.innerWidth;
  const sh = window.screen?.height || window.innerHeight;
  const shortSide = Math.min(sw, sh);
  let cls: DeviceClass = 'desktop';
  if (coarse && !hover) cls = shortSide < 600 ? 'phone' : 'tablet';
  return { cls, coarse, hover, shortSide };
}

export function startRung(cls: DeviceClass): number {
  return START[cls];
}

/** Frame budget for a smooth result: 60 fps, whatever the display can do beyond that. */
const BUDGET = 1000 / 60;

/**
 * Watches rAF intervals in one-second windows (mean and 90th percentile). Too slow: step down,
 * two rungs when far off.
 * Steady at the start: probe one rung up, keep it if it holds, stop climbing at the first miss.
 */
export class QualityController {
  readonly device: DeviceInfo;
  rung: number;
  auto: boolean;
  /** Recent decisions, newest last, for the debug panel and verification. */
  readonly log: string[] = [];
  private samples: number[] = [];
  private windowStart = -1;
  private settleUntil = 0;
  private probing = false;
  private climbing = true;

  constructor(device: DeviceInfo, rung: number, auto: boolean, private apply: (values: Pick<Params, QualityKey>) => void) {
    this.device = device;
    this.rung = Math.min(LADDER.length - 1, Math.max(0, Math.round(rung)));
    this.auto = auto;
  }

  get name() {
    return LADDER[this.rung].name;
  }

  /** Values of the current rung. */
  values(): Pick<Params, QualityKey> {
    const { name: _name, ...v } = LADDER[this.rung];
    return v;
  }

  /** Measurements restart after anything that makes frames unrepresentative. */
  settle(now: number, ms = 700) {
    this.samples.length = 0;
    this.windowStart = -1;
    this.settleUntil = Math.max(this.settleUntil, now + ms);
  }

  setAuto(on: boolean, now: number) {
    this.auto = on;
    this.probing = false;
    this.settle(now);
  }

  /** Feed every live frame: its timestamp and the interval since the previous one, in ms. */
  frame(now: number, intervalMs: number) {
    if (!this.auto) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (hidden || intervalMs > 250) {
      // Paused tab, a dropped context or a long hitch: not a measure of rendering cost.
      this.settle(now, 300);
      return;
    }
    if (now < this.settleUntil) return;
    if (this.windowStart < 0) this.windowStart = now;
    this.samples.push(intervalMs);
    if (now - this.windowStart < 1000 || this.samples.length < 20) return;

    // The mean is the true frame rate; vsync quantizes single intervals to 16.7 or 33.3 ms, so a
    // median can call a juddering 45 fps smooth. p90 catches frequent hitches.
    const s = this.samples.slice().sort((a, b) => a - b);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const p90 = s[Math.floor(s.length * 0.9)];
    this.samples.length = 0;
    this.windowStart = now;

    const slow = mean > BUDGET * 1.15 || p90 > BUDGET * 2.2;
    const smooth = mean <= BUDGET * 1.06 && p90 <= BUDGET * 1.6;
    const tag = `${mean.toFixed(1)}/${p90.toFixed(1)} ms`;

    if (this.probing) {
      this.probing = false;
      if (!smooth) {
        this.climbing = false;
        this.move(this.rung + 1, now, `probe missed (${tag})`);
        return;
      }
      this.note(`kept ${this.name} (${tag})`);
    }
    if (slow) {
      this.climbing = false;
      this.move(this.rung + (mean > BUDGET * 2 ? 2 : 1), now, `slow (${tag})`);
      return;
    }
    // Each smooth window while climbing tries the next rung up, so a strong phone reaches its
    // best rung within a few seconds instead of stepping through long pauses.
    if (this.climbing && smooth && this.rung > CEILING[this.device.cls]) {
      this.probing = true;
      this.move(this.rung - 1, now, `probing (${tag})`);
    }
  }

  private move(rung: number, now: number, why: string) {
    const r = Math.min(LADDER.length - 1, Math.max(0, rung));
    if (r === this.rung) return;
    this.rung = r;
    this.note(`${why} → ${this.name}`);
    this.apply(this.values());
    this.settle(now);
  }

  private note(s: string) {
    this.log.push(s);
    if (this.log.length > 12) this.log.shift();
  }
}
