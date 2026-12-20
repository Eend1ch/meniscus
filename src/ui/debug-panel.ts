// Debug panel (key D): a slider for every parameter in the schema, grouped as in params.ts,
// plus copy and paste as JSON. Nothing here is hardcoded: the rows come from SCHEMA.

import { assignParams, defaultParams, PARAM_KEYS, SCHEMA, type Group, type ParamKey, type Params } from '../params';
import { icon } from './icons';

export interface DebugHooks {
  change(k: ParamKey, v: number): void;
  /** Extra context written into the JSON (background, material). */
  context(): Record<string, string>;
  stats(): string;
  /** Pasted or reset values were applied in bulk. */
  bulk(): void;
}

function decimals(step: number): number {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export class DebugPanel {
  readonly el: HTMLElement;
  private rows = new Map<ParamKey, { range: HTMLInputElement; out: HTMLOutputElement; shown: number }>();
  private statsEl: HTMLElement;
  private copyBtn: HTMLButtonElement;
  private statsT = 0;

  constructor(
    root: HTMLElement,
    private params: Params,
    private hooks: DebugHooks,
  ) {
    const el = document.createElement('aside');
    el.className = 'debug';
    el.setAttribute('aria-label', 'Glass parameters');
    el.hidden = true;
    el.tabIndex = -1;
    el.innerHTML = `
      <header>
        <span class="title">${icon('slidersHorizontal', 16)}<span>Parameters</span></span>
        <span class="stats"></span>
        <button type="button" class="close" aria-label="Close parameters (D)" title="Close (D)">${icon('x', 16)}</button>
      </header>
      <div class="scroll"></div>
      <footer>
        <button type="button" class="copy">${icon('copy', 15)}<span>Copy parameters as JSON</span></button>
        <button type="button" class="paste" title="Paste parameters from JSON">Paste</button>
        <button type="button" class="defaults" title="Restore the default values">Defaults</button>
      </footer>`;
    this.el = el;
    this.statsEl = el.querySelector('.stats')!;
    this.copyBtn = el.querySelector('.copy')!;
    const scroll = el.querySelector('.scroll')!;
    const groups = new Map<Group, HTMLElement>();
    for (const k of PARAM_KEYS) {
      const d = SCHEMA[k];
      let g = groups.get(d.group);
      if (!g) {
        const det = document.createElement('details');
        det.open = d.group !== 'Render' && d.group !== 'Toolbar';
        det.innerHTML = `<summary>${d.group}</summary>`;
        scroll.append(det);
        g = det;
        groups.set(d.group, det);
      }
      const row = document.createElement('label');
      row.className = 'prow';
      if (d.hint) row.title = d.hint;
      const name = document.createElement('span');
      name.className = 'pname';
      name.textContent = d.label;
      const range = document.createElement('input');
      range.type = 'range';
      range.min = String(d.min);
      range.max = String(d.max);
      range.step = String(d.step);
      range.value = String(params[k]);
      range.setAttribute('aria-label', d.label);
      const out = document.createElement('output');
      out.textContent = params[k].toFixed(decimals(d.step));
      range.addEventListener('input', () => {
        const v = Number(range.value);
        out.textContent = v.toFixed(decimals(d.step));
        this.rows.get(k)!.shown = v;
        this.hooks.change(k, v);
      });
      row.append(name, range, out);
      g.append(row);
      this.rows.set(k, { range, out, shown: params[k] });
    }
    el.querySelector('.close')!.addEventListener('click', () => this.toggle(false));
    this.copyBtn.addEventListener('click', () => this.copy());
    el.querySelector('.paste')!.addEventListener('click', () => this.paste());
    el.querySelector('.defaults')!.addEventListener('click', () => {
      Object.assign(this.params, defaultParams());
      this.hooks.bulk();
      this.sync();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.toggle(false);
      }
    });
    root.append(el);
  }

  get open() {
    return !this.el.hidden;
  }

  toggle(on = !this.open) {
    this.el.hidden = !on;
    if (on) {
      this.sync();
      this.el.focus({ preventScroll: true });
    }
  }

  /** Bring sliders in line with the live values (material morphs, pastes). */
  sync() {
    for (const [k, r] of this.rows) {
      const v = this.params[k];
      if (Math.abs(v - r.shown) < 1e-9) continue;
      r.shown = v;
      r.range.value = String(v);
      r.out.textContent = v.toFixed(decimals(SCHEMA[k].step));
    }
  }

  update(dt: number) {
    if (!this.open) return;
    this.sync();
    this.statsT -= dt;
    if (this.statsT <= 0) {
      this.statsT = 0.5;
      this.statsEl.textContent = this.hooks.stats();
    }
  }

  json(): string {
    const o: Record<string, number | string> = { ...this.hooks.context() };
    for (const k of PARAM_KEYS) o[k] = Number(this.params[k].toFixed(Math.max(decimals(SCHEMA[k].step), 2)));
    return JSON.stringify(o, null, 2);
  }

  private async copy() {
    const text = this.json();
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;left:0;top:0';
      document.body.append(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    const label = this.copyBtn.querySelector('span')!;
    this.copyBtn.querySelector('svg')!.outerHTML = icon(ok ? 'check' : 'x', 15);
    label.textContent = ok ? 'Copied' : 'Copy failed';
    window.setTimeout(() => {
      this.copyBtn.querySelector('svg')!.outerHTML = icon('copy', 15);
      label.textContent = 'Copy parameters as JSON';
    }, 1400);
  }

  private async paste() {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = window.prompt('Paste parameters as JSON') ?? '';
    }
    if (!text.trim()) return;
    try {
      const n = assignParams(this.params, JSON.parse(text) as Record<string, unknown>);
      if (n > 0) {
        this.hooks.bulk();
        this.sync();
      }
    } catch {
      // Not JSON: ignore.
    }
  }
}
