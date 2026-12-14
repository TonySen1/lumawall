/**
 * LumaWall 场景动画壁纸引擎 —— 公共类型与预设注册表。
 * 纯 TypeScript + 原生 DOM API，零第三方依赖。
 */
import { PRESETS } from "./presets.ts";

/** 参数值允许的类型 */
export type SceneParamValue = number | string | boolean;

/** 一组场景参数（允许只给出子集） */
export type SceneParams = Record<string, SceneParamValue>;

/** 单个可调参数的元信息，供 UI 自动生成控件 */
export interface SceneParamSpec {
  key: string;
  label: string;
  kind: "number" | "color" | "bool";
  min?: number;
  max?: number;
  step?: number;
  default: SceneParamValue;
}

/** 一个场景预设 */
export interface ScenePreset {
  /** 稳定英文 id，如 "aurora" */
  id: string;
  /** 中文名，如 "极光穹顶" */
  name: string;
  /** 一行中文说明，<= 24 字 */
  summary: string;
  /** #rrggbb，用于 UI 卡片色调 */
  accent: string;
  /** 如 ["粒子","冷色"] */
  tags: string[];
  /** 3-5 个可调参数，第一个参数建议是主色 colorA */
  params: SceneParamSpec[];
  create(canvas: HTMLCanvasElement): SceneInstance;
}

/** 抗锯齿档位 */
export type AntiAliasingMode = "none" | "msaa2" | "msaa4" | "msaa8";

/** 场景挂载选项：允许预览卡片按低功耗/低 DPR/首帧静止模式运行 */
export interface SceneMountOptions {
  /** 桌面窗口所属显示器的物理像素尺寸，避免 Windows 分数缩放取整误差 */
  displayPixels?: { width: number; height: number };
  /** 未传显示器尺寸时的基础 DPR 上限 */
  maxDpr?: number;
  /** WebGL 功耗倾向（预览卡片使用 low-power 避免唤醒独立显卡） */
  powerPreference?: WebGLPowerPreference;
  /** 是否在 canvas 上自动监听 pointermove（非交互预览关闭以减少监听） */
  listenPointer?: boolean;
  /** 初始渲染时间偏移（秒），让静止预览帧也停在饱满美观的时刻 */
  initialTime?: number;
  /** 挂载后仅绘制首帧并暂停（悬停或激活时再恢复 rAF） */
  initialPaused?: boolean;
  /** 抗锯齿档位（沿用历史配置键，调整空间超采样） */
  antiAliasing?: AntiAliasingMode;
}

/** 场景运行时实例 */
export interface SceneInstance {
  /** 任意子集，缺省用 spec.default */
  setParams(params: SceneParams): void;
  /** 归一化 0..1，用于视差 / 鼠标交互 */
  setPointer(nx: number, ny: number): void;
  /** true 时停止 rAF 但保留最后一帧 */
  setPaused(paused: boolean): void;
  /** 30 / 60 / 120 之类，<=0 表示不限 */
  setFpsCap(fps: number): void;
  /** 实时切换抗锯齿档位（原生 / 轻度 / 精细 / 极致） */
  setAntiAliasing?(mode: AntiAliasingMode): void;
  /** 实时注入音频能量（0..1），用于声波类场景响应系统音频 */
  setAudio?(level: number, bass: number, mid: number, treble: number): void;
  /** CSS 尺寸 + 设备像素比，内部会夹到 maxDpr 以内 */
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  /** 同步渲染当前帧并导出截图 DataURL（无需开启 preserveDrawingBuffer） */
  captureDataUrl?(mime?: string, quality?: number): string | null;
  /** 移除监听、停 loop、释放 gl 资源 */
  destroy(): void;
}

export { PRESETS };

/** 按 id 查预设 */
export function findPreset(id: string): ScenePreset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

/** 取某预设的全部默认参数 */
export function defaultParams(preset: ScenePreset): SceneParams {
  const result: SceneParams = {};
  for (const spec of preset.params) {
    result[spec.key] = spec.default;
  }
  return result;
}
