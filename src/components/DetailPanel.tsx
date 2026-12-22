import { t } from "../lib/i18n";
import { translateWeText } from "../lib/weI18n";
import { Interactions } from "./Interactions";
import { useContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  assign,
  getWebProperties,
  removeWallpaper,
  revealWallpaperSource,
  updateSettings,
  updateWallpaper,
} from "../lib/api";
import type { AppState, Wallpaper, WeProperty } from "../lib/types";
import { KIND_LABEL } from "../lib/types";
import { findPreset } from "../scene";
import type { ToastTone } from "./Toasts";
import { SceneCanvas } from "./SceneCanvas";
import { PanelVisible, WallpaperPreview, KindIcon } from "./WallpaperCard";
import {
  IconCheck,
  IconExternal,
  IconMonitor,
  IconPlay,
  IconPause,
  IconRestore,
  IconTrash,
  IconVolume,
  IconX,
} from "./icons";
import { Badge, Button, Field, IconButton, Segmented, Slider, TextInput, Toggle, cx } from "./ui";

const videoResolutionCache = new Map<string, { width: number; height: number }>();

function weColorToHex(raw: string): string {
  const parts = raw
    .trim()
    .split(/\s+/)
    .map((n) => Number(n));
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) {
    return "#ffffff";
  }
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(parts[0])}${toByte(parts[1])}${toByte(parts[2])}`;
}

function hexToWeColor(hex: string): string {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return "1 1 1";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (![r, g, b].every(Number.isFinite)) return "1 1 1";
  const fmt = (n: number) => Number(n.toFixed(4)).toString();
  return `${fmt(r)} ${fmt(g)} ${fmt(b)}`;
}

export function DetailPanel({
  state,
  wallpaper,
  onClose,
  onApply,
  onRefresh,
  onNotify,
  onRemoved,
}: {
  state: AppState;
  wallpaper: Wallpaper;
  onClose: () => void;
  onApply: (wp: Wallpaper, monitorKey: string | null) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (text: string, tone?: ToastTone) => void;
  onRemoved: () => void;
}) {
  const { reduced } = useContext(Interactions);
  const visible = useContext(PanelVisible);
  const [previewPaused, setPreviewPaused] = useState(reduced || state.runtime.paused);
  useEffect(() => {
    if (reduced) setPreviewPaused(true);
  }, [reduced]);
  const drawer = useRef<HTMLElement>(null);
  const cancelName = useRef(false);
  const [name, setName] = useState(wallpaper.name);
  const [volume, setVolume] = useState(wallpaper.volume);
  const [params, setParams] = useState<Record<string, unknown>>(
    (wallpaper.scene?.params ?? {}) as Record<string, unknown>,
  );
  const [webProps, setWebProps] = useState<Record<string, unknown>>(
    (wallpaper.web_props ?? {}) as Record<string, unknown>,
  );
  const [weProperties, setWeProperties] = useState<WeProperty[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setName(wallpaper.name);
    setVolume(wallpaper.volume);
    setParams((wallpaper.scene?.params ?? {}) as Record<string, unknown>);
    setWebProps((wallpaper.web_props ?? {}) as Record<string, unknown>);
    setConfirmDelete(false);
  }, [wallpaper.id]);

  useEffect(() => {
    let cancelled = false;
    if (wallpaper.kind !== "web") {
      setWeProperties([]);
      return;
    }
    void getWebProperties(wallpaper.id)
      .then((list) => {
        if (!cancelled) setWeProperties(list);
      })
      .catch(() => {
        if (!cancelled) setWeProperties([]);
      });
    return () => {
      cancelled = true;
    };
  }, [wallpaper.id, wallpaper.kind, wallpaper.updated_at]);

  // 防抖写盘：拖动滑块 / 拾色器时本地预览 0ms 响应，后端落盘与桌面同步防抖合并
  const pendingPatchRef = useRef<Record<string, unknown> | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  const videoCacheKey =
    wallpaper.kind === "video" && !wallpaper.missing
      ? `${wallpaper.id}:${wallpaper.source}`
      : "";
  const videoSrc = useMemo(() => {
    if (!videoCacheKey || !state.media.base) return null;
    return `${state.media.base}/m/${encodeURIComponent(wallpaper.id)}?preview=1&meta=1`;
  }, [videoCacheKey, state.media.base, wallpaper.id]);
  const [videoRes, setVideoRes] = useState<{ width: number; height: number } | null>(() =>
    videoCacheKey ? (videoResolutionCache.get(videoCacheKey) ?? null) : null,
  );

  useEffect(() => {
    if (!visible) return;
    if (!videoCacheKey || !videoSrc) {
      setVideoRes(null);
      return;
    }
    const cached = videoResolutionCache.get(videoCacheKey);
    if (cached) {
      setVideoRes(cached);
      return;
    }

    let cancelled = false;
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.removeAttribute("src");
        video.load();
      } catch {
        /* 忽略清理异常 */
      }
    };

    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const res = { width: video.videoWidth, height: video.videoHeight };
        videoResolutionCache.set(videoCacheKey, res);
        if (!cancelled) setVideoRes(res);
      }
      cleanup();
    };
    video.onerror = () => {
      if (!cancelled) setVideoRes(null);
      cleanup();
    };
    video.src = videoSrc;

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [videoCacheKey, videoSrc, visible]);

  const preset = useMemo(
    () => findPreset(wallpaper.scene?.preset ?? wallpaper.source),
    [wallpaper.scene?.preset, wallpaper.source],
  );

  useEffect(() => {
    const panel = drawer.current!;
    const previous = document.activeElement as HTMLElement | null;
    const media = matchMedia("(max-width: 1119px)");
    const siblings = [panel.parentElement!.querySelector("main"), panel.parentElement!.querySelector<HTMLElement>("aside")];
    const sync = () => {
      for (const el of siblings) if (el && el !== panel) el.inert = media.matches;
      if (media.matches || previous?.matches(":focus-visible")) panel.querySelector("button")?.focus();
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      for (const el of siblings) if (el) el.inert = false;
      if (document.activeElement === document.body || panel.contains(document.activeElement)) previous?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (confirmDelete) setConfirmDelete(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, confirmDelete]);

  const saveNow = useCallback(
    async (patch: Record<string, unknown>, quiet?: boolean) => {
      try {
        await updateWallpaper(wallpaper.id, patch);
        await onRefresh();
        if (!quiet) onNotify(t("已保存"), "ok");
      } catch (err) {
        onNotify(String(err), "err");
      }
    },
    [wallpaper.id, onRefresh, onNotify],
  );

  const scheduleSave = useCallback(
    (patch: Record<string, unknown>) => {
      pendingPatchRef.current = { ...(pendingPatchRef.current ?? {}), ...patch };
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        const toFlush = pendingPatchRef.current;
        pendingPatchRef.current = null;
        if (toFlush) void saveNow(toFlush, true);
      }, 140);
    },
    [saveNow],
  );

  // 卸载或切换壁纸前立刻把尚未落盘的防抖改动提交掉
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const toFlush = pendingPatchRef.current;
      pendingPatchRef.current = null;
      if (toFlush) {
        void updateWallpaper(wallpaper.id, toFlush).catch(() => {});
      }
    };
  }, [wallpaper.id]);

  const assignedMonitors = state.monitors.filter((m) => state.assignments[m.key] === wallpaper.id);
  const isActive = assignedMonitors.length > 0 && !state.runtime.desktop_hidden;
  const canRevealSource = wallpaper.kind !== "scene" && Boolean(wallpaper.source);

  const toggleMonitor = async (key: string, on: boolean) => {
    try {
      await assign(key, on ? wallpaper.id : null);
      await onRefresh();
    } catch (err) {
      onNotify(String(err), "err");
    }
  };

  return (
    <aside ref={drawer}
      className="anim-slide-in absolute right-0 top-0 z-30 flex h-full w-[368px] shrink-0 flex-col border-l border-line bg-drawer shadow-[var(--shadow-pop)] backdrop-blur-2xl min-[1120px]:static min-[1120px]:z-auto min-[1120px]:bg-drawer-static min-[1120px]:shadow-none"
      aria-label={t("{0} 详情", wallpaper.name)}
    >
      {/* 顶部栏 */}
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-chip text-brand-soft">
            <KindIcon kind={wallpaper.kind} size={13} />
          </span>
          <span className="font-medium text-text">{t("{0}详情", t(KIND_LABEL[wallpaper.kind]))}</span>
          {wallpaper.missing && <Badge tone="danger">{t("源文件丢失")}</Badge>}
        </div>
        <IconButton label={t("关闭详情 (Esc)")} onClick={onClose}>
          <IconX size={16} />
        </IconButton>
      </div>

      {/* 内容滚动区 */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-4">
        {/* 实时预览 + 主 CTA */}
        <div>
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[14px] border border-line bg-[#090912] shadow-[0_12px_32px_-16px_rgba(0,0,0,.6)]">
            {!visible ? null : wallpaper.kind === "scene" && preset ? (
              <SceneCanvas
                preset={preset.id}
                params={params}
                fps={30}
                active
                interactive
                quality="preview"
                paused={previewPaused}
              />
            ) : (
              <WallpaperPreview state={state} wallpaper={wallpaper} active fps={24} />
            )}
            {wallpaper.kind === "scene" && preset && (
              <IconButton label={previewPaused ? t("播放预览") : t("暂停预览")}
                className="absolute bottom-2 right-2 bg-ink-950/75 text-white backdrop-blur-md"
                onClick={() => setPreviewPaused(v => !v)}>
                {previewPaused ? <IconPlay size={13} /> : <IconPause size={13} />}
              </IconButton>
            )}
            {isActive && (
              <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-ok/40 bg-ink-950/65 px-2.5 py-[3px] text-[11px] font-medium text-ok backdrop-blur-md">
                <span className="live-dot h-1.5 w-1.5 rounded-full bg-ok" aria-hidden="true" />
                {t("正在桌面运行")}
              </span>
            )}
            {videoRes && (
              <span
                className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center rounded-full border border-white/18 bg-black/62 px-2.5 py-[3px] font-mono text-[11px] font-medium text-white/92 tabular-nums shadow-[0_4px_14px_-4px_rgba(0,0,0,.75)] backdrop-blur-md"
                title={t("视频分辨率 {0}×{1}", videoRes.width, videoRes.height)}
              >
                {videoRes.width}×{videoRes.height}
              </span>
            )}
          </div>

          <Button
            variant="primary"
            className="mt-3 w-full"
            icon={<IconPlay size={13} />}
            disabled={wallpaper.missing}
            onClick={() => void onApply(wallpaper, null)}
          >
            {state.monitors.length > 1 ? t("应用到全部显示器") : t("设为桌面壁纸")}
          </Button>
        </div>

        {/* 名称 */}
        <div className="surface-card rounded-[14px] p-3.5">
          <Field label={t("壁纸名称")}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                if (cancelName.current) { cancelName.current = false; return; }
                const v = name.trim();
                if (v && v !== wallpaper.name) void saveNow({ name: v }, true);
                else setName(wallpaper.name);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.stopPropagation();
                  cancelName.current = true;
                  setName(wallpaper.name);
                  e.currentTarget.blur();
                }
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="h-9 w-full rounded-[10px] border border-line-strong bg-field px-3 text-[13px] text-text transition-colors focus:border-brand-soft/60 focus:outline-none"
            />
          </Field>
        </div>

        {/* 逐屏分配 */}
        <section className="surface-card rounded-[14px] p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[12px] font-medium text-muted">{t("显示器分配")}</p>
            <span className="font-mono text-[11px] text-faint tabular-nums">
              {assignedMonitors.length}/{state.monitors.length}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            {state.monitors.map((m, i) => {
              const on = state.assignments[m.key] === wallpaper.id;
              return (
                <button
                  key={m.key}
                  onClick={() => void toggleMonitor(m.key, !on)}
                  disabled={wallpaper.missing && !on}
                  className={cx(
                    "flex items-center gap-2.5 rounded-[10px] border px-2.5 py-2 text-left text-[12.5px] transition-all",
                    on
                      ? "border-ok/35 bg-ok/10 text-text"
                      : "border-line bg-chip text-muted hover:border-line-strong hover:bg-chip-hover hover:text-text",
                    "disabled:opacity-45",
                  )}
                >
                  <span
                    className={cx(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                      on ? "border-ok bg-ok text-white" : "border-line-strong",
                    )}
                  >
                    {on && <IconCheck size={11} />}
                  </span>
                  <IconMonitor size={14} className="shrink-0 opacity-80" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("显示器 {0}", i + 1)}
                    {m.primary ? t("（主屏）") : ""}
                  </span>
                  <span className="shrink-0 font-mono text-[10.5px] text-faint tabular-nums">
                    {m.width}×{m.height}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 画面与声音 */}
        <section className="surface-card flex flex-col gap-3.5 rounded-[14px] p-3.5">
          <div>
            <p className="mb-2 text-[12px] font-medium text-muted">{t("画面适配模式")}</p>
            <Segmented
              label={t("画面适配")}
              value={wallpaper.fit}
              onChange={(v) => void saveNow({ fit: v }, true)}
              options={[
                { value: "cover", label: t("铺满裁剪") },
                { value: "contain", label: t("完整显示") },
                { value: "stretch", label: t("拉伸填满") },
              ]}
            />
          </div>

          {(wallpaper.kind === "video" || wallpaper.kind === "web" || wallpaper.kind === "url") && (
            <div className="border-t border-line pt-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                  <IconVolume size={14} />
                  {wallpaper.kind === "video" ? t("视频声音") : t("网页声音")}
                </span>
                <Toggle
                  label={t("壁纸声音")}
                  checked={wallpaper.audio}
                  onChange={(v) => void saveNow({ audio: v }, true)}
                />
              </div>
              {state.settings.mute_all && (
                <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[9px] border border-warn/25 bg-warn/10 px-2.5 py-1.5 text-[11px] leading-snug text-warn">
                  <span>{t("全局静音已开启，声音暂时不会输出")}</span>
                  <button
                    onClick={async () => {
                      try {
                        await updateSettings({ mute_all: false });
                        await onRefresh();
                        onNotify(t("已关闭全局静音"), "ok");
                      } catch (err) {
                        onNotify(String(err), "err");
                      }
                    }}
                    className="shrink-0 rounded-md border border-warn/35 bg-warn/15 px-1.5 py-0.5 font-medium text-warn transition-colors hover:bg-warn/25"
                  >
                    {t("解除静音")}
                  </button>
                </div>
              )}
              {wallpaper.kind === "url" && (
                <p className="mb-2.5 rounded-[9px] border border-line bg-chip px-2.5 py-1.5 text-[11px] leading-snug text-faint">
                  {t("在线网址受浏览器跨域限制，音量控制对本地网页与 WE 网页工程完整生效")}
                </p>
              )}
              <Slider
                label={t("音量")}
                value={volume}
                onChange={(v) => {
                  setVolume(v);
                  scheduleSave({ volume: v });
                }}
                format={(v) => `${Math.round(v * 100)}%`}
              />
            </div>
          )}
        </section>

        {/* 场景参数 */}
        {preset && (
          <section className="surface-card rounded-[14px] p-3.5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-text">{t("场景实时参数")}</p>
                <p className="text-[11px] text-faint">{t(preset.summary)}</p>
              </div>
              <button
                onClick={() => {
                  setParams({});
                  pendingPatchRef.current = null;
                  if (debounceTimerRef.current !== null) {
                    window.clearTimeout(debounceTimerRef.current);
                    debounceTimerRef.current = null;
                  }
                  void saveNow({ sceneParams: {} });
                }}
                className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-line bg-chip px-2 text-[11px] text-muted transition-colors hover:bg-chip-hover hover:text-text"
                title={t("恢复此场景默认参数")}
              >
                <IconRestore size={11} />
                {t("重置")}
              </button>
            </div>

            <div className="flex flex-col gap-3">
              {preset.params.map((spec) => {
                const raw = params[spec.key] ?? spec.default;
                if (spec.kind === "color") {
                  const hex = String(raw);
                  return (
                    <div key={spec.key} className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-muted">{t(spec.label)}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] uppercase text-faint">{hex}</span>
                        <input
                          type="color"
                          aria-label={t(spec.label)}
                          value={hex}
                          onChange={(e) => {
                            const next = { ...params, [spec.key]: e.target.value };
                            setParams(next);
                            scheduleSave({ sceneParams: next });
                          }}
                          className="lw-color h-7 w-10 rounded-[7px] border border-line-strong"
                        />
                      </div>
                    </div>
                  );
                }
                if (spec.kind === "bool") {
                  return (
                    <div key={spec.key} className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-muted">{t(spec.label)}</span>
                      <Toggle
                        label={t(spec.label)}
                        checked={Boolean(raw)}
                        onChange={(v) => {
                          const next = { ...params, [spec.key]: v };
                          setParams(next);
                          void saveNow({ sceneParams: next }, true);
                        }}
                      />
                    </div>
                  );
                }
                return (
                  <div key={spec.key}>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[12px] text-muted">{t(spec.label)}</span>
                      <button disabled={raw === spec.default} title={t("恢复默认值 {0}", spec.default)}
                        aria-label={t("重置{0}", t(spec.label))}
                        className="rounded-md p-1 text-muted hover:bg-chip-hover hover:text-text disabled:opacity-30"
                        onClick={() => {
                          const next = { ...params };
                          delete next[spec.key];
                          setParams(next);
                          scheduleSave({ sceneParams: next });
                        }}>
                        <IconRestore size={13} />
                      </button>
                    </div>
                    <Slider
                      label={t(spec.label)}
                      value={Number(raw)}
                      min={spec.min ?? 0}
                      max={spec.max ?? 1}
                      step={spec.step ?? 0.01}
                      onChange={(v) => {
                        const next = { ...params, [spec.key]: v };
                        setParams(next);
                        scheduleSave({ sceneParams: next });
                      }}
                      format={(v) =>
                        spec.max !== undefined && spec.max > 5
                          ? String(Math.round(v))
                          : v.toFixed(2)
                      }
                    />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 网页壁纸工程参数 (Wallpaper Engine project.json) */}
        {wallpaper.kind === "web" && weProperties.length > 0 && (
          <section className="surface-card rounded-[14px] p-3.5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-text">{t("网页壁纸参数")}</p>
                <p className="text-[11px] text-faint">{t("来自 Wallpaper Engine 工程属性")}</p>
              </div>
              <button
                onClick={() => {
                  setWebProps({});
                  pendingPatchRef.current = null;
                  if (debounceTimerRef.current !== null) {
                    window.clearTimeout(debounceTimerRef.current);
                    debounceTimerRef.current = null;
                  }
                  void saveNow({ webProps: {} });
                }}
                className="inline-flex h-7 items-center gap-1 rounded-[8px] border border-line bg-chip px-2 text-[11px] text-muted transition-colors hover:bg-chip-hover hover:text-text"
                title={t("恢复全部默认参数")}
              >
                <IconRestore size={11} />
                {t("重置")}
              </button>
            </div>

            <div className="flex flex-col gap-3">
              {weProperties.map((prop) => {
                const hasOverride = Object.prototype.hasOwnProperty.call(webProps, prop.key);
                const raw = hasOverride ? webProps[prop.key] : prop.value;
                const displayLabel = translateWeText(prop.text, prop.localized_text, prop.key);

                const resetOne = () => {
                  const next = { ...webProps };
                  delete next[prop.key];
                  setWebProps(next);
                  scheduleSave({ webProps: next });
                };

                if (prop.type === "bool") {
                  return (
                    <div key={prop.key} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted">
                        {displayLabel}
                      </span>
                      <Toggle
                        label={displayLabel}
                        checked={Boolean(raw)}
                        onChange={(v) => {
                          const next = { ...webProps, [prop.key]: v };
                          setWebProps(next);
                          void saveNow({ webProps: next }, true);
                        }}
                      />
                    </div>
                  );
                }

                if (prop.type === "color") {
                  const hex = weColorToHex(String(raw ?? "1 1 1"));
                  return (
                    <div key={prop.key} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted">
                        {displayLabel}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          disabled={!hasOverride}
                          title={t("恢复默认值")}
                          aria-label={t("重置{0}", displayLabel)}
                          className="rounded-md p-1 text-muted hover:bg-chip-hover hover:text-text disabled:opacity-30"
                          onClick={resetOne}
                        >
                          <IconRestore size={13} />
                        </button>
                        <span className="font-mono text-[11px] uppercase text-faint">{hex}</span>
                        <input
                          type="color"
                          aria-label={displayLabel}
                          value={hex}
                          onChange={(e) => {
                            const next = { ...webProps, [prop.key]: hexToWeColor(e.target.value) };
                            setWebProps(next);
                            scheduleSave({ webProps: next });
                          }}
                          className="lw-color h-7 w-10 rounded-[7px] border border-line-strong"
                        />
                      </div>
                    </div>
                  );
                }

                if (prop.type === "combo") {
                  const strVal = String(raw ?? "");
                  return (
                    <div key={prop.key}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted">
                          {displayLabel}
                        </span>
                        <button
                          disabled={!hasOverride}
                          title={t("恢复默认值")}
                          aria-label={t("重置{0}", displayLabel)}
                          className="rounded-md p-1 text-muted hover:bg-chip-hover hover:text-text disabled:opacity-30"
                          onClick={resetOne}
                        >
                          <IconRestore size={13} />
                        </button>
                      </div>
                      <select
                        aria-label={displayLabel}
                        value={strVal}
                        onChange={(e) => {
                          const matched = prop.options.find(
                            (o) => String(o.value) === e.target.value,
                          );
                          const next = {
                            ...webProps,
                            [prop.key]: matched ? matched.value : e.target.value,
                          };
                          setWebProps(next);
                          void saveNow({ webProps: next }, true);
                        }}
                        className="h-9 w-full rounded-[10px] border border-line-strong bg-field px-2.5 text-[12.5px] text-text transition-colors focus:border-brand-soft/60 focus:outline-none"
                      >
                        {prop.options.map((opt) => (
                          <option key={String(opt.value)} value={String(opt.value)}>
                            {translateWeText(opt.label, opt.localized_label)}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }

                if (prop.type === "text") {
                  return (
                    <div key={prop.key}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted">
                          {displayLabel}
                        </span>
                        <button
                          disabled={!hasOverride}
                          title={t("恢复默认值")}
                          aria-label={t("重置{0}", displayLabel)}
                          className="rounded-md p-1 text-muted hover:bg-chip-hover hover:text-text disabled:opacity-30"
                          onClick={resetOne}
                        >
                          <IconRestore size={13} />
                        </button>
                      </div>
                      <TextInput
                        value={String(raw ?? "")}
                        onChange={(v) => {
                          const next = { ...webProps, [prop.key]: v };
                          setWebProps(next);
                          scheduleSave({ webProps: next });
                        }}
                      />
                    </div>
                  );
                }

                const min = prop.min ?? 0;
                const max = prop.max ?? 1;
                const step = prop.step ?? (max - min <= 5 ? 0.01 : 1);
                const decimals =
                  prop.precision !== null && prop.precision !== undefined
                    ? Math.min(4, prop.precision)
                    : max - min > 5
                      ? 0
                      : 2;
                return (
                  <div key={prop.key}>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted">
                        {displayLabel}
                      </span>
                      <button
                        disabled={!hasOverride}
                        title={t("恢复默认值 {0}", String(prop.value))}
                        aria-label={t("重置{0}", displayLabel)}
                        className="rounded-md p-1 text-muted hover:bg-chip-hover hover:text-text disabled:opacity-30"
                        onClick={resetOne}
                      >
                        <IconRestore size={13} />
                      </button>
                    </div>
                    <Slider
                      label={displayLabel}
                      value={Number(raw ?? min)}
                      min={min}
                      max={max}
                      step={step}
                      onChange={(v) => {
                        const next = { ...webProps, [prop.key]: v };
                        setWebProps(next);
                        scheduleSave({ webProps: next });
                      }}
                      format={(v) => (decimals === 0 ? String(Math.round(v)) : v.toFixed(decimals))}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 元信息 */}
        <section className="rounded-[14px] border border-line bg-chip p-3.5 text-[11.5px] leading-relaxed text-faint">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-all">
              <span className="text-muted">{t("来源：")}</span>
              {wallpaper.source || "—"}
            </p>
            {canRevealSource && (
              <button
                onClick={async () => {
                  try {
                    await revealWallpaperSource(wallpaper.id);
                  } catch (err) {
                    onNotify(String(err), "err");
                  }
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-[7px] border border-line bg-chip-hover px-2 py-1 text-[11px] text-muted transition-colors hover:text-text"
                title={wallpaper.kind === "url" ? t("在浏览器中打开") : t("打开源文件所在目录")}
              >
                <IconExternal size={11} />
                {t("打开")}
              </button>
            )}
          </div>
          {wallpaper.description && (
            <p className="mt-1.5 line-clamp-3">
              <span className="text-muted">{t("说明：")}</span>
              {wallpaper.description}
            </p>
          )}
          {wallpaper.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {wallpaper.tags.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 底部移除操作 */}
      <div className="border-t border-line bg-field px-4 py-3">
        {confirmDelete ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[12px] text-muted">{t("确认从壁纸库移除？")}</span>
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                try {
                  await removeWallpaper(wallpaper.id);
                  await onRefresh();
                  onNotify(t("已从壁纸库移除"), "ok");
                  onRemoved();
                } catch (err) {
                  onNotify(String(err), "err");
                }
              }}
            >
              {t("确认移除")}
            </Button>
            <Button autoFocus size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              {t("取消")}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            className="w-full text-danger/90 hover:bg-danger/12 hover:text-danger"
            icon={<IconTrash size={14} />}
            onClick={() => setConfirmDelete(true)}
          >
            {t("从壁纸库移除")}
          </Button>
        )}
      </div>
    </aside>
  );
}
