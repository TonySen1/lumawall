import { t, locale } from "../lib/i18n";
import { useContext } from "react";
import { Interactions } from "./Interactions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addScene, addUrl, importMany, pickPaths } from "../lib/api";
import type { AppState, Kind, Wallpaper } from "../lib/types";
import { PRESETS } from "../scene";
import type { ToastTone } from "./Toasts";
import { WallpaperCard } from "./WallpaperCard";
import {
  IconCheck,
  IconChevron,
  IconFilm,
  IconFolder,
  IconGlobe,
  IconImage,
  IconLink,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconStar,
  IconX,
} from "./icons";
import { Button, IconButton, Menu, TextInput, cx } from "./ui";

const filters = (): Array<{ id: Kind | "all"; label: string }> => [
  { id: "all", label: t("全部") },
  { id: "scene", label: t("场景") },
  { id: "video", label: t("视频") },
  { id: "web", label: t("网页") },
  { id: "image", label: t("图片") },
];

function matchesFilter(wp: Wallpaper, filter: Kind | "all"): boolean {
  if (filter === "all") return true;
  if (filter === "web") return wp.kind === "web" || wp.kind === "url";
  return wp.kind === filter;
}

interface Preferences {
  favoritesOnly: boolean;
  query: string;
  filter: Kind | "all";
  targetMonitor: string;
}

export function LibraryView({
  preferences: { query, filter, targetMonitor, favoritesOnly },
  update,
  state,
  selectedId,
  onSelect,
  onApply,
  onNotify,
  onRefresh,
}: {
  preferences: Preferences;
  update: (patch: Partial<Preferences>) => void;
  state: AppState;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onApply: (wp: Wallpaper, monitorKey: string | null) => Promise<void>;
  onNotify: (text: string, tone?: ToastTone) => void;
  onRefresh: () => Promise<void>;
}) {
  const { options, change } = useContext(Interactions);
  const grid = useRef<HTMLDivElement>(null);
  const resetScroll = () => {
    const main = searchRef.current?.closest("main");
    if (main) main.scrollTop = 0;
  };
  const setQuery = (query: string) => { resetScroll(); update({ query }); };
  const setFilter = (filter: Preferences["filter"]) => { resetScroll(); update({ filter }); };
  const setTargetMonitor = (targetMonitor: string) => update({ targetMonitor });
  const [busy, setBusy] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [url, setUrl] = useState("");
  // "__all__" 表示应用到全部显示器，与单屏/多屏体验完全一致

  const searchRef = useRef<HTMLInputElement>(null);

  // 若选中的显示器已拔出，自动回退到「全部显示器」
  useEffect(() => {
    if (targetMonitor !== "__all__" && !state.monitors.some((m) => m.key === targetMonitor)) {
      setTargetMonitor("__all__");
    }
  }, [state.monitors, targetMonitor]);

  const favorites = useMemo(() => new Set(options.favorites), [options.favorites]);
  const toggleFavorite = useCallback(
    (id: string) => {
      const next = new Set(options.favorites);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      change({ favorites: [...next] });
    },
    [options.favorites, change],
  );
  const counts = useMemo(() => {
    const map: Record<string, number> = { all: state.wallpapers.length, scene: 0, video: 0, web: 0, image: 0 };
    for (const w of state.wallpapers) {
      if (w.kind === "url") map.web += 1;
      else if (w.kind in map) map[w.kind] += 1;
    }
    return map;
  }, [state.wallpapers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.wallpapers
      .filter((w) => matchesFilter(w, filter) && (!favoritesOnly || favorites.has(w.id)))
      .filter((w) =>
        q
          ? w.name.toLowerCase().includes(q) ||
            w.tags.some((t) => t.toLowerCase().includes(q)) ||
            (w.description ?? "").toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => {
        if (options.sort === "name") return a.name.localeCompare(b.name, locale, {numeric:true});
        if (options.sort === "created") return b.created_at - a.created_at;
        return b.updated_at - a.updated_at;
      });
  }, [filter, query, state.wallpapers, favoritesOnly, favorites, options.sort]);

  useEffect(() => {
    const main = searchRef.current?.closest("main");
    if (!main) return;
    const toolbar = main.querySelector<HTMLElement>(".sticky")!;
    const observer = new ResizeObserver(() => { main.style.scrollPaddingTop = (toolbar.offsetHeight + 12) + "px"; });
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  const applyLabel = useMemo(() => {
    if (state.monitors.length <= 1) return t("设为壁纸");
    if (targetMonitor === "__all__") return t("应用到全部");
    const idx = state.monitors.findIndex((m) => m.key === targetMonitor);
    return idx >= 0 ? t("应用到屏 {0}", idx + 1) : t("应用到全部");
  }, [state.monitors, targetMonitor, locale]);

  const importFiles = async (mode: "file" | "folder") => {
    setBusy(true);
    try {
      const paths = await pickPaths(mode);
      if (!paths.length) return;
      const added = await importMany(paths);
      onNotify(
        added.length > 1 ? t("已导入 {0} 个壁纸", added.length) : t("已导入「{0}」", added[0].name),
        "ok",
      );
      await onRefresh();
    } catch (err) {
      onNotify(String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  const submitUrl = async () => {
    const value = url.trim();
    if (!value || busy) return;
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) {
      onNotify(t("请输入完整的网址，例如 https://example.com"), "err");
      return;
    }
    setBusy(true);
    try {
      const wp = await addUrl(value);
      setUrl("");
      setUrlOpen(false);
      await onRefresh();
      onNotify(t("已添加网页壁纸「{0}」", wp.name), "ok");
    } catch (err) {
      onNotify(String(err), "err");
    } finally {
      setBusy(false);
    }
  };

  const applyWallpaper = useCallback(
    (wp: Wallpaper) => {
      const key = state.monitors.length > 1 && targetMonitor !== "__all__" ? targetMonitor : null;
      void onApply(wp, key);
    },
    [state.monitors.length, targetMonitor, onApply],
  );

  return (
    <div className="flex flex-col">
      {/* 顶部吸顶工具栏 */}
      <div className="sticky top-0 z-10 border-b border-line bg-sticky px-6 pb-3.5 pt-4 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-text">
              {t("壁纸库")}
            </h1>
            <p className="mt-0.5 text-[12px] text-faint">
              {t("共 {0} 项 · 支持拖入本地视频、图片或 Wallpaper Engine 工程", state.wallpapers.length)}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint">
                <IconSearch size={14} />
              </span>
              <input
                ref={searchRef}
                data-search
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    if (query) setQuery("");
                    else e.currentTarget.blur();
                  }
                  if (e.key === "ArrowDown" || e.key === "Enter") {
                    e.preventDefault();
                    grid.current?.querySelector<HTMLButtonElement>("[data-preview]")?.focus();
                  }
                }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("搜索名称或标签… (Ctrl+K)")}
                aria-label={t("搜索壁纸")}
                className="h-9 w-[210px] rounded-[10px] border border-line-strong bg-field pl-8 pr-7 text-[12.5px] text-text placeholder:text-faint transition-all duration-200 focus:ring-2 focus:ring-brand/25 focus:border-brand-soft/60 focus:outline-none"
              />
              {query && (
                <button
                  onClick={() => { setQuery(""); searchRef.current?.focus(); }}
                  aria-label={t("清除搜索")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-faint transition-colors hover:bg-chip-hover hover:text-text"
                >
                  <IconX size={13} />
                </button>
              )}
            </div>

            <Menu
              trigger={({ toggle, open }) => (
                <Button aria-haspopup="menu" aria-expanded={open} variant="primary" icon={<IconPlus size={15} />} onClick={toggle} loading={busy}>
                  {t("添加壁纸")}
                </Button>
              )}
              items={[
                {
                  label: t("导入视频 / 图片 / 网页"),
                  icon: <IconFilm size={15} />,
                  onClick: () => void importFiles("file"),
                },
                {
                  label: t("导入文件夹 / WE 工程"),
                  icon: <IconFolder size={15} />,
                  onClick: () => void importFiles("folder"),
                },
                {
                  label: t("添加在线网页地址…"),
                  icon: <IconLink size={15} />,
                  onClick: () => { resetScroll(); setUrlOpen(true); },
                },
              ]}
            />
          </div>
        </div>

        {/* 分类筛选 + 多屏目标选择 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("类型筛选")}>
            {filters().map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  aria-pressed={active}
                  className={cx(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-all duration-200",
                    active
                      ? "border-brand-soft/55 bg-brand/24 text-text shadow-[0_4px_14px_-8px_rgba(var(--brand-rgb),.65)]"
                      : "border-line bg-chip text-muted hover:border-line-strong hover:bg-chip-hover hover:text-text",
                  )}
                >
                  {f.label}
                  <span
                    className={cx(
                      "font-mono text-[10.5px] tabular-nums",
                      active ? "text-brand-soft" : "text-faint",
                    )}
                  >
                    {counts[f.id] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button aria-pressed={favoritesOnly} title={t("只看收藏")} onClick={() => { resetScroll(); update({favoritesOnly: !favoritesOnly}); }}
              className="flex h-7 items-center gap-1 rounded-lg border border-line bg-chip px-2 text-xs text-muted hover:bg-chip-hover aria-pressed:text-brand-soft">
              <IconStar size={13} fill={favoritesOnly ? "currentColor" : "none"} />{t("收藏")}
            </button>
            <select aria-label={t("壁纸排序")} value={options.sort} onChange={e => { resetScroll(); change({sort:e.target.value}); }}
              className="h-7 rounded-lg border border-line bg-field px-1.5 text-xs text-muted">
              <option value="updated">{t("最近修改")}</option>
              <option value="created">{t("最近添加")}</option>
              <option value="name">{t("名称排序")}</option>
            </select>
            {(query || filter !== "all") && (
              <button className="rounded-lg px-2 py-1 text-xs text-brand-soft hover:bg-chip" onClick={() => update({query:"", filter:"all", favoritesOnly:false})}>
                {filtered.length} {t("项 · 清除筛选")}
              </button>
            )}
            <button aria-pressed={options.compact} className="rounded-lg border border-line bg-chip px-2 py-1 text-xs text-muted hover:bg-chip-hover aria-pressed:text-brand-soft"
              onClick={() => change({ compact: !options.compact })}>{t("紧凑布局")}</button>
          </div>
          {state.monitors.length > 1 && (
            <div className="flex items-center gap-2 text-[12px] text-faint">
              <span>{t("快捷应用目标")}</span>
              <div className="relative">
                <select
                  value={targetMonitor}
                  onChange={(e) => setTargetMonitor(e.target.value)}
                  aria-label={t("选择应用目标显示器")}
                  className="h-7 appearance-none rounded-[8px] border border-line-strong bg-field pl-2.5 pr-7 text-[12px] text-text transition-colors hover:border-brand-soft/40 focus:border-brand-soft/60 focus:outline-none"
                >
                  <option value="__all__">{t("全部显示器 ({0})", state.monitors.length)}</option>
                  {state.monitors.map((m, i) => (
                    <option key={m.key} value={m.key}>
                      {t("显示器 {0}", i + 1)}
                      {m.primary ? t("（主屏）") : ""} · {m.width}×{m.height}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-faint">
                  <IconChevron size={13} />
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 添加在线网址输入框 */}
      {urlOpen && (
        <div className="anim-fade-up mx-6 mt-4 flex items-center gap-2.5 rounded-[14px] border border-brand-soft/30 bg-card p-3 shadow-[0_14px_36px_-20px_rgba(var(--brand-rgb),.45)]">
          <span className="text-brand-2">
            <IconGlobe size={17} />
          </span>
          <div className="flex-1">
            <TextInput
              value={url}
              onChange={setUrl}
              placeholder={t("https://…（网页 / WebGL / 在线动态可视化，将嵌入桌面播放）")}
              autoFocus
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                e.stopPropagation();
                if (e.key === "Enter") void submitUrl();
                if (e.key === "Escape") setUrlOpen(false);
              }}
            />
          </div>
          <Button variant="primary" disabled={!url.trim()} onClick={() => void submitUrl()} loading={busy}>
            {t("添加")}
          </Button>
          <IconButton label={t("取消")} onClick={() => setUrlOpen(false)}>
            <IconX size={15} />
          </IconButton>
        </div>
      )}

      {/* 壁纸卡片网格 */}
      <div className="px-6 pb-10 pt-5">
        {filtered.length === 0 ? (
          <EmptyState
            hasQuery={favoritesOnly || query.length > 0 || filter !== "all"}
            onReset={() => {
              update({query:"", filter:"all", favoritesOnly:false});
            }}
            onPickFiles={() => void importFiles("file")}
          />
        ) : (
          <div ref={grid} className={options.compact ? "grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-3" : "grid grid-cols-[repeat(auto-fill,minmax(236px,1fr))] gap-4"}
            onKeyDown={e => {
              if (e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
              const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-preview]"));
              const i = cards.indexOf(e.target as HTMLButtonElement);
              if (i < 0) return;
              if (e.ctrlKey || e.metaKey) {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!e.repeat && !filtered[i].missing) applyWallpaper(filtered[i]);
                }
                return;
              }
              if (e.key.toLowerCase() === "f") {
                e.preventDefault();
                if (!e.repeat) toggleFavorite(filtered[i].id);
                return;
              }
              const cols = getComputedStyle(e.currentTarget).gridTemplateColumns.split(" ").length;
              const index: Record<string, number> = {
                ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols,
                ArrowDown: i + cols, Home: 0, End: cards.length - 1,
              };
              if (e.key in index) {
                e.preventDefault();
                cards[Math.max(0, Math.min(cards.length - 1, index[e.key]))].focus();
              }
            }}>
            {filtered.map((wp, i) => (
              <div
                key={wp.id}
                className="anim-fade-up"
                style={{ animationDelay: `${Math.min(i, 10) * 18}ms` }}
              >
                <WallpaperCard
                  state={state}
                  wallpaper={wp}
                  favorite={favorites.has(wp.id)}
                  onFavorite={toggleFavorite}
                  selected={selectedId === wp.id}
                  applyLabel={applyLabel}
                  onSelect={onSelect}
                  onDetail={onSelect}
                  onApply={applyWallpaper}
                />
              </div>
            ))}
          </div>
        )}

        {/* 内置场景预设货架 */}
        <section className="surface-card mt-8 rounded-[16px] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-brand/20 text-brand-soft">
                <IconSparkles size={14} />
              </span>
              <h2 className="text-[13px] font-semibold text-text">{t("内置场景引擎")}</h2>
              <span className="text-[11.5px] text-faint">
                {t("原生 WebGL / Canvas 实时渲染，移除后可随时点选重新添加")}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => {
              const existingId = `scene-${p.id}`;
              const exists = state.wallpapers.some((w) => w.id === existingId);
              return (
                <button
                  key={p.id}
                  onClick={async () => {
                    if (exists) {
                      onSelect(existingId);
                      return;
                    }
                    try {
                      const wp = await addScene(p.id, p.name, p.accent);
                      await onRefresh();
                      onSelect(wp.id);
                      onNotify(t("场景「{0}」已加入壁纸库", t(p.name)), "ok");
                    } catch (err) {
                      onNotify(String(err), "err");
                    }
                  }}
                  className={cx(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] transition-all duration-200",
                    exists
                      ? "border-line bg-chip text-muted hover:border-line-strong hover:bg-chip-hover hover:text-text"
                      : "border-brand-soft/40 bg-brand/16 text-brand-soft hover:bg-brand/26",
                  )}
                  title={exists ? t("{0}（点击打开详情）", t(p.summary)) : t("{0}（点击加入壁纸库）", t(p.summary))}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: p.accent }}
                    aria-hidden="true"
                  />
                  <span>{t(p.name)}</span>
                  {exists ? (
                    <IconCheck size={11} className="text-faint" />
                  ) : (
                    <IconPlus size={11} />
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

function EmptyState({
  hasQuery,
  onReset,
  onPickFiles,
}: {
  hasQuery: boolean;
  onReset: () => void;
  onPickFiles: () => void;
}) {
  return (
    <div className="anim-fade-up flex flex-col items-center justify-center rounded-[18px] border border-dashed border-line-strong bg-chip px-6 py-16 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-chip-hover text-brand-soft">
        {hasQuery ? <IconSearch size={22} /> : <IconImage size={22} />}
      </span>
      <p className="text-[14.5px] font-medium text-text">
        {hasQuery ? t("没有匹配的壁纸") : t("壁纸库还是空的")}
      </p>
      <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-faint">
        {hasQuery
          ? t("试试其他关键词，或清除筛选条件查看全部壁纸。")
          : t("拖入 MP4 / WebM、网页文件夹，或直接从下方内置场景开始。")}
      </p>
      <div className="mt-4 flex gap-2">
        {hasQuery ? (
          <Button variant="soft" onClick={onReset}>
            {t("重置筛选")}
          </Button>
        ) : (
          <Button variant="primary" onClick={onPickFiles} icon={<IconFilm size={14} />}>
            {t("导入本地壁纸")}
          </Button>
        )}
      </div>
    </div>
  );
}
