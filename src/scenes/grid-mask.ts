// Layout of the Grid background, shared by the Canvas2D text mask and the shader uniforms.
// Mask channels: red = headline, green = small text, blue = accent text.

import { FONT_STACK, TEXT_STACK } from './type-mask';

export interface GridLayout {
  portrait: boolean;
  margin: number;
  cols: number;
  colW: number;
  gutter: number;
  base: number;
  ruleY: number;
  ruleH: number;
  disc: [number, number, number];
}

export function gridLayout(w: number, h: number): GridLayout {
  const portrait = h > w * 1.15;
  const margin = Math.round(Math.max(20, Math.min(w, h) * 0.045));
  const cols = portrait ? 6 : 12;
  const gutter = portrait ? 12 : 16;
  const colW = (w - 2 * margin - (cols - 1) * gutter) / cols;
  const base = 8;
  const ruleY = margin + (portrait ? 40 : 48);
  const pitch = colW + gutter;
  const disc: [number, number, number] = portrait
    ? [margin + pitch * 3.5, h * 0.36, Math.min(w * 0.4, h * 0.2)]
    : [margin + pitch * 8 + colW * 0.4, h * 0.52, Math.min(h * 0.29, w * 0.2)];
  return { portrait, margin, cols, colW, gutter, base, ruleY, ruleH: 6, disc };
}

function setSpacing(ctx: CanvasRenderingContext2D, v: string) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = v;
}

const CAPTIONS: [string, string, string][] = [
  ['A modular grid', '12 columns, 16 px gutters', 'and an 8 px baseline.'],
  ['Under glass', 'Straight lines bend most', 'where the drop is thickest.'],
  ['Flush left', 'Asymmetric, ragged right,', 'set on the baseline.'],
];

export function drawGridMask(canvas: HTMLCanvasElement, wCss: number, hCss: number, scale: number, L: GridLayout) {
  const W = Math.max(1, Math.round(wCss * scale));
  const H = Math.max(1, Math.round(hCss * scale));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.textBaseline = 'alphabetic';
  const pitch = L.colW + L.gutter;
  const colX = (i: number) => L.margin + i * pitch;

  // Column numbers above the heavy rule.
  ctx.fillStyle = 'rgb(0,255,0)';
  ctx.font = `600 11px ${TEXT_STACK}`;
  setSpacing(ctx, '0.02em');
  for (let i = 0; i < L.cols; i++) ctx.fillText(String(i + 1).padStart(2, '0'), colX(i), L.ruleY - 14);

  // Issue number, in the accent colour.
  ctx.fillStyle = 'rgb(0,0,255)';
  ctx.font = `700 11px ${TEXT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('Nº 02', wCss - L.margin, L.ruleY - 14);
  ctx.textAlign = 'left';

  // Headline, tightly tracked, flush left.
  ctx.fillStyle = 'rgb(255,0,0)';
  const size = L.portrait ? Math.min(wCss * 0.4, hCss * 0.2) : Math.min(hCss * 0.36, wCss * 0.24);
  ctx.font = `760 ${size}px ${FONT_STACK}`;
  setSpacing(ctx, `${-0.045 * size}px`);
  const capBase = L.portrait ? hCss * 0.7 : hCss - L.margin - 104;
  ctx.fillText('Grid', L.margin - size * 0.055, Math.round(capBase / L.base) * L.base);

  // Captions on the baseline grid, one per column group.
  setSpacing(ctx, '0px');
  ctx.fillStyle = 'rgb(0,255,0)';
  const small = 13;
  const lead = 2 * L.base + 2;
  const groups = L.portrait ? 2 : 3;
  const step = L.portrait ? 3 : 3;
  // Captions hang from the heavy rule, clear of the toolbar at the bottom.
  const y0 = L.ruleY + L.ruleH + 30;
  for (let gI = 0; gI < groups; gI++) {
    const x = colX(gI * step);
    CAPTIONS[gI].forEach((line, j) => {
      ctx.font = `${j === 0 ? 650 : 430} ${small}px ${TEXT_STACK}`;
      ctx.fillText(line, x, Math.round((y0 + j * lead) / 2) * 2);
    });
  }
  ctx.globalCompositeOperation = 'source-over';
}
