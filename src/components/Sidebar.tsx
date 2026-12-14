import { t, errorText } from "../lib/i18n";
import type { ReactNode } from "react";
import { REASON_LABEL, type AppState } from "../lib/types";
import { IconLayers, IconMonitor, IconPause, IconPlay, IconRestore, IconSliders } from "./icons";
import { Button, cx } from "./ui";

export type View = "library" | "displays" | "settings";

const navigation = (): Array<{ id: View; label: string; hint: string; icon: ReactNode }> => [
  { id: "library", label: t("壁纸库"), hint: t("浏览与导入"), icon: <IconLayers size={18} /> },
  { id: "displays", label: t("显示器"), hint: t("多屏独立管理"), icon: <IconMonitor size={18} /> },
  { id: "settings", label: t("设置"), hint: t("性能与行为"), icon: <IconSliders size={18} /> },
];

export function Sidebar({
  view,
  onNavigate,
  onHelp,
  state,
  onTogglePause,
  onRestore,
  onReapply,
}: {
  view: View;
  onHelp: () => void;
  onNavigate: (v: View) => void;
  state: AppState;
  onTogglePause: () => void;
  onRestore: () => void;
  onReapply: () => void;
}) {
  const assignedCount = Object.keys(state.assignments).length;
  const activeCount = state.runtime.desktop_hidden ? 0 : state.runtime.applied || assignedCount;
  const totalMonitors = state.monitors.length;
  const reason = state.runtime.reason
    ? t(REASON_LABEL[state.runtime.reason] ?? state.runtime.reason)
    : null;

  const badgeOf = (id: View) => {
    if (id === "library") return state.wallpapers.length;
    if (id === "displays") return totalMonitors;
    return null;
  };

  return (
    <aside className="flex w-[224px] shrink-0 overflow-y-auto flex-col border-r border-line bg-sidebar px-3 py-3.5 backdrop-blur-xl">
      <nav className="flex flex-col gap-1" aria-label={t("主导航")}>
        {navigation().map((item, index) => {
          const active = view === item.id;
          const count = badgeOf(item.id);
          return (
            <button
              key={item.id}
              title={item.label + " · Ctrl+" + (index + 1)}
              onClick={() => onNavigate(item.id)}
              aria-current={active ? "page" : undefined}
              className={cx(
                "group relative flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-all duration-200",
                active
                  ? "bg-[linear-gradient(90deg,rgba(var(--brand-rgb),.22),rgba(var(--brand-2-rgb),.09))] text-text shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_8px_24px_-16px_rgba(var(--brand-rgb),.65)]"
                  : "text-muted hover:bg-chip hover:text-text",
              )}
            >
              {active && (
                <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[linear-gradient(180deg,var(--color-brand-soft),var(--color-brand-2))]" />
              )}
              <span
                className={cx(
                  "transition-colors",
                  active ? "text-brand-soft" : "text-faint group-hover:text-muted",
                )}
              >
                {item.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-tight">{item.label}</span>
                <span className="mt-0.5 block text-[11px] text-faint">{item.hint}</span>
              </span>
              {count !== null && (
                <span
                  className={cx(
                    "rounded-full px-1.5 py-[1px] font-mono text-[10.5px] tabular-nums",
                    active ? "bg-chip-active text-text" : "bg-chip text-faint",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* 底部桌面遥测与快捷控制卡片 */}
      <div className="mt-auto flex flex-col gap-2.5 pt-4">
        <button onClick={onHelp} className="flex items-center justify-between rounded-lg px-3 py-1.5 text-xs text-muted transition-colors hover:bg-chip hover:text-text">
          {t("键盘快捷键")} <kbd>F1</kbd>
        </button>
        <div className="surface-card rounded-[15px] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wide text-faint">{t("桌面引擎")}</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-muted tabular-nums">
              <span
                className={cx(
                  "h-1.5 w-1.5 rounded-full",
                  state.runtime.last_error
                    ? "bg-danger"
                    : state.runtime.desktop_hidden
                      ? "bg-faint"
                      : state.runtime.paused
                        ? "bg-warn"
                        : "live-dot bg-ok",
                )}
              />
              {t("{0}/{1} 屏", activeCount, totalMonitors)}
            </span>
          </div>

          <p className="mt-2 text-[13px] font-medium leading-snug text-text">
            {state.runtime.desktop_hidden
              ? t("已还原系统壁纸")
              : activeCount > 0
                ? state.runtime.paused
                  ? t("壁纸动画已暂停")
                  : t("动态壁纸运行中")
                : t("尚未分配壁纸")}
          </p>
          <p className="mt-0.5 text-[11px] text-faint">
            {state.runtime.desktop_hidden
              ? t("点击下方「恢复」即可重新接管")
              : state.runtime.paused
                ? (reason ?? t("手动暂停中"))
                : state.runtime.fps_cap > 0
                  ? t("渲染上限 {0} FPS", state.runtime.fps_cap)
                  : t("不限帧率渲染")}
          </p>

          {state.runtime.last_error && (
            <p className="mt-2.5 rounded-[9px] border border-danger/25 bg-danger/12 px-2.5 py-1.5 text-[11px] leading-snug text-danger">
              {errorText(state.runtime.last_error)}
            </p>
          )}

          <div className="mt-3 grid grid-cols-2 gap-1.5 [&>button]:px-1 [&>button]:whitespace-nowrap">
            <Button
              size="sm"
              variant="soft"
              icon={state.runtime.manual_paused ? <IconPlay size={12} /> : <IconPause size={12} />}
              onClick={onTogglePause}
            >
              {state.runtime.manual_paused ? t("继续") : t("暂停")}
            </Button>
            {state.runtime.desktop_hidden ? (
              <Button size="sm" variant="primary" onClick={onReapply}>
                {t("恢复")}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="soft"
                icon={<IconRestore size={12} />}
                onClick={onRestore}
              >
                {t("还原")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
