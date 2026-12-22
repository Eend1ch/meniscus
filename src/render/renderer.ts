// Render pipeline: background (+ blur pyramid in its mip chain) -> field (toolbar, then one quad per
// drop) -> shadow field, same shapes -> glass composite.

import {
  createDepth, createFBO, createTexture, drawFullscreen, FULLSCREEN_VS, QUAD_VS, levelsFor, preprocess, Program, texSpecs,
  type Caps, type GL,
} from '../gl/core';
import type { Params } from '../params';
import { MAX_SEGS, type DrawItem } from '../sim/world';
import type { SceneDef } from '../scenes/scenes';
import { NO_INSET, type Insets } from '../ui/safe-area';
import commonGlsl from '../shaders/common.glsl?raw';
import sceneGlsl from '../shaders/scene.glsl?raw';
import materialGlsl from '../shaders/material.glsl?raw';
import bgCommonGlsl from '../shaders/bg-common.glsl?raw';
import outlineGlsl from '../shaders/outline.glsl?raw';
import dropFrag from '../shaders/drop.frag?raw';
import dropShadowFrag from '../shaders/drop-shadow.frag?raw';
import fieldFrag from '../shaders/field.frag?raw';
import glassFrag from '../shaders/glass.frag?raw';
import downFrag from '../shaders/down.frag?raw';
import shadowFrag from '../shaders/shadow.frag?raw';
import copyFrag from '../shaders/copy.frag?raw';
import { computeTaps, MAX_TAPS, packDropMaterial, packUiMaterial, type Taps } from './optics';

import { GROUP_ROWS, MAX_BOXES, SCENE_VEC4, SEG_ROWS, SEG_W } from './layout';

export { SCENE_VEC4 };

const CHUNKS = { common: commonGlsl, scene: sceneGlsl, material: materialGlsl, outline: outlineGlsl, 'bg-common': bgCommonGlsl };
const DEFINES = { MAX_BOXES, MAX_TAPS, SEG_W, SEG_ROWS, FAR: '4.0' };
/** How far outside a drop its field is drawn, CSS px: past the reach of the contact shadow. */
const FIELD_MARGIN = 40;

export interface FrameInput {
  time: number;
  /** Clock of animated backgrounds (held still under reduced motion). */
  bgTime: number;
  theme: number;
  params: Params;
  scene: SceneDef;
  /** Toolbar glass, laid out as the Scene uniform block. */
  sceneData: Float32Array;
  /** Outline segments of all drops, and which belong to which. */
  segs: Float32Array;
  drops: DrawItem[];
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
  private shadow: Program;
  private drop: Program;
  private dropShadow: Program;
  private segTex: WebGLTexture;
  private copy: Program;
  private scenePrograms = new Map<string, Program>();
  private ubo: WebGLBuffer;
  private bgTex: WebGLTexture | null = null;
  private bgLevels = 1;
  private bgFbos: WebGLFramebuffer[] = [];
  private bgSizes: [number, number][] = [];
  private fieldTex: WebGLTexture[] = [];
  private fieldFbo: WebGLFramebuffer | null = null;
  private fieldDepth: WebGLRenderbuffer | null = null;
  private shadowDepth: WebGLRenderbuffer | null = null;
  private fieldW = 1;
  private fieldH = 1;
  private shadowTex: WebGLTexture | null = null;
  private shadowFbo: WebGLFramebuffer | null = null;
  private shadowW = 1;
  private shadowH = 1;
  private taps: Taps = computeTaps(8);
  private matA = new Float32Array(32);
  private matB = new Float32Array(32);
  private lastScene: SceneDef | null = null;
  private lastTheme = -1;
  private bgDirty = true;
  private bgFrame = -1;
  private fadeTex: WebGLTexture | null = null;
  private fadeFbo: WebGLFramebuffer | null = null;
  /** Cross-fade progress 0..1; advanced by capped frame time so a slow first frame cannot eat it. */
  private fadeT = 1;
  private lastRenderMs = 0;
  /** Background cross-fade length in ms. */
  fadeMs = 450;
  wCss = 1;
  hCss = 1;
  pxPerCss = 1;
  /** Safe-area insets in CSS px; the poster backgrounds keep their text inside them. */
  inset: Insets = NO_INSET;
  canvasW = 1;
  canvasH = 1;

  constructor(gl: GL, caps: Caps) {
    this.gl = gl;
    this.caps = caps;
    this.vao = gl.createVertexArray()!;
    this.field = new Program(gl, FULLSCREEN_VS, preprocess(fieldFrag, CHUNKS, DEFINES), 'field');
    this.glass = new Program(gl, FULLSCREEN_VS, preprocess(glassFrag, CHUNKS, DEFINES), 'glass');
    this.down = new Program(gl, FULLSCREEN_VS, preprocess(downFrag, CHUNKS, DEFINES), 'down');
    this.shadow = new Program(gl, FULLSCREEN_VS, preprocess(shadowFrag, CHUNKS, DEFINES), 'shadow');
    this.copy = new Program(gl, FULLSCREEN_VS, preprocess(copyFrag, CHUNKS, DEFINES), 'copy');
    this.drop = new Program(gl, QUAD_VS, preprocess(dropFrag, CHUNKS, DEFINES), 'drop');
    this.dropShadow = new Program(gl, QUAD_VS, preprocess(dropShadowFrag, CHUNKS, DEFINES), 'drop-shadow');
    this.segTex = createTexture(gl, SEG_W, SEG_ROWS + GROUP_ROWS, texSpecs(gl).segs, 1, gl.NEAREST);
    this.field.block('Scene', 0);
    this.shadow.block('Scene', 0);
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

  resize(wCss: number, hCss: number, pxPerCss: number, fieldScale: number, shadowRes = 0.5, inset: Insets = NO_INSET) {
    const gl = this.gl;
    const i0 = this.inset;
    if (inset.t !== i0.t || inset.r !== i0.r || inset.b !== i0.b || inset.l !== i0.l) this.bgDirty = true;
    this.inset = inset;
    const W = Math.max(1, Math.round(wCss * pxPerCss));
    const H = Math.max(1, Math.round(hCss * pxPerCss));
    const fw = Math.max(1, Math.round(W * fieldScale));
    const fh = Math.max(1, Math.round(H * fieldScale));
    const sw = Math.max(1, Math.round(wCss * shadowRes));
    const sh = Math.max(1, Math.round(hCss * shadowRes));
    const same = W === this.canvasW && H === this.canvasH && fw === this.fieldW && fh === this.fieldH &&
      sw === this.shadowW && sh === this.shadowH && this.bgTex;
    this.wCss = wCss;
    this.hCss = hCss;
    this.pxPerCss = pxPerCss;
    if (same) return;
    const canvas = gl.canvas as HTMLCanvasElement;
    canvas.width = W;
    canvas.height = H;
    this.canvasW = W;
    this.canvasH = H;
    const specs = texSpecs(gl);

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
    this.fieldTex = [0, 1, 2].map(() => createTexture(gl, fw, fh, specs.field));
    if (this.fieldDepth) gl.deleteRenderbuffer(this.fieldDepth);
    this.fieldDepth = createDepth(gl, fw, fh);
    this.fieldFbo = createFBO(gl, this.fieldTex, 0, this.fieldDepth);

    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    this.shadowW = sw;
    this.shadowH = sh;
    this.shadowTex = createTexture(gl, sw, sh, specs.field);
    if (this.shadowDepth) gl.deleteRenderbuffer(this.shadowDepth);
    this.shadowDepth = createDepth(gl, sw, sh);
    this.shadowFbo = createFBO(gl, [this.shadowTex], 0, this.shadowDepth);

    if (this.fadeTex) gl.deleteTexture(this.fadeTex);
    if (this.fadeFbo) gl.deleteFramebuffer(this.fadeFbo);
    this.fadeTex = createTexture(gl, W, H, specs.hdr);
    this.fadeFbo = createFBO(gl, [this.fadeTex]);
    this.fadeT = 1;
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
    prog.f1('uTime', f.bgTime);
    prog.f1('uTheme', f.theme);
    prog.f1('uSeed', 17.0);
    prog.f1('uGrain', f.params.grain);
    s.bind({ gl, prog, wCss: this.wCss, hCss: this.hCss, pxPerCss: this.pxPerCss, inset: this.inset, theme: f.theme, time: f.bgTime, clock: f.clock });
    drawFullscreen(gl, this.vao);

    // Cross-fade from the previous background.
    const fade = this.fadeT;
    if (fade < 1) {
      const e = fade * fade * (3 - 2 * fade);
      const c = this.copy.use();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      c.tex('uSrc', 0, this.fadeTex);
      c.f2('uRes', this.canvasW, this.canvasH);
      c.f1('uAlpha', 1 - e);
      drawFullscreen(gl, this.vao);
      gl.disable(gl.BLEND);
    }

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
      const [sw, sh] = this.bgSizes[l - 1];
      down.f2('uSrcTexel', 1 / sw, 1 / sh);
      down.f2('uDstRes', w, h);
      drawFullscreen(gl, this.vao);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, this.bgLevels - 1);
  }

  /** Snapshot the current background so the next one can fade in over it. */
  private startFade() {
    const gl = this.gl;
    if (!this.fadeFbo || !this.bgFbos[0]) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.bgFbos[0]);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.fadeFbo);
    gl.blitFramebuffer(0, 0, this.canvasW, this.canvasH, 0, 0, this.canvasW, this.canvasH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    this.fadeT = 0;
  }

  render(f: FrameInput) {
    const gl = this.gl;
    const p = f.params;
    const sceneChanged = f.scene !== this.lastScene;
    const now = performance.now();
    const dtMs = this.lastRenderMs > 0 ? Math.min(50, Math.max(0, now - this.lastRenderMs)) : 16;
    this.lastRenderMs = now;
    const wasFading = this.fadeT < 1;
    if (wasFading) this.fadeT = Math.min(1, this.fadeT + dtMs / Math.max(1, this.fadeMs));
    const themeChanged = Math.abs(f.theme - this.lastTheme) > 1e-4;
    const ctx = { gl, prog: this.sceneProgram(f.scene), wCss: this.wCss, hCss: this.hCss, pxPerCss: this.pxPerCss, inset: this.inset, theme: f.theme, time: f.bgTime, clock: f.clock };
    if (sceneChanged && this.lastScene && this.fadeMs > 0 && !this.bgDirty) this.startFade();
    const frame = f.scene.animated ? Math.floor(f.bgTime * Math.max(1, f.scene.rate * p.bgRate)) : -1;
    const ticked = f.scene.animated && frame !== this.bgFrame;
    if (this.bgDirty || sceneChanged || themeChanged || ticked || wasFading || this.fadeT < 1 || f.scene.stale?.(ctx)) {
      this.renderBackground(f);
      this.bgDirty = false;
      this.lastScene = f.scene;
      this.lastTheme = f.theme;
      this.bgFrame = frame;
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
    packDropMaterial(p, this.matA);
    packUiMaterial(p, this.matB);
    fp.v4('uMatA', this.matA);
    fp.v4('uMatB', this.matB);
    // Every pass writes its distance as depth: the toolbar everywhere, drops where they are nearer.
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    drawFullscreen(gl, this.vao);
    const last = f.drops[f.drops.length - 1];
    const rows = last ? Math.ceil(Math.min(last.start + last.count, MAX_SEGS) / SEG_W) : 0;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.segTex);
    if (last && rows) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SEG_W, rows, gl.RGBA, gl.FLOAT, f.segs);
      const gr = Math.min(GROUP_ROWS, Math.ceil((last.first + last.groups) / SEG_W));
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, SEG_ROWS, SEG_W, gr, gl.RGBA, gl.FLOAT, f.segs, SEG_W * SEG_ROWS * 4);
    }
    const dp = this.drop.use();
    gl.depthFunc(gl.LESS);
    dp.tex('uSegs', 0, this.segTex);
    dp.f2('uViewCss', this.wCss, this.hCss);
    dp.f2('uRes', this.fieldW, this.fieldH);
    dp.v4('uMatA', this.matA);
    dp.v4('uMatB', this.matB);
    for (const d of f.drops) {
      dp.f4('uBox', d.x0 - FIELD_MARGIN, d.y0 - FIELD_MARGIN, d.x1 + FIELD_MARGIN, d.y1 + FIELD_MARGIN);
      dp.i2('uGroups', d.first, d.groups);
      dp.i2('uMate', d.mate?.first ?? 0, d.mate?.groups ?? 0);
      dp.f1('uJoin', d.join);
      dp.f4('uDrop', d.liftR, d.rise, d.hue, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Shadow pass: every shape moved away from the light by its own height.
    const L = f.light;
    const lxy = Math.hypot(L[0], L[1]) || 1;
    const perPx = p.shadowDist / Math.max(0.25, Math.tan(Math.asin(Math.min(0.999, L[2]))));
    const sp = this.shadow.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, this.shadowW, this.shadowH);
    sp.f2('uViewCss', this.wCss, this.hCss);
    sp.f2('uRes', this.shadowW, this.shadowH);
    sp.f3('uShadowDir', L[0] / lxy, L[1] / lxy, perPx);
    sp.f4('uHeightUi', p.uiThickness, 1, 3, 0);
    gl.depthFunc(gl.ALWAYS);
    drawFullscreen(gl, this.vao);
    const ds = this.dropShadow.use();
    gl.depthFunc(gl.LESS);
    ds.tex('uSegs', 0, this.segTex);
    ds.f2('uViewCss', this.wCss, this.hCss);
    ds.f2('uRes', this.shadowW, this.shadowH);
    const m = p.shadowSoft + 4;
    for (const d of f.drops) {
      // How far the caster sits above the desk, measured at three quarters of its height.
      const H = p.thickness * p.capillary * Math.tanh(d.liftR / Math.max(p.capillary, 1));
      const up = perPx * d.rise * (0.75 * H + p.floatHeight * (0.3 + 0.7 * Math.min(1, d.liftR / 90)));
      const ox = (L[0] / lxy) * up, oy = (L[1] / lxy) * up;
      ds.f4('uBox', d.x0 - m - ox, d.y0 - m - oy, d.x1 + m - ox, d.y1 + m - oy);
      ds.f2('uLift', ox, oy);
      ds.i2('uGroups', d.first, d.groups);
      ds.i2('uMate', d.mate?.first ?? 0, d.mate?.groups ?? 0);
      ds.f1('uJoin', d.join);
      ds.f4('uDrop', d.liftR, d.rise, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.DEPTH_TEST);

    // Glass pass.
    if (this.taps.count !== Math.round(p.taps)) this.taps = computeTaps(p.taps);
    const g = this.glass.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    g.tex('uBg', 0, this.bgTex);
    g.tex('uField0', 1, this.fieldTex[0]);
    g.tex('uField1', 2, this.fieldTex[1]);
    g.tex('uShadow', 3, this.shadowTex);
    g.tex('uField2', 4, this.fieldTex[2]);
    g.f2('uViewCss', this.wCss, this.hCss);
    g.f2('uRes', this.canvasW, this.canvasH);
    g.f1('uPxPerCss', this.pxPerCss);
    g.f1('uBgMaxLod', this.bgLevels - 1);
    g.v4('uMatA', this.matA);
    g.v4('uMatB', this.matB);
    g.f2('uPanel', p.menuTint, p.menuFrost);
    g.i1('uTaps', this.taps.count);
    g.v4('uTapW', this.taps.weights);
    g.f2('uIorSpan', this.taps.span[0], this.taps.span[1]);
    g.f3('uLight', L[0], L[1], L[2]);
    const lc = f.theme;
    g.f3('uLightColor', 1.0 - 0.05 * lc, 0.99 - 0.02 * lc, 0.97 + 0.03 * lc);
    g.f4('uShadowA', p.shadow, p.shadowSoft, p.caustics, p.contact);
    g.f4('uShadowB', 5 + p.floatHeight * 0.25, 0, 0, 0);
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
    this.shadow.dispose();
    this.drop.dispose();
    this.dropShadow.dispose();
    gl.deleteTexture(this.segTex);
    if (this.fieldDepth) gl.deleteRenderbuffer(this.fieldDepth);
    if (this.shadowDepth) gl.deleteRenderbuffer(this.shadowDepth);
    this.copy.dispose();
    this.scenePrograms.forEach((p) => p.dispose());
    if (this.bgTex) gl.deleteTexture(this.bgTex);
    this.fieldTex.forEach((t) => gl.deleteTexture(t));
    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    if (this.fadeTex) gl.deleteTexture(this.fadeTex);
  }
}
