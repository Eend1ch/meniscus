// Lays out the Type background into a Canvas2D coverage mask:
// red = giant clock numerals, green = small text, blue = graduations and rules.

export const FONT_STACK = `-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Display', 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif`;
const TEXT_STACK = `-apple-system, BlinkMacSystemFont, 'Segoe UI Variable Text', 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif`;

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

export function drawTypeMask(canvas: HTMLCanvasElement, wCss: number, hCss: number, scale: number, layout: TypeLayout) {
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

  // --- Giant numerals (red). Tabular layout: each digit centered in a fixed cell.
  ctx.fillStyle = 'rgb(255,0,0)';
  const lines = portrait ? [layout.clock.slice(0, 2), layout.clock.slice(3, 5)] : [layout.clock];
  const probe = 100;
  ctx.font = `760 ${probe}px ${FONT_STACK}`;
  const digitW = Math.max(...'0123456789'.split('').map((c) => ctx.measureText(c).width));
  const colonW = ctx.measureText(':').width;
  const cellsWide = portrait ? 2 : 4;
  const unit = digitW * cellsWide + (portrait ? 0 : colonW * 0.9);
  const targetW = wCss - margin * 2;
  let size = (probe * targetW) / unit;
  const lineH = size * 0.84;
  const maxBlockH = hCss * (portrait ? 0.62 : 0.6);
  const blockH = lineH * (lines.length - 1) + size * 0.73;
  if (blockH > maxBlockH) size *= maxBlockH / blockH;
  ctx.font = `760 ${size}px ${FONT_STACK}`;
  setSpacing(ctx, '0px');
  const cw = (digitW * size) / probe;
  const colw = (colonW * size) / probe * 0.9;
  const capH = size * 0.73;
  const totalH = capH + (lines.length - 1) * size * 0.84;
  let baseY = hCss * (portrait ? 0.5 : 0.52) - totalH / 2 + capH;
  for (const line of lines) {
    const widths = line.split('').map((ch) => (ch === ':' ? colw : cw));
    const total = widths.reduce((a, b) => a + b, 0);
    let x = (wCss - total) / 2;
    line.split('').forEach((ch, i) => {
      const gw = ctx.measureText(ch).width;
      ctx.fillText(ch, x + (widths[i] - gw) / 2, baseY - (ch === ':' ? size * 0.04 : 0));
      x += widths[i];
    });
    baseY += size * 0.84;
  }

  // --- Graduations along the left edge (blue): minor ticks every 8 px, labels every 40 px.
  ctx.fillStyle = 'rgb(0,0,255)';
  const gx = margin * 0.6;
  const top = margin * 2.2;
  const bottom = hCss - margin * 2.2;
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
  const ry = Math.round(hCss * (portrait ? 0.78 : 0.8));
  ctx.fillRect(gx + 30, ry, wCss - gx - 30 - margin, Math.max(px, 1));

  // --- Small text (green).
  ctx.fillStyle = 'rgb(0,255,0)';
  const small = Math.max(12, Math.min(15, wCss / 90));
  ctx.font = `600 ${small}px ${TEXT_STACK}`;
  setSpacing(ctx, '0px');
  const tx = gx + 64;
  ctx.fillText('Read at the bottom of the meniscus', tx, ry - 10);
  ctx.font = `500 ${small}px ${TEXT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText(layout.date, wCss - margin, margin + small);
  ctx.fillText('Water at 20 °C: 72.8 mN/m', wCss - margin, ry - 10);
  ctx.textAlign = 'left';

  const bodySize = Math.max(13, Math.min(16, wCss / 80));
  const lead = bodySize * 1.42;
  let by = hCss - margin - lead * (BODY.length - 1) - 4;
  BODY.forEach((line, i) => {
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
