import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getPayload, listen, saveThumbnail } from "../lib/api";
import type { AntiAliasingMode, Payload, SceneParamValue } from "../lib/types";
import type { SceneInstance } from "../scene";
import { SceneCanvas } from "../components/SceneCanvas";

function objectFit(fit: string): "cover" | "contain" | "fill" {
  if (fit === "contain") return "contain";
  if (fit === "stretch") return "fill";
  return "cover";
}

export function WallpaperRoot() {
  const monitor = useMemo(() => {
    const p = new URLSearchParams(window.location.search).get("monitor");
    return p ? decodeURIComponent(p) : "";
  }, []);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [paused, setPaused] = useState(true);
  const [fps, setFps] = useState(60);
  const [forceMute, setForceMute] = useState(false);
  const [antiAliasing, setAntiAliasing] = useState<AntiAliasingMode>("none");

  // 指针更新不触发 React 重渲染。
  const webFrame = useRef<HTMLIFrameElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const sceneInstRef = useRef<SceneInstance | null>(null);
  const capturedIdRef = useRef<string | null>(null);
  const payloadRef = useRef<Payload | null>(null);
  payloadRef.current = payload;

  // 初次拉取 + 后续推送
  useEffect(() => {
    let alive = true;
    const unsubs: Array<() => void> = [];

    const register = <T,>(event: string, fn: (p: T) => void) => {
      void listen<T>(event, fn).then((un) => {
        if (alive) unsubs.push(un);
        else un();
      });
    };

    void getPayload(monitor).then((p) => {
      if (alive && p) {
        setPayload(p);
        setPaused(p.paused);
        setFps(p.fps);
        setForceMute(Boolean(p.force_mute));
        setAntiAliasing(p.anti_aliasing ?? "none");
      }
    });

    register<Payload>("lw:payload", (p) => {
      if (p.monitor !== monitor) return;
      setPayload(p);
      setPaused(p.paused);
      setFps(p.fps);
      setForceMute(Boolean(p.force_mute));
      setAntiAliasing(p.anti_aliasing ?? "none");
      if (capturedIdRef.current !== p.wallpaper_id) {
        capturedIdRef.current = null;
      }
    });

    register<{
      paused: boolean;
      fps: number;
      forceMute?: boolean;
      antiAliasing?: AntiAliasingMode;
    }>("lw:runtime", (r) => {
      setPaused(r.paused);
      setFps(r.fps);
      if (typeof r.forceMute === "boolean") setForceMute(r.forceMute);
      if (r.antiAliasing) setAntiAliasing(r.antiAliasing);
    });

    register<{ x: number; y: number }>("lw:pointer", (pt) => {
      if (payloadRef.current?.kind === "web") {
        lastPointer.current = pt;
        if (webFrame.current) sendPointer(webFrame.current, pt);
        return;
      }
      sceneInstRef.current?.setPointer(pt.x, pt.y);
    });
    register<{ x: number; y: number }>("lw:click", (pt) => {
      if (payloadRef.current?.kind === "web" && webFrame.current) {
        sendPointer(webFrame.current, pt, "lw:click");
      }
    });

    return () => {
      alive = false;
      unsubs.forEach((u) => u());
    };
  }, [monitor]);

  // 等真正的壁纸内容完成首两帧合成后再通知后端显示窗口（消除白屏闪烁）
  const shownRef = useRef(false);
  useEffect(() => {
    if (!payload || !payload.kind || shownRef.current) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        shownRef.current = true;
        void invoke("wallpaper_ready").catch(() => {});
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [payload]);

  const capture = useCallback(async (dataUrl: string) => {
    const current = payloadRef.current;
    const id = current?.wallpaper_id;
    if (!id || current?.thumbnail_hint || capturedIdRef.current === id) return;
    capturedIdRef.current = id;
    try {
      await saveThumbnail(id, dataUrl);
    } catch {
      /* 缩略图失败不影响壁纸播放 */
    }
  }, []);

  const handleSceneInstance = useCallback((inst: SceneInstance | null) => {
    sceneInstRef.current = inst;
  }, []);

  if (!payload || !payload.kind) {
    return <div className="h-full w-full bg-ink-950" />;
  }

  const effectiveMuted = payload.muted || forceMute;

  if (payload.kind === "scene" && payload.scene_preset) {
    return (
      <SceneWallpaper
        key={payload.scene_preset}
        displayPixels={{ width: payload.width, height: payload.height }}
        wallpaperId={payload.wallpaper_id ?? payload.scene_preset}
        preset={payload.scene_preset}
        params={payload.scene_params as Record<string, SceneParamValue>}
        paused={paused}
        fps={fps}
        antiAliasing={antiAliasing}
        hasThumb={Boolean(payload.thumbnail_hint)}
        sceneInstRef={sceneInstRef}
        onInstance={handleSceneInstance}
        onCapture={capture}
      />
    );
  }

  if ((payload.kind === "video" || payload.kind === "image") && payload.media_url) {
    return (
      <MediaWallpaper
        key={`${payload.wallpaper_id ?? ""}:${payload.media_url}`}
        payload={payload}
        muted={effectiveMuted}
        paused={paused}
        onCapture={capture}
        isImage={payload.kind === "image"}
      />
    );
  }

  if (payload.web_url) {
    return (
      <WebWallpaper
        key={payload.web_url}
        url={payload.web_url}
        frameRef={webFrame}
        pointer={payload.kind === "web" ? lastPointer : null}
        muted={effectiveMuted}
        volume={payload.volume}
        paused={paused}
      />
    );
  }

  return <div className="h-full w-full bg-ink-950" />;
}

function sendPointer(frame: HTMLIFrameElement, pt: { x: number; y: number }, type: "lw:pointer" | "lw:click" = "lw:pointer") {
  frame.contentWindow?.postMessage({ type, x: pt.x, y: pt.y }, new URL(frame.src).origin);
}

function WebWallpaper({
  frameRef,
  pointer,
  url,
  muted,
  volume,
  paused,
}: {
  url: string;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  pointer: React.RefObject<{ x: number; y: number } | null> | null;
  muted: boolean;
  volume: number;
  paused: boolean;
}) {
  const syncAudio = useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: "lw:audio", muted, volume, paused }, "*");
    } catch {
      /* 忽略跨域错误 */
    }
  }, [frameRef, muted, volume, paused]);

  useEffect(() => {
    syncAudio();
  }, [syncAudio]);

  return (
    <iframe
      ref={frameRef}
      src={url}
      title="wallpaper"
      className="h-full w-full border-0 bg-ink-950"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      allow="autoplay; fullscreen"
      onLoad={(event) => {
        syncAudio();
        if (!paused && pointer?.current) sendPointer(event.currentTarget, pointer.current);
      }}
    />
  );
}

function SceneWallpaper({
  displayPixels,
  wallpaperId,
  preset,
  params,
  paused,
  fps,
  antiAliasing,
  hasThumb,
  sceneInstRef,
  onInstance,
  onCapture,
}: {
  displayPixels: { width: number; height: number };
  wallpaperId: string;
  preset: string;
  params: Record<string, SceneParamValue>;
  paused: boolean;
  fps: number;
  antiAliasing: AntiAliasingMode;
  hasThumb: boolean;
  sceneInstRef: React.MutableRefObject<SceneInstance | null>;
  onInstance: (inst: SceneInstance | null) => void;
  onCapture: (dataUrl: string) => void;
}) {
  // 仅当尚无缩略图时截取一次封面（稳定依赖，不会被指针更新打断）
  useEffect(() => {
    if (hasThumb) return;
    const timer = window.setTimeout(() => {
      const dataUrl = sceneInstRef.current?.captureDataUrl?.("image/jpeg", 0.82);
      if (dataUrl) onCapture(dataUrl);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [wallpaperId, hasThumb, sceneInstRef, onCapture]);

  return (
    <div className="h-full w-full overflow-hidden bg-ink-950">
      <SceneCanvas
        preset={preset}
        params={params}
        fps={fps}
        antiAliasing={antiAliasing}
        quality="wallpaper"
        displayPixels={displayPixels}
        interactive={false}
        paused={paused}
        onInstance={onInstance}
      />
    </div>
  );
}

function MediaWallpaper({
  payload,
  muted,
  paused,
  onCapture,
  isImage,
}: {
  payload: Payload;
  muted: boolean;
  paused: boolean;
  onCapture: (dataUrl: string) => void;
  isImage: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted;
    el.volume = muted ? 0 : Math.min(1, Math.max(0, payload.volume));
  }, [muted, payload.volume]);

  useEffect(() => {
    const el = ref.current;
    if (!el || isImage) return;
    if (paused) el.pause();
    else void el.play().catch(() => {});
  }, [paused, isImage, ready]);

  useEffect(() => {
    const el = ref.current;
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    };
  }, []);

  const captureVideo = () => {
    const video = ref.current;
    if (isImage || !video || !readyRef.current || payload.thumbnail_hint) return;
    if (video.readyState < 2 || video.videoWidth === 0) return;
    try {
      const canvas = document.createElement("canvas");
      const w = video.videoWidth || 1280;
      const h = video.videoHeight || 720;
      canvas.width = Math.min(640, w);
      canvas.height = Math.round((canvas.width / w) * h);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      onCapture(canvas.toDataURL("image/jpeg", 0.8));
    } catch {
      /* 忽略 */
    }
  };

  const fit = objectFit(payload.fit);

  if (isImage) {
    return (
      <img
        src={payload.media_url ?? ""}
        alt=""
        className="h-full w-full bg-ink-950"
        style={{ objectFit: fit }}
        draggable={false}
        onLoad={(e) => {
          if (payload.thumbnail_hint) return;
          const img = e.currentTarget;
          try {
            const canvas = document.createElement("canvas");
            const w = img.naturalWidth || 1280;
            const h = img.naturalHeight || 720;
            canvas.width = Math.min(640, w);
            canvas.height = Math.round((canvas.width / w) * h);
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            onCapture(canvas.toDataURL("image/jpeg", 0.8));
          } catch {
            /* 忽略 */
          }
        }}
      />
    );
  }

  return (
    <video
      ref={ref}
      src={payload.media_url ?? ""}
      className="h-full w-full bg-ink-950"
      style={{ objectFit: fit }}
      autoPlay={!paused}
      loop
      preload="auto"
      muted={muted}
      playsInline
      crossOrigin="anonymous"
      onLoadedData={() => {
        readyRef.current = true;
        setReady(true);
        if (!payload.thumbnail_hint) {
          if (timerRef.current !== null) window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(captureVideo, 1000);
        }
      }}
      onError={() => setReady(false)}
    />
  );
}
