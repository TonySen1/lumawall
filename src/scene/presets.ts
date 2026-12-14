/**
 * LumaWall 场景预设集合（落雪静冬、星尘粒子）。
 * Canvas2D 场景使用预分配 TypedArray + 离屏发光精灵，帧内零对象分配。
 */
import { createCanvasScene, hexToCss, shadeHex } from "./engine.ts";
import type { Canvas2DRenderer, ParamBag } from "./engine.ts";
import type { SceneParamSpec, ScenePreset } from "./types.ts";

/* ================================================================== *
 * 1. snow —— 落雪静冬（Canvas2D 粒子，保留原风格并补强首帧 resize 防护）
 * ================================================================== */

const SNOW_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·雪花白", kind: "color", default: "#eaf2ff" },
  { key: "colorB", label: "副色·夜空蓝", kind: "color", default: "#0b1830" },
  {
    key: "speed",
    label: "下落速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.4,
  },
  {
    key: "density",
    label: "雪花数量",
    kind: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.5,
  },
  {
    key: "size",
    label: "雪花尺寸",
    kind: "number",
    min: 0.4,
    max: 2,
    step: 0.01,
    default: 1,
  },
];

const SNOW_MAX = 720;
const SNOW_LAYERS = 3;
const SNOW_RADIUS: readonly number[] = [1.0, 2.2, 4.4];
const SNOW_SPEED: readonly number[] = [13, 30, 58];
const SNOW_ALPHA: readonly number[] = [0.3, 0.55, 0.88];

function snowSprite(doc: Document, color: string): HTMLCanvasElement {
  const size = 64;
  const canvas = doc.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const sprite = canvas.getContext("2d");
  if (sprite) {
    const grad = sprite.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, hexToCss(color, 1));
    grad.addColorStop(0.28, hexToCss(color, 0.95));
    grad.addColorStop(0.46, hexToCss(color, 0.52));
    grad.addColorStop(0.68, hexToCss(color, 0.18));
    grad.addColorStop(1, hexToCss(color, 0));
    sprite.fillStyle = grad;
    sprite.fillRect(0, 0, size, size);
  }
  return canvas;
}

function snowRenderer(ctx: CanvasRenderingContext2D, params: ParamBag): Canvas2DRenderer {
  const posX = new Float32Array(SNOW_MAX);
  const posY = new Float32Array(SNOW_MAX);
  const radius = new Float32Array(SNOW_MAX);
  const fallSpeed = new Float32Array(SNOW_MAX);
  const phase = new Float32Array(SNOW_MAX);
  const swayAmount = new Float32Array(SNOW_MAX);

  const doc = ctx.canvas.ownerDocument ?? document;
  let sprite: HTMLCanvasElement | null = null;
  let spriteTint = "";
  let sky: CanvasGradient | null = null;
  let halo: CanvasGradient | null = null;
  let backdropKey = "";
  let seeded = false;
  let lastW = 0;
  let lastH = 0;

  const seed = (width: number, height: number): void => {
    for (let i = 0; i < SNOW_MAX; i++) {
      const layer = i % SNOW_LAYERS;
      posX[i] = Math.random() * width;
      posY[i] = Math.random() * height;
      radius[i] = SNOW_RADIUS[layer] * (0.65 + Math.random() * 0.75);
      fallSpeed[i] = SNOW_SPEED[layer] * (0.72 + Math.random() * 0.6);
      phase[i] = Math.random() * Math.PI * 2;
      swayAmount[i] = 0.4 + Math.random() * 1.1;
    }
    lastW = width;
    lastH = height;
  };

  return {
    resize(c, frame) {
      const width = frame.cssWidth;
      const height = frame.cssHeight;
      const snowColor = params.str("colorA", "#eaf2ff");
      const skyColor = params.str("colorB", "#0b1830");
      const key = `${width}x${height}:${snowColor}:${skyColor}`;
      if (key !== backdropKey) {
        backdropKey = key;
        const gradient = c.createLinearGradient(0, 0, 0, height);
        gradient.addColorStop(0, shadeHex(skyColor, 0.5));
        gradient.addColorStop(0.5, shadeHex(skyColor, 1.0));
        gradient.addColorStop(0.86, shadeHex(skyColor, 1.5));
        gradient.addColorStop(1, shadeHex(skyColor, 1.15));
        sky = gradient;
        const glowRadius = Math.max(width, height) * 0.85;
        const glow = c.createRadialGradient(
          width * 0.5,
          height * 1.02,
          0,
          width * 0.5,
          height * 1.02,
          glowRadius,
        );
        glow.addColorStop(0, shadeHex(snowColor, 0.9, 0.22));
        glow.addColorStop(0.55, shadeHex(snowColor, 0.75, 0.08));
        glow.addColorStop(1, shadeHex(snowColor, 0.6, 0));
        halo = glow;
      }
      if (snowColor !== spriteTint) {
        sprite = snowSprite(doc, snowColor);
        spriteTint = snowColor;
      }
      if (!seeded || lastW <= 4 || lastH <= 4) {
        seed(width, height);
        seeded = true;
      } else if (lastW !== width || lastH !== height) {
        const sx = width / lastW;
        const sy = height / lastH;
        for (let i = 0; i < SNOW_MAX; i++) {
          posX[i] *= sx;
          posY[i] *= sy;
        }
        lastW = width;
        lastH = height;
      }
    },

    render(c, frame) {
      const width = frame.cssWidth;
      const height = frame.cssHeight;
      const dt = frame.dt;
      const t = frame.time;
      const speedK = 0.25 + params.num("speed", 0.4) * 1.9;
      const sizeK = Math.max(0.35, params.num("size", 1));
      const density = params.num("density", 0.5);
      const count = Math.min(
        SNOW_MAX,
        300 + Math.round(Math.max(0, Math.min(1, density)) * (SNOW_MAX - 300)),
      );

      c.setTransform(frame.dpr, 0, 0, frame.bufferHeight / frame.cssHeight, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
      c.fillStyle = sky ?? "#070c16";
      c.fillRect(0, 0, width, height);
      if (halo) {
        c.globalAlpha = 0.55 + 0.25 * Math.sin(t * 0.33);
        c.fillStyle = halo;
        c.fillRect(0, 0, width, height);
        c.globalAlpha = 1;
      }

      const wind = Math.sin(t * 0.26) * 26 + Math.sin(t * 0.09 + 1.7) * 14;
      for (let layer = 0; layer < SNOW_LAYERS; layer++) {
        const layerT = layer / (SNOW_LAYERS - 1);
        c.globalAlpha = SNOW_ALPHA[layer] * (0.86 + 0.14 * Math.sin(t * 0.38 + layer));
        for (let i = layer; i < SNOW_MAX; i += SNOW_LAYERS) {
          const r = radius[i] * sizeK;
          const drift =
            wind * (0.35 + 0.75 * layerT) + Math.sin(t * 1.1 + phase[i]) * swayAmount[i] * 7;
          posX[i] += drift * dt;
          posY[i] += fallSpeed[i] * speedK * dt;
          if (posY[i] - r > height) {
            posY[i] = -r * 2 - Math.random() * 24;
            posX[i] = Math.random() * width;
          }
          if (posX[i] < -r * 2) {
            posX[i] += width + r * 4;
          } else if (posX[i] > width + r * 2) {
            posX[i] -= width + r * 4;
          }
          if (i >= count || !sprite) continue;
          c.drawImage(sprite, posX[i] - r, posY[i] - r, r * 2, r * 2);
        }
      }
      c.globalAlpha = 1;
    },
  };
}

const SNOW: ScenePreset = {
  id: "snow",
  name: "落雪静冬",
  summary: "三层景深雪花随风横向摆动下落",
  accent: "#9fd8ff",
  tags: ["粒子", "冬季", "Canvas2D"],
  params: SNOW_PARAMS,
  create(canvas) {
    return createCanvasScene(canvas, SNOW_PARAMS, snowRenderer);
  },
};

/* ================================================================== *
 * 2. particles —— 星尘粒子（Canvas2D 归一化坐标 + 发光精灵 + 精致星图连线）
 * ================================================================== */

const DUST_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·星尘蓝", kind: "color", default: "#7dd3fc" },
  { key: "colorB", label: "副色·连线紫", kind: "color", default: "#a78bfa" },
  {
    key: "speed",
    label: "漂浮速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.45,
  },
  {
    key: "density",
    label: "粒子密度",
    kind: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.6,
  },
  {
    key: "parallax",
    label: "鼠标视差",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 0.85,
  },
];

const DUST_MAX = 140;
const DUST_TAU = Math.PI * 2;

function glowSprite(doc: Document, color: string): HTMLCanvasElement {
  const size = 64;
  const canvas = doc.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (g) {
    const cx = size / 2;
    const grad = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0, "rgba(255, 255, 255, 1)");
    grad.addColorStop(0.14, "rgba(255, 255, 255, 0.95)");
    grad.addColorStop(0.23, hexToCss(color, 0.78));
    grad.addColorStop(0.45, hexToCss(color, 0.36));
    grad.addColorStop(1, hexToCss(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  return canvas;
}

function dustRenderer(ctx: CanvasRenderingContext2D, params: ParamBag): Canvas2DRenderer {
  // 使用 [0..1] 归一化坐标，彻底杜绝初始 1x1 尺寸或 DPI 缩放导致粒子挤在左上角的 Bug
  const normX = new Float32Array(DUST_MAX);
  const normY = new Float32Array(DUST_MAX);
  const velX = new Float32Array(DUST_MAX);
  const velY = new Float32Array(DUST_MAX);
  const baseRadius = new Float32Array(DUST_MAX);
  const depth = new Float32Array(DUST_MAX);
  const phase = new Float32Array(DUST_MAX);
  const colorMix = new Uint8Array(DUST_MAX);
  const screenX = new Float32Array(DUST_MAX);
  const screenY = new Float32Array(DUST_MAX);
  const linkCount = new Uint8Array(DUST_MAX);

  for (let i = 0; i < DUST_MAX; i++) {
    normX[i] = Math.random();
    normY[i] = Math.random();
    const angle = Math.random() * DUST_TAU;
    const spd = 0.006 + Math.random() * 0.014;
    velX[i] = Math.cos(angle) * spd;
    velY[i] = Math.sin(angle) * spd;
    depth[i] = Math.random();
    baseRadius[i] = 2.6 + depth[i] * 5.8;
    phase[i] = Math.random() * DUST_TAU;
    colorMix[i] = i % 3 === 0 ? 1 : 0;
  }

  const doc = ctx.canvas.ownerDocument ?? document;
  let backdrop: CanvasGradient | null = null;
  let haloA: CanvasGradient | null = null;
  let haloB: CanvasGradient | null = null;
  let backdropKey = "";
  let spriteA: HTMLCanvasElement | null = null;
  let spriteB: HTMLCanvasElement | null = null;
  let styleColorA = "";
  let styleColorB = "";
  let linkStroke: string[] = [];

  const ensureStyles = (c: CanvasRenderingContext2D, width: number, height: number): void => {
    const colorA = params.str("colorA", "#7dd3fc");
    const colorB = params.str("colorB", "#a78bfa");

    const key = `${width}x${height}:${colorA}:${colorB}`;
    if (key !== backdropKey) {
      backdropKey = key;
      const bg = c.createLinearGradient(0, 0, width * 0.5, height);
      bg.addColorStop(0, "#050918");
      bg.addColorStop(0.5, "#090d22");
      bg.addColorStop(1, "#040612");
      backdrop = bg;

      const r1 = Math.max(width, height) * 0.65;
      const g1 = c.createRadialGradient(width * 0.28, height * 0.34, 0, width * 0.28, height * 0.34, r1);
      g1.addColorStop(0, hexToCss(colorA, 0.16));
      g1.addColorStop(0.55, hexToCss(colorA, 0.04));
      g1.addColorStop(1, hexToCss(colorA, 0));
      haloA = g1;

      const g2 = c.createRadialGradient(width * 0.74, height * 0.68, 0, width * 0.74, height * 0.68, r1);
      g2.addColorStop(0, hexToCss(colorB, 0.16));
      g2.addColorStop(0.55, hexToCss(colorB, 0.04));
      g2.addColorStop(1, hexToCss(colorB, 0));
      haloB = g2;
    }

    if (colorA !== styleColorA || colorB !== styleColorB) {
      styleColorA = colorA;
      styleColorB = colorB;
      spriteA = glowSprite(doc, colorA);
      spriteB = glowSprite(doc, colorB);
      linkStroke = [
        hexToCss(colorB, 0.07),
        hexToCss(colorB, 0.16),
        hexToCss(colorA, 0.30),
      ];
    }
  };

  return {
    resize(c, frame) {
      ensureStyles(c, frame.cssWidth, frame.cssHeight);
    },

    render(c, frame) {
      const width = frame.cssWidth;
      const height = frame.cssHeight;
      const dt = frame.dt;
      const t = frame.time;
      ensureStyles(c, width, height);

      const speedK = 0.25 + params.num("speed", 0.45) * 1.65;
      const density = Math.max(0, Math.min(1, params.num("density", 0.6)));
      const count = Math.min(DUST_MAX, 52 + Math.round(density * (DUST_MAX - 52)));
      const parallaxK = Math.max(0, params.num("parallax", 0.85));

      c.setTransform(frame.dpr, 0, 0, frame.bufferHeight / frame.cssHeight, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
      c.fillStyle = backdrop ?? "#050712";
      c.fillRect(0, 0, width, height);

      if (haloA) {
        c.globalAlpha = 0.8 + 0.2 * Math.sin(t * 0.28);
        c.fillStyle = haloA;
        c.fillRect(0, 0, width, height);
      }
      if (haloB) {
        c.globalAlpha = 0.8 + 0.2 * Math.cos(t * 0.23 + 1.1);
        c.fillStyle = haloB;
        c.fillRect(0, 0, width, height);
      }
      c.globalAlpha = 1;

      const parX = (frame.pointerX - 0.5) * 72 * parallaxK;
      const parY = (frame.pointerY - 0.5) * 48 * parallaxK;
      const ptrX = frame.pointerX * width;
      const ptrY = frame.pointerY * height;
      const scaleSize = Math.max(0.55, Math.min(1.25, Math.min(width, height) / 860));

      for (let i = 0; i < count; i++) {
        normX[i] += (velX[i] * speedK + Math.sin(t * 0.42 + phase[i]) * 0.004) * dt;
        normY[i] += (velY[i] * speedK + Math.cos(t * 0.36 + phase[i]) * 0.004) * dt;
        if (normX[i] < -0.04) normX[i] += 1.08;
        else if (normX[i] > 1.04) normX[i] -= 1.08;
        if (normY[i] < -0.04) normY[i] += 1.08;
        else if (normY[i] > 1.04) normY[i] -= 1.08;

        const dFactor = 0.25 + depth[i] * 0.95;
        let sx = normX[i] * width + parX * dFactor;
        let sy = normY[i] * height + parY * dFactor;

        // 指针柔和引力微光偏移
        if (parallaxK > 0.05) {
          const dx = sx - ptrX;
          const dy = sy - ptrY;
          const dist2 = dx * dx + dy * dy;
          const auraR = Math.min(width, height) * 0.22;
          if (dist2 > 1 && dist2 < auraR * auraR) {
            const dist = Math.sqrt(dist2);
            const push = (1 - dist / auraR) * 14 * parallaxK * dFactor;
            sx += (dx / dist) * push;
            sy += (dy / dist) * push;
          }
        }
        screenX[i] = sx;
        screenY[i] = sy;
        linkCount[i] = 0;
      }

      // 精致短距星图连线（每个节点最多连 4 条，告别杂乱蛛网）
      const linkDist = Math.max(68, Math.min(width, height) * 0.145);
      const linkDist2 = linkDist * linkDist;
      c.lineWidth = Math.max(0.75, scaleSize);
      c.globalCompositeOperation = "lighter";

      for (let bucket = 0; bucket < 3; bucket++) {
        c.beginPath();
        for (let i = 0; i < count; i++) {
          if (linkCount[i] >= 4) continue;
          const xi = screenX[i];
          const yi = screenY[i];
          for (let j = i + 1; j < count; j++) {
            if (linkCount[j] >= 4) continue;
            const dx = xi - screenX[j];
            const dy = yi - screenY[j];
            const d2 = dx * dx + dy * dy;
            if (d2 > linkDist2) continue;
            const b = d2 < linkDist2 * 0.25 ? 2 : d2 < linkDist2 * 0.58 ? 1 : 0;
            if (b !== bucket) continue;
            c.moveTo(xi, yi);
            c.lineTo(screenX[j], screenY[j]);
            linkCount[i]++;
            linkCount[j]++;
            if (linkCount[i] >= 4) break;
          }
        }
        c.strokeStyle = linkStroke[bucket];
        c.stroke();
      }

      // 发光星尘精灵绘制
      for (let i = 0; i < count; i++) {
        const sp = colorMix[i] === 1 ? spriteB : spriteA;
        if (!sp) continue;
        const twinkle = 0.58 + 0.42 * Math.sin(t * (1.2 + depth[i] * 1.4) + phase[i]);
        const r = baseRadius[i] * scaleSize * (0.88 + 0.22 * twinkle);
        c.globalAlpha = (0.35 + depth[i] * 0.62) * twinkle;
        c.drawImage(sp, screenX[i] - r, screenY[i] - r, r * 2, r * 2);
      }

      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
    },
  };
}

const DUST: ScenePreset = {
  id: "particles",
  name: "星尘粒子",
  summary: "发光星尘随指针优雅漂浮并织出精致星图",
  accent: "#7dd3fc",
  tags: ["粒子", "星图", "Canvas2D"],
  params: DUST_PARAMS,
  create(canvas) {
    return createCanvasScene(canvas, DUST_PARAMS, dustRenderer);
  },
};

/* ================================================================== *
 * 注册表
 * ================================================================== */

export const PRESETS: ScenePreset[] = [SNOW, DUST];
