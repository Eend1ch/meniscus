// Placeholder until M4: plain message. Replaced by draggable CSS glass circles.
export function startFallback(canvas: HTMLCanvasElement, reason: string) {
  canvas.style.display = 'none';
  const ui = document.getElementById('ui')!;
  const p = document.createElement('p');
  p.textContent = `${reason} meniscus needs WebGL2.`;
  p.style.cssText = 'position:fixed;left:24px;bottom:24px;margin:0;font:15px/1.4 var(--font-ui);pointer-events:auto';
  ui.append(p);
}
