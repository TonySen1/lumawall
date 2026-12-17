import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getPayload, listen, saveThumbnail, setAudioConsumer } from "../lib/api";
import type { AntiAliasingMode, AudioSpectrumEvent, Payload, SceneParamValue } from "../lib/types";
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
  const [webAudioSubscribed, setWebAudioSubscribed] = useState(false);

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

    register<{ x: number; y: number; buttons?: number }>("lw:pointer", (pt) => {
      if (payloadRef.current?.kind === "web") {
        lastPointer.current = { x: pt.x, y: pt.y };
        if (webFrame.current) {
          postToWebFrame(webFrame.current, {
            type: "lw:pointer",
            x: pt.x,
            y: pt.y,
            buttons: pt.buttons ?? 0,
          });
        }
        return;
      }
      sceneInstRef.current?.setPointer(pt.x, pt.y);
    });
    register<{ x: number; y: number }>("lw:pointerdown", (pt) => {
      if (payloadRef.current?.kind === "web" && webFrame.current) {
        postToWebFrame(webFrame.current, { type: "lw:pointerdown", x: pt.x, y: pt.y });
      }
    });
    register<{ x: number; y: number; click?: boolean }>("lw:pointerup", (pt) => {
      if (payloadRef.current?.kind === "web" && webFrame.current) {
        postToWebFrame(webFrame.current, {
          type: "lw:pointerup",
          x: pt.x,
          y: pt.y,
          click: Boolean(pt.click),
        });
      }
    });
    register<{ x: number; y: number }>("lw:click", (pt) => {
      if (payloadRef.current?.kind === "web" && webFrame.current) {
        postToWebFrame(webFrame.current, { type: "lw:click", x: pt.x, y: pt.y });
      }
    });
    register<{ x: number; y: number; deltaX: number; deltaY: number }>("lw:wheel", (ev) => {
      if (payloadRef.current?.kind === "web" && webFrame.current) {
        postToWebFrame(webFrame.current, {
          type: "lw:wheel",
          x: ev.x,
          y: ev.y,
          deltaX: ev.deltaX,
          deltaY: ev.deltaY,
        });
      }
    });
    register<AudioSpectrumEvent>("lw:audio-spectrum", (ev) => {
      const cur = payloadRef.current;
      if (!cur) return;
      if (cur.kind === "scene" && cur.scene_preset === "waves") {
        sceneInstRef.current?.setAudio?.(ev.level, ev.bass, ev.mid, ev.treble);
      } else if (cur.kind === "web" && webFrame.current?.contentWindow) {
        try {
          webFrame.current.contentWindow.postMessage(
            { type: "lw:audio-spectrum", data: ev.bands },
            "*",
          );
        } catch {
          /* 忽略跨域错误 */
        }
      }
    });

    return () => {
      alive = false;
      unsubs.forEach((u) => u());
    };
  }, [monitor]);

  useEffect(() => {
    setWebAudioSubscribed(false);
  }, [payload?.web_url, payload?.audio_reload_seq]);

  const capture = useCallback(async (dataUrl: string) => {
    const current = payloadRef.current;
    const id = current?.wallpaper_id;
    if (!id || current?.thumbnail_hint || capturedIdRef.current === id) return;
    capturedIdRef.current = id;
    try {
      await saveThumbnail(id, dataUrl);
    } catch {
      capturedIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!webFrame.current || e.source !== webFrame.current.contentWindow) return;
      const data = e.data as { type?: string; active?: boolean; dataUrl?: string } | null;
      if (data?.type === "lw:audio-subscribe") {
        setWebAudioSubscribed(Boolean(data.active));
      } else if (
        data?.type === "lw:thumb" &&
        typeof data.dataUrl === "string" &&
        data.dataUrl.startsWith("data:image/")
      ) {
        void capture(data.dataUrl);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [capture]);

  const wantsAudio =
    !paused &&
    ((payload?.kind === "scene" && payload.scene_preset === "waves") ||
      (payload?.kind === "web" && webAudioSubscribed));

  useEffect(() => {
    void setAudioConsumer(wantsAudio);
    return () => {
      if (wantsAudio) void setAudioConsumer(false);
    };
  }, [wantsAudio]);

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

  const handleSceneInstance = useCallback((inst: SceneInstance | null) => {
    sceneInstRef.current = inst;
  }, []);

  if (!payload || !payload.kind) {
    const saver = new URLSearchParams(window.location.search).has("saver");
    return <div className={saver ? "h-full w-full bg-black" : "h-full w-full bg-ink-950"} />;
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
    const reloadSuffix = payload.kind === "video" ? `:${payload.audio_reload_seq ?? 0}` : "";
    return (
      <MediaWallpaper
        key={`${payload.wallpaper_id ?? ""}:${payload.media_url}${reloadSuffix}`}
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
        key={`${payload.web_url}:${payload.audio_reload_seq ?? 0}`}
        url={payload.web_url}
        frameRef={webFrame}
        pointer={payload.kind === "web" ? lastPointer : null}
        webProps={payload.web_props ?? null}
        hasThumb={Boolean(payload.thumbnail_hint)}
        muted={effectiveMuted}
        volume={payload.volume}
        paused={paused}
      />
    );
  }

  return <div className="h-full w-full bg-ink-950" />;
}

function postToWebFrame(frame: HTMLIFrameElement, msg: Record<string, unknown>) {
  const win = frame.contentWindow;
  if (!win) return;
  let origin = "*";
  try {
    origin = new URL(frame.src).origin;
  } catch {
    origin = "*";
  }
  try {
    win.postMessage(msg, origin);
  } catch {
    /* 忽略跨域错误 */
  }
}

function WebWallpaper({
  frameRef,
  pointer,
  url,
  webProps,
  hasThumb,
  muted,
  volume,
  paused,
}: {
  url: string;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  pointer: React.RefObject<{ x: number; y: number } | null> | null;
  webProps?: Record<string, { value: unknown }> | null;
  hasThumb: boolean;
  muted: boolean;
  volume: number;
  paused: boolean;
}) {
  const prevWebPropsRef = useRef<Record<string, { value: unknown }> | null>(null);
  const loadedRef = useRef(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    loadedRef.current = false;
  }, [url]);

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

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !loadedRef.current) return;
    const prev = prevWebPropsRef.current ?? {};
    const curr = webProps ?? {};
    const diff: Record<string, { value: unknown }> = {};
    for (const [k, v] of Object.entries(curr)) {
      if (JSON.stringify(prev[k]) !== JSON.stringify(v)) {
        diff[k] = v;
      }
    }
    if (Object.keys(diff).length > 0) {
      postToWebFrame(frame, { type: "lw:we-props", props: diff });
    }
    prevWebPropsRef.current = curr;
  }, [frameRef, webProps]);

  useEffect(() => {
    if (!loaded || hasThumb || paused) return;
    const frame = frameRef.current;
    if (!frame) return;
    const timer = window.setTimeout(() => {
      postToWebFrame(frame, { type: "lw:capture-thumb" });
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [frameRef, hasThumb, loaded, paused]);

  return (
    <iframe
      ref={frameRef}
      src={url}
      title="wallpaper"
      className="h-full w-full border-0 bg-ink-950"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      allow="autoplay; fullscreen"
      onLoad={(event) => {
        loadedRef.current = true;
        setLoaded(true);
        prevWebPropsRef.current = webProps ?? {};
        syncAudio();
        if (!paused && pointer?.current) {
          postToWebFrame(event.currentTarget, {
            type: "lw:pointer",
            x: pointer.current.x,
            y: pointer.current.y,
            buttons: 0,
          });
        }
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
