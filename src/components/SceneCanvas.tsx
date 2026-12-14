// 场景动画画布：卡片缩略图、详情预览与桌面壁纸共用

import { useEffect, useRef, useState } from "react";
import {
  findPreset,
  mountScene,
  type AntiAliasingMode,
  type SceneInstance,
  type SceneParams,
} from "../scene";
import { cx } from "./ui";

export function SceneCanvas({
  preset,
  params,
  fps = 24,
  className,
  interactive = false,
  paused = false,
  active = true,
  quality = "preview",
  displayPixels,
  antiAliasing = "none",
  onInstance,
}: {
  preset: string;
  params?: SceneParams | Record<string, unknown>;
  fps?: number;
  className?: string;
  interactive?: boolean;
  paused?: boolean;
  /** 预览卡片默认在悬停或选中时才启动连续动画，闲置时仅保留饱满首帧（0 持续 GPU 开销） */
  active?: boolean;
  /** preview: 低功耗 DPR≤2 + 离屏/隐藏自动停帧；wallpaper: 全品质桌面渲染 */
  quality?: "preview" | "wallpaper";
  displayPixels?: { width: number; height: number };
  /** 桌面壁纸空间超采样 */
  antiAliasing?: AntiAliasingMode;
  /** 暴露实例给上层直接驱动 pointer / capture，避免 React 高频重渲染 */
  onInstance?: (instance: SceneInstance | null) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const inst = useRef<SceneInstance | null>(null);
  const onInstanceRef = useRef(onInstance);
  onInstanceRef.current = onInstance;

  const [inView, setInView] = useState(true);
  const [docVisible, setDocVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState !== "hidden",
  );

  // 预览模式：离屏或面板隐藏到托盘时自动停帧，释放 GPU 与 CPU
  useEffect(() => {
    if (quality === "wallpaper") return;
    const onVis = () => setDocVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [quality]);

  useEffect(() => {
    if (quality === "wallpaper") return;
    const canvas = ref.current;
    if (!canvas || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.02 },
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [quality]);

  const effectivePaused =
    paused || (quality === "preview" && (!active || !inView || !docVisible));

  useEffect(() => {
    const canvas = ref.current;
    const presetDef = findPreset(preset);
    if (!canvas || !presetDef) return;
    const isPreview = quality === "preview";
    const instance = mountScene(presetDef, canvas, (params ?? {}) as SceneParams, {
      maxDpr: isPreview ? 2 : 4,
      displayPixels: isPreview ? undefined : displayPixels,
      powerPreference: isPreview ? "low-power" : "default",
      listenPointer: false,
      initialTime: isPreview ? 3.8 : 0,
      initialPaused: effectivePaused,
      antiAliasing: isPreview ? "none" : antiAliasing,
    });
    instance.setFpsCap(fps);
    inst.current = instance;
    onInstanceRef.current?.(instance);
    return () => {
      onInstanceRef.current?.(null);
      instance.destroy();
      inst.current = null;
    };
    // fps / params / paused / antiAliasing 通过下方独立 effect 热更新，避免重建 WebGL 上下文闪烁
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, quality, displayPixels?.width, displayPixels?.height]);

  useEffect(() => {
    if (quality === "wallpaper") {
      inst.current?.setAntiAliasing?.(antiAliasing);
    }
  }, [antiAliasing, quality]);

  useEffect(() => {
    inst.current?.setFpsCap(fps);
  }, [fps]);

  useEffect(() => {
    if (params) inst.current?.setParams(params as SceneParams);
  }, [params]);

  useEffect(() => {
    inst.current?.setPaused(effectivePaused);
  }, [effectivePaused]);

  useEffect(() => {
    if (!interactive) return;
    const onMove = (e: PointerEvent) => {
      const canvas = ref.current;
      if (!canvas || !inst.current) return;
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      inst.current.setPointer(
        Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
        Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
      );
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [interactive]);

  return (
    <canvas
      key={`${preset}:${quality}`}
      ref={ref}
      aria-hidden="true"
      className={cx("block h-full w-full", className)}
      style={{ display: "block" }}
    />
  );
}
