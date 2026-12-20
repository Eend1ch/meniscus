// Lays out the Type background into a Canvas2D coverage mask:
// red = giant clock numerals, green = small text, blue = graduations and rules.

import { NO_INSET, type Insets } from '../ui/safe-area';

export const FONT_STACK = `-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Display', 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif`;
export const TEXT_STACK = `-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif`;

export interface TypeLayout {
  clock: string;
  date: string;
}

const BODY = [
  'Meniscus',
  'The curved surface of a liquid where it meets',
  'its container. Surface tension pulls the edge',
  'molecules together, so a drop keeps its shape',
  'until something pulls harder.',
];

function setSpacing(ctx: CanvasRenderingContext2D, em: string) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = em;
}

export function drawTypeMask(canvas: HTMLCanvasElement, wCss: number, hCss: number, scale: number, layout: TypeLayout, inset: Insets = NO_INSET) {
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

  const portrait = hCss > wCss * 1.15;
  const margin = Math.round(Math.max(20, Math.min(wCss, hCss) * 0.045));
  // Everything is set inside the safe area: clear of the notch, the rounded corners, the home
  // indicator and the status bar of a home-screen app. All insets are zero on desktop.
  const left = inset.l;
  const right = wCss - inset.r;
  const safeW = right - left;
  const safeH = hCss - inset.t - inset.b;
  const { small, lifted, ry } = readingLine(wCss, hCss, inset);
  const fitTop = inset.t + margin + small + 10;
  const fitBottom = ry - 10 - small - 10;

  // --- Giant numerals (red). Tabular layout: each digit centered in a fixed cell.
  ctx.fillStyle = 'rgb(255,0,0)';
  const lines = portrait ? [layout.clock.slice(0, 2), layout.clock.slice(3, 5)] : [layout.clock];
  const probe = 100;
  ctx.font = `760 ${probe}px ${FONT_STACK}`;
  const digitW = Math.max(...'0123456789'.split('').map((c) => ctx.measureText(c).width));
  const colonW = ctx.measureText(':').width;
  const cellsWide = portrait ? 2 : 4;
  const unit = digitW * cellsWide + (portrait ? 0 : colonW * 0.9);
  const targetW = safeW - margin * 2;
  let size = (probe * targetW) / unit;
  const lineH = size * 0.84;
  // The numerals always end above the reading line's caption: on phones the minutes once came
  // down over "Read at the bottom of the meniscus".
  const fitH = Math.max(1, fitBottom - fitTop);
  const maxBlockH = lifted ? fitH : Math.min(fitH, safeH * (portrait ? 0.54 : 0.6));
  const blockH = lineH * (lines.length - 1) + size * 0.73;
  if (blockH > maxBlockH) size *= maxBlockH / blockH;
  ctx.font = `760 ${size}px ${FONT_STACK}`;
  setSpacing(ctx, '0px');
  const cw = (digitW * size) / probe;
  const colw = (colonW * size) / probe * 0.9;
  const capH = size * 0.73;
  const totalH = capH + (lines.length - 1) * size * 0.84;
  const centerY = lifted
    ? (fitTop + fitBottom) / 2
    : Math.min(inset.t + safeH * (portrait ? 0.42 : 0.52), fitBottom - totalH / 2);
  let baseY = centerY - totalH / 2 + capH;
  for (const line of lines) {
    const widths = line.split('').map((ch) => (ch === ':' ? colw : cw));
    const total = widths.reduce((a, b) => a + b, 0);
    let x = left + (safeW - total) / 2;
    line.split('').forEach((ch, i) => {
      const gw = ctx.measureText(ch).width;
      ctx.fillText(ch, x + (widths[i] - gw) / 2, baseY - (ch === ':' ? size * 0.04 : 0));
      x += widths[i];
    });
    baseY += size * 0.84;
  }

  // --- Graduations along the left edge (blue): minor ticks every 8 px, labels every 40 px.
  ctx.fillStyle = 'rgb(0,0,255)';
  const gx = left + margin * 0.6;
  const top = inset.t + margin * 2.2;
  const bottom = hCss - inset.b - margin * 2.2;
  const step = 8;
  const px = 1 / scale;
  ctx.font = `500 10px ${TEXT_STACK}`;
  let k = 0;
  for (let y = bottom; y >= top; y -= step, k++) {
    const major = k % 5 === 0;
    const len = major ? 22 : k % 5 === 2 || k % 5 === 3 ? 9 : 12;
    ctx.fillRect(gx, Math.round(y * scale) / scale, len, Math.max(px, major ? 1.25 : 0.8));
    if (major && k > 0) ctx.fillText(String(k * 2), gx + 27, y + 3.5);
  }
  ctx.fillRect(gx, top, Math.max(px, 1), bottom - top);

  // A hairline reading line across the sheet, as on a measuring cylinder.
  ctx.fillRect(gx + 30, ry, right - gx - 30 - margin, Math.max(px, 1));

  // --- Small text (green).
  ctx.fillStyle = 'rgb(0,255,0)';
  ctx.font = `600 ${small}px ${TEXT_STACK}`;
  setSpacing(ctx, '0px');
  const tx = gx + 64;
  const capA = 'Read at the bottom of the meniscus';
  const capB = 'Water at 20 °C: 72.8 mN/m';
  ctx.fillText(capA, tx, ry - 10);
  const wA = ctx.measureText(capA).width;
  ctx.font = `500 ${small}px ${TEXT_STACK}`;
  const wB = ctx.measureText(capB).width;
  ctx.textAlign = 'right';
  ctx.fillText(layout.date, right - margin, inset.t + margin + small);
  // Side by side when they fit, otherwise the second caption drops below the reading line.
  const fits = tx + wA + 24 <= right - margin - wB;
  ctx.fillText(capB, right - margin, fits ? ry - 10 : ry + small + 9);
  ctx.textAlign = 'left';

  const bodySize = Math.max(13, Math.min(16, wCss / 80));
  const lead = bodySize * 1.42;
  // Keep the body clear of the toolbar, which sits centred at the bottom (about 340 px wide), above
  // the home indicator.
  let bodyW = 0;
  BODY.forEach((line, i) => {
    ctx.font = `${i === 0 ? 650 : 430} ${bodySize}px ${TEXT_STACK}`;
    bodyW = Math.max(bodyW, ctx.measureText(line).width);
  });
  const barHalf = 190;
  const underBar = tx + bodyW > wCss / 2 - barHalf && tx < wCss / 2 + barHalf;
  const bodyBottom = underBar ? hCss - inset.b - 112 : hCss - inset.b - margin - 4;
  let by = bodyBottom - lead * (BODY.length - 1);
  // Short landscape screens have no room under the reading line: the body is left out.
  const clear = by - bodySize >= ry + (fits ? 16 : small + 24);
  if (clear) BODY.forEach((line, i) => {
    ctx.font = `${i === 0 ? 650 : 430} ${bodySize}px ${TEXT_STACK}`;
    ctx.fillText(line, tx, by);
    by += lead;
  });
  ctx.globalCompositeOperation = 'source-over';
}

export function clockString(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function dateString(d: Date): string {
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

/**
 * Where the Type poster puts its reading line: kept clear of the toolbar (56 px tall, 18 px above
 * the bottom inset). Only short landscape screens, phones on their side, need the lift; the
 * numerals then fit above its caption. Also tells the band its captions take, which the opening
 * drops keep out of (a drop resting on the line looked stuck to it).
 */
export function readingLine(wCss: number, hCss: number, inset: Insets) {
  const portrait = hCss > wCss * 1.15;
  const safeH = hCss - inset.t - inset.b;
  const small = Math.max(12, Math.min(15, wCss / 90));
  const barTop = hCss - inset.b - 74;
  const ryAt = inset.t + safeH * (portrait ? 0.7 : 0.8);
  const lifted = ryAt > barTop - 16;
  const ry = Math.round(lifted ? barTop - 16 : ryAt);
  // The paragraph under the line, when there is room for it (phones set it above the toolbar).
  const bodySize = Math.max(13, Math.min(16, wCss / 80));
  const narrow = wCss < 900;
  const bodyBottom = narrow ? hCss - inset.b - 112 : hCss - inset.b - Math.round(Math.max(20, Math.min(wCss, hCss) * 0.045)) - 4;
  const bodyTop = bodyBottom - bodySize * 1.42 * (BODY.length - 1) - bodySize;
  const body = bodyTop >= ry + 16 + small + 8 ? ([bodyTop - 10, bodyBottom + 8] as [number, number]) : null;
  return { small, barTop, lifted, ry, band: [ry - small - 22, ry + 2 * small + 20] as [number, number], body };
}
