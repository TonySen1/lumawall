import { locale } from "./i18n";

type WeLocale = "zh-CN" | "zh-TW" | "en" | "ja";

const LOCALE_INDEX: Record<WeLocale, number> = {
  "zh-CN": 0,
  "zh-TW": 1,
  en: 2,
  ja: 3,
};

// 四语词典：[zh-CN, zh-TW, en, ja]，键为 trim + 小写归一化后的原始文本或属性 key
const WE_GLOSSARY: Record<string, [string, string, string, string]> = {
  ui_browse_properties_scheme_color: ["主题配色", "主題配色", "Scheme color", "テーマカラー"],
  schemecolor: ["主题配色", "主題配色", "Scheme color", "テーマカラー"],

  // blackhole-wallpaper 全部属性与选项
  look: ["风格", "風格", "Look", "スタイル"],
  "size (0 = 0.4×, 1 = 2×)": [
    "大小（0 = 0.4×，1 = 2×）",
    "大小（0 = 0.4×，1 = 2×）",
    "Size (0 = 0.4×, 1 = 2×)",
    "サイズ（0 = 0.4×、1 = 2×）",
  ],
  "brightness (0 = 25%, 0.5625 = 119%, 1 = 400%)": [
    "亮度（0 = 25%，0.5625 = 119%，1 = 400%）",
    "亮度（0 = 25%，0.5625 = 119%，1 = 400%）",
    "Brightness (0 = 25%, 0.5625 = 119%, 1 = 400%)",
    "明るさ（0 = 25%、0.5625 = 119%、1 = 400%）",
  ],
  "disk speed (0 = still, 1 = 4×)": [
    "吸积盘速度（0 = 静止，1 = 4×）",
    "吸積盤速度（0 = 靜止，1 = 4×）",
    "Disk speed (0 = still, 1 = 4×)",
    "降着円盤速度（0 = 静止、1 = 4×）",
  ],
  "camera orbit (0 = −12°/s, 0.5 = still, 1 = +12°/s)": [
    "镜头环绕（0 = −12°/s，0.5 = 静止，1 = +12°/s）",
    "鏡頭環繞（0 = −12°/s，0.5 = 靜止，1 = +12°/s）",
    "Camera orbit (0 = −12°/s, 0.5 = still, 1 = +12°/s)",
    "カメラ周回（0 = −12°/s、0.5 = 静止、1 = +12°/s）",
  ],
  "mouse parallax": ["鼠标视差", "滑鼠視差", "Mouse parallax", "マウス視差"],
  "pulse to music": ["随音乐脉动", "隨音樂脈動", "Pulse to music", "音楽に合わせて脈動"],
  "music glow (pulse with what is playing)": [
    "音乐辉光（随正在播放的声音脉动）",
    "音樂輝光（隨正在播放的聲音脈動）",
    "Music glow (pulse with what is playing)",
    "音楽グロー（再生中の音声に連動）",
  ],
  quality: ["画质", "畫質", "Quality", "画質"],
  "low (1× pixels)": ["低（1× 像素）", "低（1× 像素）", "Low (1× pixels)", "低（1× ピクセル）"],
  "balanced (up to 1.5×)": [
    "均衡（最高 1.5×）",
    "均衡（最高 1.5×）",
    "Balanced (up to 1.5×)",
    "バランス（最大 1.5×）",
  ],
  "high (up to 2×)": ["高（最高 2×）", "高（最高 2×）", "High (up to 2×)", "高（最大 2×）"],
  "viewing angle (0 = 0°, straight down; 1 = 90°, along the disk)": [
    "观察角度（0 = 0° 俯视，1 = 90° 沿盘面）",
    "觀察角度（0 = 0° 俯視，1 = 90° 沿盤面）",
    "Viewing angle (0 = 0°, straight down; 1 = 90°, along the disk)",
    "視点角度（0 = 0° 真上、1 = 90° 円盤面沿い）",
  ],
  "cosmic hymn (the black hole's own sound)": [
    "宇宙圣歌（黑洞自带环境音）",
    "宇宙聖歌（黑洞內建環境音）",
    "Cosmic hymn (the black hole's own sound)",
    "宇宙賛歌（ブラックホール固有の環境音）",
  ],
  "hymn chimes (how often a bell rings)": [
    "风铃（钟声频率）",
    "風鈴（鐘聲頻率）",
    "Hymn chimes (how often a bell rings)",
    "風鈴（鐘の頻度）",
  ],
  "sound volume": ["音量", "音量", "Sound volume", "音量"],

  // 常见通用 WE 属性与选项词条
  speed: ["速度", "速度", "Speed", "速度"],
  size: ["大小", "大小", "Size", "サイズ"],
  scale: ["缩放", "縮放", "Scale", "スケール"],
  brightness: ["亮度", "亮度", "Brightness", "明るさ"],
  contrast: ["对比度", "對比度", "Contrast", "コントラスト"],
  saturation: ["饱和度", "飽和度", "Saturation", "彩度"],
  opacity: ["不透明度", "不透明度", "Opacity", "不透明度"],
  volume: ["音量", "音量", "Volume", "音量"],
  mute: ["静音", "靜音", "Mute", "ミュート"],
  audio: ["音频", "音訊", "Audio", "オーディオ"],
  color: ["颜色", "顏色", "Color", "カラー"],
  background: ["背景", "背景", "Background", "背景"],
  "background color": ["背景颜色", "背景顏色", "Background color", "背景色"],
  low: ["低", "低", "Low", "低"],
  medium: ["中", "中", "Medium", "中"],
  balanced: ["均衡", "均衡", "Balanced", "バランス"],
  high: ["高", "高", "High", "高"],
  ultra: ["极高", "極高", "Ultra", "最高"],
  fps: ["帧率", "影格率", "FPS", "フレームレート"],
  bloom: ["泛光", "泛光", "Bloom", "ブルーム"],
  glow: ["辉光", "輝光", "Glow", "グロー"],
  blur: ["模糊", "模糊", "Blur", "ぼかし"],
  particles: ["粒子", "粒子", "Particles", "パーティクル"],
  parallax: ["视差", "視差", "Parallax", "視差"],
  clock: ["时钟", "時鐘", "Clock", "時計"],
  "24-hour clock": ["24 小时制", "24 小時制", "24-hour clock", "24 時間表示"],
  "show clock": ["显示时钟", "顯示時鐘", "Show clock", "時計を表示"],
  "show date": ["显示日期", "顯示日期", "Show date", "日付を表示"],
  "audio responsive": ["音频响应", "音訊響應", "Audio responsive", "音声連動"],
  music: ["音乐", "音樂", "Music", "音楽"],
  sound: ["声音", "聲音", "Sound", "サウンド"],
  "viewing angle": ["观察角度", "觀察角度", "Viewing angle", "視点角度"],
  "disk speed": ["吸积盘速度", "吸積盤速度", "Disk speed", "降着円盤速度"],
  "camera orbit": ["镜头环绕", "鏡頭環繞", "Camera orbit", "カメラ周回"],
  "music glow": ["音乐辉光", "音樂輝光", "Music glow", "音楽グロー"],
  "cosmic hymn": ["宇宙圣歌", "宇宙聖歌", "Cosmic hymn", "宇宙賛歌"],
  "hymn chimes": ["风铃", "風鈴", "Hymn chimes", "風鈴"],
};

function norm(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

export function translateWeText(
  raw: string,
  localized?: Record<string, string> | null,
  key?: string,
): string {
  const cur = locale as WeLocale;
  const fromProject = localized?.[cur];
  if (fromProject) return fromProject;

  const idx = LOCALE_INDEX[cur] ?? 2;
  const rawNorm = norm(raw);
  if (rawNorm && Object.hasOwn(WE_GLOSSARY, rawNorm)) {
    return WE_GLOSSARY[rawNorm][idx];
  }

  if (key) {
    const keyNorm = norm(key);
    if (keyNorm && Object.hasOwn(WE_GLOSSARY, keyNorm)) {
      return WE_GLOSSARY[keyNorm][idx];
    }
  }

  // 括号拆分兜底："Base (hint)"
  const parenMatch = raw.trim().match(/^(.+?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch) {
    const baseNorm = norm(parenMatch[1]);
    if (baseNorm && Object.hasOwn(WE_GLOSSARY, baseNorm)) {
      const baseTr = WE_GLOSSARY[baseNorm][idx];
      return cur === "en"
        ? `${baseTr} (${parenMatch[2]})`
        : `${baseTr}（${parenMatch[2]}）`;
    }
  }

  return localized?.en ?? raw;
}
