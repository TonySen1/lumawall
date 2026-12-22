import { invoke } from "@tauri-apps/api/core";
import { PanelVisible } from "./components/WallpaperCard";
import { displayWallpaper, t, useLanguage } from "./lib/i18n";
import { Interactions, Shortcuts, useInteractions } from "./components/Interactions";
import { useMemo, useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { useAppTheme } from "./lib/theme";
import {
  assign,
  assignAll,
  getState,
  importMany,
  isTauri,
  listen,
  onDragDrop,
  reapply,
  setDesktopHidden,
  setPaused,
} from "./lib/api";
import type { AppState, Wallpaper } from "./lib/types";
import { TitleBar } from "./components/TitleBar";
import { Sidebar, type View } from "./components/Sidebar";
import { LibraryView } from "./components/LibraryView";
import { DisplaysView } from "./components/DisplaysView";
import { SettingsView } from "./components/SettingsView";
import { DetailPanel } from "./components/DetailPanel";
import { Toasts, useToasts } from "./components/Toasts";
import { Spinner } from "./components/ui";
import { IconFilm } from "./components/icons";

const initialLibrary = { query: "", filter: "all" as Wallpaper["kind"] | "all", favoritesOnly: false, targetMonitor: "__all__" };
const saved = (window as Window & { __LW_NAV__?: {
  view: View; selected: string | null; library: typeof initialLibrary; positions: Record<View, number>;
} }).__LW_NAV__;

export default function App() {
  const [visible, setVisible] = useState(true);
  const [rawState, setState] = useState<AppState | null>(null);
  const [view, setView] = useState<View>(saved?.view ?? "library");
  const [selected, setSelected] = useState<string | null>(saved?.selected ?? null);
  const { toasts, notify, dismiss } = useToasts();
  const language = useLanguage(notify);
  const state = useMemo(() => rawState && ({
    ...rawState, wallpapers: rawState.wallpapers.map(displayWallpaper),
  }), [rawState, language]);
  const themeInfo = useAppTheme(state);
  const dragDepth = useRef(0);
  const [dropActive, setDropActive] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await getState();
      setState(next);
    } catch (err) {
      notify(String(err), "err");
    }
  }, [notify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 屏蔽主界面原生浏览器右键菜单与误触快捷键（保留文本输入框的复制/粘贴右键菜单）
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input:not([type="range"]):not([type="color"]), textarea, [contenteditable="true"]')) {
        return;
      }
      e.preventDefault();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (
        e.key === "F5" ||
        ((e.ctrlKey || e.metaKey) && (key === "r" || key === "p" || key === "s")) ||
        (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
      ) {
        e.preventDefault();
      }
    };
    document.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  // 后端状态变化 / 运行时状态（防卸载竞态泄漏监听）
  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    let alive = true;

    const register = <T,>(event: string, fn: (p: T) => void) => {
      void listen<T>(event, fn).then((un) => {
        if (alive) unlisteners.push(un);
        else un();
      });
    };

    register<boolean>("lw:panel-visible", setVisible);
    register("lw:changed", () => void refresh());
    register<{
      paused: boolean;
      reason: string | null;
      onBattery: boolean;
      fps: number;
      forceMute?: boolean;
      fullscreenStopped?: boolean;
      fullscreenMonitors?: string[];
      otherAudioActive?: boolean;
    }>(
      "lw:runtime",
      (p) =>
        setState((s) =>
          s
            ? {
                ...s,
                runtime: {
                  ...s.runtime,
                  paused: p.paused,
                  reason: p.reason,
                  on_battery: p.onBattery,
                  fps_cap: p.fps,
                  ...(typeof p.forceMute === "boolean" ? { force_mute: p.forceMute } : {}),
                  ...(typeof p.fullscreenStopped === "boolean"
                    ? { fullscreen_stopped: p.fullscreenStopped }
                    : {}),
                  ...(Array.isArray(p.fullscreenMonitors)
                    ? { fullscreen_monitors: p.fullscreenMonitors }
                    : {}),
                  ...(typeof p.otherAudioActive === "boolean"
                    ? { other_audio_active: p.otherAudioActive }
                    : {}),
                },
              }
            : s,
        ),
    );

    return () => {
      alive = false;
      unlisteners.forEach((un) => un());
    };
  }, [refresh]);

  // Tauri 原生拖拽导入（由 enter/leave/drop 精确驱动，无 DOM 子元素闪烁）
  useEffect(() => {
    let alive = true;
    let un: (() => void) | undefined;
    void onDragDrop({
      onEnter: () => setDropActive(true),
      onLeave: () => setDropActive(false),
      onDrop: async (paths) => {
        setDropActive(false);
        if (!paths.length) return;
        try {
          const added = await importMany(paths);
          notify(
            added.length > 1 ? t("已导入 {0} 个壁纸", added.length) : t("已导入「{0}」", added[0].name),
            "ok",
          );
          await refresh();
        } catch (err) {
          notify(String(err), "err");
        }
      },
    }).then((u) => {
      if (alive) un = u;
      else u();
    });
    return () => {
      alive = false;
      un?.();
    };
  }, [notify, refresh]);

  const handleSelectWallpaper = useCallback(
    (id: string) => setSelected((cur) => (cur === id ? null : id)),
    [],
  );

  const selectedWallpaper: Wallpaper | null =
    state && selected ? (state.wallpapers.find((w) => w.id === selected) ?? null) : null;

  const handleApply = useCallback(
    async (wp: Wallpaper, monitorKey: string | null) => {
      try {
        if (monitorKey) {
          await assign(monitorKey, wp.id);
        } else {
          await assignAll(wp.id);
        }
        await refresh();
        notify(
          monitorKey
            ? t("已把「{0}」应用到所选显示器", wp.name)
            : t("已把「{0}」应用到全部显示器", wp.name),
          "ok",
        );
      } catch (err) {
        notify(String(err), "err");
      }
    },
    [notify, refresh],
  );

  const handleTogglePause = useCallback(async () => {
    if (!state) return;
    try {
      await setPaused(!state.runtime.manual_paused);
      await refresh();
    } catch (err) {
      notify(String(err), "err");
    }
  }, [notify, refresh, state]);

  const handleRestore = useCallback(async () => {
    try {
      await setDesktopHidden(true);
      await refresh();
      notify(t("已还原系统桌面，随时可以重新应用"), "ok");
    } catch (err) {
      notify(String(err), "err");
    }
  }, [notify, refresh]);

  const handleReapply = useCallback(async () => {
    try {
      await reapply();
      await refresh();
      notify(t("壁纸已重新应用"), "ok");
    } catch (err) {
      notify(String(err), "err");
    }
  }, [notify, refresh]);

  const interactions = useInteractions();
  const [help, setHelp] = useState(false);
  const [library, setLibrary] = useState(saved?.library ?? initialLibrary);
  const main = useRef<HTMLElement>(null);
  const positions = useRef(saved?.positions ?? { library: 0, displays: 0, settings: 0 });
  useLayoutEffect(() => {
    if (visible || !isTauri) return;
    if (main.current) positions.current[view] = main.current.scrollTop;
    void invoke("save_panel_navigation", {
      navigation: { view, selected, library, positions: positions.current },
    }).catch(() => {});
  }, [visible, view, selected, library]);
  const focusSearch = useRef(false);
  const navigate = (next: View, search = false) => {
    if (main.current) positions.current[view] = main.current.scrollTop;
    if (next !== "library" || search) setSelected(null);
    focusSearch.current = search;
    if (next === view && search) {
      const input = main.current?.querySelector<HTMLInputElement>("[data-search]");
      if (main.current?.inert) requestAnimationFrame(() => input?.select());
      else input?.select();
      focusSearch.current = false;
    }
    setView(next);
  };
  useLayoutEffect(() => {
    if (!main.current) return;
    main.current.scrollTop = positions.current[view];
    if (focusSearch.current) main.current.querySelector<HTMLInputElement>("[data-search]")?.select();
    focusSearch.current = false;
  }, [view, !!state]);

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      if (e.shiftKey && e.ctrlKey && e.key.toLowerCase() === "p" && !help) {
        e.preventDefault();
        if (!e.repeat) void handleTogglePause();
        return;
      }
      if (e.defaultPrevented || e.shiftKey) return;
      if (e.key === "F1") {
        e.preventDefault();
        if (!e.repeat) setHelp(!help);
        return;
      }
      if (help || !state || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      const pages: Record<string, View> = { "1": "library", "2": "displays", "3": "settings", k: "library", ",": "settings" };
      if (pages[key]) {
        e.preventDefault();
        if (!e.repeat) navigate(pages[key], key === "k" || key === ",");
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center gap-3 text-muted">
        <Spinner size={18} />
        <span className="text-[13px]">{t("正在连接壁纸引擎…")}</span>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden bg-transparent"
      onDragEnter={
        isTauri
          ? undefined
          : (e) => {
              e.preventDefault();
              dragDepth.current += 1;
              setDropActive(true);
            }
      }
      onDragOver={isTauri ? undefined : (e) => e.preventDefault()}
      onDragLeave={
        isTauri
          ? undefined
          : () => {
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (dragDepth.current === 0) setDropActive(false);
            }
      }
      onDrop={
        isTauri
          ? undefined
          : (e) => {
              e.preventDefault();
              dragDepth.current = 0;
              setDropActive(false);
            }
      }
    >
      <PanelVisible.Provider value={visible}>
      <Interactions.Provider value={interactions}>
      <TitleBar />
      {help && <Shortcuts close={() => setHelp(false)} />}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          view={view}
          onNavigate={navigate}
          onHelp={() => setHelp(true)}
          state={state}
          onTogglePause={handleTogglePause}
          onRestore={handleRestore}
          onReapply={handleReapply}
        />

        <main key={view} ref={main} className="lw-page relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
          {view === "library" && (
            <LibraryView
              preferences={library}
              update={patch => setLibrary(v => ({ ...v, ...patch }))}
              state={state}
              selectedId={selected}
              onSelect={handleSelectWallpaper}
              onApply={handleApply}
              onNotify={notify}
              onRefresh={refresh}
            />
          )}
          {view === "displays" && (
            <DisplaysView
              state={state}
              onApply={handleApply}
              onRefresh={refresh}
              onNotify={notify}
              onRestore={handleRestore}
              onReapply={handleReapply}
              onSelectWallpaper={(id) => {
                navigate("library");
                setSelected(id);
              }}
            />
          )}
          {view === "settings" && (
            <SettingsView
              state={state}
              themeInfo={themeInfo}
              onRefresh={refresh}
              onNotify={notify}
              onRestore={handleRestore}
              onReapply={handleReapply}
            />
          )}
        </main>

        {/* 默认 1260px 及宽屏侧栏并排推进，仅极窄屏平滑浮层抽屉 */}
        {selectedWallpaper && view === "library" && (
          <>
            <div
              className="anim-fade-in absolute inset-0 z-20 bg-black/45 backdrop-blur-[2px] min-[1120px]:hidden"
              onClick={() => setSelected(null)}
              aria-hidden="true"
            />
            <DetailPanel
              key={selectedWallpaper.id}
              state={state}
              wallpaper={selectedWallpaper}
              onClose={() => setSelected(null)}
              onApply={handleApply}
              onRefresh={refresh}
              onNotify={notify}
              onRemoved={() => setSelected(null)}
            />
          </>
        )}
      </div>

      {dropActive && (
        <div className="anim-fade-in pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-ink-950/76 backdrop-blur-md">
          <div className="flex flex-col items-center gap-3 rounded-[22px] border border-dashed border-brand-soft/65 bg-brand/14 px-12 py-10 shadow-[0_24px_70px_-20px_rgba(var(--brand-rgb),.45)]">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-brand-soft/35 bg-brand/25 text-brand-soft">
              <IconFilm size={22} />
            </span>
            <span className="text-[15px] font-semibold text-text">{t("松手即可导入壁纸")}</span>
            <span className="text-[12px] text-muted">
              {t("支持 MP4 / WebM 视频、图片、网页文件夹及 Wallpaper Engine 工程")}
            </span>
          </div>
        </div>
      )}

      </Interactions.Provider>
      </PanelVisible.Provider>
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
