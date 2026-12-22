// App: owns parameters, simulation, renderer, input, UI and the frame loop.

import { createGL, readCaps, type Caps, type GL } from './gl/core';
import { MaterialMorph, materialById, materialTarget, MATERIALS } from './materials';
import { assignParams, defaultParams, PARAM_KEYS, type ParamKey, type Params } from './params';
import { lightVector } from './render/optics';
import { GROUP_ROWS, SEG_ROWS, SEG_W } from './render/layout';
import { Renderer, SCENE_VEC4 } from './render/renderer';
import { safeInsets } from './ui/safe-area';
import { readingLine } from './scenes/type-mask';
import { createScenes, type PhotoScene, type SceneDef } from './scenes/scenes';
import { detectDevice, QUALITY_KEYS, QualityController, startRung, type DeviceClass } from './quality';
import { radiusOf, STEP, World } from './sim/world';
import { DebugPanel } from './ui/debug-panel';
import { Toolbar, type UiGlow } from './ui/toolbar';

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
  scene(id: string): void;
  material(id: string, seconds?: number): void;
  /** Advance UI springs and material morphs by `seconds` (frozen captures). */
  ui(seconds: number): void;
  openMenu(id: 'bg' | 'mat' | null): void;
  debugPanel(on: boolean): void;
  stats(): Record<string, unknown>;
}

declare global {
  interface Window {
    __meniscus?: Debug;
  }
}

const HINT_KEY = 'meniscus.hint.v1';

/**
 * Decodes an image file no larger than `max` texels per side, upright per its EXIF orientation.
 * createImageBitmap first; Safari 15 lacks some of its options, so an <img> and canvas back it up.
 */
async function decodeImage(file: Blob, max: number): Promise<{ src: TexImageSource; w: number; h: number }> {
  try {
    let bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    if (bmp.width > max || bmp.height > max) {
      const s = max / Math.max(bmp.width, bmp.height);
      const w = Math.round(bmp.width * s);
      const h = Math.round(bmp.height * s);
      bmp.close();
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' } as ImageBitmapOptions);
      if (bmp.width > max || bmp.height > max) throw new Error('resize options ignored');
    }
    return { src: bmp, w: bmp.width, h: bmp.height };
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      im.decoding = 'async';
      im.src = url;
      await im.decode();
      const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * s));
      c.height = Math.max(1, Math.round(im.naturalHeight * s));
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(im, 0, 0, c.width, c.height);
      return { src: c, w: c.width, h: c.height };
    } finally {
      URL.revokeObjectURL(url);
    }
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
  materialId = 'clear';
  private url: URLSearchParams;
  private sceneData = new Float32Array(SCENE_VEC4 * 4);
  private segs = new Float32Array(SEG_W * (SEG_ROWS + GROUP_ROWS) * 4);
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
  readonly quality: QualityController;
  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private darkQuery = matchMedia('(prefers-color-scheme: dark)');
  private lost = false;
  private morph = new MaterialMorph();
  private toolbar: Toolbar | null = null;
  private debug: DebugPanel | null = null;
  private bgClock = 0;
  private hintTimer = -1;
  private lostTimer = -1;
  private camera: MediaStream | null = null;
  private fileInput: HTMLInputElement | null = null;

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
    const mat = materialById(url.get('material') ?? '');
    if (mat) {
      this.materialId = mat.id;
      Object.assign(this.params, materialTarget(mat));
    }
    // Quality: the device class picks the starting rung; `quality=` (a class or a rung number) or
    // any quality key in the URL overrides it, and a fixed rung or key turns the auto mode off.
    const device = detectDevice();
    const q = url.get('quality');
    const qNum = q !== null && q !== '' && Number.isFinite(Number(q)) ? Number(q) : null;
    const cls = (q === 'desktop' || q === 'tablet' || q === 'phone' ? q : device.cls) as DeviceClass;
    const pinned = qNum !== null || QUALITY_KEYS.some((k) => url.has(k)) || url.get('autoQuality') === '0';
    this.quality = new QualityController({ ...device, cls }, qNum ?? startRung(cls), !pinned && !this.frozen, (v) => {
      Object.assign(this.params, v);
      this.resize();
      this.debug?.sync();
    });
    Object.assign(this.params, this.quality.values());
    // Reduced transparency or more contrast: the toolbar glass gets denser behind its text.
    if (matchMedia('(prefers-reduced-transparency: reduce)').matches || matchMedia('(prefers-contrast: more)').matches) {
      Object.assign(this.params, { menuTint: 0.86, menuFrost: 6, uiTint: 0.62, uiFrost: 4.6 });
    }
    const overrides: Record<string, unknown> = {};
    for (const k of PARAM_KEYS) if (url.has(k)) overrides[k] = Number(url.get(k));
    assignParams(this.params, overrides);
    this.params.autoQuality = this.quality.auto ? 1 : 0;
    this.themeValue = this.resolvedTheme();
    this.world.reducedMotion = this.reducedMotion.matches;
    this.renderer.fadeMs = this.reducedMotion.matches ? 200 : 450;
  }

  private resolvedTheme(): number {
    if (this.themeMode === 'light') return 0;
    if (this.themeMode === 'dark') return 1;
    return this.darkQuery.matches ? 1 : 0;
  }

  setTheme(mode: ThemeMode) {
    this.themeMode = mode;
    document.documentElement.dataset.theme = mode;
    const dark = this.resolvedTheme() > 0.5;
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      if (mode !== 'auto') m.content = dark ? '#000000' : '#f2f4f3';
    });
  }

  async init() {
    await document.fonts.load(`760 100px Inter`).catch(() => undefined);
    this.renderer.warm(this.scenes);
    this.buildUi();
    this.resize();
    this.seedDrops();
    this.toolbar?.update(0);
    this.world.obstacles = this.toolbar?.obstacles() ?? [];
    const t = Number(this.url.get('t') ?? 0);
    if (t > 0) this.world.advance(0), this.stepFor(t);
    this.bindEvents();
    this.exposeDebug();
  }

  // ------------------------------------------------------------ UI

  private buildUi() {
    const root = document.getElementById('ui')!;
    if (this.url.get('ui') === '0') return;
    const sceneItems = this.scenes.map((s) => ({ id: s.id, label: s.label, icon: s.icon }));
    const matItems = MATERIALS.map((m) => ({ id: m.id, label: m.label, note: m.note, swatch: m.swatch }));
    this.toolbar = new Toolbar(root, {
      scene: (id) => this.setScene(id),
      material: (id) => this.setMaterial(id),
      add: () => this.addDrop(),
      shake: () => this.shake(),
      reset: () => this.reset(),
      theme: () => this.toggleTheme(),
      fullscreen: () => this.toggleFullscreen(),
      choosePhoto: () => this.choosePhoto(),
      camera: () => void this.startCamera(),
      debug: () => this.debug?.toggle(),
    }, sceneItems, matItems);
    this.toolbar.reducedMotion = this.reducedMotion.matches;
    this.toolbar.setCurrent('bg', this.scene.id);
    this.toolbar.setCurrent('mat', this.materialId);

    this.debug = new DebugPanel(root, this.params, {
      change: (k, v) => this.setParam(k, v, true),
      context: () => ({
        background: this.scene.id,
        material: this.materialId,
        quality: `${this.quality.name}${this.quality.auto ? ' (auto)' : ''}`,
        device: this.quality.device.cls,
      }),
      stats: () =>
        `${(1000 / this.fpsAcc.ms).toFixed(0)} fps · ${this.world.drops.length} drops · ${this.renderer.canvasW}×${this.renderer.canvasH} · ${this.quality.name}${this.quality.auto ? '' : ' (fixed)'}`,
      bulk: () => {
        this.morph.cancel();
        this.resize();
        this.renderer.invalidateBackground();
      },
    });
    if (this.url.get('debug') === '1') this.debug.toggle(true);

    const forceHint = this.url.get('hint');
    let seen = false;
    try { seen = localStorage.getItem(HINT_KEY) === '1'; } catch { /* storage may be blocked */ }
    if (forceHint === '1' || (forceHint !== '0' && !this.frozen && !seen)) {
      const touch = matchMedia('(pointer: coarse)').matches;
      this.toolbar.showHint(touch ? 'Drag a drop · Pull its edge · Double-tap to split' : 'Drag a drop · Pull its edge · Double-click to split');
      if (forceHint !== '1') this.hintTimer = window.setTimeout(() => this.dismissHint(), 14000);
    }
  }

  private dismissHint() {
    if (!this.toolbar) return;
    window.clearTimeout(this.hintTimer);
    this.toolbar.hideHint();
    try { localStorage.setItem(HINT_KEY, '1'); } catch { /* ignore */ }
  }

  setScene(id: string) {
    const s = this.scenes.find((q) => q.id === id);
    if (!s) return;
    if (s.id === 'photo' && !(s as PhotoScene).hasContent()) this.choosePhoto();
    if (s === this.scene) return;
    if (this.scene.id === 'photo') this.stopCamera();
    this.scene = s;
    this.quality.settle(performance.now());
    this.toolbar?.setCurrent('bg', id);
  }

  cycleScene(dir: number) {
    const n = this.scenes.length;
    let j = (this.scenes.indexOf(this.scene) + dir + n) % n;
    // Skip an empty photo slot when cycling with the keyboard.
    if (this.scenes[j].id === 'photo' && !(this.scenes[j] as PhotoScene).hasContent()) j = (j + dir + n) % n;
    this.setScene(this.scenes[j].id);
  }

  setMaterial(id: string, seconds?: number) {
    const m = materialById(id);
    if (!m) return;
    this.materialId = id;
    const dur = seconds ?? (this.reducedMotion.matches ? 0.2 : 0.6);
    this.morph.start(this.params, materialTarget(m), dur);
    this.toolbar?.setCurrent('mat', id);
  }

  cycleMaterial(dir: number) {
    const i = MATERIALS.findIndex((m) => m.id === this.materialId);
    this.setMaterial(MATERIALS[(i + dir + MATERIALS.length) % MATERIALS.length].id);
  }

  setParam(k: ParamKey, v: number, fromPanel = false) {
    this.params[k] = v;
    if (fromPanel) this.morph.exclude(k);
    if (k === 'autoQuality') {
      this.quality.setAuto(v > 0.5, performance.now());
      if (v > 0.5) Object.assign(this.params, this.quality.values());
      this.resize();
      this.debug?.sync();
    } else if ((QUALITY_KEYS as readonly string[]).includes(k) && fromPanel && this.quality.auto) {
      // A hand-set quality value pins the quality until auto is switched back on.
      this.quality.setAuto(false, performance.now());
      this.params.autoQuality = 0;
      this.debug?.sync();
    }
    if (k === 'renderScale' || k === 'fieldScale' || k === 'dprCap' || k === 'shadowRes') this.resize();
    if (k === 'grain') this.renderer.invalidateBackground();
  }

  /** A new drop where there is the most room. */
  addDrop() {
    const { w, h } = this.world.bounds;
    const r = this.spawnRadius();
    const rnd = this.world.random;
    let best = { x: w / 2, y: h * 0.35, room: -Infinity };
    for (let i = 0; i < 24; i++) {
      const x = r + rnd() * (w - 2 * r);
      const y = r + rnd() * (h * 0.78 - 2 * r);
      let room = Math.min(x, y, w - x, h - y);
      for (const d of this.world.drops) room = Math.min(room, Math.hypot(d.x - x, d.y - y) - radiusOf(d.area));
      for (const o of this.world.obstacles) room = Math.min(room, Math.hypot(Math.max(Math.abs(x - o.x) - o.hw, 0), Math.max(Math.abs(y - o.y) - o.hh, 0)));
      if (room > best.room) best = { x, y, room };
    }
    this.world.spawn(best.x, best.y, Math.min(r, Math.max(28, best.room - 8)));
  }

  /** Tilt the desk: every free drop gets a kick and a wobble. */
  shake() {
    const k = this.reducedMotion.matches ? 0.3 : 1;
    const rnd = this.world.random;
    for (const d of this.world.drops) {
      if (this.tracks.size && [...this.tracks.keys()].some((id) => this.world.touching(id) === d)) continue;
      const a = rnd() * Math.PI * 2;
      const s = (380 + rnd() * 520) * k * Math.min(1.4, Math.sqrt(60 / Math.max(radiusOf(d.area), 20)));
      this.world.kick(d, Math.cos(a) * s, Math.sin(a) * s, 160 * k);
    }
  }

  reset() {
    for (const id of [...this.tracks.keys()]) this.pointerUp(id);
    this.world.clear();
    this.seedDrops();
    this.setMaterial(this.materialId, 0);
  }

  toggleTheme() {
    this.setTheme(this.resolvedTheme() > 0.5 ? 'light' : 'dark');
  }

  toggleFullscreen() {
    // Safari before 16.4 only has the webkit-prefixed API (iPad; iPhone has none).
    const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (document.fullscreenElement || d.webkitFullscreenElement) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
      else d.webkitExitFullscreen?.();
    } else if (el.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
    else el.webkitRequestFullscreen?.();
  }

  choosePhoto() {
    if (!this.fileInput) {
      const f = document.createElement('input');
      f.type = 'file';
      f.accept = 'image/*';
      f.hidden = true;
      f.addEventListener('change', () => {
        const file = f.files?.[0];
        if (file) void this.loadPhoto(file);
        f.value = '';
      });
      document.body.append(f);
      this.fileInput = f;
    }
    this.fileInput.click();
  }

  async loadPhoto(file: Blob) {
    if (!file.type.startsWith('image/')) return;
    try {
      const max = Math.min(this.caps.maxTextureSize, 4096);
      const img = await decodeImage(file, max);
      this.stopCamera();
      const photo = this.scenes.find((s) => s.id === 'photo') as PhotoScene;
      photo.setImage(img.src, img.w, img.h);
      this.renderer.invalidateBackground();
      this.setScene('photo');
    } catch (err) {
      console.warn('Could not read the image', err);
    }
  }

  async startCamera() {
    const photo = this.scenes.find((s) => s.id === 'photo') as PhotoScene;
    try {
      this.stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      v.setAttribute('muted', '');
      v.setAttribute('playsinline', '');
      v.srcObject = stream;
      await v.play();
      this.camera = stream;
      const facing = stream.getVideoTracks()[0]?.getSettings().facingMode;
      photo.setVideo(v, facing !== 'environment');
      this.setScene('photo');
    } catch (err) {
      console.warn('Camera unavailable', err);
      this.toolbar?.showHint('The camera is not available here');
      this.hintTimer = window.setTimeout(() => this.toolbar?.hideHint(), 3000);
    }
  }

  private stopCamera() {
    if (!this.camera) return;
    this.camera.getTracks().forEach((t) => t.stop());
    this.camera = null;
    (this.scenes.find((s) => s.id === 'photo') as PhotoScene).setVideo(null, false);
    this.renderer.invalidateBackground();
  }

  // ------------------------------------------------------------ world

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
      const hy = portrait ? h * 0.45 : h * 0.47;
      const comp: [number, number, number][] = portrait
        ? [[-0.9, 1.85, 0.42], [0.85, -1.85, 0.22]]
        : [[-1.75, 0.95, 0.42], [1.6, -1.05, 0.22]];
      this.world.addDrop(hx, hy, base);
      // Companions keep out of the Type poster's reading line and its captions: a drop resting on
      // the line looked stuck to it. Below the band when there is room above the toolbar, else above.
      const line = readingLine(w, h, safeInsets());
      for (const [dx, dy, s] of comp) {
        const r = base * s;
        let x = Math.min(w - r - 8, Math.max(r + 8, hx + dx * base));
        let y = Math.min(h - r - 8, Math.max(r + 8, hy + dy * base));
        const [b0, b1] = line.band;
        const floor = line.body ? line.body[0] : line.barTop - 6;
        const hitsBody = line.body !== null && y + r > line.body[0] && y - r < line.body[1];
        if ((y + r > b0 && y - r < b1) || hitsBody) y = b1 + 2 * r + 8 <= floor ? (b1 + floor) / 2 : b0 - r - 8;
        // Out of the hero's reach too, or the opening scene would merge by itself.
        const need = base + r + 0.6 * r + 24;
        const dyh = y - hy;
        const dxNeed = Math.sqrt(Math.max(0, need * need - dyh * dyh));
        if (Math.abs(x - hx) < dxNeed) x = Math.min(w - r - 8, Math.max(r + 8, hx + Math.sign(x - hx || -1) * dxNeed));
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

  /** Stepped time not yet simulated, s: calls may be shorter than a step. */
  private owed = 0;

  private stepFor(seconds: number) {
    for (this.owed += seconds; this.owed > STEP * 0.999; this.owed -= STEP) this.world.step(STEP);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const wCss = Math.max(1, rect.width);
    const hCss = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, this.params.dprCap) * this.params.renderScale;
    this.renderer.resize(wCss, hCss, dpr, this.params.fieldScale, this.params.shadowRes, safeInsets());
    this.quality?.settle(performance.now());
    this.world.bounds = { w: wCss, h: hCss };
    this.toolbar?.layout();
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
    const interval = this.last ? now - this.last : 0;
    const dt = this.last ? Math.min(0.1, interval / 1000) : 1 / 60;
    this.last = now;
    if (live && interval > 0) this.quality.frame(now, interval);
    const uiDt = live ? dt : 1;
    if (live) this.morph.step(this.params, dt);
    if (this.toolbar) {
      this.toolbar.reach = this.params.uiReach;
      if (live) this.toolbar.update(dt);
      this.world.obstacles = this.toolbar.obstacles();
    }
    if (live) {
      this.world.advance(dt);
      if (!this.reducedMotion.matches) this.bgClock += dt;
      this.fpsAcc.n++;
      this.fpsAcc.t += dt;
      if (this.fpsAcc.t > 0.5) {
        this.fpsAcc.ms = (this.fpsAcc.t / this.fpsAcc.n) * 1000;
        this.fpsAcc.n = 0;
        this.fpsAcc.t = 0;
      }
    } else {
      this.bgClock = this.world.time;
    }
    this.debug?.update(uiDt);
    this.updateTheme(uiDt);
    this.updateGlows(uiDt);
    this.updateLight(uiDt);
    this.draw(this.world.time);
  }

  private draw(time: number) {
    const drops = this.world.pack(this.segs);
    this.toolbar?.pack(this.sceneData, this.params.uiReach);
    const n = this.packGlows(this.toolbar?.glows() ?? []);
    const L = lightVector(this.params.lightAz + this.lightOffset.az, this.params.lightEl + this.lightOffset.el);
    this.renderer.render({
      time,
      bgTime: this.bgClock,
      theme: this.themeValue,
      params: this.params,
      scene: this.scene,
      sceneData: this.sceneData,
      segs: this.segs,
      drops,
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
      if (d && g.active) g.radius = Math.min(radiusOf(d.area) * 0.8 + 16, 96);
    }
    this.glows = this.glows.filter((g) => g.active || g.level > 0.01);
  }

  private packGlows(ui: UiGlow[]): number {
    let n = 0;
    for (const g of [...this.glows, ...ui]) {
      if (n >= 4) break;
      this.glowData.set([g.x, g.y, g.radius, g.level], n * 4);
      n++;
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
    this.toolbar?.close();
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
    this.dismissHint();
    this.tracks.set(id, { samples: [{ t: now, x, y }] });
    this.glows.push({ pointerId: id, x, y, level: 0, active: true, radius: Math.min(radiusOf(d.area) * 0.8 + 16, 96) });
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

  private onKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    const typing = !!t && ((t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range') || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (typing) return;
    const dir = e.shiftKey ? -1 : 1;
    switch (e.key.toLowerCase()) {
      case 'b': this.cycleScene(dir); break;
      case 'm': this.cycleMaterial(dir); break;
      case 'n': this.addDrop(); break;
      case 's': this.shake(); break;
      case 'r': this.reset(); break;
      case 't': this.toggleTheme(); break;
      case 'f': this.toggleFullscreen(); break;
      case 'd': this.debug?.toggle(); break;
      case 'escape':
        if (this.toolbar?.isOpen) this.toolbar.close(true);
        else if (this.debug?.open) this.debug.toggle(false);
        return;
      default: return;
    }
    e.preventDefault();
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
    window.addEventListener('keydown', (e) => this.onKey(e));

    // Drop an image anywhere to use it as the background.
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      e.preventDefault();
      void this.loadPhoto(f);
    });
    const onFs = () => {
      const d = document as Document & { webkitFullscreenElement?: Element };
      this.toolbar?.setFullscreen(!!(document.fullscreenElement || d.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    // Safari zooms the page on pinch even with touch-action: none on the canvas's parents.
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    const onResize = () => this.resize();
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    this.reducedMotion.addEventListener('change', () => {
      const rm = this.reducedMotion.matches;
      this.world.reducedMotion = rm;
      if (this.toolbar) this.toolbar.reducedMotion = rm;
      this.renderer.fadeMs = rm ? 200 : 450;
    });

    c.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      document.body.classList.add('gl-lost');
      this.toolbar?.showHint('Restoring graphics…');
      window.clearTimeout(this.lostTimer);
      // Some browsers never give a context back (for example after repeated GPU crashes).
      this.lostTimer = window.setTimeout(() => void this.giveUp('The graphics context was lost and did not come back.'), 6000);
    });
    c.addEventListener('webglcontextrestored', () => {
      window.clearTimeout(this.lostTimer);
      const gl = createGL(c);
      if (!gl) {
        void this.giveUp('The graphics context could not be restored.');
        return;
      }
      document.body.classList.remove('gl-lost');
      this.toolbar?.hideHint();
      this.gl = gl;
      this.caps = readCaps(gl);
      if (!this.caps.halfFloatTargets) {
        void this.giveUp('The graphics context came back without floating-point render targets.');
        return;
      }
      this.scenes.forEach((s) => s.dispose?.(gl));
      this.renderer = new Renderer(gl, this.caps);
      this.renderer.warm(this.scenes);
      this.renderer.fadeMs = this.reducedMotion.matches ? 200 : 450;
      this.lost = false;
      this.resize();
    });
  }

  /** Last resort: the CSS fallback takes over the page. */
  private async giveUp(reason: string) {
    this.stop();
    this.stopCamera();
    document.body.classList.remove('gl-lost');
    const { startFallback } = await import('./fallback/fallback');
    startFallback(this.canvas, reason);
  }

  private exposeDebug() {
    const app = this;
    window.__meniscus = {
      ready: true,
      params: this.params,
      world: this.world,
      setParam(k, v) {
        app.setParam(k, v);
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
      scene(id) {
        app.setScene(id);
      },
      material(id, seconds = 0) {
        app.setMaterial(id, seconds);
      },
      ui(seconds) {
        const n = Math.max(1, Math.round(seconds * 60));
        for (let i = 0; i < n; i++) {
          app.toolbar?.update(1 / 60);
          app.morph.step(app.params, 1 / 60);
        }
        if (app.toolbar) app.world.obstacles = app.toolbar.obstacles();
      },
      openMenu(id) {
        if (id) app.toolbar?.open(id);
        else app.toolbar?.close();
      },
      debugPanel(on) {
        app.debug?.toggle(on);
      },
      stats() {
        return {
          frameMs: app.fpsAcc.ms,
          canvas: [app.renderer.canvasW, app.renderer.canvasH],
          pxPerCss: app.renderer.pxPerCss,
          caps: app.caps,
          drops: app.world.drops.length,
          repairs: app.world.repairs,
          area: app.world.totalArea(),
          scene: app.scene.id,
          material: app.materialId,
          quality: { device: app.quality.device, rung: app.quality.rung, name: app.quality.name, auto: app.quality.auto, log: app.quality.log },
        };
      },
    };
  }
}
