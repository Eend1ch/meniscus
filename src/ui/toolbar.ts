// Toolbar: a capsule of the same liquid glass as the drops, with HTML buttons on top. The HTML
// layout is the source of truth; glass boxes follow it on springs. Menus bud out of the bar:
// their glass grows from the pressed button into the panel, joined to the bar by a liquid
// neck while the two are close, and sinks back into the button when closed.

import { MAX_BOXES, SCENE_OFFSETS } from '../render/layout';
import type { Obstacle } from '../sim/world';
import { icon, type IconName } from './icons';

export interface ToolbarItem {
  id: string;
  label: string;
  icon?: IconName;
  note?: string;
  swatch?: string;
}

export interface ToolbarActions {
  scene(id: string): void;
  material(id: string): void;
  add(): void;
  shake(): void;
  reset(): void;
  theme(): void;
  fullscreen(): void;
  choosePhoto(): void;
  camera(): void;
  debug(): void;
}

export interface UiGlow {
  x: number;
  y: number;
  radius: number;
  level: number;
}

class Spring {
  x: number;
  v = 0;
  target: number;
  constructor(x = 0) {
    this.x = x;
    this.target = x;
  }
  step(dt: number, w: number, z: number) {
    const a = w * w * (this.target - this.x) - 2 * z * w * this.v;
    this.v += a * dt;
    this.x += this.v * dt;
  }
  snap(x: number) {
    this.x = this.target = x;
    this.v = 0;
  }
  get settled() {
    return Math.abs(this.x - this.target) < 0.25 && Math.abs(this.v) < 2;
  }
}

/** A glass rounded rectangle animated on springs: centre, half size, corner radius, height. */
class GlassBox {
  cx = new Spring();
  cy = new Spring();
  hw = new Spring();
  hh = new Spring();
  rad = new Spring();
  hs = new Spring();
  live = false;
  private all = [this.cx, this.cy, this.hw, this.hh, this.rad, this.hs];

  set(x: number, y: number, hw: number, hh: number, r: number, hs = 1) {
    this.cx.target = x;
    this.cy.target = y;
    this.hw.target = hw;
    this.hh.target = hh;
    this.rad.target = r;
    this.hs.target = hs;
  }

  snap(x: number, y: number, hw: number, hh: number, r: number, hs = 1) {
    this.cx.snap(x);
    this.cy.snap(y);
    this.hw.snap(hw);
    this.hh.snap(hh);
    this.rad.snap(r);
    this.hs.snap(hs);
  }

  step(dt: number, w: number, z: number) {
    for (const s of this.all) s.step(dt, w, z);
    // Size springs may overshoot, never invert.
    this.hw.x = Math.max(this.hw.x, 1);
    this.hh.x = Math.max(this.hh.x, 1);
  }

  get settled() {
    return this.all.every((s) => s.settled);
  }
}

interface Hover {
  el: HTMLElement;
  level: number;
  active: boolean;
  press: number;
}

const BAR_ACTIONS: { id: keyof ToolbarActions | 'bg' | 'mat'; label: string; key: string; icon: IconName; sep?: boolean }[] = [
  { id: 'bg', label: 'Background', key: 'B', icon: 'image' },
  { id: 'mat', label: 'Material', key: 'M', icon: 'droplet' },
  { id: 'add', label: 'Add a drop', key: 'N', icon: 'plus', sep: true },
  { id: 'shake', label: 'Shake', key: 'S', icon: 'waves' },
  { id: 'reset', label: 'Reset', key: 'R', icon: 'rotateCcw' },
  { id: 'theme', label: 'Light or dark', key: 'T', icon: 'sunMoon', sep: true },
  { id: 'fullscreen', label: 'Full screen', key: 'F', icon: 'maximize' },
];

/** Layout rectangle of a fixed element, ignoring CSS transforms (the glass is the animation). */
function layoutRect(el: HTMLElement) {
  return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
}

export class Toolbar {
  readonly root: HTMLElement;
  readonly bar: HTMLElement;
  private menus = new Map<string, HTMLElement>();
  private buttons = new Map<string, HTMLButtonElement>();
  private openId: string | null = null;
  private closing: string | null = null;
  private barBox = new GlassBox();
  private menuBox = new GlassBox();
  private hintBox = new GlassBox();
  private hint: HTMLElement;
  private hintShown = false;
  private hovers: Hover[] = [];
  private squeeze = new Spring(0);
  private measured = false;
  reducedMotion = false;
  /** px; drops keep this far from the glass of the bar and menus. */
  reach = 22;

  constructor(
    root: HTMLElement,
    private actions: ToolbarActions,
    scenes: ToolbarItem[],
    materials: ToolbarItem[],
  ) {
    this.root = root;
    this.bar = document.createElement('nav');
    this.bar.className = 'bar';
    this.bar.setAttribute('aria-label', 'Controls');
    for (const a of BAR_ACTIONS) {
      if (a.sep) {
        const s = document.createElement('span');
        s.className = 'sep';
        s.setAttribute('aria-hidden', 'true');
        this.bar.append(s);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tool';
      b.dataset.act = a.id;
      b.setAttribute('aria-label', a.label);
      b.title = `${a.label} (${a.key})`;
      b.innerHTML = icon(a.icon, 21);
      if (a.id === 'bg' || a.id === 'mat') {
        b.setAttribute('aria-haspopup', 'menu');
        b.setAttribute('aria-expanded', 'false');
      }
      this.buttons.set(a.id, b);
      this.bar.append(b);
    }
    // iPhone Safari has no element full screen: hide the button rather than offer a dead one.
    const d = document as Document & { webkitFullscreenEnabled?: boolean };
    if (!document.fullscreenEnabled && !d.webkitFullscreenEnabled) this.buttons.get('fullscreen')!.hidden = true;
    this.root.append(this.bar);

    this.menus.set('bg', this.buildMenu('bg', 'Background', scenes, (id) => this.actions.scene(id), [
      { id: 'photo-file', label: 'Choose photo…', icon: 'imagePlus' },
      { id: 'photo-camera', label: 'Camera', icon: 'camera' },
    ]));
    this.menus.set('mat', this.buildMenu('mat', 'Material', materials, (id) => this.actions.material(id)));

    this.hint = document.createElement('div');
    this.hint.className = 'hint';
    this.hint.setAttribute('role', 'status');
    this.root.append(this.hint);

    this.bindEvents();
  }

  private buildMenu(id: string, label: string, items: ToolbarItem[], pick: (id: string) => void, extra: ToolbarItem[] = []): HTMLElement {
    const m = document.createElement('div');
    m.className = 'menu';
    m.id = `menu-${id}`;
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', label);
    m.setAttribute('aria-hidden', 'true');
    m.tabIndex = -1;
    m.inert = true;
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'item';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', 'false');
      b.dataset.id = it.id;
      const lead = it.swatch
        ? `<span class="swatch" style="background:${it.swatch}"></span>`
        : it.icon ? icon(it.icon, 19) : '';
      const note = it.note ? `<span class="note">${it.note}</span>` : '';
      b.innerHTML = `${lead}<span class="label"><span class="name">${it.label}</span>${note}</span>${icon('check', 18, 2)}`;
      b.addEventListener('click', () => {
        pick(it.id);
        this.close();
      });
      m.append(b);
    }
    if (extra.length) {
      const sep = document.createElement('div');
      sep.className = 'msep';
      sep.setAttribute('role', 'separator');
      m.append(sep);
      for (const it of extra) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'item action';
        b.setAttribute('role', 'menuitem');
        b.innerHTML = `${it.icon ? icon(it.icon, 19) : ''}<span class="label"><span class="name">${it.label}</span></span>`;
        b.addEventListener('click', () => {
          if (it.id === 'photo-file') this.actions.choosePhoto();
          else this.actions.camera();
          this.close();
        });
        m.append(b);
      }
    }
    m.addEventListener('keydown', (e) => this.menuKeys(e, m));
    this.root.append(m);
    return m;
  }

  private menuKeys(e: KeyboardEvent, m: HTMLElement) {
    const items = [...m.querySelectorAll<HTMLButtonElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      const j = i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      items[j].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
    } else if (e.key === 'Tab') {
      this.close();
    }
  }

  private bindEvents() {
    for (const [id, b] of this.buttons) {
      b.addEventListener('click', (e) => {
        // detail 0: activated from the keyboard, so focus moves into the menu.
        if (id === 'bg' || id === 'mat') this.toggle(id, e.detail === 0);
        else {
          this.close();
          (this.actions[id as keyof ToolbarActions] as () => void)();
        }
      });
      b.addEventListener('pointerenter', () => this.hoverOn(b));
      b.addEventListener('pointerleave', () => this.hoverOff(b));
      b.addEventListener('pointerdown', (e) => {
        this.hoverOn(b);
        const h = this.hovers.find((q) => q.el === b);
        if (h) h.press = 1;
        this.squeeze.v -= this.reducedMotion ? 0 : 60;
        if (e.pointerType !== 'mouse') b.addEventListener('pointerup', () => this.hoverOff(b), { once: true });
      });
      b.addEventListener('focus', () => this.hoverOn(b));
      b.addEventListener('blur', () => this.hoverOff(b));
    }
    // Long press on the theme button opens the debug panel on devices without a keyboard.
    const theme = this.buttons.get('theme')!;
    let timer = 0;
    let fired = false;
    theme.addEventListener('pointerdown', () => {
      fired = false;
      timer = window.setTimeout(() => {
        fired = true;
        this.actions.debug();
      }, 900);
    });
    const cancel = () => window.clearTimeout(timer);
    theme.addEventListener('pointerup', cancel);
    theme.addEventListener('pointerleave', cancel);
    theme.addEventListener('click', (e) => {
      if (fired) {
        e.stopImmediatePropagation();
        fired = false;
      }
    }, true);
    document.addEventListener('pointerdown', (e) => {
      if (!this.openId) return;
      const t = e.target as Node;
      if (this.menus.get(this.openId)!.contains(t) || this.buttons.get(this.openId)!.contains(t)) return;
      this.close();
    }, true);
  }

  private hoverOn(el: HTMLElement) {
    let h = this.hovers.find((q) => q.el === el);
    if (!h) {
      h = { el, level: 0, active: true, press: 0 };
      this.hovers.push(h);
    }
    h.active = true;
  }

  private hoverOff(el: HTMLElement) {
    const h = this.hovers.find((q) => q.el === el);
    if (h && document.activeElement !== el) h.active = false;
  }

  // ------------------------------------------------------------ state from the app

  setCurrent(menu: 'bg' | 'mat', id: string) {
    const m = this.menus.get(menu)!;
    for (const b of m.querySelectorAll<HTMLButtonElement>('.item')) b.setAttribute('aria-checked', String(b.dataset.id === id));
  }

  setFullscreen(on: boolean) {
    const b = this.buttons.get('fullscreen')!;
    b.innerHTML = icon(on ? 'minimize' : 'maximize', 21);
    b.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    b.title = `${on ? 'Exit full screen' : 'Full screen'} (F)`;
  }

  showHint(text: string) {
    // Phrases never break inside; on the narrowest screens each takes a line of its own (styles.css).
    this.hint.replaceChildren(...text.split(' · ').flatMap((phrase, i) => {
      const ph = document.createElement('span');
      ph.className = 'hint-ph';
      ph.textContent = phrase;
      if (i === 0) return [ph];
      const sep = document.createElement('span');
      sep.className = 'hint-sep';
      sep.textContent = ' · ';
      return [sep, ph];
    }));
    this.hint.classList.add('on');
    this.hintShown = true;
    this.measured = false;
  }

  hideHint() {
    if (!this.hintShown) return;
    this.hintShown = false;
    this.hint.classList.remove('on');
  }

  get isOpen() {
    return this.openId !== null;
  }

  toggle(id: string, keyboard = false) {
    if (this.openId === id) this.close(true);
    else this.open(id, keyboard);
  }

  open(id: string, keyboard = false) {
    if (this.openId === id) return;
    if (this.openId) this.closeNow();
    const m = this.menus.get(id)!;
    const b = this.buttons.get(id)!;
    this.openId = id;
    this.closing = null;
    this.placeMenu(m, b);
    // The menu's glass starts as a bead inside the button and grows into the panel.
    const br = b.getBoundingClientRect();
    const bx = br.left + br.width / 2;
    const by = br.top + br.height / 2;
    const r = Math.min(br.width, br.height) * 0.42;
    this.menuBox.snap(bx, by, r, r, r, 1);
    this.menuBox.live = true;
    const mr = layoutRect(m);
    this.menuBox.set(mr.x + mr.w / 2, mr.y + mr.h / 2, mr.w / 2, mr.h / 2, 26, 1);
    b.setAttribute('aria-expanded', 'true');
    m.setAttribute('aria-hidden', 'false');
    m.inert = false;
    m.classList.add('open');
    const cur = m.querySelector<HTMLButtonElement>('.item[aria-checked="true"]') ?? m.querySelector<HTMLButtonElement>('button');
    const target = keyboard ? cur : m;
    window.setTimeout(() => target?.focus({ preventScroll: true }), this.reducedMotion ? 0 : 120);
  }

  close(returnFocus = false) {
    if (!this.openId) return;
    const id = this.openId;
    const m = this.menus.get(id)!;
    const b = this.buttons.get(id)!;
    m.classList.remove('open');
    m.setAttribute('aria-hidden', 'true');
    m.inert = true;
    b.setAttribute('aria-expanded', 'false');
    const br = b.getBoundingClientRect();
    const r = Math.min(br.width, br.height) * 0.42;
    this.menuBox.set(br.left + br.width / 2, br.top + br.height / 2, r, r, r, 1);
    this.openId = null;
    this.closing = id;
    if (returnFocus) b.focus({ preventScroll: true });
  }

  private closeNow() {
    this.close();
    this.closing = null;
    this.menuBox.live = false;
  }

  /** Position a menu above the bar, centred on its button and kept on screen. */
  private placeMenu(m: HTMLElement, b: HTMLElement) {
    const br = b.getBoundingClientRect();
    const bar = this.bar.getBoundingClientRect();
    const w = m.offsetWidth;
    const vw = document.documentElement.clientWidth;
    const left = Math.max(12, Math.min(vw - w - 12, br.left + br.width / 2 - w / 2));
    m.style.left = `${Math.round(left)}px`;
    m.style.bottom = `${Math.round(window.innerHeight - bar.top + 14)}px`;
  }

  // ------------------------------------------------------------ per frame

  /**
   * Menu content lives inside its glass: clipped to the growing glass and faded in as it nears
   * full size, so text never floats outside the liquid, and frame drops cannot desync the two.
   */
  private revealMenu() {
    const id = this.openId ?? this.closing;
    for (const [mid, m] of this.menus) {
      if (mid !== id || !this.menuBox.live) {
        if (m.style.clipPath) {
          m.style.clipPath = '';
          m.style.opacity = '';
        }
        continue;
      }
      const r = layoutRect(m);
      const B = this.menuBox;
      const top = Math.max(0, B.cy.x - B.hh.x - r.y);
      const left = Math.max(0, B.cx.x - B.hw.x - r.x);
      const right = Math.max(0, r.x + r.w - (B.cx.x + B.hw.x));
      const bottom = Math.max(0, r.y + r.h - (B.cy.x + B.hh.x));
      m.style.clipPath = `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round ${Math.max(0, B.rad.x).toFixed(1)}px)`;
      const grow = Math.min(B.hw.x / Math.max(r.w / 2, 1), B.hh.x / Math.max(r.h / 2, 1));
      const fade = this.openId ? Math.min(1, Math.max(0, (grow - 0.55) / 0.35)) : Math.min(1, Math.max(0, (grow - 0.75) / 0.2));
      m.style.opacity = (fade * fade * (3 - 2 * fade)).toFixed(3);
    }
  }

  layout() {
    this.measured = false;
    if (this.openId) this.placeMenu(this.menus.get(this.openId)!, this.buttons.get(this.openId)!);
  }

  update(dt: number) {
    const b0 = layoutRect(this.bar);
    const br = { left: b0.x, top: b0.y, width: b0.w, height: b0.h };
    const sq = this.squeeze.x;
    const barTarget = [br.left + br.width / 2, br.top + br.height / 2, br.width / 2 - sq * 0.6, br.height / 2 + sq * 0.35, br.height / 2] as const;
    if (!this.measured || !this.barBox.live) {
      if (!this.barBox.live) this.barBox.snap(barTarget[0], barTarget[1], barTarget[2], barTarget[3], barTarget[4]);
      this.barBox.live = true;
      this.measured = true;
    }
    this.barBox.set(barTarget[0], barTarget[1], barTarget[2], barTarget[3], barTarget[4]);
    if (this.openId) {
      const mr = layoutRect(this.menus.get(this.openId)!);
      this.menuBox.set(mr.x + mr.w / 2, mr.y + mr.h / 2, mr.w / 2, mr.h / 2, 26, 1);
    }
    const hr = layoutRect(this.hint);
    if (this.hintShown) {
      if (!this.hintBox.live) {
        this.hintBox.snap(hr.x + hr.w / 2, hr.y + hr.h / 2, hr.h / 2, hr.h / 2, hr.h / 2, 0);
        this.hintBox.live = true;
      }
      this.hintBox.set(hr.x + hr.w / 2, hr.y + hr.h / 2, hr.w / 2, hr.h / 2, hr.h / 2, 1);
    } else if (this.hintBox.live) {
      this.hintBox.set(this.hintBox.cx.target, this.hintBox.cy.target, this.hintBox.hh.target, this.hintBox.hh.target, this.hintBox.hh.target, 0);
      if (this.hintBox.hs.x < 0.02) this.hintBox.live = false;
    }

    // Springs: a soft, slightly bouncy liquid; critically damped under reduced motion.
    // Menus move like iOS sheets: about half a second to settle, with a little bounce.
    const rm = this.reducedMotion;
    const w = 2 * Math.PI * (rm ? 7 : 1.9);
    const z = rm ? 1 : 0.76;
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.barBox.step(h, 2 * Math.PI * (rm ? 7 : 4.4), rm ? 1 : 0.5);
      this.menuBox.step(h, w, z);
      this.hintBox.step(h, 2 * Math.PI * (rm ? 7 : 1.6), rm ? 1 : 0.8);
      this.squeeze.step(h, 2 * Math.PI * 5, 0.35);
    }
    if (this.closing && this.menuBox.settled) {
      this.menuBox.live = false;
      this.closing = null;
    }
    // Close the menu once a shrinking bead is back inside the bar.
    if (this.closing && this.menuBox.hh.x < 26 && Math.abs(this.menuBox.cy.x - this.menuBox.cy.target) < 3) {
      this.menuBox.live = false;
      this.closing = null;
    }
    this.revealMenu();
    for (const q of this.hovers) {
      const target = q.active ? 0.55 + 0.45 * q.press : 0;
      q.level += (target - q.level) * (1 - Math.exp(-dt / (q.active ? 0.06 : 0.25)));
      q.press *= Math.exp(-dt / 0.18);
    }
    this.hovers = this.hovers.filter((q) => q.active || q.level > 0.01);
  }

  glows(): UiGlow[] {
    return this.hovers.map((q) => {
      const r = q.el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: 26, level: q.level };
    });
  }

  /** Obstacles for the physics: drops keep clear of the glass. */
  obstacles(): Obstacle[] {
    const out: Obstacle[] = [];
    const pad = this.reach * 0.6;
    for (const b of [this.barBox, this.menuBox]) {
      if (!b.live) continue;
      out.push({ x: b.cx.x, y: b.cy.x, hw: b.hw.x, hh: b.hh.x, r: b.rad.x, pad });
    }
    return out;
  }

  /** Writes the glass boxes into the scene block. */
  pack(out: Float32Array, k: number) {
    const O = SCENE_OFFSETS;
    let n = 0;
    for (const [b, panel] of [[this.barBox, 0], [this.menuBox, 1], [this.hintBox, 1]] as const) {
      if (!b.live || n >= MAX_BOXES) continue;
      out.set([b.cx.x, b.cy.x, b.hw.x, b.hh.x], (O.boxA + n) * 4);
      out.set([Math.max(1, b.rad.x), k, Math.min(1, Math.max(0, b.hs.x)), 1], (O.boxB + n) * 4);
      out.set([panel, 0, 0, 0], (O.boxC + n) * 4);
      n++;
    }
    out[O.info * 4 + 2] = n;
  }
}
