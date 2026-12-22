import { t, errorText } from "./i18n";
// 统一的桥接层：在 Tauri 里走 invoke，在浏览器里走 mock（便于纯前端预览与走查）

import { invoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AppState,
  AudioDevice,
  Monitor,
  Payload,
  Settings,
  UpdateCheckResult,
  Wallpaper,
  SceneParamValue,
  WeProperty,
} from "./types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const DEFAULT_REPO_URL = "https://github.com/TonySen1/lumawall";

/* ------------------------------------------------------------- mock 数据 */

const MOCK_SCENES: Array<[string, string, string]> = [
  ["snow", "落雪静冬", "#a5b4fc"],
  ["particles", "星尘粒子", "#a78bfa"],
];

function mockWallpaper(preset: string, name: string, accent: string, i: number): Wallpaper {
  return {
    id: `scene-${preset}`,
    name,
    kind: "scene",
    source: preset,
    web_root: null,
    scene: { preset, params: {} },
    fit: "cover",
    volume: 0,
    audio: false,
    created_at: Date.now() - i * 1000,
    updated_at: Date.now() - i * 1000,
    tags: ["场景"],
    description: "内置场景动画",
    accent,
    has_preview: false,
    missing: false,
  };
}

const MOCK_MONITORS: Monitor[] = [
  { key: "\\\\.\\display1", name: "DISPLAY1", x: 0, y: 0, width: 2560, height: 1440, scale: 1.5, primary: true },
];

function mockState(): AppState {
  return {
    wallpapers: MOCK_SCENES.map(([p, n, a], i) => mockWallpaper(p, n, a, i)),
    assignments: { [MOCK_MONITORS[0].key]: "scene-snow" },
    settings: {
      autostart: false,
      pause_on_fullscreen: true,
      pause_on_battery: false,
      pause_on_maximized: false,
      mute_all: false,
      fps_cap: 60,
      battery_fps: 30,
      apply_on_start: true,
      start_hidden: false,
      anti_aliasing: "none",
      screensaver_enabled: false,
      screensaver_minutes: 5,
      screensaver_source: "",
      desktop_icon_opacity: 100,
      fullscreen_action: "pause_all",
      fullscreen_audio_action: "mute",
      other_audio_action: "keep",
      video_load_mode: "disk",
      theme_mode: "dark",
      theme_follow_video: false,
      update_url: DEFAULT_REPO_URL,
      audio_input_device: "",
      audio_recording_volume: 100,
      audio_recording_threshold: 0,
      audio_reload_on_device_change: true,
    },
    media: { base: "", port: 0, token: "" },
    runtime: {
      paused: false,
      manual_paused: false,
      reason: null,
      on_battery: false,
      fps_cap: 60,
      desktop_hidden: false,
      applied: 1,
      last_error: null,
      worker: "0x1a2b3c",
    },
    monitors: MOCK_MONITORS,
    data_dir: "%APPDATA%\\com.lumawall.app",
    version: "1.0.1",
  };
}

let mock: AppState = mockState();

function mockCall<T>(cmd: string, args?: Record<string, unknown>): T {
  const now = Date.now();
  switch (cmd) {
    case "get_state":
      return structuredClone(mock) as unknown as T;
    case "get_monitors":
      return mock.monitors as unknown as T;
    case "assign": {
      const key = String(args?.monitor);
      const id = args?.wallpaperId as string | null;
      if (id) mock.assignments[key] = id;
      else delete mock.assignments[key];
      mock.runtime.desktop_hidden = false;
      mock.runtime.applied = Object.keys(mock.assignments).length;
      return undefined as unknown as T;
    }
    case "assign_all": {
      const id = String(args?.wallpaperId);
      for (const m of mock.monitors) mock.assignments[m.key] = id;
      mock.runtime.desktop_hidden = false;
      mock.runtime.applied = Object.keys(mock.assignments).length;
      return undefined as unknown as T;
    }
    case "update_settings": {
      mock.settings = { ...mock.settings, ...(args?.patch as Partial<Settings>) } as Settings;
      return undefined as unknown as T;
    }
    case "update_wallpaper": {
      const id = String(args?.id);
      const patch = (args?.patch ?? {}) as Record<string, unknown>;
      mock.wallpapers = mock.wallpapers.map((w) =>
        w.id === id
          ? ({
              ...w,
              ...(patch.name !== undefined ? { name: String(patch.name) } : {}),
              ...(patch.fit !== undefined ? { fit: String(patch.fit) } : {}),
              ...(patch.volume !== undefined ? { volume: Number(patch.volume) } : {}),
              ...(patch.audio !== undefined ? { audio: Boolean(patch.audio) } : {}),
              ...(patch.sceneParams !== undefined
                ? {
                    scene: {
                      preset: w.scene?.preset ?? w.source,
                      params: patch.sceneParams as Record<string, SceneParamValue>,
                    },
                  }
                : {}),
              ...(patch.webProps !== undefined
                ? { web_props: patch.webProps as Record<string, unknown> }
                : {}),
              updated_at: now,
            } as Wallpaper)
          : w,
      );
      return undefined as unknown as T;
    }
    case "remove_wallpaper": {
      const id = String(args?.id);
      mock.wallpapers = mock.wallpapers.filter((w) => w.id !== id);
      for (const [k, v] of Object.entries(mock.assignments)) {
        if (v === id) delete mock.assignments[k];
      }
      return undefined as unknown as T;
    }
    case "add_scene": {
      const preset = String(args?.preset);
      const id = `scene-${preset}`;
      const existing = mock.wallpapers.find((w) => w.id === id);
      if (existing) return existing as unknown as T;
      const wp = mockWallpaper(preset, String(args?.name ?? preset), String(args?.accent ?? "#8b5cf6"), 0);
      mock.wallpapers = [wp, ...mock.wallpapers];
      return wp as unknown as T;
    }
    case "set_paused": {
      mock.runtime.manual_paused = Boolean(args?.paused);
      mock.runtime.paused = mock.runtime.manual_paused || !!mock.runtime.reason;
      return undefined as unknown as T;
    }
    case "set_desktop_hidden": {
      mock.runtime.desktop_hidden = Boolean(args?.hidden);
      mock.runtime.applied = mock.runtime.desktop_hidden ? 0 : Object.keys(mock.assignments).length;
      return undefined as unknown as T;
    }
    case "reapply":
      mock.runtime.desktop_hidden = false;
      return undefined as unknown as T;
    case "import_path":
    case "import_many":
      throw new Error(t("浏览器预览模式下不支持导入本地文件"));
    case "add_url": {
      const wp: Wallpaper = {
        ...mockWallpaper("snow", String(args?.url ?? t("网页壁纸")), "#38bdf8", 0),
        id: `url-${now}`,
        kind: "url",
        source: String(args?.url ?? ""),
        scene: null,
      };
      mock.wallpapers = [wp, ...mock.wallpapers];
      return wp as unknown as T;
    }
    case "check_update": {
      const target = String(args?.url ?? mock.settings.update_url ?? DEFAULT_REPO_URL).trim();
      if (!target) {
        throw new Error(t("请先填写更新源地址（支持 GitHub 仓库或 latest.json 链接）"));
      }
      return {
        current_version: mock.version,
        latest_version: mock.version,
        has_update: false,
        notes: null,
        pub_date: null,
        download_url: null,
        release_url: null,
        checked_at: now,
      } satisfies UpdateCheckResult as unknown as T;
    }
    case "open_external_url": {
      const target = String(args?.url ?? "").trim();
      if (target) window.open(target, "_blank", "noopener,noreferrer");
      return undefined as unknown as T;
    }
    case "get_audio_devices": {
      const devices: AudioDevice[] = [
        { id: "mock-render-default", name: "扬声器 (Realtek Audio)", flow: "render", is_default: true },
        { id: "mock-capture-default", name: "麦克风阵列 (USB Audio)", flow: "capture", is_default: true },
      ];
      return devices as unknown as T;
    }
    case "preview_audio_params":
    case "set_audio_consumer":
    case "set_audio_meter_active":
      return undefined as unknown as T;
    case "get_web_properties":
      return [] as unknown as T;
    default:
      return undefined as unknown as T;
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) return Promise.resolve(mockCall<T>(cmd, args));
  try { return await invoke<T>(cmd, args); }
  catch (err) { throw errorText(err); }
}

/* ------------------------------------------------------------- 查询 */

export const getState = () => call<AppState>("get_state");
export const getMonitors = () => call<Monitor[]>("get_monitors");
export const getPayload = (monitor: string) => call<Payload | null>("get_payload", { monitor });
export const getWebProperties = (id: string) => call<WeProperty[]>("get_web_properties", { id });

/* ------------------------------------------------------------- 壁纸库 */

export const importPath = (path: string) => call<Wallpaper>("import_path", { path });
export const importMany = (paths: string[]) => call<Wallpaper[]>("import_many", { paths });
export const addUrl = (url: string) => call<Wallpaper>("add_url", { url });
export const addScene = (preset: string, name: string, accent?: string) =>
  call<Wallpaper>("add_scene", { preset, name, accent: accent ?? null });
export const updateWallpaper = (id: string, patch: Record<string, unknown>) =>
  call<void>("update_wallpaper", { id, patch });
export const removeWallpaper = (id: string) => call<void>("remove_wallpaper", { id });

/* ------------------------------------------------------------- 应用 / 设置 */

export const assign = (monitor: string, wallpaperId: string | null) =>
  call<void>("assign", { monitor, wallpaperId });
export const assignAll = (wallpaperId: string) => call<void>("assign_all", { wallpaperId });
export const updateSettings = (patch: Partial<Settings>) => call<void>("update_settings", { patch });
export async function screensaverAction(command: "preview_screensaver" | "open_system_screensaver") {
  if (!isTauri) throw new Error(t("浏览器预览模式下不可用"));
  await invoke<void>(command);
}
export const previewDesktopIconOpacity = (opacity: number) =>
  isTauri ? invoke<void>("preview_desktop_icon_opacity", { opacity }) : Promise.resolve();
export const setPaused = (paused: boolean) => call<void>("set_paused", { paused });
export const setDesktopHidden = (hidden: boolean) => call<void>("set_desktop_hidden", { hidden });
export const reapply = () => call<void>("reapply");
export const revealDataDir = () => call<void>("reveal_data_dir");
export const revealWallpaperSource = (id: string) =>
  call<void>("reveal_wallpaper_source", { id });
export const checkUpdate = (url?: string) =>
  call<UpdateCheckResult>("check_update", url ? { url } : {});
export const openExternalUrl = (url: string) => call<void>("open_external_url", { url });
export const quitApp = () => call<void>("quit_app");
export const saveThumbnail = (id: string, dataUrl: string) =>
  call<void>("save_thumbnail", { id, dataUrl });
export const getAudioDevices = () => call<AudioDevice[]>("get_audio_devices");
export const previewAudioParams = (recordingVolume: number, recordingThreshold: number) =>
  isTauri
    ? invoke<void>("preview_audio_params", { recordingVolume, recordingThreshold })
    : Promise.resolve();
export const setAudioConsumer = (active: boolean) =>
  isTauri ? invoke<void>("set_audio_consumer", { active }) : Promise.resolve();
export const setAudioMeterActive = (active: boolean) =>
  isTauri ? invoke<void>("set_audio_meter_active", { active }) : Promise.resolve();

/* ------------------------------------------------------------- 系统对话框 */

export async function pickPaths(mode: "file" | "folder"): Promise<string[]> {
  if (!isTauri) throw new Error(t("浏览器预览模式下不可用"));
  const dialog = await import("@tauri-apps/plugin-dialog");
  if (mode === "folder") {
    const picked = await dialog.open({ directory: true, multiple: true, title: t("选择壁纸文件夹") });
    if (!picked) return [];
    return Array.isArray(picked) ? picked : [picked];
  }
  const picked = await dialog.open({
    multiple: true,
    title: t("选择壁纸文件"),
    filters: [
      { name: t("壁纸工程"), extensions: ["json"] },
      { name: t("视频"), extensions: ["mp4", "webm", "mkv", "mov", "m4v"] },
      { name: t("图片"), extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"] },
      { name: t("网页"), extensions: ["html", "htm"] },
    ],
  });
  if (!picked) return [];
  return Array.isArray(picked) ? picked : [picked];
}

/* ------------------------------------------------------------- 事件 */

type Unlisten = () => void;

export async function listen<T = unknown>(
  name: string,
  handler: (payload: T) => void,
): Promise<Unlisten> {
  if (!isTauri) return () => {};
  // Backend emit_to targets a specific panel or monitor, never another display.
  const un = await tauriListen<T>(name, (e) => handler(e.payload), { target: getCurrentWindow().label });
  return un;
}

export async function onDragDrop(handlers: {
  onDrop: (paths: string[]) => void;
  onEnter?: () => void;
  onLeave?: () => void;
}): Promise<Unlisten> {
  if (!isTauri) return () => {};
  const win = getCurrentWindow();
  return win.onDragDropEvent((event) => {
    const type = event.payload.type;
    if (type === "enter" || type === "over") handlers.onEnter?.();
    else if (type === "leave") handlers.onLeave?.();
    else if (type === "drop") {
      handlers.onLeave?.();
      handlers.onDrop(event.payload.paths);
    }
  });
}

/* ------------------------------------------------------------- 窗口按钮 */

export const windowControls = {
  minimize: () => (isTauri ? getCurrentWindow().minimize() : Promise.resolve()),
  toggleMaximize: () => (isTauri ? getCurrentWindow().toggleMaximize() : Promise.resolve()),
  close: () => (isTauri ? getCurrentWindow().close() : Promise.resolve()),
};

/* ------------------------------------------------------------- 工具 */

export function thumbUrl(state: AppState, wp: Wallpaper): string | null {
  if (!wp.has_preview || !state.media.base) return null;
  return `${state.media.base}/t/${encodeURIComponent(wp.id)}?v=${wp.updated_at}`;
}

export function mediaUrl(state: AppState, wp: Wallpaper): string | null {
  if (!state.media.base) return null;
  if (wp.kind === "video" || wp.kind === "image") {
    return `${state.media.base}/m/${encodeURIComponent(wp.id)}`;
  }
  return null;
}
