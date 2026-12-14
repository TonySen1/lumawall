/**
 * LumaWall 场景动画壁纸引擎入口。
 *
 * 用法：
 *   import { findPreset, mountScene } from "@/scene";
 *   const instance = mountScene(findPreset("aurora")!, canvas);
 *   // 切换/卸载时 instance.destroy()
 */
export type {
  AntiAliasingMode,
  SceneInstance,
  SceneMountOptions,
  SceneParamSpec,
  SceneParamValue,
  SceneParams,
  ScenePreset,
} from "./types.ts";
export { PRESETS, defaultParams, findPreset } from "./types.ts";

export {
  clamp01,
  createCanvasScene,
  createShaderScene,
  hexToCss,
  hexToRgb,
  mountScene,
  ParamBag,
  rgbToCss,
  shadeHex,
} from "./engine.ts";
export type {
  Canvas2DRenderer,
  Canvas2DRendererFactory,
  RGB,
  SceneFrame,
  ShaderSceneConfig,
  UniformSpec,
} from "./engine.ts";
