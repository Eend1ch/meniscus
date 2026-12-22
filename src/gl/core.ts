// Thin, explicit helpers over raw WebGL2. No abstraction beyond what the passes need.

export type GL = WebGL2RenderingContext;

export interface Caps {
  /** Can render into RGBA16F targets. Required: the SDF field and the HDR background live there. */
  halfFloatTargets: boolean;
  maxTextureSize: number;
  /** Canvas drawing buffer can be tagged as Display P3. */
  p3: boolean;
  renderer: string;
}

export function createGL(canvas: HTMLCanvasElement): GL | null {
  const attrs: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  };
  try {
    return canvas.getContext('webgl2', attrs);
  } catch {
    return null;
  }
}

export function readCaps(gl: GL): Caps {
  const half = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const p3 = 'drawingBufferColorSpace' in gl && matchMedia('(color-gamut: p3)').matches;
  return { halfFloatTargets: half, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), p3, renderer };
}

// ---------------------------------------------------------------- shaders

const HEADER = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';

/** Resolves `#include "name"` against a chunk table (one level deep is enough here, but recursion is allowed). */
export function preprocess(src: string, chunks: Record<string, string>, defines: Record<string, string | number> = {}): string {
  const seen = new Set<string>();
  const expand = (s: string): string =>
    s.replace(/^[ \t]*#include\s+"([^"]+)"[ \t]*$/gm, (_m, name: string) => {
      if (seen.has(name)) return '';
      seen.add(name);
      const chunk = chunks[name];
      if (chunk === undefined) throw new Error(`Unknown shader include "${name}"`);
      return expand(chunk);
    });
  const defs = Object.entries(defines)
    .map(([k, v]) => `#define ${k} ${v}`)
    .join('\n');
  return HEADER + defs + '\n' + expand(src);
}

function compile(gl: GL, type: number, src: string, label: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh) ?? '';
    const lines = src.split('\n');
    const m = /ERROR:\s*\d+:(\d+)/.exec(log);
    const at = m ? Number(m[1]) : 0;
    const ctx = at ? lines.slice(Math.max(0, at - 3), at + 2).map((l, i) => `${at - 2 + i}: ${l}`).join('\n') : '';
    throw new Error(`Shader compile failed (${label}):\n${log}\n${ctx}`);
  }
  return sh;
}

export class Program {
  readonly prog: WebGLProgram;
  private readonly loc = new Map<string, WebGLUniformLocation | null>();

  constructor(
    private readonly gl: GL,
    vs: string,
    fs: string,
    readonly label: string,
  ) {
    const p = gl.createProgram()!;
    const v = compile(gl, gl.VERTEX_SHADER, vs, label + '.vs');
    const f = compile(gl, gl.FRAGMENT_SHADER, fs, label + '.fs');
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Program link failed (${label}): ${gl.getProgramInfoLog(p)}`);
    }
    gl.deleteShader(v);
    gl.deleteShader(f);
    this.prog = p;
  }

  use(): this {
    this.gl.useProgram(this.prog);
    return this;
  }

  u(name: string): WebGLUniformLocation | null {
    let l = this.loc.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.prog, name);
      this.loc.set(name, l);
    }
    return l;
  }

  f1(n: string, x: number) { this.gl.uniform1f(this.u(n), x); }
  f2(n: string, x: number, y: number) { this.gl.uniform2f(this.u(n), x, y); }
  f3(n: string, x: number, y: number, z: number) { this.gl.uniform3f(this.u(n), x, y, z); }
  f4(n: string, x: number, y: number, z: number, w: number) { this.gl.uniform4f(this.u(n), x, y, z, w); }
  i1(n: string, x: number) { this.gl.uniform1i(this.u(n), x); }
  i2(n: string, x: number, y: number) { this.gl.uniform2i(this.u(n), x, y); }
  v3(n: string, a: Float32Array | number[]) { this.gl.uniform3fv(this.u(n), a); }
  v4(n: string, a: Float32Array | number[]) { this.gl.uniform4fv(this.u(n), a); }
  v1(n: string, a: Float32Array | number[]) { this.gl.uniform1fv(this.u(n), a); }

  tex(n: string, unit: number, t: WebGLTexture | null) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(this.u(n), unit);
  }

  block(name: string, binding: number) {
    const idx = this.gl.getUniformBlockIndex(this.prog, name);
    if (idx !== this.gl.INVALID_INDEX) this.gl.uniformBlockBinding(this.prog, idx, binding);
  }

  dispose() {
    this.gl.deleteProgram(this.prog);
  }
}

// ---------------------------------------------------------------- textures and targets

export interface TexSpec {
  internal: number;
  format: number;
  type: number;
}

/** Render-target formats. Distances, gradients and radii are signed values in CSS px, so the field
 *  needs float targets; a device without them gets the CSS fallback (see main.ts). */
export function texSpecs(gl: GL) {
  return {
    hdr: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } as TexSpec,
    field: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } as TexSpec,
    segs: { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT } as TexSpec,
    rgba8: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE } as TexSpec,
  };
}

export function createTexture(gl: GL, w: number, h: number, spec: TexSpec, levels = 1, filter: number = gl.LINEAR, wrap: number = gl.CLAMP_TO_EDGE): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, levels, spec.internal, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels - 1);
  return t;
}

export function createDepth(gl: GL, w: number, h: number): WebGLRenderbuffer {
  const r = gl.createRenderbuffer()!;
  gl.bindRenderbuffer(gl.RENDERBUFFER, r);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  return r;
}

export function createFBO(gl: GL, textures: WebGLTexture[], level = 0, depth: WebGLRenderbuffer | null = null): WebGLFramebuffer {
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const bufs: number[] = [];
  textures.forEach((t, i) => {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, level);
    bufs.push(gl.COLOR_ATTACHMENT0 + i);
  });
  if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  gl.drawBuffers(bufs);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error('Framebuffer incomplete: 0x' + status.toString(16));
  return fb;
}

/** Number of mip levels down to (and including) a minimum edge of `minSize` texels. */
export function levelsFor(w: number, h: number, minSize = 8, cap = 9): number {
  let n = 1;
  let s = Math.min(w, h);
  while (s > minSize * 2 && n < cap) {
    s >>= 1;
    n++;
  }
  return n;
}

/** Fullscreen triangle, generated from gl_VertexID. */
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** A rectangle uBox (x0, y0, x1, y1 in CSS px, y down), drawn as a four-vertex strip. */
export const QUAD_VS = `#version 300 es
precision highp float;
uniform vec4 uBox;
uniform vec2 uViewCss;
void main() {
  vec2 p = mix(uBox.xy, uBox.zw, vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)));
  gl_Position = vec4(p.x / uViewCss.x * 2.0 - 1.0, 1.0 - p.y / uViewCss.y * 2.0, 0.0, 1.0);
}
`;

export function drawFullscreen(gl: GL, vao: WebGLVertexArrayObject) {
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
