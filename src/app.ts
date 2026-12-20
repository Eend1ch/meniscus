// App: owns parameters, simulation, renderer, input and the frame loop.

import { createGL, readCaps, type Caps, type GL } from './gl/core';
import { assignParams, defaultParams, PARAM_KEYS, type ParamKey, type Params } from './params';
import { lightVector } from './render/optics';
import { Renderer, SCENE_VEC4 } from './render/renderer';
import { createScenes, type SceneDef } from './scenes/scenes';
import { radiusOf, World } from './sim/world';

type ThemeMode = 'auto' | 'light' | 'dark';

interface Glow {
  pointerId: number;
  x: number;
  y: number;
  level: number;
  active: boolean;
  radius: number;
}

interface Track {
  samples: { t: number; x: number; y: number }[];
}

export interface Debug {
  ready: boolean;
  params: Params;
  world: World;
  setParam(k: ParamKey, v: number): void;
  step(seconds: number): void;
  render(): void;
  /** Scripted input; `t` (ms) feeds double-tap detection and defaults to the sim clock. */
  pointer(type: 'down' | 'move' | 'up', x: number, y: number, id?: number, t?: number): void;
  split(x: number, y: number): boolean;
  spawn(x: number, y: number, r?: number): boolean;
  stats(): Record<string, unknown>;
}

declare global {
  interface Window {
    __meniscus?: Debug;
  }
}

export class App {
  readonly canvas: HTMLCanvasElement;
  gl: GL;
  caps: Caps;
  renderer: Renderer;
  readonly params: Params = defaultParams();
  readonly world: World;
  readonly scenes: SceneDef[];
  scene: SceneDef;
  private url: URLSearchParams;
  private sceneData = new Float32Array(SCENE_VEC4 * 4);
  private glowData = new Float32Array(16);
  private glows: Glow[] = [];
  private tracks = new Map<number, Track>();
  private themeMode: ThemeMode = 'auto';
  private themeValue = 0;
  private hover = { x: 0.5, y: 0.5, has: false };
  private lightOffset = { az: 0, el: 0 };
  private last = 0;
  private lastTap = { t: -1e9, x: 0, y: 0 };
  private frozen: boolean;
  private raf = 0;
  private clock?: string;
  private fpsAcc = { n: 0, t: 0, ms: 16.7 };
  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private darkQuery = matchMedia('(prefers-color-scheme: dark)');
  private lost = false;

  constructor(canvas: HTMLCanvasElement, gl: GL, url: URLSearchParams) {
    this.canvas = canvas;
    this.gl = gl;
    this.caps = readCaps(gl);
    this.url = url;
    this.renderer = new Renderer(gl, this.caps);
    this.scenes = createScenes();
    this.scene = this.scenes.find((s) => s.id === url.get('bg')) ?? this.scenes[0];
    this.world = new World(this.params, Number(url.get('seed') ?? 7));
    this.frozen = url.has('t') || url.get('freeze') === '1';
    this.clock = url.get('clock') ?? (this.frozen ? '13:47' : undefined);
    const tm = url.get('theme');
    if (tm === 'light' || tm === 'dark' || tm === 'auto') this.themeMode = tm;
    document.documentElement.dataset.theme = this.themeMode;
    const overrides: Record<string, unknown> = {};
    for (const k of PARAM_KEYS) if (url.has(k)) overrides[k] = Number(url.get(k));
    assignParams(this.params, overrides);
    this.themeValue = this.resolvedTheme();
    this.world.reducedMotion = this.reducedMotion.matches;
  }

  private resolvedTheme(): number {
    if (this.themeMode === 'light') return 0;
    if (this.themeMode === 'dark') return 1;
    return this.darkQuery.matches ? 1 : 0;
  }

  setTheme(mode: ThemeMode) {
    this.themeMode = mode;
    document.documentElement.dataset.theme = mode;
  }

  async init() {
    await document.fonts.load(`760 100px Inter`).catch(() => undefined);
    this.renderer.warm(this.scenes);
    this.resize();
    this.seedDrops();
    const t = Number(this.url.get('t') ?? 0);
    if (t > 0) this.world.advance(0), this.stepFor(t);
    this.bindEvents();
    this.exposeDebug();
  }

  private seedDrops() {
    const { w, h } = this.world.bounds;
    const q = this.url.get('drops');
    const count = Number(q ?? 3);
    const base = Math.max(56, Math.min(170, Math.min(w, h) * 0.19));
    if (count <= 1) {
      this.world.addDrop(w * 0.56, h * 0.5, base);
      return;
    }
    if (q === null) {
      // Curated opening: a hero drop and two companions on a diagonal, far enough apart not to attract.
      const portrait = h > w * 1.1;
      const hx = portrait ? w * 0.5 : w * 0.56;
      const hy = portrait ? h * 0.47 : h * 0.5;
      const comp: [number, number, number][] = portrait
        ? [[-0.9, 1.95, 0.42], [0.85, -1.85, 0.22]]
        : [[-1.75, 0.95, 0.42], [1.6, -1.05, 0.22]];
      this.world.addDrop(hx, hy, base);
      for (const [dx, dy, s] of comp) {
        const r = base * s;
        const x = Math.min(w - r - 8, Math.max(r + 8, hx + dx * base));
        const y = Math.min(h - r - 8, Math.max(r + 8, hy + dy * base));
        this.world.addDrop(x, y, r);
      }
      return;
    }
    const rnd = this.world.random;
    for (let i = 0; i < count; i++) {
      const r = base * (0.45 + rnd() * 0.6);
      this.world.addDrop(r + rnd() * (w - 2 * r), r + rnd() * (h - 2 * r), r);
    }
  }

  private stepFor(seconds: number) {
    const n = Math.round(seconds * 240);
    for (let i = 0; i < n; i++) this.world.step(1 / 240);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const wCss = Math.max(1, rect.width);
    const hCss = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, this.params.dprCap) * this.params.renderScale;
    this.renderer.resize(wCss, hCss, dpr, this.params.fieldScale, this.params.shadowRes);
    this.world.bounds = { w: wCss, h: hCss };
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }

  start() {
    if (this.frozen) {
      this.frame(performance.now(), false);
      return;
    }
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(now, true);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frame(now: number, live: boolean) {
    if (this.lost) return;
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (live) {
      this.world.advance(dt);
      this.fpsAcc.n++;
      this.fpsAcc.t += dt;
      if (this.fpsAcc.t > 0.5) {
        this.fpsAcc.ms = (this.fpsAcc.t / this.fpsAcc.n) * 1000;
        this.fpsAcc.n = 0;
        this.fpsAcc.t = 0;
      }
    }
    this.updateTheme(live ? dt : 1);
    this.updateGlows(live ? dt : 1);
    this.updateLight(live ? dt : 1);
    this.draw(this.world.time);
  }

  private draw(time: number) {
    this.world.pack(this.sceneData, this.params.reach);
    const n = this.packGlows();
    const L = lightVector(this.params.lightAz + this.lightOffset.az, this.params.lightEl + this.lightOffset.el);
    this.renderer.render({
      time,
      theme: this.themeValue,
      params: this.params,
      scene: this.scene,
      sceneData: this.sceneData,
      glows: this.glowData,
      glowCount: n,
      light: L,
      clock: this.clock,
    });
  }

  private updateTheme(dt: number) {
    const target = this.resolvedTheme();
    const k = this.reducedMotion.matches ? 1 : 1 - Math.exp(-dt / 0.18);
    this.themeValue += (target - this.themeValue) * k;
    if (Math.abs(target - this.themeValue) < 0.002) this.themeValue = target;
  }

  private updateLight(dt: number) {
    const f = this.params.lightFollow * (this.reducedMotion.matches ? 0.3 : 1);
    const tx = this.hover.has ? (this.hover.x - 0.5) * -36 * f : 0;
    const ty = this.hover.has ? (this.hover.y - 0.5) * 18 * f : 0;
    const k = 1 - Math.exp(-dt / 0.35);
    this.lightOffset.az += (tx - this.lightOffset.az) * k;
    this.lightOffset.el += (ty - this.lightOffset.el) * k;
  }

  private updateGlows(dt: number) {
    for (const g of this.glows) {
      const target = g.active ? 1 : 0;
      const tau = g.active ? 0.07 : 0.32;
      g.level += (target - g.level) * (1 - Math.exp(-dt / tau));
      const d = this.world.touching(g.pointerId);
      if (d && g.active) g.radius = Math.min(radiusOf(d.area) * 0.95 + 30, 150);
    }
    this.glows = this.glows.filter((g) => g.active || g.level > 0.01);
  }

  private packGlows(): number {
    const n = Math.min(4, this.glows.length);
    for (let i = 0; i < n; i++) {
      const g = this.glows[i];
      this.glowData.set([g.x, g.y, g.radius, g.level], i * 4);
    }
    return n;
  }

  // ------------------------------------------------------------ input

  private cssPos(e: PointerEvent | { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Spawn size for a new drop: a share of the screen, varied a little. */
  private spawnRadius(): number {
    const { w, h } = this.world.bounds;
    const base = Math.max(56, Math.min(170, Math.min(w, h) * 0.19));
    return base * (0.42 + this.world.random() * 0.3);
  }

  private pointerDown(id: number, x: number, y: number, touch: boolean, now = performance.now()) {
    const slop = touch ? 18 : 6;
    const last = this.lastTap;
    const dbl = now - last.t < 320 && Math.hypot(x - last.x, y - last.y) < (touch ? 28 : 14);
    this.lastTap = { t: dbl ? -1e9 : now, x, y };
    if (dbl) {
      // Double tap: split a drop, or pour a new one onto the desk.
      const hit = this.world.pick(x, y, slop);
      if (hit) this.world.split(hit);
      else this.world.spawn(x, y, this.spawnRadius());
      return false;
    }
    const d = this.world.press(id, x, y, slop);
    if (!d) return false;
    this.tracks.set(id, { samples: [{ t: now, x, y }] });
    this.glows.push({ pointerId: id, x, y, level: 0, active: true, radius: Math.min(radiusOf(d.area) + 30, 150) });
    this.canvas.classList.add('grabbing');
    return true;
  }

  private pointerMove(id: number, x: number, y: number, t = performance.now()) {
    const tr = this.tracks.get(id);
    if (tr) {
      tr.samples.push({ t, x, y });
      if (tr.samples.length > 12) tr.samples.shift();
      this.world.moveGrab(id, x, y);
      for (const g of this.glows) if (g.pointerId === id && g.active) { g.x = x; g.y = y; }
    }
  }

  private pointerUp(id: number, now = performance.now()) {
    const tr = this.tracks.get(id);
    if (!tr) return;
    const s = tr.samples;
    const last = s[s.length - 1];
    let first = s[0];
    for (const q of s) if (last.t - q.t <= 70) { first = q; break; }
    const dt = (last.t - first.t) / 1000;
    const vx = dt > 0.004 ? (last.x - first.x) / dt : 0;
    const vy = dt > 0.004 ? (last.y - first.y) / dt : 0;
    const stale = now - last.t > 90;
    this.world.release(id, stale ? 0 : vx, stale ? 0 : vy);
    this.tracks.delete(id);
    for (const g of this.glows) if (g.pointerId === id) g.active = false;
    if (this.tracks.size === 0) this.canvas.classList.remove('grabbing');
  }

  private bindEvents() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      const { x, y } = this.cssPos(e);
      if (this.pointerDown(e.pointerId, x, y, e.pointerType !== 'mouse')) {
        c.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
    });
    c.addEventListener('pointermove', (e) => {
      const { x, y } = this.cssPos(e);
      if (e.pointerType === 'mouse' || this.tracks.has(e.pointerId)) {
        this.hover = { x: x / this.world.bounds.w, y: y / this.world.bounds.h, has: true };
      }
      if (this.tracks.has(e.pointerId)) {
        const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
        if (evs.length > 1) for (const ce of evs) { const q = this.cssPos(ce); this.pointerMove(e.pointerId, q.x, q.y, ce.timeStamp || performance.now()); }
        else this.pointerMove(e.pointerId, x, y);
      } else if (e.pointerType === 'mouse') {
        c.classList.toggle('can-grab', !!this.world.pick(x, y, 6));
      }
    });
    const up = (e: PointerEvent) => this.pointerUp(e.pointerId);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('lostpointercapture', up);
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.hover.has = false; });
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    this.reducedMotion.addEventListener('change', () => { this.world.reducedMotion = this.reducedMotion.matches; });

    c.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    c.addEventListener('webglcontextrestored', () => {
      const gl = createGL(c);
      if (!gl) return;
      this.gl = gl;
      this.caps = readCaps(gl);
      this.renderer = new Renderer(gl, this.caps);
      this.renderer.warm(this.scenes);
      this.scenes.forEach((s) => s.dispose?.(gl));
      this.lost = false;
      this.resize();
    });
  }

  private exposeDebug() {
    const app = this;
    window.__meniscus = {
      ready: true,
      params: this.params,
      world: this.world,
      setParam(k, v) {
        app.params[k] = v;
        if (k === 'renderScale' || k === 'fieldScale' || k === 'dprCap' || k === 'shadowRes') app.resize();
        if (k === 'grain') app.renderer.invalidateBackground();
      },
      step(seconds) {
        app.stepFor(seconds);
      },
      render() {
        app.frame(performance.now(), false);
      },
      pointer(type, x, y, id = 1, t) {
        const now = t ?? app.world.time * 1000;
        if (type === 'down') app.pointerDown(id, x, y, false, now);
        else if (type === 'move') app.pointerMove(id, x, y, now);
        else app.pointerUp(id, now);
      },
      split(x, y) {
        const d = app.world.pick(x, y, 6);
        return d ? app.world.split(d) : false;
      },
      spawn(x, y, r) {
        return !!app.world.spawn(x, y, r ?? app.spawnRadius());
      },
      stats() {
        return {
          frameMs: app.fpsAcc.ms,
          canvas: [app.renderer.canvasW, app.renderer.canvasH],
          pxPerCss: app.renderer.pxPerCss,
          caps: app.caps,
          drops: app.world.drops.length,
          bonds: app.world.bonds.length,
          stubs: app.world.stubs.length,
          area: app.world.totalArea(),
        };
      },
    };
  }
}
