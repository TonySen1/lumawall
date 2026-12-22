import { t } from "../lib/i18n";
import { createContext, useContext } from "react";
import { Interactions } from "./Interactions";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppState, Wallpaper } from "../lib/types";
import { KIND_LABEL } from "../lib/types";
import { thumbUrl } from "../lib/api";
import { findPreset } from "../scene";
import { SceneCanvas } from "./SceneCanvas";
import {
  IconFilm,
  IconGlobe,
  IconImage,
  IconMonitor,
  IconPlay,
  IconSliders,
  IconSparkles,
  IconStar,
  IconVolume,
} from "./icons";
import { Badge, cx } from "./ui";

export function KindIcon({ kind, size = 14 }: { kind: Wallpaper["kind"]; size?: number }) {
  switch (kind) {
    case "video":
      return <IconFilm size={size} />;
    case "image":
      return <IconImage size={size} />;
    case "web":
    case "url":
      return <IconGlobe size={size} />;
    default:
      return <IconSparkles size={size} />;
  }
}

export const PanelVisible = createContext(true);

export function WallpaperPreview({
  state,
  wallpaper,
  fps = 24,
  active = false,
  className,
}: {
  state: AppState;
  wallpaper: Wallpaper;
  fps?: number;
  active?: boolean;
  className?: string;
}) {
  if (!useContext(PanelVisible)) return null;
  const thumb = thumbUrl(state, wallpaper);
  const accent = wallpaper.accent ?? "#7c3aed";
  const preset = wallpaper.scene?.preset ?? wallpaper.source;

  if (wallpaper.kind === "scene" && findPreset(preset)) {
    return (
      <SceneCanvas
        preset={preset}
        params={(wallpaper.scene?.params ?? {}) as Record<string, unknown>}
        fps={fps}
        active={active}
        quality="preview"
        className={className}
      />
    );
  }

  if (thumb) {
    return (
      <img
        src={thumb}
        alt=""
        loading="lazy"
        decoding="async"
        className={cx("h-full w-full object-cover", className)}
        draggable={false}
      />
    );
  }

  return (
    <div
      className={cx("relative flex h-full w-full items-center justify-center", className)}
      style={{
        background: `radial-gradient(120% 120% at 20% 0%, ${accent}55, transparent 62%), radial-gradient(100% 100% at 85% 100%, #22d3ee33, transparent 60%), linear-gradient(160deg, #161626, #0b0b15)`,
      }}
    >
      <span className="text-white/38">
        <KindIcon kind={wallpaper.kind} size={30} />
      </span>
    </div>
  );
}

function HoverVideoPreview({ src }: { src: string }) {
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const tryPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    v.defaultMuted = true;
    if (v.paused) {
      void v.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    setPlaying(false);
    tryPlay();
    const video = videoRef.current;
    return () => {
      if (!video) return;
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        /* 忽略清理异常 */
      }
    };
  }, [src, tryPlay]);

  return (
    <video
      ref={videoRef}
      src={src}
      muted
      loop
      playsInline
      autoPlay
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      onLoadedData={tryPlay}
      onCanPlay={tryPlay}
      onPlaying={() => setPlaying(true)}
      onTimeUpdate={(e) => {
        if (!playing && e.currentTarget.currentTime > 0) setPlaying(true);
      }}
      className={cx(
        "pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-150",
        playing ? "opacity-100" : "opacity-0",
      )}
    />
  );
}

export const WallpaperCard = memo(function WallpaperCard({
  state,
  wallpaper,
  selected,
  favorite,
  onFavorite,
  applyLabel,
  onSelect,
  onApply,
  onDetail,
}: {
  state: AppState;
  wallpaper: Wallpaper;
  selected: boolean;
  favorite: boolean;
  onFavorite: (id: string) => void;
  applyLabel: string;
  onSelect: (id: string) => void;
  onApply: (wp: Wallpaper) => void;
  onDetail: (id: string) => void;
}) {
  const { options, reduced } = useContext(Interactions);
  const visible = useContext(PanelVisible);
  const preview = visible && options.preview && !reduced;
  const [hovered, setHovered] = useState(false);
  const [hoverVideoActive, setHoverVideoActive] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (visible) return;
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
    setHoverVideoActive(false);
    setHovered(false);
  }, [visible]);

  const canHoverVideo = wallpaper.kind === "video" && !wallpaper.missing;
  const hoverVideoSrc = useMemo(() => {
    if (!canHoverVideo || !state.media.base) return null;
    return `${state.media.base}/m/${encodeURIComponent(wallpaper.id)}?preview=1`;
  }, [canHoverVideo, state.media.base, wallpaper.id]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const assignedTo = useMemo(
    () => state.monitors.filter((m) => state.assignments[m.key] === wallpaper.id),
    [state.assignments, state.monitors, wallpaper.id],
  );
  const inUse = assignedTo.length > 0 && !state.runtime.desktop_hidden;
  const preset = wallpaper.scene?.preset ?? wallpaper.source;
  const sceneMeta = wallpaper.kind === "scene" ? findPreset(preset) : undefined;
  const hasSound =
    (wallpaper.kind === "video" || wallpaper.kind === "web" || wallpaper.kind === "url") &&
    wallpaper.audio &&
    !state.settings.mute_all;

  return (
    <article
      data-video-card={canHoverVideo ? "true" : undefined}
      onMouseEnter={() => {
        setHovered(true);
        if (preview && canHoverVideo && hoverVideoSrc) {
          if (hoverTimerRef.current !== null) {
            window.clearTimeout(hoverTimerRef.current);
          }
          hoverTimerRef.current = window.setTimeout(() => {
            hoverTimerRef.current = null;
            setHoverVideoActive(true);
          }, options.delay);
        }
      }}
      onMouseLeave={() => {
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        setHovered(false);
        setHoverVideoActive(false);
      }}
      className={cx(
        "group relative flex flex-col overflow-hidden rounded-[16px] border bg-card transition-[border-color,box-shadow,transform] duration-200 ease-[var(--ease-out-soft)]",
        selected
          ? "border-brand-soft/65 shadow-[0_0_0_1px_rgba(var(--brand-soft-rgb),.4),0_18px_42px_-22px_rgba(var(--brand-rgb),.65)]"
          : inUse
            ? "border-ok/35 hover:border-ok/55 hover:shadow-[var(--shadow-card)]"
            : "border-line hover:border-line-strong hover:shadow-[var(--shadow-card)]",
      )}
    >
      {/* 预览画布区域 */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#090912]">
        <button
          onClick={() => onSelect(wallpaper.id)}
          className="block h-full w-full text-left focus-visible:outline-none"
          data-preview
          title={wallpaper.name + t(" · Enter 查看详情 · Ctrl+Enter ") + applyLabel}
          aria-pressed={selected}
          aria-label={t("查看「{0}」详情", wallpaper.name)}
        >
          <div
            className={cx(
              "absolute inset-0",
              !(canHoverVideo && preview) &&
                "transition-transform duration-500 ease-[var(--ease-out-soft)] group-hover:scale-[1.04]",
            )}
          >
            <WallpaperPreview
              state={state}
              wallpaper={wallpaper}
              active={preview && hovered && !selected}
              fps={24}
            />
            {preview && hoverVideoActive && hoverVideoSrc && <HoverVideoPreview src={hoverVideoSrc} />}
          </div>
        </button>

        {/* 顶部类型与使用中徽标 */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-[linear-gradient(180deg,rgba(7,7,13,.62),transparent)] p-2.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-white/16 bg-[#090912]/82 px-2 py-[2px] text-[10.5px] font-medium text-white/90">
            <KindIcon kind={wallpaper.kind} size={11} />
            {t(KIND_LABEL[wallpaper.kind])}
          </span>
          {inUse && (
            <span className="inline-flex items-center gap-1 rounded-full border border-ok/40 bg-[#0a231c]/88 px-2 py-[2px] text-[10.5px] font-medium text-ok">
              <IconMonitor size={11} />
              {t("使用中")}{assignedTo.length > 1 ? ` ×${assignedTo.length}` : ""}
            </span>
          )}
        </div>

        {/* 源文件丢失提示 */}
        {wallpaper.missing && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-ink-950/78 backdrop-blur-[2px]">
            <Badge tone="danger">{t("源文件已丢失")}</Badge>
          </div>
        )}

        {/* 悬停 / 聚焦操作条（位于预览底部，与下方标题区完全分离不重叠） */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-1.5 bg-[linear-gradient(0deg,rgba(7,7,13,.88)_0%,rgba(7,7,13,.45)_65%,transparent_100%)] px-2.5 pb-2.5 pt-8 opacity-0 transition-all duration-200 group-hover:[&>button]:pointer-events-auto group-focus-within:[&>button]:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            onClick={() => onApply(wallpaper)}
            disabled={wallpaper.missing}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] border border-brand-soft/45 bg-brand/95 px-2.5 text-[12px] font-medium text-white shadow-[0_6px_18px_-6px_rgba(var(--brand-rgb),.75)] transition-all hover:bg-brand disabled:opacity-40"
          >
            <IconPlay size={11} />
            <span className="truncate">{applyLabel}</span>
          </button>
          <button
            onClick={() => onDetail(wallpaper.id)}
            aria-label={t("配置「{0}」", wallpaper.name)}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-[9px] border border-white/18 bg-[#0e0e1a]/92 px-2.5 text-[12px] text-white/90 transition-colors hover:border-white/30 hover:bg-[#161625]/95"
          >
            <IconSliders size={12} />
            {t("详情")}
          </button>
        </div>
      </div>

      {/* 卡片底部信息区 */}
      <button
        onClick={() => onSelect(wallpaper.id)}
        className="relative flex items-center justify-between gap-2.5 pl-3 pr-11 py-2.5 text-left transition-colors hover:bg-chip focus-visible:outline-none"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-snug text-text">
            {wallpaper.name}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-faint">
            {hasSound && (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-brand-2">
                <IconVolume size={11} />
                {t("有声")}
              </span>
            )}
            <span className="truncate">
              {sceneMeta ? t(sceneMeta.summary) : wallpaper.description ?? t(KIND_LABEL[wallpaper.kind])}
            </span>
          </p>
        </div>

      </button>
      <button
        onClick={() => onFavorite(wallpaper.id)}
        aria-label={t("收藏「{0}」", wallpaper.name)}
        aria-pressed={favorite}
        title={favorite ? t("取消收藏 · F") : t("收藏 · F")}
        className="lw-star absolute bottom-3 right-2 flex h-8 w-8 items-center justify-center rounded-full text-faint transition-colors hover:bg-chip-hover hover:text-text aria-pressed:text-warn"
      >
        <IconStar size={16} fill={favorite ? "currentColor" : "none"} />
      </button>
    </article>
  );
});
