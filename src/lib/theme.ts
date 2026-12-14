// 界面主题（亮色 / 暗色）与当前视频壁纸主色调提取引擎

import { useEffect, useState } from "react";
import { mediaUrl, thumbUrl } from "./api";
import type { AppState, ThemeMode, Wallpaper } from "./types";

export const THEME_STORAGE_KEY = "lw:theme_mode";

export interface ThemePalette {
  brand: string;
  brandSoft: string;
  brand2: string;
  brandBright: string;
  brandDeep: string;
  brandRgb: string;
  brandSoftRgb: string;
  brand2Rgb: string;
}

export interface ThemeInfo {
  mode: ThemeMode;
  followVideo: boolean;
  status: "default" | "extracting" | "extracted" | "no-video";
  sourceName: string | null;
  primaryHex: string;
  secondaryHex: string;
}

export const DEFAULT_DARK_PALETTE: ThemePalette = {
  brand: "#7c3aed",
  brandSoft: "#a78bfa",
  brand2: "#22d3ee",
  brandBright: "#8b5cf6",
  brandDeep: "#6d28d9",
  brandRgb: "124, 58, 237",
  brandSoftRgb: "167, 139, 250",
  brand2Rgb: "34, 211, 238",
};

export const DEFAULT_LIGHT_PALETTE: ThemePalette = {
  brand: "#6d28d9",
  brandSoft: "#5b21b6",
  brand2: "#0891b2",
  brandBright: "#7c3aed",
  brandDeep: "#5b21b6",
  brandRgb: "109, 40, 217",
  brandSoftRgb: "91, 33, 182",
  brand2Rgb: "8, 145, 178",
};

interface ExtractedSeed {
  primary: [number, number, number];
  secondary: [number, number, number] | null;
}

const seedCache = new Map<string, ExtractedSeed>();

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbTriplet(rgb: [number, number, number]): string {
  return `${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [(h * 60) % 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 1);
  const ln = clamp(l, 0, 1);
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return [v, v, v];
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn / 360 + 1 / 3) * 255),
    Math.round(hue2rgb(hn / 360) * 255),
    Math.round(hue2rgb(hn / 360 - 1 / 3) * 255),
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** 迭代微调 HSL 亮度，确保在深/浅底色与白色按钮文字下具备足够对比度 */
function adjustLightnessForLuminance(
  h: number,
  s: number,
  l: number,
  targetLum: number,
  direction: "max" | "min",
): [number, number, number] {
  let curL = clamp(l, 0.24, 0.84);
  for (let i = 0; i < 60; i++) {
    const rgb = hslToRgb(h, s, curL);
    const lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
    if (direction === "max") {
      if (lum <= targetLum || curL <= 0.24) return rgb;
      curL = Math.max(0.24, curL - 0.01);
    } else {
      if (lum >= targetLum || curL >= 0.84) return rgb;
      curL = Math.min(0.84, curL + 0.01);
    }
  }
  return hslToRgb(h, s, curL);
}

export function buildPaletteFromSeed(
  primary: [number, number, number],
  secondary: [number, number, number] | null,
  mode: ThemeMode,
): ThemePalette {
  const [h, rawS, rawL] = rgbToHsl(primary[0], primary[1], primary[2]);
  const s = rawS < 0.14 ? 0.24 : clamp(rawS, 0.42, 0.84);

  // 保证白色文字在主按钮（brand / brandDeep）上始终清晰可读
  const brandRgbArr = adjustLightnessForLuminance(
    h,
    s,
    mode === "light" ? clamp(rawL, 0.38, 0.48) : clamp(rawL, 0.46, 0.56),
    0.195,
    "max",
  );
  const [, , brandL] = rgbToHsl(brandRgbArr[0], brandRgbArr[1], brandRgbArr[2]);
  const brandBrightRgbArr = hslToRgb(h, Math.min(0.88, s + 0.04), clamp(brandL + 0.07, 0.34, 0.62));
  const brandDeepRgbArr = adjustLightnessForLuminance(
    h,
    Math.min(0.86, s + 0.04),
    Math.max(0.24, brandL - 0.08),
    0.15,
    "max",
  );

  // 文本强调色（brandSoft）：暗色下提亮、亮色下压深
  const brandSoftRgbArr =
    mode === "light"
      ? adjustLightnessForLuminance(h, Math.min(0.86, s + 0.04), 0.38, 0.18, "max")
      : adjustLightnessForLuminance(h, Math.min(0.88, s + 0.04), 0.72, 0.34, "min");

  // 辅色（brand2）：若提取到色相差异 >= 32° 的次要主色则采用，否则派生邻近色
  let secH = (h + 30) % 360;
  let secS = clamp(s * 0.92, 0.42, 0.82);
  if (secondary) {
    const [sh, ss] = rgbToHsl(secondary[0], secondary[1], secondary[2]);
    if (hueDistance(h, sh) >= 32 && ss >= 0.16) {
      secH = sh;
      secS = clamp(ss, 0.42, 0.84);
    }
  }
  const brand2RgbArr =
    mode === "light"
      ? adjustLightnessForLuminance(secH, secS, 0.40, 0.22, "max")
      : adjustLightnessForLuminance(secH, secS, 0.64, 0.32, "min");

  return {
    brand: rgbToHex(brandRgbArr[0], brandRgbArr[1], brandRgbArr[2]),
    brandSoft: rgbToHex(brandSoftRgbArr[0], brandSoftRgbArr[1], brandSoftRgbArr[2]),
    brand2: rgbToHex(brand2RgbArr[0], brand2RgbArr[1], brand2RgbArr[2]),
    brandBright: rgbToHex(brandBrightRgbArr[0], brandBrightRgbArr[1], brandBrightRgbArr[2]),
    brandDeep: rgbToHex(brandDeepRgbArr[0], brandDeepRgbArr[1], brandDeepRgbArr[2]),
    brandRgb: rgbTriplet(brandRgbArr),
    brandSoftRgb: rgbTriplet(brandSoftRgbArr),
    brand2Rgb: rgbTriplet(brand2RgbArr),
  };
}

interface Bucket {
  count: number;
  rSum: number;
  gSum: number;
  bSum: number;
}

function extractDominantPairFromCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): ExtractedSeed | null {
  const { data } = ctx.getImageData(0, 0, w, h);
  const buckets = new Map<number, Bucket>();
  let validPixels = 0;
  let fallbackCount = 0;
  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    fallbackCount += 1;
    fallbackR += r;
    fallbackG += g;
    fallbackB += b;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 36) continue;
    const sat = max > 0 ? (max - min) / max : 0;
    if (min > 240 && sat < 0.12) continue;

    validPixels += 1;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const prev = buckets.get(key);
    if (prev) {
      prev.count += 1;
      prev.rSum += r;
      prev.gSum += g;
      prev.bSum += b;
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  }

  if (validPixels === 0 || buckets.size === 0) {
    if (fallbackCount === 0) return null;
    return {
      primary: [
        Math.round(fallbackR / fallbackCount),
        Math.round(fallbackG / fallbackCount),
        Math.round(fallbackB / fallbackCount),
      ],
      secondary: null,
    };
  }

  const scored: Array<{
    rgb: [number, number, number];
    h: number;
    count: number;
    score: number;
  }> = [];

  for (const b of buckets.values()) {
    const r = b.rSum / b.count;
    const g = b.gSum / b.count;
    const bl = b.bSum / b.count;
    const [hue, s, l] = rgbToHsl(r, g, bl);
    const coverage = Math.pow(b.count / validPixels, 0.65);
    const vibrance = 0.25 + 1.5 * s;
    const midtone = 1 - Math.abs(l - 0.52) * 0.9;
    const score = coverage * vibrance * Math.max(0.15, midtone);
    scored.push({
      rgb: [Math.round(r), Math.round(g), Math.round(bl)],
      h: hue,
      count: b.count,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const primary = scored[0];
  const minSecondaryCount = validPixels * 0.015;
  const secondary = scored.find(
    (c, idx) => idx > 0 && c.count >= minSecondaryCount && hueDistance(primary.h, c.h) >= 35,
  );

  return {
    primary: primary.rgb,
    secondary: secondary ? secondary.rgb : null,
  };
}

function sampleDrawable(source: CanvasImageSource): ExtractedSeed | null {
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, size, size);
  return extractDominantPairFromCanvas(ctx, size, size);
}

function extractFromImageUrl(url: string): Promise<ExtractedSeed | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const finish = (res: ExtractedSeed | null) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const timer = window.setTimeout(() => finish(null), 3000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        finish(sampleDrawable(img));
      } catch {
        finish(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    img.src = url;
  });
}

function extractFromVideoUrl(url: string): Promise<ExtractedSeed | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    let settled = false;
    let timer = 0;

    const cleanup = () => {
      if (timer) window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        /* 忽略清理异常 */
      }
    };

    const finish = (res: ExtractedSeed | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const captureFrame = () => {
      try {
        finish(sampleDrawable(video));
      } catch {
        finish(null);
      }
    };

    timer = window.setTimeout(() => {
      if (video.readyState >= 2) captureFrame();
      else finish(null);
    }, 2500);

    video.onloadeddata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      if (dur > 0.6) {
        video.onseeked = captureFrame;
        try {
          video.currentTime = Math.min(1.2, dur * 0.2);
          return;
        } catch {
          /* 若 seek 失败则直接取首帧 */
        }
      }
      captureFrame();
    };

    video.onerror = () => finish(null);
    video.src = url;
  });
}

export function findActiveVideoWallpaper(state: AppState): Wallpaper | null {
  if (state.runtime.desktop_hidden) return null;
  const orderedMonitors = [
    ...state.monitors.filter((m) => m.primary),
    ...state.monitors.filter((m) => !m.primary),
  ];
  for (const m of orderedMonitors) {
    const wpId = state.assignments[m.key];
    if (!wpId) continue;
    const wp = state.wallpapers.find((w) => w.id === wpId);
    if (wp && wp.kind === "video" && !wp.missing) {
      return wp;
    }
  }
  return null;
}

export function applyThemeToDocument(mode: ThemeMode, palette: ThemePalette) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* 忽略受限存储环境 */
  }
  root.style.setProperty("--color-brand", palette.brand);
  root.style.setProperty("--color-brand-soft", palette.brandSoft);
  root.style.setProperty("--color-brand-2", palette.brand2);
  root.style.setProperty("--brand-bright", palette.brandBright);
  root.style.setProperty("--brand-deep", palette.brandDeep);
  root.style.setProperty("--brand-rgb", palette.brandRgb);
  root.style.setProperty("--brand-soft-rgb", palette.brandSoftRgb);
  root.style.setProperty("--brand-2-rgb", palette.brand2Rgb);
}

export function useAppTheme(state: AppState | null): ThemeInfo {
  const mode: ThemeMode = state?.settings.theme_mode === "light" ? "light" : "dark";
  const followVideo = Boolean(state?.settings.theme_follow_video);
  const activeVideo = state && followVideo ? findActiveVideoWallpaper(state) : null;
  const thumb = state && activeVideo ? thumbUrl(state, activeVideo) : null;
  const media = state && activeVideo ? mediaUrl(state, activeVideo) : null;
  const cacheKey = activeVideo ? `${activeVideo.id}:${activeVideo.source}` : "";

  const [extracted, setExtracted] = useState<{ key: string; seed: ExtractedSeed } | null>(null);
  const [extractingKey, setExtractingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!followVideo || !activeVideo || !cacheKey) {
      setExtractingKey(null);
      return;
    }

    const cached = seedCache.get(cacheKey);
    if (cached) {
      setExtracted({ key: cacheKey, seed: cached });
      setExtractingKey(null);
      return;
    }

    let cancelled = false;
    setExtractingKey(cacheKey);

    const run = async () => {
      let seed: ExtractedSeed | null = null;
      if (thumb) {
        seed = await extractFromImageUrl(thumb);
      }
      if (!seed && media) {
        seed = await extractFromVideoUrl(media);
      }
      if (cancelled) return;
      if (seed) {
        seedCache.set(cacheKey, seed);
        setExtracted({ key: cacheKey, seed });
      }
      setExtractingKey((cur) => (cur === cacheKey ? null : cur));
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [followVideo, activeVideo?.id, cacheKey, thumb, media]);

  const fallbackPalette = mode === "light" ? DEFAULT_LIGHT_PALETTE : DEFAULT_DARK_PALETTE;
  const matchedSeed =
    followVideo && cacheKey
      ? (seedCache.get(cacheKey) ?? (extracted?.key === cacheKey ? extracted.seed : null))
      : null;

  const palette = matchedSeed
    ? buildPaletteFromSeed(matchedSeed.primary, matchedSeed.secondary, mode)
    : fallbackPalette;

  useEffect(() => {
    applyThemeToDocument(mode, palette);
  }, [mode, palette]);

  let status: ThemeInfo["status"] = "default";
  if (followVideo) {
    if (!activeVideo) status = "no-video";
    else if (matchedSeed) status = "extracted";
    else if (extractingKey === cacheKey) status = "extracting";
    else status = "no-video";
  }

  return {
    mode,
    followVideo,
    status,
    sourceName: activeVideo?.name ?? null,
    primaryHex: palette.brand,
    secondaryHex: palette.brand2,
  };
}
