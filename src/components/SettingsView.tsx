import { t, languages, locale, preference, setLanguage, type Language, errorText } from "../lib/i18n";
import { Children, isValidElement, useContext } from "react";
import { PanelVisible } from "./WallpaperCard";
import { Interactions } from "./Interactions";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import githubIcon from "../assets/github.png";
import {
  checkUpdate,
  DEFAULT_REPO_URL,
  getAudioDevices,
  listen,
  openExternalUrl,
  previewAudioParams,
  previewDesktopIconOpacity,
  quitApp,
  revealDataDir,
  screensaverAction,
  setAudioMeterActive,
  updateSettings,
} from "../lib/api";
import type { ThemeInfo } from "../lib/theme";
import type {
  AntiAliasingMode,
  AppState,
  AudioDevice,
  AudioMeterEvent,
  AudioReaction,
  FullscreenAction,
  Settings,
  ThemeMode,
  UpdateCheckResult,
  VideoLoadMode,
} from "../lib/types";
import type { ToastTone } from "./Toasts";
import {
  IconBolt,
  IconCheck,
  IconChevron,
  IconCpu,
  IconExternal,
  IconFolder,
  IconGlobe,
  IconMonitor,
  IconPalette,
  IconPower,
  IconPlay,
  IconRefresh,
  IconRestore,
  IconSearch,
  IconShield,
  IconVolume,
  IconX,
} from "./icons";
import { Badge, Button, Segmented, Slider, Toggle, cx } from "./ui";

function Row({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <div className="lw-row flex items-center justify-between gap-6 py-3.5"
      onClick={e => {
        if (!(e.target as HTMLElement).closest("button,input,select,a")) {
          e.currentTarget.querySelector<HTMLButtonElement>('[role="switch"]')?.click();
        }
      }}>
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-text">{title}</p>
        {desc && <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{desc}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="surface-card rounded-[16px] px-4 [&>*+*]:border-t [&>*+*]:border-line">
      <div className="flex items-center gap-2.5 py-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-brand/16 text-brand-soft">
          {icon}
        </span>
        <h2 className="text-[12.5px] font-semibold tracking-wide text-text/90">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function MatchingSections({ children, query, reset }: { children: ReactNode; query: string; reset: () => void }) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!query.trim()) return children;
  const results = Children.map(children, section => {
    if (!isValidElement<Parameters<typeof Section>[0]>(section)) return null;
    const { title, icon, children: rows } = section.props;
    const visible = Children.toArray(rows).filter(row => {
      if (!isValidElement<{title?: string; desc?: string}>(row)) return false;
      const extra = title === t("数据与关于") ? t("版本 更新 github") : title === t("外观与主题") ? t("主色调") : t("错误");
      const languageNames = row.props.title === t("界面语言") ? Object.values(languages).join(" ") + " language 语言 語言 言語" : "";
      const aliases = title === t("屏幕保护程序") ? "屏保 螢幕保護 screensaver screen saver" : "";
      const text = [title, aliases, languageNames, row.type === Row ? row.props.title : extra, row.props.desc].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
    return visible.length ? <Section title={title} icon={icon}>{visible}</Section> : null;
  });
  return results?.length ? results : (
    <div className="surface-card rounded-2xl p-8 text-center text-sm text-muted">
      {t("没有匹配的设置")} <Button variant="ghost" onClick={reset}>{t("清除搜索")}</Button>
    </div>
  );
}

export function SettingsView({
  state,
  themeInfo,
  onRefresh,
  onNotify,
  onRestore,
  onReapply,
}: {
  state: AppState;
  themeInfo: ThemeInfo;
  onRefresh: () => Promise<void>;
  onNotify: (text: string, tone?: ToastTone) => void;
  onRestore: () => void;
  onReapply: () => void;
}) {
  const s = state.settings;
  const sources = state.wallpapers.filter(w => !w.missing);
  const saverSource = sources.some(w => w.id === s.screensaver_source) ? s.screensaver_source : "";
  const saverSelect = "h-9 max-w-[min(220px,32vw)] rounded-[10px] border border-line-strong bg-field px-3 text-[13px] text-text hover:border-brand-soft/60";
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const { options, reduced, change: changeLocal } = useContext(Interactions);
  const [undo, setUndo] = useState<(() => void) | null>(null);
  const change = (fields: Partial<typeof options>) => {
    const previous = Object.fromEntries(Object.keys(fields).map(k => [k, options[k as keyof typeof options]]));
    changeLocal(fields);
    setStatus("已保存");
    setUndo(() => () => {
      changeLocal(previous);
      setUndo(null);
      setStatus("已撤销");
    });
  };
  const [saving, setSaving] = useState(0);
  const [status, setStatus] = useState("更改自动保存");
  const queue = useRef(Promise.resolve());
  const [iconOpacity, setIconOpacity] = useState<number>(s.desktop_icon_opacity ?? 100);
  const draggingOpacityRef = useRef(false);
  const targetOpacityRef = useRef<number>(s.desktop_icon_opacity ?? 100);
  const displayOpacityRef = useRef<number>(s.desktop_icon_opacity ?? 100);
  const pendingCommitRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const panelVisible = useContext(PanelVisible);
  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [loadingAudioDevices, setLoadingAudioDevices] = useState(false);
  const [recVolume, setRecVolume] = useState<number>(s.audio_recording_volume ?? 100);
  const [recThreshold, setRecThreshold] = useState<number>(s.audio_recording_threshold ?? 0);
  const [audioMeter, setAudioMeter] = useState<AudioMeterEvent>({ level: 0, gated: false, active: false });
  const draggingAudioRef = useRef(false);

  useEffect(() => {
    if (!draggingAudioRef.current) {
      setRecVolume(s.audio_recording_volume ?? 100);
    }
  }, [s.audio_recording_volume]);

  useEffect(() => {
    if (!draggingAudioRef.current) {
      setRecThreshold(s.audio_recording_threshold ?? 0);
    }
  }, [s.audio_recording_threshold]);

  const loadAudioDevices = async () => {
    setLoadingAudioDevices(true);
    try {
      const list = await getAudioDevices();
      setAudioDevices(list);
    } catch {
      /* 忽略设备枚举异常 */
    } finally {
      setLoadingAudioDevices(false);
    }
  };

  useEffect(() => {
    if (!panelVisible) return;
    let alive = true;
    void loadAudioDevices();
    void setAudioMeterActive(true);
    const unsubs: Array<() => void> = [];
    void listen("lw:audio-devices-changed", () => {
      if (alive) void loadAudioDevices();
    }).then((un) => {
      if (alive) unsubs.push(un);
      else un();
    });
    void listen<AudioMeterEvent>("lw:audio-meter", (ev) => {
      if (alive) setAudioMeter(ev);
    }).then((un) => {
      if (alive) unsubs.push(un);
      else un();
    });
    return () => {
      alive = false;
      void setAudioMeterActive(false);
      unsubs.forEach((u) => u());
    };
  }, [panelVisible]);

  useEffect(() => {
    if (!draggingOpacityRef.current && pendingCommitRef.current === null) {
      const next = s.desktop_icon_opacity ?? 100;
      setIconOpacity(next);
      targetOpacityRef.current = next;
      displayOpacityRef.current = next;
    }
  }, [s.desktop_icon_opacity]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (pendingCommitRef.current !== null) {
        const finalVal = pendingCommitRef.current;
        pendingCommitRef.current = null;
        void updateSettings({ desktop_icon_opacity: finalVal }).catch(() => {});
      }
    };
  }, []);

  const patch = (p: Partial<Settings>, restoring = false) => {
    const previous = Object.fromEntries(Object.keys(p).map(k => [k, s[k as keyof Settings]]));
    setSaving(n => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        await updateSettings(p);
        await onRefresh();
        setUndo(restoring ? null : () => () => { void patch(previous, true); });
        setStatus(restoring ? "已撤销" : "已保存");
      } catch (err) {
        setStatus("保存失败");
        onNotify(String(err), "err");
      } finally {
        setSaving(n => n - 1);
      }
    });
    return queue.current;
  };

  // 以显示器原生刷新率平滑插值推送 0..255 DWM 透明度（拖拽紧跟、点击滑轨顺滑过渡，动画落定再落盘）
  const startSmoothOpacityLoop = () => {
    if (rafRef.current) return;
    const stepFrame = () => {
      const target = targetOpacityRef.current;
      const cur = displayOpacityRef.current;
      const diff = target - cur;
      if (Math.abs(diff) <= 0.15) {
        displayOpacityRef.current = target;
        void previewDesktopIconOpacity(target);
        rafRef.current = 0;
        if (pendingCommitRef.current !== null) {
          const toSave = pendingCommitRef.current;
          pendingCommitRef.current = null;
          void patch({ desktop_icon_opacity: toSave });
        }
        return;
      }
      const next = reduced ? target : cur + diff * 0.34;
      displayOpacityRef.current = next;
      void previewDesktopIconOpacity(next);
      rafRef.current = requestAnimationFrame(stepFrame);
    };
    rafRef.current = requestAnimationFrame(stepFrame);
  };

  const handleOpacityChange = (val: number) => {
    const clamped = Math.min(100, Math.max(0, val));
    pendingCommitRef.current = null;
    draggingOpacityRef.current = true;
    setIconOpacity(clamped);
    targetOpacityRef.current = clamped;
    startSmoothOpacityLoop();
  };

  const handleOpacityCommit = (val: number) => {
    draggingOpacityRef.current = false;
    const rounded = Math.round(Math.min(100, Math.max(0, val)));
    setIconOpacity(rounded);
    targetOpacityRef.current = rounded;
    pendingCommitRef.current = rounded;
    startSmoothOpacityLoop();
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await checkUpdate(DEFAULT_REPO_URL);
      setUpdateResult(res);
      if (res.has_update) {
        onNotify(t("发现新版本 v{0}", res.latest_version), "info");
      } else {
        onNotify(t("当前已是最新版本 v{0}", res.current_version), "ok");
      }
    } catch (err) {
      setUpdateResult(null);
      setUpdateError(errorText(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="flex flex-col">
      <header className="sticky top-0 z-10 border-b border-line bg-sticky backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-[780px] flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-6 pb-3.5 pt-4">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.01em] text-text">
              {t("设置")}
            </h1>
            <div className="mt-0.5 flex min-h-[22px] items-center gap-2">
              <span
                role="status"
                className={cx(
                  "inline-flex items-center gap-1.5 text-[12px] transition-colors duration-200",
                  saving > 0
                    ? "text-muted"
                    : status === "保存失败"
                      ? "text-danger"
                      : status === "已保存"
                        ? "text-ok"
                        : "text-faint",
                )}
              >
                {saving > 0 ? (
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-current/25 border-t-current"
                  />
                ) : status === "已保存" ? (
                  <IconCheck size={12} />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cx(
                      "h-1.5 w-1.5 rounded-full",
                      status === "保存失败"
                        ? "bg-danger"
                        : status === "已撤销"
                          ? "bg-muted"
                          : "bg-ok/70",
                    )}
                  />
                )}
                {saving > 0 ? t("保存中…") : t(status)}
              </span>
              {undo && (
                <button
                  type="button"
                  className="anim-fade-in inline-flex items-center gap-1 rounded-md border border-brand-soft/25 bg-brand/10 px-1.5 py-[1px] text-[11px] font-medium text-brand-soft transition-colors hover:border-brand-soft/45 hover:bg-brand/18 disabled:opacity-50"
                  disabled={saving > 0}
                  onClick={undo}
                  title={t("撤销上一次设置更改")}
                >
                  <IconRestore size={11} />
                  {t("撤销")}
                </button>
              )}
            </div>
          </div>

          <div className="group relative w-[240px] max-w-full shrink-0">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint transition-colors duration-200 group-focus-within:text-brand-soft">
              <IconSearch size={14} />
            </span>
            <input
              ref={search}
              data-search
              value={query}
              aria-label={t("搜索设置")}
              placeholder={t("搜索设置…")}
              onChange={e => { setQuery(e.target.value); e.currentTarget.closest("main")!.scrollTop = 0; }}
              onKeyDown={e => {
                if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                  if (query) setQuery(""); else e.currentTarget.blur();
                }
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  e.currentTarget.closest("main")?.querySelector<HTMLElement>("section :is(button:not(:disabled):not([tabindex='-1']),input,select)")?.focus();
                }
              }}
              className={cx(
                "h-9 w-full rounded-[10px] border border-line bg-field pl-9 text-[12.5px] text-text placeholder:text-faint transition-all duration-200 hover:border-line-strong focus:border-brand-soft/75 focus:outline-none focus:ring-2 focus:ring-brand/28",
                query ? "pr-8" : "pr-16",
              )}
            />
            {query ? (
              <button
                type="button"
                aria-label={t("清除搜索")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint transition-colors hover:bg-chip-hover hover:text-text"
                onClick={() => { setQuery(""); search.current?.focus(); }}
              >
                <IconX size={13} />
              </button>
            ) : (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded-[6px] border border-line bg-chip px-1.5 py-[1px] font-mono text-[10.5px] leading-[16px] text-faint transition-opacity duration-150 group-focus-within:opacity-45"
              >
                Ctrl+,
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-4 px-6 pb-12 pt-5">
      <MatchingSections query={query} reset={() => { setQuery(""); search.current?.focus(); }}>
      <Section title={t("外观与主题")} icon={<IconPalette size={14} />}>
        <Row title={t("界面语言")} desc={t("更改控制面板与托盘菜单的语言，立即生效")}>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand-soft">
              <IconGlobe size={15} />
            </span>
            <select id="language" aria-label={t("界面语言")} value={preference}
              className="h-9 min-w-44 rounded-[10px] border border-line-strong bg-field pl-9 pr-8 text-[13px] text-text transition-colors hover:border-brand-soft/60"
              onChange={e => {
                const previous = preference;
                const apply = (value: Language, restoring = false) => {
                  setQuery("");
                  if (!setLanguage(value)) onNotify(t("语言偏好无法保存，本次仍可使用"), "err");
                  setStatus(restoring ? "已撤销" : "已保存");
                };
                apply(e.currentTarget.value as Language);
                setUndo(() => () => { apply(previous, true); setUndo(null); });
              }}>
              <option value="system">{t("跟随系统")}{preference === "system" ? " · " + languages[locale] : ""}</option>
              {Object.entries(languages).map(([id, name]) => <option key={id} lang={id} value={id}>{name}</option>)}
            </select>
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-faint">
              <IconChevron size={14} />
            </span>
          </div>
        </Row>
        <Row
          title={t("界面主题")}
          desc={t("切换控制面板的深色 / 浅色外观（仅影响控制面板，不影响桌面壁纸呈现）")}
        >
          <Segmented<ThemeMode>
            label={t("界面主题")}
            value={s.theme_mode ?? "dark"}
            onChange={(v) => void patch({ theme_mode: v })}
            options={[
              { value: "dark", label: t("暗色") },
              { value: "light", label: t("亮色") },
            ]}
          />
        </Row>

        <Row
          title={t("跟随当前视频主色调")}
          desc={t("自动提取当前正在应用的视频壁纸主要色彩，动态适配界面强调色与背景极光氛围")}
        >
          <Toggle
            label={t("跟随当前视频主色调")}
            checked={Boolean(s.theme_follow_video)}
            onChange={(v) => void patch({ theme_follow_video: v })}
          />
        </Row>

        {s.theme_follow_video && (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex items-center -space-x-1.5">
                <span
                  className="h-5 w-5 rounded-full border border-line-strong shadow-sm"
                  style={{ backgroundColor: themeInfo.primaryHex }}
                  title={t("主色调 {0}", themeInfo.primaryHex)}
                />
                <span
                  className="h-5 w-5 rounded-full border border-line-strong shadow-sm"
                  style={{ backgroundColor: themeInfo.secondaryHex }}
                  title={t("辅色调 {0}", themeInfo.secondaryHex)}
                />
              </div>
              <span className="truncate text-[12px] text-muted">
                {themeInfo.status === "extracted" && themeInfo.sourceName
                  ? t("提取自「{0}」", themeInfo.sourceName)
                  : themeInfo.status === "extracting"
                    ? t("正在提取视频主色…")
                    : t("当前未应用视频壁纸，已回退默认色调")}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase text-faint tabular-nums">
              <span>{themeInfo.primaryHex}</span>
              <span>·</span>
              <span>{themeInfo.secondaryHex}</span>
            </div>
          </div>
        )}
      </Section>

      <Section title={t("交互与预览")} icon={<IconBolt size={14} />}>
        <Row title={t("界面动效")} desc={t("减少动效会关闭页面转场、卡片缩放和自动预览，桌面壁纸继续播放")}>
          <Segmented label={t("界面动效")} value={options.motion} onChange={motion => change({ motion })}
            options={[{value:"system",label:t("跟随系统")},{value:"reduce",label:t("减少动效")}]} />
        </Row>
        <Row title={t("悬停预览")} desc={reduced ? t("减少动效期间暂停预览，保留你的选择") : t("鼠标停留在壁纸卡片时播放场景或静音视频")}>
          <Toggle label={t("悬停预览")} checked={options.preview} onChange={preview => change({preview})} />
        </Row>
        <Row title={t("视频预览延迟")} desc={t("延长等待时间，避免快速扫过卡片时频繁加载视频")}>
          <fieldset disabled={!options.preview || reduced} className="disabled:opacity-45">
            <Segmented label={t("视频预览延迟")} value={options.delay} onChange={delay => change({delay})}
              options={[{value:0,label:t("即时")},{value:140,label:"140 ms"},{value:400,label:"400 ms"}]} />
          </fieldset>
        </Row>
        <Row title={t("紧凑布局")} desc={t("缩小壁纸卡片和间距，每行显示更多内容")}>
          <Toggle label={t("紧凑布局")} checked={options.compact} onChange={compact => change({compact})} />
        </Row>
      </Section>

      <Section title={t("屏幕保护程序")} icon={<IconMonitor size={14} />}>
        <Row title={t("自动启动屏保")} desc={t("仅在 LumaWall 运行时生效，全屏应用播放期间跳过")}>
          <Toggle label={t("自动启动屏保")} checked={s.screensaver_enabled}
            onChange={screensaver_enabled => void patch({ screensaver_enabled })} />
        </Row>
        <Row title={t("空闲等待时间")} desc={t("从最后一次键盘或鼠标操作开始计时")}>
          <select aria-label={t("空闲等待时间")} className={saverSelect} value={s.screensaver_minutes}
            onChange={e => void patch({ screensaver_minutes: Number(e.target.value) })}>
            {[1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120].map(n =>
              <option key={n} value={n}>{t("{0} 分钟", n)}</option>)}
          </select>
        </Row>
        <Row title={t("屏保内容")} desc={t("可为所有屏幕指定同一张壁纸。未分配壁纸的屏幕显示黑色。")}>
          <select aria-label={t("屏保内容")} className={saverSelect} value={saverSource}
            onChange={e => void patch({ screensaver_source: e.target.value })}>
            <option value="">{t("跟随各屏幕壁纸")}</option>
            {sources.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Row>
        <Row title={t("全屏预览")} desc={t("移动鼠标或按任意键退出。屏保不会锁定电脑。")}>
          <Button size="sm" variant="primary" icon={<IconPlay size={12} />} disabled={saving > 0}
            onClick={() => void screensaverAction("preview_screensaver").catch(e => onNotify(errorText(e), "err"))}>
            {t("预览屏保")}
          </Button>
        </Row>
        <Row title={t("Windows 屏幕保护程序")} desc={t("在系统中设置恢复时显示登录屏幕")}>
          <Button size="sm" icon={<IconExternal size={12} />}
            onClick={() => void screensaverAction("open_system_screensaver").catch(e => onNotify(errorText(e), "err"))}>
            {t("打开系统设置")}
          </Button>
        </Row>
      </Section>

      <Section title={t("性能与画质")} icon={<IconCpu size={14} />}>
        <Row
          title={t("抗锯齿")}
          desc={t("所有档位保留显示器原生分辨率。2K 可选精细，4K 建议先用原生。更高档位通过超采样平滑边缘，会增加 GPU 负载。")}
        >
          <Segmented<AntiAliasingMode>
            label={t("抗锯齿")}
            value={s.anti_aliasing ?? "none"}
            onChange={(v) => void patch({ anti_aliasing: v })}
            options={[
              { value: "none", label: t("原生") },
              { value: "msaa2", label: t("轻度") },
              { value: "msaa4", label: t("精细") },
              { value: "msaa8", label: t("极致") },
            ]}
          />
        </Row>

        <Row
          title={t("视频加载")}
          desc={t("磁盘：按需流式读取（省内存）；内存：常驻内存循环播放（零磁盘唤醒，单文件上限 384MB）")}
        >
          <Segmented<VideoLoadMode>
            label={t("视频加载方式")}
            value={s.video_load_mode ?? "disk"}
            onChange={(v) => void patch({ video_load_mode: v })}
            options={[
              { value: "disk", label: t("磁盘") },
              { value: "memory", label: t("内存") },
            ]}
          />
        </Row>

        <Row title={t("场景帧率上限")} desc={t("内置场景动画的渲染帧率上限；视频按原帧率解码播放")}>
          <Segmented
            label={t("帧率上限")}
            value={s.fps_cap}
            onChange={(v) => void patch({ fps_cap: v })}
            options={[
              { value: 30, label: "30" },
              { value: 60, label: "60" },
              { value: 120, label: "120" },
              { value: 0, label: t("不限") },
            ]}
          />
        </Row>

        <Row title={t("电池供电时降帧")} desc={s.pause_on_battery ? t("电池供电时将直接暂停，关闭电池暂停后可调节帧率") : t("笔记本切换电池供电后自动限制渲染帧率")}>
          <fieldset disabled={s.pause_on_battery} className="transition-opacity disabled:opacity-45">
          <Segmented
            label={t("电池模式帧率")}
            value={s.battery_fps}
            onChange={(v) => void patch({ battery_fps: v })}
            options={[
              { value: 24, label: "24" },
              { value: 30, label: "30" },
              { value: 60, label: "60" },
            ]}
          />
          </fieldset>
        </Row>

        <Row title={t("电池供电时暂停动画")} desc={t("拔掉电源后直接暂停壁纸，最大限度延长续航")}>
          <Toggle
            label={t("电池时暂停")}
            checked={s.pause_on_battery}
            onChange={(v) => void patch({ pause_on_battery: v })}
          />
        </Row>
      </Section>

      <Section title={t("智能暂停与音频")} icon={<IconShield size={14} />}>
        <Row
          title={t("其他应用程序全屏时")}
          desc={t("检测到游戏或全屏应用时的壁纸运行策略；「停止」将销毁壁纸进程以彻底释放内存与显存")}
        >
          <div className="relative">
            <select
              aria-label={t("其他应用程序全屏时")}
              value={s.fullscreen_action ?? "pause_all"}
              onChange={(e) => void patch({ fullscreen_action: e.target.value as FullscreenAction })}
              className="h-9 min-w-[184px] appearance-none rounded-[10px] border border-line-strong bg-field pl-3 pr-8 text-[12.5px] text-text transition-colors hover:border-brand-soft/40 focus:border-brand-soft/60 focus:outline-none"
            >
              <option value="keep">{t("保持运行")}</option>
              <option value="pause_per_monitor">{t("按显示器暂停")}</option>
              <option value="smart">{t("智能暂停（3 分钟后按屏释放）")}</option>
              <option value="pause_all">{t("暂停所有")}</option>
              <option value="stop">{t("停止（释放内存）")}</option>
            </select>
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-faint">
              <IconChevron size={14} />
            </span>
          </div>
        </Row>

        <Row
          title={t("其他应用程序全屏时（音频）")}
          desc={t("全屏期间对壁纸声音的处理（如副屏保持画面运行但自动静音）")}
        >
          <Segmented<AudioReaction>
            label={t("其他应用程序全屏时的音频行为")}
            value={s.fullscreen_audio_action ?? "mute"}
            onChange={(v) => void patch({ fullscreen_audio_action: v })}
            options={[
              { value: "mute", label: t("静音") },
              { value: "keep", label: t("保持运行") },
              { value: "pause", label: t("暂停") },
            ]}
          />
        </Row>

        <Row
          title={t("其他应用程序播放音频时")}
          desc={t("检测到音乐、视频或游戏等其他程序正在发声时自动响应（自动排除 LumaWall 自身声音）")}
        >
          <Segmented<AudioReaction>
            label={t("其他应用程序播放音频时")}
            value={s.other_audio_action ?? "keep"}
            onChange={(v) => void patch({ other_audio_action: v })}
            options={[
              { value: "mute", label: t("静音") },
              { value: "keep", label: t("保持运行") },
              { value: "pause", label: t("暂停") },
            ]}
          />
        </Row>

        <Row title={t("其他窗口最大化时暂停")} desc={t("当浏览器或办公软件最大化覆盖桌面时暂停，零后台 GPU 占用")}>
          <Toggle
            label={t("最大化时暂停")}
            checked={s.pause_on_maximized}
            onChange={(v) => void patch({ pause_on_maximized: v })}
          />
        </Row>
      </Section>

      <Section title={t("音频")} icon={<IconVolume size={14} />}>
        <Row
          title={t("音频输出")}
          desc={t("开启视频与网页壁纸的声音输出；关闭后将全局静音")}
        >
          <Toggle
            label={t("音频输出")}
            checked={!s.mute_all}
            onChange={(v) => void patch({ mute_all: !v })}
          />
        </Row>

        <Row
          title={t("音频输入设备")}
          desc={t("选择用于音频响应壁纸的声音采集源（支持扬声器回环与麦克风）")}
        >
          <div className="flex items-center gap-1.5">
            <div className="relative">
              <select
                aria-label={t("音频输入设备")}
                value={s.audio_input_device ?? ""}
                onChange={(e) => void patch({ audio_input_device: e.currentTarget.value })}
                className="h-9 min-w-[220px] max-w-[280px] appearance-none truncate rounded-[10px] border border-line-strong bg-field pl-3 pr-8 text-[12.5px] text-text transition-colors hover:border-brand-soft/40 focus:border-brand-soft/60 focus:outline-none"
              >
                {(() => {
                  const renderDevices = audioDevices.filter((d) => d.flow === "render");
                  const captureDevices = audioDevices.filter((d) => d.flow === "capture");
                  const defaultRender = renderDevices.find((d) => d.is_default);
                  const savedId = s.audio_input_device ?? "";
                  const hasSaved = !savedId || audioDevices.some((d) => d.id === savedId);
                  return (
                    <>
                      <option value="">
                        {defaultRender
                          ? t("默认（{0}）", defaultRender.name)
                          : t("默认设备")}
                      </option>
                      {!hasSaved && (
                        <option value={savedId}>{t("已保存设备（当前不可用）")}</option>
                      )}
                      {renderDevices.length > 0 && (
                        <optgroup label={t("输出设备（回环录制）")}>
                          {renderDevices.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {captureDevices.length > 0 && (
                        <optgroup label={t("输入设备（麦克风）")}>
                          {captureDevices.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </>
                  );
                })()}
              </select>
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-faint">
                <IconChevron size={14} />
              </span>
            </div>
            <button
              type="button"
              onClick={() => void loadAudioDevices()}
              disabled={loadingAudioDevices}
              aria-label={t("刷新音频设备列表")}
              title={t("刷新音频设备列表")}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-line-strong bg-field text-muted transition-colors hover:border-brand-soft/40 hover:text-text disabled:opacity-45"
            >
              <IconRefresh size={14} className={loadingAudioDevices ? "animate-spin" : undefined} />
            </button>
          </div>
        </Row>

        <Row
          title={t("录音音量")}
          desc={t("调整音频响应采集的输入增益（0–200%，默认 100%）")}
        >
          <div className="flex w-[264px] items-center gap-2">
            <button
              type="button"
              className="rounded-md p-1 text-muted hover:bg-chip disabled:opacity-35"
              aria-label={t("恢复录音音量默认值")}
              title={t("恢复到 100")}
              disabled={recVolume === 100}
              onClick={() => {
                draggingAudioRef.current = false;
                setRecVolume(100);
                void previewAudioParams(100, recThreshold);
                void patch({ audio_recording_volume: 100 });
              }}
            >
              <IconRestore size={14} />
            </button>
            <div className="min-w-0 flex-1">
              <Slider
                label={t("录音音量")}
                value={recVolume}
                min={0}
                max={200}
                step={1}
                onChange={(v) => {
                  const rounded = Math.round(v);
                  draggingAudioRef.current = true;
                  setRecVolume(rounded);
                  void previewAudioParams(rounded, recThreshold);
                }}
                onCommit={(v) => {
                  const rounded = Math.round(Math.min(200, Math.max(0, v)));
                  draggingAudioRef.current = false;
                  setRecVolume(rounded);
                  void previewAudioParams(rounded, recThreshold);
                  void patch({ audio_recording_volume: rounded });
                }}
                format={(v) => `${Math.round(v)}%`}
              />
            </div>
            <input
              type="number"
              min={0}
              max={200}
              aria-label={t("录音音量数值")}
              value={recVolume}
              onChange={(e) => {
                const n = Number(e.currentTarget.value);
                if (!Number.isFinite(n)) return;
                const clamped = Math.round(Math.min(200, Math.max(0, n)));
                setRecVolume(clamped);
                void previewAudioParams(clamped, recThreshold);
              }}
              onBlur={() => void patch({ audio_recording_volume: recVolume })}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="h-7 w-13 shrink-0 rounded-[7px] border border-line-strong bg-field px-1.5 text-center font-mono text-[11.5px] text-text tabular-nums focus:border-brand-soft/60 focus:outline-none"
            />
          </div>
        </Row>

        <Row
          title={t("录音阈值")}
          desc={t("低于此电平的环境底噪将被忽略，防止静止画面随底噪抖动（0–100）")}
        >
          <div className="flex w-[264px] flex-col gap-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-md p-1 text-muted hover:bg-chip disabled:opacity-35"
                aria-label={t("恢复录音阈值默认值")}
                title={t("恢复到 0")}
                disabled={recThreshold === 0}
                onClick={() => {
                  draggingAudioRef.current = false;
                  setRecThreshold(0);
                  void previewAudioParams(recVolume, 0);
                  void patch({ audio_recording_threshold: 0 });
                }}
              >
                <IconRestore size={14} />
              </button>
              <div className="min-w-0 flex-1">
                <Slider
                  label={t("录音阈值")}
                  value={recThreshold}
                  min={0}
                  max={100}
                  step={1}
                  onChange={(v) => {
                    const rounded = Math.round(v);
                    draggingAudioRef.current = true;
                    setRecThreshold(rounded);
                    void previewAudioParams(recVolume, rounded);
                  }}
                  onCommit={(v) => {
                    const rounded = Math.round(Math.min(100, Math.max(0, v)));
                    draggingAudioRef.current = false;
                    setRecThreshold(rounded);
                    void previewAudioParams(recVolume, rounded);
                    void patch({ audio_recording_threshold: rounded });
                  }}
                  format={(v) => `${Math.round(v)}`}
                />
              </div>
              <input
                type="number"
                min={0}
                max={100}
                aria-label={t("录音阈值数值")}
                value={recThreshold}
                onChange={(e) => {
                  const n = Number(e.currentTarget.value);
                  if (!Number.isFinite(n)) return;
                  const clamped = Math.round(Math.min(100, Math.max(0, n)));
                  setRecThreshold(clamped);
                  void previewAudioParams(recVolume, clamped);
                }}
                onBlur={() => void patch({ audio_recording_threshold: recThreshold })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                className="h-7 w-13 shrink-0 rounded-[7px] border border-line-strong bg-field px-1.5 text-center font-mono text-[11.5px] text-text tabular-nums focus:border-brand-soft/60 focus:outline-none"
              />
            </div>
            <div
              className="relative ml-7 mr-[58px] h-1 overflow-hidden rounded-full bg-field"
              title={t("实时输入电平")}
            >
              <div
                className={cx(
                  "h-full rounded-full transition-[width] duration-75",
                  audioMeter.gated ? "bg-muted/50" : "bg-ok/80",
                )}
                style={{ width: `${Math.round(Math.min(100, Math.max(0, audioMeter.level * 100)))}%` }}
              />
              {recThreshold > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 w-[1.5px] bg-warn"
                  style={{ left: `${recThreshold}%` }}
                />
              )}
            </div>
          </div>
        </Row>

        <Row
          title={t("更改输出设备时重新加载")}
          desc={t("切换扬声器或耳机等系统默认输出设备时，自动重新加载壁纸音频与采集通道")}
        >
          <Toggle
            label={t("更改输出设备时重新加载")}
            checked={s.audio_reload_on_device_change ?? true}
            onChange={(v) => void patch({ audio_reload_on_device_change: v })}
          />
        </Row>
      </Section>

      <Section title={t("桌面引擎")} icon={<IconMonitor size={14} />}>
        <Row
          title={t("桌面图标不透明度")}
          desc={t("调节原生桌面图标透明度以更好欣赏壁纸（100% 时不修改原生窗口；退出或还原自动恢复 100%）")}
        >
          <div className="flex w-[220px] items-center gap-2">
            <button className="rounded-md p-1 text-muted hover:bg-chip disabled:opacity-35"
              aria-label={t("恢复图标不透明度")} title={t("恢复到 100%")} disabled={iconOpacity === 100}
              onClick={() => handleOpacityCommit(100)}><IconRestore size={14} /></button>
            <Slider
              label={t("桌面图标不透明度")}
              value={iconOpacity}
              min={0}
              max={100}
              step={0.5}
              onChange={handleOpacityChange}
              onCommit={handleOpacityCommit}
              format={(v) => `${Math.round(v)}%`}
            />
          </div>
        </Row>

        <Row
          title={t("壁纸接管状态")}
          desc={
            state.runtime.desktop_hidden
              ? t("当前显示 Windows 原生壁纸")
              : state.runtime.fullscreen_stopped
                ? t("全屏策略已暂时释放壁纸窗口以节约内存")
                : t("已接管 {0} 块显示器", state.runtime.applied || Object.keys(state.assignments).length)
          }
        >
          <div className="flex gap-2">
            <Button size="sm" variant="soft" icon={<IconRestore size={12} />} onClick={onRestore}>
              {t("还原桌面")}
            </Button>
            <Button size="sm" variant="primary" onClick={onReapply}>
              {t("重新应用")}
            </Button>
          </div>
        </Row>

        <Row title={t("桌面层句柄")} desc={t("壁纸所挂载的 WorkerW 背景层句柄（仅重绘背景层，不干扰图标整理软件）")}>
          <span className="rounded-md border border-line bg-field px-2 py-1 font-mono text-[11.5px] text-muted tabular-nums">
            {state.runtime.worker ?? "—"}
          </span>
        </Row>

        {state.runtime.last_error && (
          <div className="py-3">
            <div className="flex items-start gap-2 rounded-[10px] border border-danger/30 bg-danger/10 p-2.5">
              <span className="mt-0.5 text-danger">
                <IconX size={14} />
              </span>
              <p className="text-[11.5px] leading-relaxed text-danger">{errorText(state.runtime.last_error)}</p>
            </div>
          </div>
        )}
      </Section>

      <Section title={t("启动与常驻")} icon={<IconBolt size={14} />}>
        <Row title={t("开机自启")} desc={t("登录 Windows 后自动在托盘运行并接管桌面壁纸")}>
          <Toggle
            label={t("开机自启")}
            checked={s.autostart}
            onChange={(v) => void patch({ autostart: v })}
          />
        </Row>
        <Row title={t("启动时静默最小化到托盘")} desc={t("打开程序时不主动弹出控制面板窗口")}>
          <Toggle
            label={t("启动时最小化")}
            checked={s.start_hidden}
            onChange={(v) => void patch({ start_hidden: v })}
          />
        </Row>
        <Row title={t("启动后自动应用壁纸")} desc={t("关闭后需要手动点击「重新应用」才会接管桌面")}>
          <Toggle
            label={t("启动后自动应用")}
            checked={s.apply_on_start}
            onChange={(v) => void patch({ apply_on_start: v })}
          />
        </Row>
      </Section>

      <Section title={t("数据与关于")} icon={<IconFolder size={14} />}>
        <div className="py-3.5">
          <div className="flex items-center justify-between gap-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-[13px] font-medium text-text">{t("当前版本")}</p>
                <button
                  type="button"
                  onClick={() =>
                    void openExternalUrl(DEFAULT_REPO_URL).catch((err) => onNotify(String(err), "err"))
                  }
                  title={t("访问 GitHub 仓库")}
                  aria-label={t("访问 GitHub 仓库")}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-chip transition-all hover:border-line-strong hover:bg-chip-hover active:scale-95"
                >
                  <img
                    src={githubIcon}
                    alt="GitHub"
                    width={14}
                    height={14}
                    draggable={false}
                    className="lw-github-icon h-3.5 w-3.5 select-none opacity-90"
                  />
                </button>
                <Badge tone="brand">v{state.version}</Badge>
              </div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">
                {t("LumaWall Windows 动态壁纸引擎")}
              </p>
            </div>
            <div className="shrink-0">
              <Button
                size="sm"
                variant="soft"
                icon={<IconRefresh size={13} />}
                loading={checkingUpdate}
                onClick={() => void handleCheckUpdate()}
              >
                {t("检查更新")}
              </Button>
            </div>
          </div>

          {updateError && (
            <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-danger/30 bg-danger/10 px-3 py-2">
              <span className="mt-0.5 shrink-0 text-danger">
                <IconX size={13} />
              </span>
              <p className="text-[11.5px] leading-relaxed text-danger">{updateError}</p>
            </div>
          )}

          {updateResult && !updateError && (
            updateResult.has_update ? (
              <div className="mt-3 rounded-[12px] border border-brand-soft/35 bg-brand/12 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone="brand">{t("发现新版本 v")}{updateResult.latest_version}</Badge>
                    {updateResult.pub_date && (
                      <span className="font-mono text-[11px] text-faint tabular-nums">
                        {updateResult.pub_date.slice(0, 10)}
                      </span>
                    )}
                  </div>
                  {(updateResult.download_url || updateResult.release_url) && (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<IconExternal size={12} />}
                      onClick={() => {
                        const target = updateResult.download_url ?? updateResult.release_url;
                        if (target) {
                          void openExternalUrl(target).catch((err) => onNotify(String(err), "err"));
                        }
                      }}
                    >
                      {t("前往下载")}
                    </Button>
                  )}
                </div>
                {updateResult.notes && (
                  <p className="mt-2 line-clamp-4 whitespace-pre-line text-[11.5px] leading-relaxed text-muted">
                    {updateResult.notes}
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 rounded-[10px] border border-ok/30 bg-ok/10 px-3 py-2 text-[11.5px] text-ok">
                <IconCheck size={13} />
                <span>{t("当前已是最新版本 v{0}", updateResult.latest_version)}</span>
              </div>
            )
          )}
        </div>

        <Row title={t("本地数据目录")} desc={t("壁纸库索引、缩略图缓存与应用配置")}>
          <Button
            size="sm"
            variant="soft"
            icon={<IconExternal size={12} />}
            onClick={async () => {
              try {
                await revealDataDir();
              } catch (err) {
                onNotify(String(err), "err");
              }
            }}
          >
            {t("打开目录")}
          </Button>
        </Row>
        <div className="py-2.5">
          <p className="break-all rounded-[9px] border border-line bg-field px-3 py-2 font-mono text-[11px] text-faint">
            {state.data_dir}
          </p>
        </div>
        <Row title={t("退出 LumaWall")} desc={t("自动脱离并清理壁纸窗口、恢复系统壁纸与图标不透明度")}>
          <Button
            size="sm"
            variant="danger"
            icon={<IconPower size={13} />}
            onClick={async () => {
              try {
                await quitApp();
              } catch (err) {
                onNotify(String(err), "err");
              }
            }}
          >
            {t("退出应用")}
          </Button>
        </Row>
      </Section>
      </MatchingSections>

      <p className="px-1 text-[11.5px] leading-relaxed text-faint/85">
        {t("说明：场景动画由内置 WebGL / Canvas 引擎驱动，不解析 Wallpaper Engine 的 .pkg 场景包；视频与网页类 WE 工程可直接拖入导入。")}
      </p>
      </div>
    </div>
  );
}
