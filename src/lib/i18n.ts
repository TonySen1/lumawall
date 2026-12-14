import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import messages from "./messages.json";
import type { Wallpaper } from "./types";
import { findPreset } from "../scene";

export const languages = {
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
} as const;
type Locale = keyof typeof languages;
export type Language = Locale | "system";
const key = "lumawall.language";
const columns = { "zh-TW": 0, en: 1, ja: 2 } as const;

function loadLanguage(): Language {
  try {
    const saved = localStorage.getItem(key);
    if (saved && Object.hasOwn(languages, saved)) return saved as Locale;
  } catch { /* Use system preferences when storage is unavailable. */ }
  return "system";
}

function resolve(value: Language): Locale {
  if (value !== "system") return value;
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    if (/^zh(?:-|$)/i.test(tag)) {
      if (/-Hans(-|$)/i.test(tag)) return "zh-CN";
      return /-(Hant|TW|HK|MO)(-|$)/i.test(tag) ? "zh-TW" : "zh-CN";
    }
    if (/^ja(?:-|$)/i.test(tag)) return "ja";
    if (/^en(?:-|$)/i.test(tag)) return "en";
  }
  return "en";
}

export let preference = loadLanguage();
export let locale = resolve(preference);
const listeners = new Set<() => void>();
function refresh() {
  locale = resolve(preference);
  listeners.forEach(listener => listener());
}
export function setLanguage(value: Language) {
  preference = value;
  refresh();
  try {
    localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

export function t(source: string, ...args: unknown[]): string {
  const text = locale !== "zh-CN" && Object.hasOwn(messages, source)
    ? messages[source as keyof typeof messages][columns[locale]] ?? source
    : source;
  return args.length ? text.replace(/\{(\d+)\}/g, (token, i) => String(args[i] ?? token)) : text;
}

export function errorText(error: unknown) {
  return String(error).split("\n").map(line => {
    // Batch imports prepend the original file path. Translate only known diagnostics.
    const parts = line.split(": ");
    const index = parts.length > 1 && /[\\/]/.test(parts[0]) ? 1 : 0;
    const prefix = "更新服务器返回 HTTP ";
    const message = parts[index];
    parts[index] = message.startsWith(prefix)
      ? t(prefix) + message.slice(prefix.length)
      : t(message);
    return parts.join(": ");
  }).join("\n");
}

// Only translate known defaults. Names, paths and project metadata remain untouched in storage.
export function displayWallpaper(w: Wallpaper): Wallpaper {
  if (w.kind !== "scene") {
    return {
      ...w,
      name:
        w.id === "builtin-mountains" && w.name === "高山与云"
          ? t("高山与云")
          : w.id === "builtin-blackhole" && w.name === "黑洞"
            ? t("黑洞")
            : w.name,
      tags: w.tags.map(tag => ["视频", "网页", "图片", "在线"].includes(tag) ? t(tag) : tag),
      description:
        w.description === "来自 Wallpaper Engine 工程" ||
        w.description === "引力透镜黑洞与吸积盘实时渲染"
          ? t(w.description)
          : w.description,
    };
  }
  const preset = findPreset(w.scene?.preset ?? w.source);
  if (!preset) return w;
  return {
    ...w,
    name: w.name === preset.name ? t(preset.name) : w.name,
    description: w.description === "内置场景动画" ? t(w.description) : w.description,
    tags: [...new Set([
      ...w.tags.map(tag => tag === "场景" ? t(tag) : tag),
      ...preset.tags.map(tag => t(tag)),
    ])],
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("languagechange", refresh);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("languagechange", refresh);
  };
}

export function useLanguage(notify: (message: string, tone: "err") => void) {
  const language = useSyncExternalStore(subscribe, () => preference + "/" + locale);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("LumaWall 动态壁纸");
    if ("__TAURI_INTERNALS__" in window) {
      void invoke("set_ui_language", { locale }).catch(() => notify(t("托盘语言更新失败"), "err"));
    }
  }, [language, notify]);
  return language;
}
