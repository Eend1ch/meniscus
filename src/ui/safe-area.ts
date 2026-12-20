// The CSS safe-area insets (notch, rounded corners, home indicator, status bar of a home-screen app).
// Canvas drawing cannot use env(), so a hidden probe element carries them as padding. All zero on
// desktop browsers and wherever env() is unsupported.

export interface Insets {
  t: number;
  r: number;
  b: number;
  l: number;
}

export const NO_INSET: Insets = Object.freeze({ t: 0, r: 0, b: 0, l: 0 });

let probe: HTMLElement | null = null;

export function safeInsets(): Insets {
  if (!probe) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    document.body.append(probe);
  }
  const s = getComputedStyle(probe);
  const px = (v: string) => Math.max(0, Math.round(parseFloat(v) || 0));
  return { t: px(s.paddingTop), r: px(s.paddingRight), b: px(s.paddingBottom), l: px(s.paddingLeft) };
}

export function insetKey(i: Insets): string {
  return `${i.t},${i.r},${i.b},${i.l}`;
}
