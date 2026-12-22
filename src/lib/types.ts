// 与 Rust 端 serde 结构一一对应的类型

export type Kind = "video" | "image" | "web" | "url" | "scene";

export type SceneParamValue = number | string | boolean;

export interface SceneConfig {
  preset: string;
  params: Record<string, SceneParamValue>;
}

export interface WePropertyOption {
  label: string;
  value: unknown;
  localized_label?: Record<string, string>;
}

export interface WeProperty {
  key: string;
  type: "slider" | "bool" | "combo" | "color" | "text";
  text: string;
  localized_text?: Record<string, string>;
  value: unknown;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  precision?: number | null;
  options: WePropertyOption[];
  order: number;
}

export interface Wallpaper {
  id: string;
  name: string;
  kind: Kind;
  source: string;
  web_root: string | null;
  scene: SceneConfig | null;
  fit: string;
  volume: number;
  audio: boolean;
  created_at: number;
  updated_at: number;
  tags: string[];
  description: string | null;
  accent: string | null;
  has_preview: boolean;
  missing: boolean;
  web_props?: Record<string, unknown>;
}

export type AntiAliasingMode = "none" | "msaa2" | "msaa4" | "msaa8";
export type FullscreenAction = "keep" | "pause_per_monitor" | "smart" | "pause_all" | "stop";
export type AudioReaction = "mute" | "keep" | "pause";
export type VideoLoadMode = "disk" | "memory";
export type ThemeMode = "dark" | "light";

export interface AudioDevice {
  id: string;
  name: string;
  flow: "render" | "capture";
  is_default: boolean;
}

export interface AudioSpectrumEvent {
  bands: number[];
  level: number;
  bass: number;
  mid: number;
  treble: number;
}

export interface AudioMeterEvent {
  level: number;
  gated: boolean;
  active: boolean;
}

export interface Settings {
  autostart: boolean;
  pause_on_fullscreen: boolean;
  pause_on_battery: boolean;
  pause_on_maximized: boolean;
  mute_all: boolean;
  fps_cap: number;
  battery_fps: number;
  apply_on_start: boolean;
  start_hidden: boolean;
  anti_aliasing: AntiAliasingMode;
  screensaver_enabled: boolean;
  screensaver_minutes: number;
  screensaver_source: string;
  desktop_icon_opacity: number;
  fullscreen_action: FullscreenAction;
  fullscreen_audio_action: AudioReaction;
  other_audio_action: AudioReaction;
  video_load_mode: VideoLoadMode;
  theme_mode: ThemeMode;
  theme_follow_video: boolean;
  update_url: string;
  audio_input_device: string;
  audio_recording_volume: number;
  audio_recording_threshold: number;
  audio_reload_on_device_change: boolean;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  notes: string | null;
  pub_date: string | null;
  download_url: string | null;
  release_url: string | null;
  checked_at: number;
}

export interface Monitor {
  key: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

export interface Media {
  base: string;
  port: number;
  token: string;
}

export interface Runtime {
  paused: boolean;
  manual_paused: boolean;
  reason: string | null;
  on_battery: boolean;
  fps_cap: number;
  desktop_hidden: boolean;
  fullscreen_stopped?: boolean;
  fullscreen_monitors?: string[];
  other_audio_active?: boolean;
  force_mute?: boolean;
  applied: number;
  last_error: string | null;
  worker: string | null;
}

export interface AppState {
  wallpapers: Wallpaper[];
  assignments: Record<string, string>;
  settings: Settings;
  media: Media;
  runtime: Runtime;
  monitors: Monitor[];
  data_dir: string;
  version: string;
}

export interface Payload {
  monitor: string;
  revision: string;
  kind: Kind | null;
  wallpaper_id: string | null;
  name: string | null;
  media: string;
  media_url: string | null;
  web_url: string | null;
  scene_preset: string | null;
  scene_params: Record<string, SceneParamValue>;
  web_props?: Record<string, { value: unknown }> | null;
  fit: string;
  muted: boolean;
  volume: number;
  paused: boolean;
  reason: string | null;
  fps: number;
  anti_aliasing: AntiAliasingMode;
  force_mute: boolean;
  video_load_mode: VideoLoadMode;
  width: number;
  height: number;
  scale: number;
  thumbnail_hint: string | null;
  audio_reload_seq?: number;
}

export const KIND_LABEL: Record<Kind, string> = {
  video: "视频",
  image: "图片",
  web: "网页",
  url: "网址",
  scene: "场景",
};

export const REASON_LABEL: Record<string, string> = {
  fullscreen: "全屏程序运行中",
  "fullscreen-window": "全屏窗口",
  "fullscreen-stopped": "全屏已停止释放内存",
  "fullscreen-audio": "全屏音频暂停",
  "other-audio": "其他程序播放音频",
  maximized: "窗口最大化",
  presentation: "演示模式",
  battery: "电池供电",
  locked: "锁屏 / 无前台",
};
