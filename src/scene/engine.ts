/**
 * LumaWall 场景动画壁纸引擎内核。
 *
 * - 优先 WebGL2，取不到回退 WebGL1，都没有则回退 Canvas2D。
 * - 着色器统一 GLSL ES 1.00（WebGL2 也接受），避免 `#version` 与字符串首行换行的问题。
 * - 所有 rAF 循环都能被 setPaused / destroy 立刻停掉，帧内不分配对象。
 * - devicePixelRatio 夹在 2 以内，尺寸变化时重建绘制缓冲。
 */
import type {
  AntiAliasingMode,
  SceneInstance,
  SceneMountOptions,
  SceneParamSpec,
  SceneParamValue,
  SceneParams,
  ScenePreset,
} from "./types.ts";

const DEFAULT_MAX_DPR = 4;
// msaa* 是旧配置键。全屏三角形内部的图案需要真正增加片元采样点。
const sampleScale: Record<AntiAliasingMode, number> = {
  none: 1, msaa2: 1.125, msaa4: 1.25, msaa8: 1.5,
};
const EXTRA_SAMPLE_LIMIT = 4096 * 4096;

/** rAF 与 fpsCap 之间的容差，避免 60Hz 屏幕上 60 上限被判成 2 帧 */
const FPS_TOLERANCE = 0.92;

/** mountScene 同步传递到 preset.create 内部的选项槽 */
let activeMountOptions: SceneMountOptions | undefined;

/* ------------------------------------------------------------------ *
 * 颜色 / 数值工具
 * ------------------------------------------------------------------ */

export type RGB = [number, number, number];

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/** "#rrggbb" / "#rgb" -> 0..1 三元组，非法输入回退白色 */
export function hexToRgb(hex: string): RGB {
  const fallback: RGB = [1, 1, 1];
  if (typeof hex !== "string") return fallback;
  let body = hex.trim();
  if (body.startsWith("#")) body = body.slice(1);
  if (body.length === 3) {
    body = body[0] + body[0] + body[1] + body[1] + body[2] + body[2];
  }
  if (body.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(body)) return fallback;
  const r = parseInt(body.slice(0, 2), 16);
  const g = parseInt(body.slice(2, 4), 16);
  const b = parseInt(body.slice(4, 6), 16);
  return [r / 255, g / 255, b / 255];
}

export function rgbToCss(rgb: RGB, alpha = 1): string {
  const r = Math.round(clamp01(rgb[0]) * 255);
  const g = Math.round(clamp01(rgb[1]) * 255);
  const b = Math.round(clamp01(rgb[2]) * 255);
  const a = Math.round(clamp01(alpha) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function hexToCss(hex: string, alpha = 1): string {
  return rgbToCss(hexToRgb(hex), alpha);
}

/** 按系数压暗 / 提亮一个颜色，返回 css 字符串 */
export function shadeHex(hex: string, factor: number, alpha = 1): string {
  const base = hexToRgb(hex);
  return rgbToCss([base[0] * factor, base[1] * factor, base[2] * factor], alpha);
}

/* ------------------------------------------------------------------ *
 * 参数容器
 * ------------------------------------------------------------------ */

/**
 * 参数读取器：spec.default 兜底，颜色解析带缓存（每帧不产生新对象）。
 * 注意 rgb() 返回的是缓存中的同一个数组，调用方只读。
 */
export class ParamBag {
  private readonly defaults = new Map<string, SceneParamValue>();
  private readonly overrides: SceneParams = {};
  private readonly colorCache = new Map<string, RGB>();

  constructor(specs: readonly SceneParamSpec[]) {
    for (const spec of specs) this.defaults.set(spec.key, spec.default);
  }

  set(values: SceneParams | undefined): void {
    if (!values) return;
    let touched = false;
    for (const key of Object.keys(values)) {
      const value = values[key];
      if (typeof value === "undefined") continue;
      if (this.overrides[key] !== value) touched = true;
      this.overrides[key] = value;
    }
    if (touched) this.colorCache.clear();
  }

  raw(key: string): SceneParamValue | undefined {
    if (key in this.overrides) return this.overrides[key];
    return this.defaults.get(key);
  }

  num(key: string, fallback = 0): number {
    const value = this.raw(key);
    if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
    if (typeof value === "boolean") return value ? 1 : 0;
    return fallback;
  }

  bool(key: string, fallback = false): boolean {
    const value = this.raw(key);
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") return value === "true" || value === "1";
    return fallback;
  }

  str(key: string, fallback = ""): string {
    const value = this.raw(key);
    return typeof value === "string" ? value : fallback;
  }

  rgb(key: string, fallback = "#ffffff"): RGB {
    const cached = this.colorCache.get(key);
    if (cached) return cached;
    const value = this.raw(key);
    const parsed = hexToRgb(typeof value === "string" ? value : fallback);
    this.colorCache.set(key, parsed);
    return parsed;
  }
}

/* ------------------------------------------------------------------ *
 * 帧信息
 * ------------------------------------------------------------------ */

export interface SceneFrame {
  /** 从首次渲染起累计的秒数（受 fpsCap 影响，不含暂停时间） */
  time: number;
  /** 本帧步长（秒）；暂停 / 重绘时为 0 */
  dt: number;
  /** CSS 像素尺寸 */
  cssWidth: number;
  cssHeight: number;
  /** 绘制缓冲像素尺寸（包含额外采样） */
  bufferWidth: number;
  bufferHeight: number;
  dpr: number;
  /** bufferWidth / bufferHeight */
  aspect: number;
  /** 平滑后的指针位置，0..1 */
  pointerX: number;
  pointerY: number;
  /** 平滑后的音频能量（0..1）：总电平、低频、中频、高频 */
  audioLevel: number;
  audioBass: number;
  audioMid: number;
  audioTreble: number;
}

/* ------------------------------------------------------------------ *
 * 场景基类：指针、暂停、fpsCap、尺寸、rAF
 * ------------------------------------------------------------------ */

abstract class BaseScene implements SceneInstance {
  protected readonly canvas: HTMLCanvasElement;
  protected readonly params: ParamBag;
  protected readonly frame: SceneFrame = {
    time: 0,
    dt: 0,
    cssWidth: 1,
    cssHeight: 1,
    bufferWidth: 1,
    bufferHeight: 1,
    dpr: 1,
    aspect: 1,
    pointerX: 0.5,
    pointerY: 0.5,
    audioLevel: 0,
    audioBass: 0,
    audioMid: 0,
    audioTreble: 0,
  };

  private readonly requestFrame: ((callback: FrameRequestCallback) => number) | null;
  private readonly cancelFrame: ((handle: number) => void) | null;
  private readonly onPointerMove = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.setPointer(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
  };

  private readonly maxDpr: number;
  private readonly displayPixels?: SceneMountOptions["displayPixels"];
  private readonly listenPointer: boolean;
  protected aaMode: AntiAliasingMode = "none";
  private lastRawDpr = 1;
  private rafId = 0;
  private paused = false;
  private destroyed = false;
  private sized = false;
  private listening = false;
  private fpsCap = 0;
  private lastNow = 0;
  private accum = 0;
  private elapsed = 0;
  private pointerTargetX = 0.5;
  private pointerTargetY = 0.5;
  private audioTargetLevel = 0;
  private audioTargetBass = 0;
  private audioTargetMid = 0;
  private audioTargetTreble = 0;

  constructor(canvas: HTMLCanvasElement, specs: readonly SceneParamSpec[], options?: SceneMountOptions) {
    this.canvas = canvas;
    this.params = new ParamBag(specs);
    const opts = options ?? activeMountOptions;
    this.displayPixels = opts?.displayPixels;
    this.maxDpr =
      opts?.maxDpr && Number.isFinite(opts.maxDpr) && opts.maxDpr > 0
        ? opts.maxDpr
        : DEFAULT_MAX_DPR;
    this.aaMode = opts?.antiAliasing ?? "none";
    this.listenPointer = opts?.listenPointer ?? false;
    this.elapsed = opts?.initialTime && Number.isFinite(opts.initialTime) ? opts.initialTime : 0;
    this.paused = opts?.initialPaused ?? false;
    const doc = canvas.ownerDocument;
    const view = doc ? doc.defaultView : null;
    this.requestFrame = view ? view.requestAnimationFrame.bind(view) : null;
    this.cancelFrame = view ? view.cancelAnimationFrame.bind(view) : null;
    this.applySize(
      canvas.clientWidth,
      canvas.clientHeight,
      view ? view.devicePixelRatio : 1,
    );
  }

  /* ---- SceneInstance ---- */

  setParams(params: SceneParams): void {
    if (this.destroyed) return;
    this.params.set(params);
    if (this.paused) this.renderFrame(0, this.elapsed);
  }

  setPointer(nx: number, ny: number): void {
    this.pointerTargetX = clamp01(Number.isFinite(nx) ? nx : 0.5);
    this.pointerTargetY = clamp01(Number.isFinite(ny) ? ny : 0.5);
  }

  setAudio(level: number, bass: number, mid: number, treble: number): void {
    this.audioTargetLevel = clamp01(Number.isFinite(level) ? level : 0);
    this.audioTargetBass = clamp01(Number.isFinite(bass) ? bass : 0);
    this.audioTargetMid = clamp01(Number.isFinite(mid) ? mid : 0);
    this.audioTargetTreble = clamp01(Number.isFinite(treble) ? treble : 0);
  }

  setPaused(paused: boolean): void {
    if (this.destroyed) return;
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) {
      this.stopLoop();
      return;
    }
    this.resumeLoop();
  }

  setFpsCap(fps: number): void {
    if (!Number.isFinite(fps) || fps <= 0) {
      this.fpsCap = 0;
    } else {
      this.fpsCap = Math.min(240, fps);
    }
    this.accum = 0;
  }

  setAntiAliasing(mode: AntiAliasingMode): void {
    if (this.destroyed || this.aaMode === mode) return;
    this.aaMode = mode;
    this.applySize(this.frame.cssWidth, this.frame.cssHeight, this.lastRawDpr);
    this.handleResize();
    this.renderFrame(0, this.elapsed);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    if (this.destroyed) return;
    if (!this.applySize(cssWidth, cssHeight, dpr)) return;
    this.handleResize();
    this.renderFrame(0, this.elapsed);
  }

  captureDataUrl(mime = "image/jpeg", quality = 0.82): string | null {
    if (this.destroyed) return null;
    try {
      // 同步绘制一帧后立即导出，无需 preserveDrawingBuffer: true
      this.renderFrame(0, this.elapsed);
      return this.canvas.toDataURL(mime, quality);
    } catch {
      return null;
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    this.stopLoop();
    if (this.listening) {
      this.canvas.removeEventListener("pointermove", this.onPointerMove);
      this.listening = false;
    }
    this.dispose();
  }

  /* ---- 生命周期 ---- */

  /** 子类字段初始化完成后调用 */
  protected start(): void {
    if (this.destroyed) return;
    if (this.listenPointer && !this.listening) {
      this.canvas.addEventListener("pointermove", this.onPointerMove, { passive: true });
      this.listening = true;
    }
    this.renderFrame(0, this.elapsed);
    if (!this.paused) this.resumeLoop();
  }

  private resumeLoop(): void {
    if (this.destroyed || this.paused) return;
    if (!this.requestFrame) return;
    this.stopLoop();
    this.lastNow = 0;
    this.accum = 0;
    this.rafId = this.requestFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== 0) {
      if (this.cancelFrame) this.cancelFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private readonly tick = (now: number): void => {
    this.rafId = 0;
    if (this.destroyed || this.paused) return;
    const request = this.requestFrame;
    if (!request) return;
    this.rafId = request(this.tick);

    const raw = this.lastNow === 0 ? 1 / 60 : (now - this.lastNow) / 1000;
    this.lastNow = now;
    // 切后台回来时 dt 会很大，削平避免画面瞬移
    const dt = raw < 0 ? 0 : raw > 0.1 ? 0.1 : raw;
    this.accum += dt;

    const interval = this.fpsCap > 0 ? 1 / this.fpsCap : 0;
    if (interval > 0 && this.accum < interval * FPS_TOLERANCE) return;

    let step = dt;
    if (interval > 0) {
      step = this.accum > interval * 2 ? interval * 2 : this.accum;
    }
    this.accum = 0;
    this.elapsed += step;
    this.renderFrame(step, this.elapsed);
  };

  protected renderFrame(dt: number, time: number): void {
    const f = this.frame;
    f.dt = dt;
    f.time = time;
    if (dt <= 0) {
      f.pointerX = this.pointerTargetX;
      f.pointerY = this.pointerTargetY;
      f.audioLevel = this.audioTargetLevel;
      f.audioBass = this.audioTargetBass;
      f.audioMid = this.audioTargetMid;
      f.audioTreble = this.audioTargetTreble;
    } else {
      const ease = Math.min(1, dt * 5.5);
      f.pointerX += (this.pointerTargetX - f.pointerX) * ease;
      f.pointerY += (this.pointerTargetY - f.pointerY) * ease;
      const audioEase = Math.min(1, dt * 14.0);
      f.audioLevel += (this.audioTargetLevel - f.audioLevel) * audioEase;
      f.audioBass += (this.audioTargetBass - f.audioBass) * audioEase;
      f.audioMid += (this.audioTargetMid - f.audioMid) * audioEase;
      f.audioTreble += (this.audioTargetTreble - f.audioTreble) * audioEase;
    }
    this.render(f);
  }

  private applySize(cssWidth: number, cssHeight: number, dpr: number): boolean {
    const w = Math.max(1, Math.round(cssWidth > 0 ? cssWidth : 1));
    const h = Math.max(1, Math.round(cssHeight > 0 ? cssHeight : 1));
    const rawRatio = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
    this.lastRawDpr = rawRatio;
    const ratio = Math.min(this.maxDpr, rawRatio);
    const display = this.displayPixels;
    const nativeW = display?.width || Math.max(1, Math.round(w * ratio));
    const nativeH = display?.height || Math.max(1, Math.round(h * ratio));
    // 仅限制额外采样，4K 原生在所有档位都保留完整分辨率。
    const scale = Math.max(1, Math.min(
      sampleScale[this.aaMode] ?? 1,
      Math.sqrt(EXTRA_SAMPLE_LIMIT / (nativeW * nativeH)),
      8192 / Math.max(nativeW, nativeH),
    ));
    const bw = Math.round(nativeW * scale);
    const bh = Math.round(nativeH * scale);
    const f = this.frame;
    if (
      this.sized &&
      f.cssWidth === w &&
      f.cssHeight === h &&
      f.bufferWidth === bw &&
      f.bufferHeight === bh
    ) {
      return false;
    }
    this.sized = true;
    f.cssWidth = w;
    f.cssHeight = h;
    f.dpr = bw / w;
    f.bufferWidth = bw;
    f.bufferHeight = bh;
    f.aspect = bw / bh;
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    return true;
  }

  protected abstract handleResize(): void;
  protected abstract render(frame: SceneFrame): void;
  protected abstract dispose(): void;
}

/* ------------------------------------------------------------------ *
 * GLSL ES 1.00 公共片段
 * ------------------------------------------------------------------ */

/** 去掉模板字符串的公共缩进与首尾空行，保证预处理指令 / 声明不会被破坏 */
function stripIndent(source: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  if (start >= end) return "";
  let indent = Number.POSITIVE_INFINITY;
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    let count = 0;
    while (count < line.length && (line[count] === " " || line[count] === "\t")) count++;
    if (count < indent) indent = count;
  }
  if (!Number.isFinite(indent)) indent = 0;
  const out: string[] = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    out.push(line.trim() === "" ? "" : line.slice(indent));
  }
  return out.join("\n");
}

const VERTEX_SOURCE = stripIndent(`
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`);

const FRAGMENT_HEAD = stripIndent(`
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif

  varying vec2 vUv;
  uniform vec2 uRes;
  uniform vec2 uPointer;
  uniform float uTime;
  uniform vec4 uAudio;
`);

/** 噪声 / 调色小工具库，所有场景片段都能直接用 */
const FRAGMENT_LIB = stripIndent(`
  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      sum += amp * valueNoise(p);
      p = rot * p * 2.02;
      amp *= 0.5;
    }
    return sum;
  }

  float fbm4(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      sum += amp * valueNoise(p);
      p = rot * p * 2.02;
      amp *= 0.5;
    }
    return sum;
  }

  float fbm5(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      sum += amp * valueNoise(p);
      p = rot * p * 2.02;
      amp *= 0.5;
    }
    return sum;
  }

  vec3 hueShift(vec3 col, float angle) {
    const vec3 axis = vec3(0.57735026919, 0.57735026919, 0.57735026919);
    float c = cos(angle);
    return col * c + cross(axis, col) * sin(angle) + axis * dot(axis, col) * (1.0 - c);
  }

  float sq(float v) { return v * v; }

  // 对窄线在单像素覆盖范围内积分，亚像素宽度保留相应亮度。
  float lineCoverage(float distanceToLine, float halfWidth, float footprint) {
    float span = max(footprint, 0.00001);
    float covered = min(halfWidth, distanceToLine + span * 0.5)
                  - max(-halfWidth, distanceToLine - span * 0.5);
    return clamp(covered / span, 0.0, 1.0);
  }

  float starCore(float d, float radius, float footprint) {
    float r = radius * 0.56;
    float edge = max(footprint * 0.58, r * 0.50);
    return (1.0 - smoothstep(r - edge, r + edge, d)) * min(1.0, r / edge);
  }

  float grain(vec2 fragCoord) {
    // 固定在像素上的交错梯度抖动，抑制暗部色带且不随时间闪烁。
    return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715)))) - 0.5;
  }
`);

/* ------------------------------------------------------------------ *
 * WebGL 场景
 * ------------------------------------------------------------------ */

export type UniformSpec =
  | { readonly kind: "number"; readonly name: string; readonly key: string }
  | { readonly kind: "color"; readonly name: string; readonly key: string };

export interface ShaderSceneConfig {
  /** 参数表，用于兜底默认值 */
  specs: SceneParamSpec[];
  /** 只写 uniform 声明 + 函数 + main()，头部（precision / varying / uTime 等）由引擎补 */
  fragment: string;
  uniforms?: UniformSpec[];
}

interface UniformBinding {
  spec: UniformSpec;
  loc: WebGLUniformLocation | null;
}

interface BaseUniforms {
  time: WebGLUniformLocation | null;
  res: WebGLUniformLocation | null;
  pointer: WebGLUniformLocation | null;
  audio: WebGLUniformLocation | null;
}

function acquireContext(
  canvas: HTMLCanvasElement,
  powerPreference: WebGLPowerPreference = "default",
): WebGLRenderingContext | null {
  const attributes: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference,
  };
  const names: readonly string[] = ["webgl2", "webgl", "experimental-webgl"];
  for (const name of names) {
    try {
      const context = canvas.getContext(name, attributes);
      if (context) return context as unknown as WebGLRenderingContext;
    } catch {
      // 某些环境下会直接抛错，继续尝试下一个
    }
  }
  return null;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("LumaWall: 创建着色器对象失败");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "unknown";
    gl.deleteShader(shader);
    throw new Error(`LumaWall: 着色器编译失败\n${log}`);
  }
  return shader;
}

function buildProgram(
  gl: WebGLRenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  let fs: WebGLShader;
  try {
    fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  } catch (error) {
    gl.deleteShader(vs);
    throw error;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("LumaWall: 创建着色器程序失败");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "unknown";
    gl.deleteProgram(program);
    throw new Error(`LumaWall: 着色器链接失败\n${log}`);
  }
  return program;
}

class ShaderScene extends BaseScene {
  private readonly gl: WebGLRenderingContext;
  private readonly config: ShaderSceneConfig;
  private readonly fragmentSource: string;
  private program: WebGLProgram | null = null;
  private quad: WebGLBuffer | null = null;
  private bindings: UniformBinding[] = [];
  private base: BaseUniforms = { time: null, res: null, pointer: null, audio: null };
  private contextLost = false;

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    try {
      this.initGlResources();
      this.handleResize();
      this.renderFrame(0, this.frame.time);
    } catch {
      this.contextLost = true;
    }
  };

  constructor(canvas: HTMLCanvasElement, config: ShaderSceneConfig) {
    super(canvas, config.specs);
    this.config = config;
    const gl = acquireContext(canvas, activeMountOptions?.powerPreference ?? "default");
    if (!gl) throw new Error("LumaWall: WebGL 不可用");
    this.gl = gl;
    this.fragmentSource = `${FRAGMENT_HEAD}\n${FRAGMENT_LIB}\n${stripIndent(config.fragment)}\n`;

    this.initGlResources();
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);

    this.handleResize();
    this.start();
  }

  private initGlResources(): void {
    const gl = this.gl;
    const program = buildProgram(gl, VERTEX_SOURCE, this.fragmentSource);
    const quad = gl.createBuffer();
    if (!quad) {
      gl.deleteProgram(program);
      throw new Error("LumaWall: 创建顶点缓冲失败");
    }
    this.program = program;
    this.quad = quad;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    gl.useProgram(program);
    const aPos = gl.getAttribLocation(program, "aPos");
    if (aPos >= 0) {
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    const specs = this.config.uniforms ?? [];
    const bindings: UniformBinding[] = [];
    for (const spec of specs) {
      bindings.push({ spec, loc: gl.getUniformLocation(program, spec.name) });
    }
    this.bindings = bindings;
    this.base = {
      time: gl.getUniformLocation(program, "uTime"),
      res: gl.getUniformLocation(program, "uRes"),
      pointer: gl.getUniformLocation(program, "uPointer"),
      audio: gl.getUniformLocation(program, "uAudio"),
    };
  }

  protected handleResize(): void {
    if (this.contextLost) return;
    const f = this.frame;
    this.gl.viewport(0, 0, f.bufferWidth, f.bufferHeight);
  }

  protected render(frame: SceneFrame): void {
    if (this.contextLost || !this.program) return;
    const gl = this.gl;
    if (gl.isContextLost()) {
      this.contextLost = true;
      return;
    }

    gl.viewport(0, 0, frame.bufferWidth, frame.bufferHeight);
    gl.useProgram(this.program);

    const base = this.base;
    if (base.time) gl.uniform1f(base.time, frame.time);
    if (base.res) gl.uniform2f(base.res, frame.bufferWidth, frame.bufferHeight);
    if (base.pointer) gl.uniform2f(base.pointer, frame.pointerX, frame.pointerY);
    if (base.audio) gl.uniform4f(base.audio, frame.audioLevel, frame.audioBass, frame.audioMid, frame.audioTreble);

    const bindings = this.bindings;
    for (let i = 0; i < bindings.length; i++) {
      const binding = bindings[i];
      const loc = binding.loc;
      if (!loc) continue;
      if (binding.spec.kind === "number") {
        gl.uniform1f(loc, this.params.num(binding.spec.key));
      } else {
        const rgb = this.params.rgb(binding.spec.key, "#ffffff");
        gl.uniform3f(loc, rgb[0], rgb[1], rgb[2]);
      }
    }

    // 全屏大三角形覆盖所有像素，无需额外 gl.clear 通道
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  protected dispose(): void {
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    const gl = this.gl;
    if (!gl.isContextLost()) {
      if (this.program) gl.deleteProgram(this.program);
      if (this.quad) gl.deleteBuffer(this.quad);
    }
    this.program = null;
    this.quad = null;
  }
}

/**
 * 创建 WebGL 场景。WebGL 不可用或着色器编译失败时自动退到 Canvas2D 渐变场景。
 */
export function createShaderScene(
  canvas: HTMLCanvasElement,
  config: ShaderSceneConfig,
): SceneInstance {
  try {
    return new ShaderScene(canvas, config);
  } catch {
    return createFallbackScene(canvas, config.specs);
  }
}

/* ------------------------------------------------------------------ *
 * Canvas2D 场景
 * ------------------------------------------------------------------ */

export interface Canvas2DRenderer {
  /** 缓冲重建时调用：缓存渐变 / 重排粒子 */
  resize?(ctx: CanvasRenderingContext2D, frame: SceneFrame): void;
  /** 每帧调用；不要在这里创建对象或闭包 */
  render(ctx: CanvasRenderingContext2D, frame: SceneFrame): void;
  dispose?(): void;
}

export type Canvas2DRendererFactory = (
  ctx: CanvasRenderingContext2D,
  params: ParamBag,
) => Canvas2DRenderer;

class CanvasScene extends BaseScene {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly renderer: Canvas2DRenderer;

  constructor(
    canvas: HTMLCanvasElement,
    specs: SceneParamSpec[],
    ctx: CanvasRenderingContext2D,
    factory: Canvas2DRendererFactory,
  ) {
    super(canvas, specs);
    this.ctx = ctx;
    this.renderer = factory(ctx, this.params);
    this.handleResize();
    this.start();
  }

  protected handleResize(): void {
    const f = this.frame;
    const ctx = this.ctx;
    ctx.setTransform(f.dpr, 0, 0, f.bufferHeight / f.cssHeight, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality =
      this.aaMode === "msaa8" || this.aaMode === "msaa4"
        ? "high"
        : this.aaMode === "msaa2"
          ? "medium"
          : "low";
    if (this.renderer.resize) this.renderer.resize(ctx, f);
  }

  protected render(frame: SceneFrame): void {
    this.renderer.render(this.ctx, frame);
  }

  protected dispose(): void {
    if (this.renderer.dispose) this.renderer.dispose();
  }
}

class NoopScene implements SceneInstance {
  setParams(_params: SceneParams): void {
    /* 占位：上下文不可用时静默降级 */
  }
  setPointer(_nx: number, _ny: number): void {
    /* 占位 */
  }
  setPaused(_paused: boolean): void {
    /* 占位 */
  }
  setFpsCap(_fps: number): void {
    /* 占位 */
  }
  resize(_cssWidth: number, _cssHeight: number, _dpr: number): void {
    /* 占位 */
  }
  destroy(): void {
    /* 占位 */
  }
}

export function createCanvasScene(
  canvas: HTMLCanvasElement,
  specs: SceneParamSpec[],
  factory: Canvas2DRendererFactory,
): SceneInstance {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return new NoopScene();
  return new CanvasScene(canvas, specs, ctx, factory);
}

/** WebGL 失败时的兜底：会呼吸的径向渐变，复用餐 params 的 colorA / colorB */
function createFallbackScene(
  canvas: HTMLCanvasElement,
  specs: SceneParamSpec[],
): SceneInstance {
  return createCanvasScene(canvas, specs, (ctx, params) => {
    let gradient: CanvasGradient | null = null;
    let gradientKey = "";

    const rebuild = (frame: SceneFrame): void => {
      const colorA = params.str("colorA", "#7c3aed");
      const colorB = params.str("colorB", "#22d3ee");
      const key = `${frame.cssWidth}x${frame.cssHeight}:${colorA}:${colorB}`;
      if (key === gradientKey && gradient) return;
      gradientKey = key;
      const cx = frame.cssWidth * 0.5;
      const cy = frame.cssHeight * 0.52;
      const radius = Math.max(frame.cssWidth, frame.cssHeight) * 0.9;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      g.addColorStop(0, hexToCss(colorB, 0.85));
      g.addColorStop(0.42, hexToCss(colorA, 0.55));
      g.addColorStop(0.78, shadeHex(colorA, 0.35, 0.9));
      g.addColorStop(1, "#05060d");
      gradient = g;
    };

    return {
      resize(_ctx, frame) {
        rebuild(frame);
      },
      render(c, frame) {
        c.setTransform(frame.dpr, 0, 0, frame.bufferHeight / frame.cssHeight, 0, 0);
        c.globalAlpha = 1;
        c.globalCompositeOperation = "source-over";
        c.fillStyle = "#05060d";
        c.fillRect(0, 0, frame.cssWidth, frame.cssHeight);
        if (!gradient) return;
        const breathe = 1 + 0.06 * Math.sin(frame.time * 0.42);
        const cx = frame.cssWidth * 0.5;
        const cy = frame.cssHeight * 0.52;
        c.save();
        c.translate(cx, cy);
        c.scale(breathe, breathe);
        c.translate(-cx, -cy);
        c.fillStyle = gradient;
        c.fillRect(
          -frame.cssWidth,
          -frame.cssHeight,
          frame.cssWidth * 3,
          frame.cssHeight * 3,
        );
        c.restore();
      },
    };
  });
}

/* ------------------------------------------------------------------ *
 * 便捷挂载
 * ------------------------------------------------------------------ */

/**
 * 创建场景实例、套用默认参数，并用 ResizeObserver 跟随 canvas 的 CSS 尺寸自动 resize。
 * canvas.ownerDocument.defaultView 可能不存在，这里全部做了防空。
 */
export function mountScene(
  preset: ScenePreset,
  canvas: HTMLCanvasElement,
  params?: SceneParams,
  options?: SceneMountOptions,
): SceneInstance {
  let instance: SceneInstance;
  activeMountOptions = options;
  try {
    instance = preset.create(canvas);
  } finally {
    activeMountOptions = undefined;
  }

  const initial: SceneParams = {};
  for (const spec of preset.params) initial[spec.key] = spec.default;
  if (params) {
    for (const key of Object.keys(params)) initial[key] = params[key];
  }
  instance.setParams(initial);

  const doc = canvas.ownerDocument;
  const view = doc ? doc.defaultView : null;
  const readDpr = (): number => {
    if (!view) return 1;
    const ratio = view.devicePixelRatio;
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  };

  const measure = (): void => {
    const width = canvas.clientWidth || canvas.getBoundingClientRect().width || 1;
    const height = canvas.clientHeight || canvas.getBoundingClientRect().height || 1;
    instance.resize(width, height, readDpr());
  };

  measure();

  let observer: ResizeObserver | null = null;
  const ObserverCtor: typeof ResizeObserver | null =
    typeof ResizeObserver === "function" ? ResizeObserver : null;
  if (ObserverCtor) {
    observer = new ObserverCtor(() => {
      measure();
    });
    try {
      observer.observe(canvas, { box: "device-pixel-content-box" });
    } catch {
      observer.observe(canvas);
    }
  }

  if (view) {
    view.addEventListener("resize", measure);
    view.addEventListener("orientationchange", measure);
  }

  const originalDestroy = instance.destroy.bind(instance);
  let destroyed = false;
  instance.destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (view) {
      view.removeEventListener("resize", measure);
      view.removeEventListener("orientationchange", measure);
    }
    originalDestroy();
  };

  return instance;
}
