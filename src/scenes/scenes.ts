// Background scenes. Each renders linear color into the background texture.

import { hex, mixRGB, type RGB } from '../color';
import type { GL, Program } from '../gl/core';
import typeFrag from '../shaders/bg-type.frag?raw';
import gridFrag from '../shaders/bg-grid.frag?raw';
import ringsFrag from '../shaders/bg-rings.frag?raw';
import auroraFrag from '../shaders/bg-aurora.frag?raw';
import bokehFrag from '../shaders/bg-bokeh.frag?raw';
import photoFrag from '../shaders/bg-photo.frag?raw';
import { drawGridMask, gridLayout } from './grid-mask';
import { clockString, dateString, drawTypeMask, FONT_STACK, TEXT_STACK } from './type-mask';
import type { IconName } from '../ui/icons';
import { insetKey, type Insets } from '../ui/safe-area';

export interface SceneContext {
  gl: GL;
  prog: Program;
  wCss: number;
  hCss: number;
  pxPerCss: number;
  /** Safe-area insets in CSS px (notch, rounded corners, home indicator). */
  inset: Insets;
  theme: number;
  time: number;
  /** Fixed clock for deterministic captures. */
  clock?: string;
}

export interface SceneDef {
  id: string;
  label: string;
  icon: IconName;
  frag: string;
  /** Re-render while time runs (animated) or only when invalidated. */
  animated: boolean;
  /** Re-render rate of an animated scene, in Hz. */
  rate: number;
  /** Bind scene-specific uniforms and textures. */
  bind(ctx: SceneContext): void;
  /** True when the scene needs a re-render for reasons of its own (e.g. the clock ticked). */
  stale?(ctx: SceneContext): boolean;
  /** Drop GPU resources (context loss). */
  dispose?(gl: GL): void;
}

function setColor(prog: Program, name: string, c: RGB) {
  prog.f3(name, c[0], c[1], c[2]);
}

function themed(prog: Program, name: string, light: string, dark: string, t: number) {
  setColor(prog, name, mixRGB(hex(light), hex(dark), t));
}

/** A lazily (re)built RGBA8 texture from a Canvas2D mask. */
class MaskTexture {
  readonly canvas = document.createElement('canvas');
  tex: WebGLTexture | null = null;
  key = '';

  upload(gl: GL) {
    if (!this.tex) this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  dispose(gl: GL) {
    if (this.tex) gl.deleteTexture(this.tex);
    this.tex = null;
    this.key = '';
  }
}

// ------------------------------------------------------------------ Type

function typeScene(): SceneDef {
  const mask = new MaskTexture();
  const layoutKey = (ctx: SceneContext) => {
    const now = new Date();
    const clock = ctx.clock ?? clockString(now);
    return { clock, date: dateString(now), key: `${ctx.wCss}x${ctx.hCss}@${ctx.pxPerCss}:${clock}:${insetKey(ctx.inset)}` };
  };
  return {
    id: 'type',
    label: 'Type',
    icon: 'type',
    frag: typeFrag,
    animated: false,
    rate: 0,
    stale(ctx) {
      return layoutKey(ctx).key !== mask.key;
    },
    bind(ctx) {
      const { gl, prog } = ctx;
      const l = layoutKey(ctx);
      if (l.key !== mask.key || !mask.tex) {
        mask.key = l.key;
        drawTypeMask(mask.canvas, ctx.wCss, ctx.hCss, ctx.pxPerCss, { clock: l.clock, date: l.date }, ctx.inset);
        mask.upload(gl);
      }
      const t = ctx.theme;
      const paperL = hex('#f2f4f3');
      const inkL = hex('#1f3df0');
      const paperD = hex('#000000');
      const inkD = hex('#4a66ff');
      setColor(prog, 'uPaper', mixRGB(paperL, paperD, t));
      setColor(prog, 'uInk', mixRGB(inkL, inkD, t));
      setColor(prog, 'uText', mixRGB(mixRGB(paperL, [0, 0, 0], 0.9), mixRGB(paperD, [1, 1, 1], 0.78), t));
      setColor(prog, 'uRule', mixRGB(mixRGB(paperL, inkL, 0.72), mixRGB(paperD, inkD, 0.85), t));
      prog.tex('uMask', 1, mask.tex);
    },
    dispose: (gl) => mask.dispose(gl),
  };
}

// ------------------------------------------------------------------ Grid

function gridScene(): SceneDef {
  const mask = new MaskTexture();
  return {
    id: 'grid',
    label: 'Grid',
    icon: 'grid3x3',
    frag: gridFrag,
    animated: false,
    rate: 0,
    bind(ctx) {
      const { gl, prog } = ctx;
      const L = gridLayout(ctx.wCss, ctx.hCss, ctx.inset);
      const key = `${ctx.wCss}x${ctx.hCss}@${ctx.pxPerCss}:${insetKey(ctx.inset)}`;
      if (key !== mask.key || !mask.tex) {
        mask.key = key;
        drawGridMask(mask.canvas, ctx.wCss, ctx.hCss, ctx.pxPerCss, L);
        mask.upload(gl);
      }
      const t = ctx.theme;
      themed(prog, 'uPaper', '#eeede8', '#0b0b0c', t);
      themed(prog, 'uInk', '#121315', '#ecebe6', t);
      themed(prog, 'uRed', '#ee3a22', '#ff4a2c', t);
      prog.f4('uFrame', L.frame[0], L.frame[1], L.frame[2], L.frame[3]);
      prog.f4('uGrid', L.colW, L.gutter, L.base, 0);
      prog.f4('uCols', L.cols, L.ruleY, L.ruleH, 0);
      prog.f4('uDisc', L.disc[0], L.disc[1], L.disc[2], 0);
      prog.f3('uAlpha', 0.075 - 0.04 * t, 0.15 - 0.06 * t, 0.32 - 0.12 * t);
      prog.tex('uMask', 1, mask.tex);
    },
    dispose: (gl) => mask.dispose(gl),
  };
}

// ------------------------------------------------------------------ Rings

function ringsScene(): SceneDef {
  return {
    id: 'rings',
    label: 'Rings',
    icon: 'target',
    frag: ringsFrag,
    animated: true,
    rate: 60,
    bind(ctx) {
      const { prog, wCss: w, hCss: h } = ctx;
      const t = ctx.theme;
      themed(prog, 'uPaper', '#f1f0ec', '#030304', t);
      themed(prog, 'uInk', '#111214', '#8d93a3', t);
      themed(prog, 'uAccent', '#1f3df0', '#4a66ff', t);
      const portrait = h > w * 1.15;
      const cx = portrait ? w * 0.5 : w * 0.62;
      const cy = portrait ? h * 0.42 : h * 0.48;
      prog.f4('uRings', cx, cy, 15, 5);
      const m = Math.min(w, h);
      prog.f4('uBulge', m * 0.34, 1, m * 0.42, m * 0.26);
    },
  };
}

// ------------------------------------------------------------------ Aurora

function auroraScene(): SceneDef {
  return {
    id: 'aurora',
    label: 'Aurora',
    icon: 'sparkles',
    frag: auroraFrag,
    animated: true,
    rate: 30,
    bind(ctx) {
      const { prog } = ctx;
      const t = ctx.theme;
      const dark = t > 0.5;
      // Two complete looks, cross-faded with the theme: a riso print and a luminous night.
      const L = {
        sky0: hex('#f4f1ea'), sky1: hex('#efe9de'), ridge: hex('#172066'), ridge2: hex('#3a4aa8'),
        a: hex('#00b386'), b: hex('#4b2fe0'), c: hex('#ec2a86'),
      };
      const D = {
        sky0: hex('#010208'), sky1: hex('#081428'), ridge: hex('#000002'), ridge2: hex('#050a18'),
        a: hex('#2dffb4'), b: hex('#8a6aff'), c: hex('#ff4fb4'),
      };
      setColor(prog, 'uRidge2', mixRGB(L.ridge2, D.ridge2, t));
      setColor(prog, 'uSky0', mixRGB(L.sky0, D.sky0, t));
      setColor(prog, 'uSky1', mixRGB(L.sky1, D.sky1, t));
      setColor(prog, 'uRidge', mixRGB(L.ridge, D.ridge, t));
      setColor(prog, 'uInkA', mixRGB(L.a, D.a, t));
      setColor(prog, 'uInkB', mixRGB(L.b, D.b, t));
      setColor(prog, 'uInkC', mixRGB(L.c, D.c, t));
      prog.f4('uScreen', 7, 0.26, dark ? 1.08 : 1.2, dark ? 0.3 : 0.22);
      prog.f4('uMode', dark ? 0 : 1, 0.8, 0.86, dark ? 1 : 1.5);
    },
  };
}

// ------------------------------------------------------------------ Bokeh

function bokehScene(): SceneDef {
  const pal = new Float32Array(18);
  const fill = (cols: string[], t: number, light: string[]) => {
    cols.forEach((c, i) => pal.set(mixRGB(hex(light[i]), hex(c), t), i * 3));
  };
  return {
    id: 'bokeh',
    label: 'Bokeh',
    icon: 'aperture',
    frag: bokehFrag,
    animated: true,
    rate: 30,
    bind(ctx) {
      const { prog } = ctx;
      const t = ctx.theme;
      themed(prog, 'uSky0', '#e4ebf0', '#010309', t);
      themed(prog, 'uSky1', '#efe8df', '#0a1020', t);
      themed(prog, 'uSky2', '#f3ece2', '#030409', t);
      // Night: sodium and warm white dominate, a few cool, red and green lights.
      // Day: the same layout as soft pastel glass discs.
      fill(
        ['#ffad52', '#ffe6c2', '#ffc864', '#86bfff', '#ff5a5f', '#5ad8b6'],
        t,
        ['#ffb85c', '#ffd9a0', '#ff8f7a', '#7db8ff', '#a691ff', '#6fd6ac'],
      );
      prog.v3('uPal', pal);
      prog.f4('uBand', 0.6, 0.22, t > 0.5 ? 1.0 : 0.9, t > 0.5 ? 0 : 1);
    },
  };
}

// ------------------------------------------------------------------ Photo

export interface PhotoScene extends SceneDef {
  /** Show a still image (cover-fitted). */
  setImage(src: TexImageSource, w: number, h: number): void;
  /** Show a live video (camera). Pass null to stop. */
  setVideo(video: HTMLVideoElement | null, mirror: boolean): void;
  hasContent(): boolean;
}

function drawPhotoMask(canvas: HTMLCanvasElement, w: number, h: number, scale: number) {
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.textAlign = 'center';
  const size = Math.min(w * 0.16, h * 0.16, 132);
  ctx.fillStyle = 'rgb(255,0,0)';
  ctx.font = `760 ${size}px ${FONT_STACK}`;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${-0.04 * size}px`;
  ctx.fillText('Your photo', w / 2, h * 0.44);
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  ctx.fillStyle = 'rgb(0,255,0)';
  const body = Math.max(14, Math.min(17, w / 60));
  ctx.font = `450 ${body}px ${TEXT_STACK}`;
  ctx.fillText('Drop an image anywhere, or choose one in the Background menu.', w / 2, h * 0.44 + body * 2.6);
  ctx.fillText('The camera works too. Nothing leaves this device.', w / 2, h * 0.44 + body * 4.1);
  ctx.globalCompositeOperation = 'source-over';
}

function photoScene(): PhotoScene {
  const mask = new MaskTexture();
  let tex: WebGLTexture | null = null;
  let size = [1, 1];
  let pending: { src: TexImageSource; w: number; h: number } | null = null;
  let lastImage: { src: TexImageSource; w: number; h: number } | null = null;
  let video: HTMLVideoElement | null = null;
  let mirror = false;
  let has = false;
  const scene: PhotoScene = {
    id: 'photo',
    label: 'Photo',
    icon: 'image',
    frag: photoFrag,
    animated: false,
    rate: 30,
    setImage(src, w, h) {
      pending = { src, w, h };
      lastImage = pending;
      video = null;
      scene.animated = false;
    },
    setVideo(v, m) {
      video = v;
      mirror = m;
      scene.animated = !!v;
      if (!v && lastImage) pending = lastImage;
      else if (!v) has = false;
    },
    hasContent: () => has || !!pending || !!video,
    bind(ctx) {
      const { gl, prog } = ctx;
      const key = `${ctx.wCss}x${ctx.hCss}@${ctx.pxPerCss}`;
      if (key !== mask.key || !mask.tex) {
        mask.key = key;
        drawPhotoMask(mask.canvas, ctx.wCss, ctx.hCss, ctx.pxPerCss);
        mask.upload(gl);
      }
      const upload = (src: TexImageSource, w: number, h: number, mips: boolean) => {
        if (!tex) tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        // Uploaded top row first, never flipped: WebGL ignores UNPACK_FLIP_Y_WEBGL for an ImageBitmap,
        // so a flip here turned bitmaps and canvases opposite ways. The shader flips every source.
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
        if (mips) gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        size = [w, h];
        has = true;
      };
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        upload(video, video.videoWidth, video.videoHeight, false);
      } else if (pending) {
        upload(pending.src, pending.w, pending.h, true);
        pending = null;
      }
      const va = ctx.wCss / ctx.hCss;
      const ia = size[0] / size[1];
      const sx = ia > va ? va / ia : 1;
      const sy = ia > va ? 1 : ia / va;
      prog.f4('uFit', sx, sy, 0, 0);
      prog.f4('uState', has && tex ? 1 : 0, video && mirror ? 1 : 0, 1 - 0.12 * ctx.theme, 0);
      themed(prog, 'uPaper', '#eef0f2', '#07080a', ctx.theme);
      themed(prog, 'uPaper2', '#e3e6ea', '#101216', ctx.theme);
      themed(prog, 'uInk', '#1f3df0', '#8ea0ff', ctx.theme);
      prog.tex('uImage', 2, tex);
      prog.tex('uMask', 1, mask.tex);
    },
    dispose(gl) {
      mask.dispose(gl);
      if (tex) gl.deleteTexture(tex);
      tex = null;
      has = false;
      if (!video && lastImage) pending = lastImage;
    },
  };
  return scene;
}

export function createScenes(): SceneDef[] {
  return [typeScene(), gridScene(), ringsScene(), auroraScene(), bokehScene(), photoScene()];
}
