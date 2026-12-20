// Render pipeline: background (+ blur pyramid in its mip chain) -> SDF field -> glass composite.

import {
  createFBO, createTexture, drawFullscreen, FULLSCREEN_VS, levelsFor, preprocess, Program, texSpecs,
  type Caps, type GL,
} from '../gl/core';
import type { Params } from '../params';
import type { SceneDef } from '../scenes/scenes';
import commonGlsl from '../shaders/common.glsl?raw';
import sceneGlsl from '../shaders/scene.glsl?raw';
import bgCommonGlsl from '../shaders/bg-common.glsl?raw';
import fieldFrag from '../shaders/field.frag?raw';
import glassFrag from '../shaders/glass.frag?raw';
import downFrag from '../shaders/down.frag?raw';
import { computeTaps, MAX_TAPS, packDropMaterial, packUiMaterial, type Taps } from './optics';

export const MAX_DROPS = 40;
export const MAX_NECKS = 32;
export const MAX_BOXES = 4;
/** vec4 slots in the Scene uniform block. */
export const SCENE_VEC4 = 1 + MAX_DROPS * 3 + MAX_NECKS * 4 + MAX_BOXES * 2;
export const SCENE_OFFSETS = {
  info: 0,
  drop: 1,
  mode: 1 + MAX_DROPS,
  attr: 1 + MAX_DROPS * 2,
  neckA: 1 + MAX_DROPS * 3,
  neckB: 1 + MAX_DROPS * 3 + MAX_NECKS,
  neckC: 1 + MAX_DROPS * 3 + MAX_NECKS * 2,
  neckD: 1 + MAX_DROPS * 3 + MAX_NECKS * 3,
  boxA: 1 + MAX_DROPS * 3 + MAX_NECKS * 4,
  boxB: 1 + MAX_DROPS * 3 + MAX_NECKS * 4 + MAX_BOXES,
};

const CHUNKS = { common: commonGlsl, scene: sceneGlsl, 'bg-common': bgCommonGlsl };
const DEFINES = { MAX_DROPS, MAX_NECKS, MAX_BOXES, MAX_TAPS };

export interface FrameInput {
  time: number;
  theme: number;
  params: Params;
  scene: SceneDef;
  sceneData: Float32Array;
  glows: Float32Array;
  glowCount: number;
  light: [number, number, number];
  clock?: string;
}

export class Renderer {
  readonly gl: GL;
  readonly caps: Caps;
  private vao: WebGLVertexArrayObject;
  private field: Program;
  private glass: Program;
  private down: Program;
  private scenePrograms = new Map<string, Program>();
  private ubo: WebGLBuffer;
  private bgTex: WebGLTexture | null = null;
  private bgLevels = 1;
  private bgFbos: WebGLFramebuffer[] = [];
  private bgSizes: [number, number][] = [];
  private fieldTex: WebGLTexture[] = [];
  private fieldFbo: WebGLFramebuffer | null = null;
  private fieldW = 1;
  private fieldH = 1;
  private taps: Taps = computeTaps(8);
  private matA = new Float32Array(32);
  private matB = new Float32Array(32);
  private lastScene: SceneDef | null = null;
  private lastTheme = -1;
  private bgDirty = true;
  wCss = 1;
  hCss = 1;
  pxPerCss = 1;
  canvasW = 1;
  canvasH = 1;

  constructor(gl: GL, caps: Caps) {
    this.gl = gl;
    this.caps = caps;
    this.vao = gl.createVertexArray()!;
    this.field = new Program(gl, FULLSCREEN_VS, preprocess(fieldFrag, CHUNKS, DEFINES), 'field');
    this.glass = new Program(gl, FULLSCREEN_VS, preprocess(glassFrag, CHUNKS, DEFINES), 'glass');
    this.down = new Program(gl, FULLSCREEN_VS, preprocess(downFrag, CHUNKS, DEFINES), 'down');
    this.field.block('Scene', 0);
    this.ubo = gl.createBuffer()!;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, SCENE_VEC4 * 16, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo);
    if (caps.p3) (gl as GL & { drawingBufferColorSpace: string }).drawingBufferColorSpace = 'display-p3';
  }

  private sceneProgram(s: SceneDef): Program {
    let p = this.scenePrograms.get(s.id);
    if (!p) {
      p = new Program(this.gl, FULLSCREEN_VS, preprocess(s.frag, CHUNKS, DEFINES), 'scene:' + s.id);
      this.scenePrograms.set(s.id, p);
    }
    return p;
  }

  /** Compile everything up front so the first interaction never stalls. */
  warm(scenes: SceneDef[]) {
    for (const s of scenes) this.sceneProgram(s);
  }

  invalidateBackground() {
    this.bgDirty = true;
  }

  resize(wCss: number, hCss: number, pxPerCss: number, fieldScale: number) {
    const gl = this.gl;
    const W = Math.max(1, Math.round(wCss * pxPerCss));
    const H = Math.max(1, Math.round(hCss * pxPerCss));
    const fw = Math.max(1, Math.round(W * fieldScale));
    const fh = Math.max(1, Math.round(H * fieldScale));
    const same = W === this.canvasW && H === this.canvasH && fw === this.fieldW && fh === this.fieldH && this.bgTex;
    this.wCss = wCss;
    this.hCss = hCss;
    this.pxPerCss = pxPerCss;
    if (same) return;
    const canvas = gl.canvas as HTMLCanvasElement;
    canvas.width = W;
    canvas.height = H;
    this.canvasW = W;
    this.canvasH = H;
    const specs = texSpecs(gl, this.caps.halfFloatTargets);

    if (this.bgTex) gl.deleteTexture(this.bgTex);
    this.bgFbos.forEach((f) => gl.deleteFramebuffer(f));
    this.bgLevels = levelsFor(W, H, 6, 9);
    this.bgTex = createTexture(gl, W, H, specs.hdr, this.bgLevels, gl.LINEAR, gl.MIRRORED_REPEAT);
    this.bgFbos = [];
    this.bgSizes = [];
    for (let l = 0; l < this.bgLevels; l++) {
      this.bgFbos.push(createFBO(gl, [this.bgTex], l));
      this.bgSizes.push([Math.max(1, W >> l), Math.max(1, H >> l)]);
    }

    this.fieldTex.forEach((t) => gl.deleteTexture(t));
    if (this.fieldFbo) gl.deleteFramebuffer(this.fieldFbo);
    this.fieldW = fw;
    this.fieldH = fh;
    this.fieldTex = [createTexture(gl, fw, fh, specs.field), createTexture(gl, fw, fh, specs.field)];
    this.fieldFbo = createFBO(gl, this.fieldTex);
    this.bgDirty = true;
  }

  private renderBackground(f: FrameInput) {
    const gl = this.gl;
    const s = f.scene;
    const prog = this.sceneProgram(s).use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bgFbos[0]);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    prog.f2('uViewCss', this.wCss, this.hCss);
    prog.f2('uRes', this.canvasW, this.canvasH);
    prog.f1('uTime', f.time);
    prog.f1('uTheme', f.theme);
    prog.f1('uSeed', 17.0);
    prog.f1('uGrain', f.params.grain);
    s.bind({ gl, prog, wCss: this.wCss, hCss: this.hCss, pxPerCss: this.pxPerCss, theme: f.theme, time: f.time, clock: f.clock });
    drawFullscreen(gl, this.vao);

    // Blur pyramid: each level is a filtered half of the previous one.
    const down = this.down.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    down.i1('uSrc', 0);
    for (let l = 1; l < this.bgLevels; l++) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, l - 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, l - 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bgFbos[l]);
      const [w, h] = this.bgSizes[l];
      gl.viewport(0, 0, w, h);
      down.f1('uSrcLevel', l - 1);
      down.f2('uDstRes', w, h);
      drawFullscreen(gl, this.vao);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, this.bgLevels - 1);
  }

  render(f: FrameInput) {
    const gl = this.gl;
    const p = f.params;
    const sceneChanged = f.scene !== this.lastScene;
    const themeChanged = Math.abs(f.theme - this.lastTheme) > 1e-4;
    const ctx = { gl, prog: this.sceneProgram(f.scene), wCss: this.wCss, hCss: this.hCss, pxPerCss: this.pxPerCss, theme: f.theme, time: f.time, clock: f.clock };
    if (this.bgDirty || sceneChanged || themeChanged || f.scene.animated || f.scene.stale?.(ctx)) {
      this.renderBackground(f);
      this.bgDirty = false;
      this.lastScene = f.scene;
      this.lastTheme = f.theme;
    }

    // Field pass.
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, f.sceneData);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo);
    const fp = this.field.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldFbo);
    gl.viewport(0, 0, this.fieldW, this.fieldH);
    fp.f2('uViewCss', this.wCss, this.hCss);
    fp.f2('uRes', this.fieldW, this.fieldH);
    drawFullscreen(gl, this.vao);

    // Glass pass.
    if (this.taps.count !== Math.round(p.taps)) this.taps = computeTaps(p.taps);
    packDropMaterial(p, this.matA);
    packUiMaterial(p, this.matB);
    const g = this.glass.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    g.tex('uBg', 0, this.bgTex);
    g.tex('uField0', 1, this.fieldTex[0]);
    g.tex('uField1', 2, this.fieldTex[1]);
    g.f2('uViewCss', this.wCss, this.hCss);
    g.f2('uRes', this.canvasW, this.canvasH);
    g.f1('uPxPerCss', this.pxPerCss);
    g.f1('uBgMaxLod', this.bgLevels - 1);
    g.v4('uMatA', this.matA);
    g.v4('uMatB', this.matB);
    g.i1('uTaps', this.taps.count);
    g.v4('uTapW', this.taps.weights);
    g.f2('uIorSpan', this.taps.span[0], this.taps.span[1]);
    const L = f.light;
    g.f3('uLight', L[0], L[1], L[2]);
    const lc = f.theme;
    g.f3('uLightColor', 1.0 - 0.05 * lc, 0.99 - 0.02 * lc, 0.97 + 0.03 * lc);
    const lxy = Math.hypot(L[0], L[1]) || 1;
    const hRef = p.thickness * p.capillary * 0.75 + p.floatHeight;
    const dist = (p.shadowDist * hRef) / Math.max(0.25, Math.tan(Math.asin(Math.min(0.999, L[2]))));
    g.f4('uShadowA', p.shadow, p.shadowSoft, p.caustics, p.contact);
    g.f4('uShadowB', 5 + p.floatHeight * 0.25, (L[0] / lxy) * dist, (L[1] / lxy) * dist, 0);
    g.f4('uEnv', p.envIntensity, f.theme, f.time, 0);
    const tint = [0.94 - 0.88 * f.theme, 0.945 - 0.883 * f.theme, 0.955 - 0.88 * f.theme];
    g.f3('uTintColor', tint[0], tint[1], tint[2]);
    g.v4('uGlow', f.glows);
    g.i1('uGlowCount', f.glowCount);
    g.f1('uExposure', p.exposure);
    g.i1('uP3', this.caps.p3 ? 1 : 0);
    g.i1('uView', Math.round(p.view));
    drawFullscreen(gl, this.vao);
  }

  dispose() {
    const gl = this.gl;
    this.field.dispose();
    this.glass.dispose();
    this.down.dispose();
    this.scenePrograms.forEach((p) => p.dispose());
    if (this.bgTex) gl.deleteTexture(this.bgTex);
    this.fieldTex.forEach((t) => gl.deleteTexture(t));
  }
}
