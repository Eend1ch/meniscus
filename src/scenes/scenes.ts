// Background scenes. Each renders linear color into the background texture.

import { hex, mixRGB, type RGB } from '../color';
import type { GL, Program } from '../gl/core';
import typeFrag from '../shaders/bg-type.frag?raw';
import { clockString, dateString, drawTypeMask } from './type-mask';

export interface SceneContext {
  gl: GL;
  prog: Program;
  wCss: number;
  hCss: number;
  pxPerCss: number;
  theme: number;
  time: number;
  /** Fixed clock for deterministic captures. */
  clock?: string;
}

export interface SceneDef {
  id: string;
  label: string;
  frag: string;
  /** Re-render every frame (animated) or only when invalidated. */
  animated: boolean;
  /** Bind scene-specific uniforms and textures; return true if the content changed since last call. */
  bind(ctx: SceneContext): void;
  /** Returns true when the scene needs a re-render for reasons of its own (e.g. the clock ticked). */
  stale?(ctx: SceneContext): boolean;
  dispose?(gl: GL): void;
}

function setColor(prog: Program, name: string, c: RGB) {
  prog.f3(name, c[0], c[1], c[2]);
}

function typeScene(): SceneDef {
  const canvas = document.createElement('canvas');
  let tex: WebGLTexture | null = null;
  let key = '';
  const paperL = hex('#f2f4f3');
  const inkL = hex('#1f3df0');
  const paperD = hex('#000000');
  const inkD = hex('#4a66ff');
  const layoutKey = (ctx: SceneContext) => {
    const now = new Date();
    const clock = ctx.clock ?? clockString(now);
    return { clock, date: dateString(now), key: `${ctx.wCss}x${ctx.hCss}@${ctx.pxPerCss}:${clock}` };
  };
  return {
    id: 'type',
    label: 'Type',
    frag: typeFrag,
    animated: false,
    stale(ctx) {
      return layoutKey(ctx).key !== key;
    },
    bind(ctx) {
      const { gl, prog } = ctx;
      const l = layoutKey(ctx);
      if (l.key !== key || !tex) {
        key = l.key;
        drawTypeMask(canvas, ctx.wCss, ctx.hCss, ctx.pxPerCss, { clock: l.clock, date: l.date });
        if (!tex) tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      const t = ctx.theme;
      const paper = mixRGB(paperL, paperD, t);
      const ink = mixRGB(inkL, inkD, t);
      const text = mixRGB(mixRGB(paperL, [0, 0, 0], 0.9), mixRGB(paperD, [1, 1, 1], 0.78), t);
      const rule = mixRGB(mixRGB(paperL, inkL, 0.72), mixRGB(paperD, inkD, 0.85), t);
      setColor(prog, 'uPaper', paper);
      setColor(prog, 'uInk', ink);
      setColor(prog, 'uText', text);
      setColor(prog, 'uRule', rule);
      prog.tex('uMask', 1, tex);
    },
    dispose(gl) {
      if (tex) gl.deleteTexture(tex);
      tex = null;
      key = '';
    },
  };
}

export function createScenes(): SceneDef[] {
  return [typeScene()];
}
