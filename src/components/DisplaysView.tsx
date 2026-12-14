import { t } from "../lib/i18n";
import { useContext } from "react";
import { Interactions } from "./Interactions";
import { useEffect, useMemo, useRef, useState } from "react";
import { assign } from "../lib/api";
import type { AppState, Monitor, Wallpaper } from "../lib/types";
import type { ToastTone } from "./Toasts";
import { WallpaperPreview } from "./WallpaperCard";
import { IconChevron, IconMonitor, IconRestore, IconSliders } from "./icons";
import { Badge, Button, cx } from "./ui";

export function DisplaysView({
  state,
  onRefresh,
  onNotify,
  onRestore,
  onReapply,
  onSelectWallpaper,
}: {
  state: AppState;
  onApply: (wp: Wallpaper, monitorKey: string | null) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (text: string, tone?: ToastTone) => void;
  onRestore: () => void;
  onReapply: () => void;
  onSelectWallpaper: (id: string) => void;
}) {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [stageWidth, setStageWidth] = useState(720);

  // 响应式测量虚拟桌面画布宽度，彻底消除硬编码 720px 溢出/偏左问题
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setStageWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { reduced } = useContext(Interactions);
  const layout = useMonitorLayout(state.monitors, stageWidth);
  const activeKey = hoveredKey ?? focusedKey;

  return (
    <div className="mx-auto flex max-w-[1140px] flex-col gap-5 px-6 pb-12 pt-5">
      {/* 顶部标题区 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-text">
            {t("显示器")}
          </h1>
          <p className="mt-0.5 text-[12px] text-faint">
            {t("每块屏幕独立渲染，支持异构分辨率与不同 DPI 缩放比例")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge tone={state.runtime.desktop_hidden ? "neutral" : "brand"}>
            {t("共 {0} 块屏", state.monitors.length)}
            {state.runtime.desktop_hidden
              ? t(" · 已还原")
              : state.runtime.applied > 0
                ? t(" · 已接管 {0}", state.runtime.applied)
                : ""}
          </Badge>
          {state.runtime.desktop_hidden ? (
            <Button size="sm" variant="primary" onClick={onReapply}>
              {t("恢复全部壁纸")}
            </Button>
          ) : (
            <Button size="sm" variant="soft" icon={<IconRestore size={13} />} onClick={onRestore}>
              {t("还原系统壁纸")}
            </Button>
          )}
        </div>
      </div>

      {/* 虚拟桌面拓扑示意 */}
      <section className="surface-card rounded-[18px] p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <p className="text-[11.5px] font-medium tracking-wide text-muted">{t("虚拟桌面拓扑")}</p>
            {layout.totalWidth > 0 && (
              <span className="font-mono text-[11px] text-faint tabular-nums">
                {layout.totalWidth}×{layout.totalHeight}
              </span>
            )}
          </div>
          <span className="text-[11px] text-faint">{t("点击屏幕块可快速定位下方配置")}</span>
        </div>

        <div
          ref={stageRef}
          onClick={() => setFocusedKey(null)}
          style={{
            height: layout.stageHeight,
            backgroundColor: "var(--stage-bg)",
            backgroundImage:
              "radial-gradient(ellipse 70% 65% at 50% 50%, rgba(var(--brand-rgb), .12), transparent 72%), radial-gradient(circle at 82% 18%, rgba(var(--brand-2-rgb), .07), transparent 48%), linear-gradient(var(--stage-grid) 1px, transparent 1px), linear-gradient(90deg, var(--stage-grid) 1px, transparent 1px)",
            backgroundSize: "100% 100%, 100% 100%, 24px 24px, 24px 24px",
          }}
          className="relative w-full overflow-hidden rounded-[14px] border border-line shadow-[inset_0_1px_0_rgba(255,255,255,.04)]"
        >
          {state.monitors.map((m, idx) => {
            const r = layout.rects[m.key];
            if (!r) return null;
            const wpId = state.assignments[m.key];
            const wp = wpId ? state.wallpapers.find((w) => w.id === wpId) : undefined;
            const isHighlighted = activeKey === m.key;
            const isCompact = r.width < 135 || r.height < 115;
            return (
              <button
                key={m.key}
                aria-pressed={focusedKey === m.key}
                onKeyDown={e => {
                  if (e.key === "Escape") setFocusedKey(null);
                  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
                  e.preventDefault();
                  const buttons = Array.from(e.currentTarget.parentElement!.querySelectorAll("button"));
                  const delta = ["ArrowLeft","ArrowUp"].includes(e.key) ? -1 : 1;
                  buttons[(buttons.indexOf(e.currentTarget) + delta + buttons.length) % buttons.length].focus();
                }}
                onMouseEnter={() => setHoveredKey(m.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  const next = focusedKey === m.key ? null : m.key;
                  setFocusedKey(next);
                  if (next) {
                    cardRefs.current[next]?.scrollIntoView({
                      behavior: reduced ? "instant" : "smooth",
                      block: "nearest",
                    });
                  }
                }}
                className={cx(
                  "group absolute overflow-hidden rounded-[12px] border bg-[#0d0e18] text-left ring-1 ring-inset ring-white/10 transition-[border-color,box-shadow,transform] duration-200",
                  isHighlighted
                    ? "z-10 border-brand-soft/90 shadow-[0_0_0_1px_rgba(var(--brand-soft-rgb),.65),0_16px_36px_-12px_rgba(var(--brand-rgb),.65)]"
                    : "border-white/20 shadow-[0_8px_22px_-12px_rgba(0,0,0,.65)] hover:border-white/38",
                )}
                style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
                aria-label={t("显示器 {0} ({1}×{2})", idx + 1, m.width, m.height)}
              >
                {wp && !state.runtime.desktop_hidden ? (
                  <div className="absolute inset-0 transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.03]">
                    <WallpaperPreview state={state} wallpaper={wp} active={isHighlighted && !reduced} fps={16} />
                  </div>
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center bg-[repeating-linear-gradient(45deg,rgba(255,255,255,.04)_0_6px,transparent_6px_12px)]">
                    {!isCompact && <IconMonitor size={24} className="pointer-events-none text-white/15" />}
                  </div>
                )}
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(7,7,13,.50)_0%,rgba(7,7,13,.08)_40%,rgba(7,7,13,.22)_62%,rgba(7,7,13,.84)_100%)]" />
                <div
                  className={cx(
                    "relative flex h-full flex-col justify-between",
                    isCompact ? "p-2" : "p-3",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={cx(
                        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-medium backdrop-blur-md",
                        isCompact ? "px-1.5 py-[1px] text-[10px]" : "px-2 py-0.5 text-[11px]",
                        m.primary
                          ? "border-brand-soft/45 bg-brand/35 text-white"
                          : "border-white/20 bg-black/55 text-white/92",
                      )}
                    >
                      <IconMonitor size={isCompact ? 9 : 11} />
                      {m.primary ? t("屏 {0} · 主", idx + 1) : t("屏 {0}", idx + 1)}
                    </span>
                    {!isCompact && r.width >= 185 && Math.abs(m.scale - 1) > 0.01 && (
                      <span className="shrink-0 rounded-full border border-white/12 bg-black/45 px-1.5 py-0.5 font-mono text-[10px] text-white/75 backdrop-blur-md tabular-nums">
                        {Math.round(m.scale * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <span
                      className={cx(
                        "block truncate font-semibold leading-snug text-white drop-shadow-[0_1px_3px_rgba(0,0,0,.75)]",
                        isCompact ? "text-[11px]" : "text-[12.5px]",
                      )}
                    >
                      {state.runtime.desktop_hidden
                        ? t("已还原原生壁纸")
                        : wp
                          ? wp.name
                          : t("原生系统壁纸")}
                    </span>
                    <span
                      className={cx(
                        "block font-mono text-white/75 tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,.75)]",
                        isCompact ? "text-[9.5px]" : "text-[11px]",
                      )}
                    >
                      {m.width}×{m.height}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 逐屏分配卡片 */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {state.monitors.map((m, i) => {
          const wpId = state.assignments[m.key];
          const wp = wpId ? state.wallpapers.find((w) => w.id === wpId) : undefined;
          const isHighlighted = activeKey === m.key;
          return (
            <div
              key={m.key}
              ref={(el) => {
                cardRefs.current[m.key] = el;
              }}
              onMouseEnter={() => setHoveredKey(m.key)}
              onMouseLeave={() => setHoveredKey(null)}
              className={cx(
                "surface-card flex gap-3.5 rounded-[16px] p-3.5 transition-all duration-200",
                isHighlighted &&
                  "border-brand-soft/55 shadow-[0_0_0_1px_rgba(var(--brand-soft-rgb),.35),0_14px_34px_-18px_rgba(var(--brand-rgb),.5)]",
              )}
            >
              <div className="relative aspect-[16/10] w-[144px] shrink-0 overflow-hidden rounded-[11px] border border-line bg-[#090912]">
                {wp && !state.runtime.desktop_hidden ? (
                  <WallpaperPreview state={state} wallpaper={wp} active={isHighlighted && !reduced} fps={20} />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-1 text-faint">
                    <IconMonitor size={22} />
                    <span className="text-[10px]">{t("系统壁纸")}</span>
                  </div>
                )}
              </div>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-[13.5px] font-semibold text-text">{t("显示器 {0}", i + 1)}</h2>
                  {m.primary && <Badge tone="brand">{t("主屏")}</Badge>}
                  <span className="ml-auto font-mono text-[11px] text-faint tabular-nums">
                    {m.width}×{m.height}
                    {Math.abs(m.scale - 1) > 0.01 ? ` · ${Math.round(m.scale * 100)}%` : ""}
                  </span>
                </div>

                <div className="relative mt-2.5">
                  <select
                    aria-label={t("显示器 {0} 的壁纸", i + 1)}
                    value={wpId ?? ""}
                    onChange={async (e) => {
                      try {
                        await assign(m.key, e.target.value || null);
                        await onRefresh();
                        onNotify(
                          e.target.value ? t("已切换这块屏的壁纸") : t("已把这块屏还原成系统壁纸"),
                          "ok",
                        );
                      } catch (err) {
                        onNotify(String(err), "err");
                      }
                    }}
                    className="h-9 w-full appearance-none rounded-[10px] border border-line-strong bg-field pl-3 pr-8 text-[12.5px] text-text transition-colors hover:border-brand-soft/40 focus:border-brand-soft/60 focus:outline-none"
                  >
                    <option value="">{t("不接管（使用 Windows 原生壁纸）")}</option>
                    {state.wallpapers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-faint">
                    <IconChevron size={14} />
                  </span>
                </div>

                <div className="mt-auto flex items-center gap-2 pt-2.5">
                  {wp ? (
                    <Button
                      size="sm"
                      variant="soft"
                      icon={<IconSliders size={12} />}
                      onClick={() => onSelectWallpaper(wp.id)}
                    >
                      {t("调整「{0}」", wp.name)}
                    </Button>
                  ) : (
                    <span className="text-[11.5px] text-faint">{t("当前未分配动态壁纸")}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type MonitorRect = { left: number; top: number; width: number; height: number };

/** 把虚拟桌面物理坐标等比映射进当前实测容器内，自适应高度放大屏幕块，始终居中且无溢出 */
function useMonitorLayout(monitors: Monitor[], stageW: number) {
  return useMemo(() => {
    const rects: Record<string, MonitorRect> = {};
    if (!monitors.length) {
      return { rects, stageHeight: 220, totalWidth: 0, totalHeight: 0 };
    }

    const padX = 24;
    const padY = 20;
    const gap = monitors.length > 1 ? 8 : 0;
    const boxW = Math.max(200, stageW - padX * 2);

    const minX = Math.min(...monitors.map((m) => m.x));
    const minY = Math.min(...monitors.map((m) => m.y));
    const maxX = Math.max(...monitors.map((m) => m.x + m.width));
    const maxY = Math.max(...monitors.map((m) => m.y + m.height));
    const totalWidth = Math.max(1, maxX - minX);
    const totalHeight = Math.max(1, maxY - minY);

    const minStageH = 220;
    const maxStageH = monitors.length === 1 && totalWidth >= totalHeight ? 268 : 340;
    const idealContentH = boxW * 0.92 * (totalHeight / totalWidth);
    const stageHeight = Math.round(
      Math.min(maxStageH, Math.max(minStageH, idealContentH + padY * 2)),
    );
    const boxH = Math.max(140, stageHeight - padY * 2);

    const scale = Math.min(boxW / totalWidth, boxH / totalHeight);
    const offsetX = padX + (boxW - totalWidth * scale) / 2;
    const offsetY = padY + (boxH - totalHeight * scale) / 2;

    for (const m of monitors) {
      const rawW = m.width * scale;
      const rawH = m.height * scale;
      const insetX = Math.min(gap / 2, Math.max(0, (rawW - 64) / 2));
      const insetY = Math.min(gap / 2, Math.max(0, (rawH - 48) / 2));
      rects[m.key] = {
        left: Math.round(offsetX + (m.x - minX) * scale + insetX),
        top: Math.round(offsetY + (m.y - minY) * scale + insetY),
        width: Math.max(64, Math.round(rawW - insetX * 2)),
        height: Math.max(48, Math.round(rawH - insetY * 2)),
      };
    }

    return { rects, stageHeight, totalWidth, totalHeight };
  }, [monitors, stageW]);
}
