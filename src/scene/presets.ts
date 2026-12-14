/**
 * LumaWall 场景预设集合（8 个）。
 *
 * 着色器全部是 GLSL ES 1.00：只写 uniform 声明 + 函数 + main()，
 * precision / varying / uTime / uRes / uPointer 与噪声工具由 engine 统一注入。
 * Canvas2D 场景使用预分配 TypedArray + 离屏发光精灵，帧内零对象分配。
 */
import { createCanvasScene, createShaderScene, hexToCss, shadeHex } from "./engine.ts";
import type { Canvas2DRenderer, ParamBag, UniformSpec } from "./engine.ts";
import type { SceneParamSpec, ScenePreset } from "./types.ts";

/* ================================================================== *
 * 1. aurora —— 极光穹顶（全景体积极光幕 + 雪山湖面倒影 + 星空）
 * ================================================================== */

const AURORA_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·极光紫", kind: "color", default: "#8b5cf6" },
  { key: "colorB", label: "副色·冰川青", kind: "color", default: "#22d3ee" },
  {
    key: "speed",
    label: "流动速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.45,
  },
  {
    key: "intensity",
    label: "光带强度",
    kind: "number",
    min: 0,
    max: 1.6,
    step: 0.01,
    default: 1,
  },
  {
    key: "starDensity",
    label: "星点密度",
    kind: "number",
    min: 0,
    max: 1.5,
    step: 0.01,
    default: 0.85,
  },
];

const AURORA_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uIntensity", key: "intensity" },
  { kind: "number", name: "uStarDensity", key: "starDensity" },
];

const AURORA_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uIntensity;
uniform float uStarDensity;

float auroraStars(vec2 p, float threshold, float scale, float seed) {
  vec2 g = p * scale + seed;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float rnd = hash21(id + 13.7 + seed);
  if (rnd < threshold) return 0.0;
  // 安全偏移 <= 0.34，半径 <= 0.12，绝不发生网格边缘裁切
  vec2 offset = (vec2(hash21(id + 3.1 + seed), hash21(id + 8.9 + seed)) - 0.5) * 0.64;
  float d = length(f - offset);
  float twinkle = 0.58 + 0.42 * sin(uTime * (0.9 + rnd * 2.1) + rnd * 53.0);
  float r = 0.035 + 0.085 * fract(rnd * 27.3);
  float core = starCore(d, r, scale / uRes.y);
  float halo = exp(-d * 18.0) * 0.35;
  return (core + halo) * twinkle * smoothstep(threshold, threshold + 0.06, rnd);
}

// 采样极光幕（供天空与湖面倒影共用）
vec3 sampleAurora(vec2 uv, float t, vec3 ca, vec3 cb, float intensity) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float depth = 1.0 + fi * 0.32;
    float yBase = -0.14 + fi * 0.065;
    float x = uv.x * (0.78 + fi * 0.14) + fi * 1.73;

    // 丝滑蜿蜒的极光底边轨迹
    float wave = sin(x * 1.7 + t * (0.36 + fi * 0.05) + fi * 2.1) * 0.11
      + sin(x * 3.1 - t * 0.24 + fi * 1.4) * 0.055
      + (fbm3(vec2(x * 0.9 + t * 0.08, fi * 2.7 + t * 0.05)) - 0.5) * 0.20;

    float h = uv.y - (yBase + wave);
    // 向上拉长的垂直光柱帷幕（底部亮锐，向上柔散）
    float vertical = smoothstep(-0.04, 0.06, h) * exp(-max(h, 0.0) * (3.1 + fi * 0.35));
    // 磁力线竖向光丝纹理
    float rays = 0.48 + 0.52 * sin(x * 19.0 + wave * 9.0 - t * (0.9 + fi * 0.12));
    rays *= 0.65 + 0.35 * fbm3(vec2(x * 3.2 - t * 0.14, h * 1.4 + fi * 3.1));

    // 帷幕内的细丝随主波形漂移，避免大面积均匀泛光。
    float strands = valueNoise(vec2(x * 115.0 + wave * 7.0 - t * 0.8, h * 3.0 + fi));
    rays *= 0.82 + strands * 0.36;
    vertical += 0.20 * exp(-abs(h - 0.024) * 145.0);

    // 下沿偏副色（冰川青），上沿过渡为主色（极光紫）
    float grad = clamp(h * 2.6, 0.0, 1.0);
    vec3 ribbonCol = mix(cb, ca, smoothstep(0.05, 0.85, grad));
    ribbonCol = mix(ribbonCol, vec3(0.88, 0.98, 1.0), exp(-abs(h - 0.03) * 28.0) * 0.35);

    float weight = (1.15 - fi * 0.13) / depth;
    acc += ribbonCol * vertical * rays * weight;
  }
  return acc * (0.52 + 0.68 * intensity);
}

float mountainHeight(float x, float scale, float offset) {
  float h = valueNoise(vec2(x * scale + offset, 1.3)) * 0.55
    + valueNoise(vec2(x * scale * 2.3 + offset * 1.7, 4.1)) * 0.28
    + valueNoise(vec2(x * scale * 5.2 + offset * 2.9, 8.7)) * 0.12;
  return h;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * max(uSpeed, 0.02);
  vec2 par = (uPointer - 0.5) * vec2(0.08, 0.04);

  float lakeLine = -0.25;
  bool isLake = p.y < lakeLine;

  // 天空基底：深邃午夜蓝到地平线幽蓝微光
  vec3 skyTop = vec3(0.012, 0.020, 0.055);
  vec3 skyMid = vec3(0.022, 0.042, 0.095);
  vec3 skyLow = vec3(0.038, 0.068, 0.135);
  float skyT = smoothstep(lakeLine, 0.52, p.y);
  vec3 col = mix(skyLow, skyMid, smoothstep(0.0, 0.45, skyT));
  col = mix(col, skyTop, smoothstep(0.35, 1.0, skyT));

  vec2 skyP = p + par;
  // 淡雅银河微光带
  float mw = exp(-sq((skyP.y - skyP.x * 0.35 - 0.08) * 3.8)) * fbm3(skyP * 2.6 + 3.0);
  col += mix(uColorA, uColorB, 0.5) * mw * 0.10;

  // 双层闪烁星点（仅天空可见）
  if (!isLake) {
    float s = auroraStars(skyP, 0.86, 26.0, 0.0);
    s += auroraStars(skyP, 0.91, 68.2, 17.3) * 0.65;
    float starMask = smoothstep(lakeLine + 0.02, lakeLine + 0.25, p.y);
    col += s * vec3(0.80, 0.88, 1.0) * 0.90 * uStarDensity * starMask;
  }

  // 天空极光主体
  vec3 aurora = sampleAurora(skyP, t, uColorA, uColorB, uIntensity);
  if (!isLake) {
    col += aurora;
  } else {
    // 冰湖水面：极光柔和倒影 + 细微水平波纹
    float depthBelow = lakeLine - p.y;
    float ripple = (valueNoise(vec2(p.x * 16.0 + t * 0.6, depthBelow * 48.0 - t * 1.2)) - 0.5) * 0.035;
    vec2 reflP = vec2(skyP.x + ripple, lakeLine + depthBelow * 1.35 + ripple * 0.5);
    vec3 reflSky = mix(skyLow, skyMid, clamp(depthBelow * 2.4, 0.0, 1.0));
    vec3 reflAurora = sampleAurora(reflP, t, uColorA, uColorB, uIntensity);
    col = (reflSky + reflAurora * 0.62) * (0.72 - depthBelow * 0.9);
    // 水面微光纹理
    float sheen = smoothstep(0.55, 0.95, valueNoise(vec2(p.x * 28.0 - t * 0.4, depthBelow * 65.0)));
    col += mix(uColorB, uColorA, 0.4) * sheen * 0.06 * exp(-depthBelow * 4.0);
  }

  // 双层远近雪山剪影
  float farRidge = lakeLine + 0.03 + mountainHeight(p.x + par.x * 0.35, 1.35, 2.1) * 0.16;
  float nearRidge = lakeLine - 0.005 + mountainHeight(p.x + par.x * 0.65, 2.1, 9.4) * 0.11;
  float px = 0.85 / max(uRes.y, 1.0);
  if (!isLake) {
    float farMask = 1.0 - smoothstep(farRidge - px, farRidge + px, p.y);
    vec3 farCol = mix(vec3(0.016, 0.024, 0.052), mix(uColorB, uColorA, 0.5) * 0.14, 0.35);
    col = mix(col, farCol, farMask * 0.92);

    float nearMask = 1.0 - smoothstep(nearRidge - px, nearRidge + px, p.y);
    vec3 nearCol = vec3(0.008, 0.012, 0.026);
    col = mix(col, nearCol, nearMask);
  } else {
    // 岸线柔过渡
    float shore = exp(-abs(p.y - lakeLine) * 85.0);
    col += mix(uColorB, vec3(0.75, 0.9, 1.0), 0.35) * shore * 0.14;
  }

  // 电影感色调映射（柔和高光不溢出）
  col = col / (1.0 + col * 0.32);
  col = hueShift(col, 0.04 * sin(uTime * 0.09));
  col *= 1.0 - 0.26 * clamp(dot(p * 0.72, p * 0.72), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const AURORA: ScenePreset = {
  id: "aurora",
  name: "极光穹顶",
  summary: "全景紫青极光帷幕在星空与冰湖间流淌",
  accent: "#8b5cf6",
  tags: ["极光", "星空", "雪山"],
  params: AURORA_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: AURORA_PARAMS,
      fragment: AURORA_FRAGMENT,
      uniforms: AURORA_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 2. nebula —— 星云深空（通透星云丝缕 + 暗尘埃带 + 视差星团）
 * ================================================================== */

const NEBULA_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·星云紫", kind: "color", default: "#a855f7" },
  { key: "colorB", label: "副色·深空青", kind: "color", default: "#22d3ee" },
  {
    key: "speed",
    label: "漂移速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.4,
  },
  {
    key: "density",
    label: "云团浓度",
    kind: "number",
    min: 0.2,
    max: 1.6,
    step: 0.01,
    default: 0.95,
  },
  {
    key: "parallax",
    label: "视差强度",
    kind: "number",
    min: 0,
    max: 1.5,
    step: 0.01,
    default: 0.65,
  },
];

const NEBULA_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uDensity", key: "density" },
  { kind: "number", name: "uParallax", key: "parallax" },
];

const NEBULA_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uDensity;
uniform float uParallax;

vec3 nebulaStarLayer(vec2 p, float scale, float threshold, float seed, bool hero) {
  vec2 g = p * scale + seed;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float rnd = hash21(id + seed * 1.7);
  if (rnd < threshold) return vec3(0.0);
  // 严格限制在网格内安全区域，避免任何方形裁切
  vec2 offset = (vec2(hash21(id + 5.1 + seed), hash21(id + 9.4 + seed)) - 0.5) * 0.60;
  vec2 dVec = f - offset;
  float d = length(dVec);
  float size = hero ? (0.055 + 0.075 * fract(rnd * 19.1)) : (0.032 + 0.055 * fract(rnd * 19.1));
  float core = starCore(d, size, scale / uRes.y);
  float halo = exp(-d * (hero ? 11.0 : 18.0)) * (hero ? 0.55 : 0.25);
  float crossSpike = 0.0;
  if (hero) {
    float sx = exp(-abs(dVec.y) * 58.0) * exp(-abs(dVec.x) * 8.5);
    float sy = exp(-abs(dVec.x) * 58.0) * exp(-abs(dVec.y) * 8.5);
    crossSpike = (sx + sy) * 0.42;
  }
  float twinkle = 0.62 + 0.38 * sin(uTime * (0.8 + rnd * 1.6) + rnd * 64.0);
  float temp = fract(rnd * 31.7);
  vec3 tint = mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.90, 0.78), temp);
  float bright = smoothstep(threshold, threshold + 0.05, rnd);
  return tint * (core + halo + crossSpike) * twinkle * bright;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * max(uSpeed, 0.02);
  vec2 par = (uPointer - 0.5) * 0.28 * uParallax;

  // 斜向星云主轴，形成对角构图张力
  vec2 q = mat2(0.88, -0.47, 0.47, 0.88) * (p * 1.25 + par * 0.45);

  // 高效双级域扭曲（清晰丝缕感，无糊泥）
  vec2 w1 = vec2(
    fbm3(q + vec2(t * 0.06, -t * 0.04)),
    fbm3(q + vec2(4.3, 1.9) + vec2(-t * 0.05, t * 0.06))
  );
  vec2 w2 = vec2(
    fbm3(q * 1.35 + 1.85 * w1 + vec2(1.7, 7.4) + t * 0.03),
    fbm3(q * 1.35 + 1.85 * w1 + vec2(6.9, 2.3) - t * 0.025)
  );

  float cloud = fbm4(q + 2.2 * w2);
  float filament = 1.0 - abs(fbm3(q * 1.8 + 1.6 * w1 - t * 0.03) * 2.0 - 1.0);
  float filigree = valueNoise(q * 54.0 + w2 * 11.0 - t * 0.08);
  filament = pow(max(filament, 0.0), 4.2) * (0.77 + 0.46 * filigree);

  // 中心星云核辉光
  float coreFocus = exp(-dot(p * vec2(0.85, 1.15), p * vec2(0.85, 1.15)) * 1.85);
  float nebulaMask = smoothstep(0.22, 0.78, cloud + coreFocus * 0.22) * uDensity;

  // 深空背景
  vec3 col = vec3(0.010, 0.012, 0.030);
  col += mix(uColorA, uColorB, 0.4) * 0.08 * coreFocus;

  // 主云团与电离边缘光丝
  vec3 cloudCol = mix(uColorA * 0.85, uColorB * 0.95, smoothstep(0.32, 0.78, w2.x + 0.12));
  col += cloudCol * pow(max(nebulaMask, 0.0), 1.35) * 0.82;
  col += mix(uColorB, vec3(0.95, 0.92, 1.0), 0.35) * filament * nebulaMask * 0.65;

  // 星核亮斑（玫瑰暖白提亮视觉中心）
  float hotCore = pow(max(smoothstep(0.45, 0.95, cloud) * coreFocus, 0.0), 1.8);
  col += mix(uColorA, vec3(1.0, 0.92, 0.98), 0.55) * hotCore * 0.95 * uDensity;

  // 暗色宇宙尘埃裂隙增强层次
  float dustLane = smoothstep(0.55, 0.85, fbm3(q * 2.1 - 1.4 * w2 + 5.2));
  col *= 1.0 - dustLane * 0.42;

  // 三层视差星团（远 / 中 / 前景亮星）
  col += nebulaStarLayer(p + par * 0.12, 34.0, 0.87, 1.0, false) * 0.65;
  col += nebulaStarLayer(p + par * 0.28, 22.0, 0.90, 14.7, false) * 0.85;
  col += nebulaStarLayer(p + par * 0.52, 11.0, 0.945, 31.2, true) * 1.05;

  col = col / (1.0 + col * 0.35);
  col = hueShift(col, 0.045 * sin(uTime * 0.08));
  col *= 1.0 - 0.32 * clamp(dot(p * 0.72, p * 0.72), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const NEBULA: ScenePreset = {
  id: "nebula",
  name: "星云深空",
  summary: "发光电离星云丝缕翻涌，三层视差星团闪烁",
  accent: "#a855f7",
  tags: ["星云", "视差", "深空"],
  params: NEBULA_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: NEBULA_PARAMS,
      fragment: NEBULA_FRAGMENT,
      uniforms: NEBULA_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 3. rain —— 雨夜霓虹（斜落抗锯齿雨丝 + 3x3 无裁切焦外光斑 + 湿润街面倒影）
 * ================================================================== */

const RAIN_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·霓虹粉", kind: "color", default: "#ff4d8d" },
  { key: "colorB", label: "副色·雨夜青", kind: "color", default: "#37e5ff" },
  {
    key: "speed",
    label: "雨速",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.55,
  },
  {
    key: "density",
    label: "雨量密度",
    kind: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: 0.65,
  },
  {
    key: "intensity",
    label: "霓虹强度",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 1.1,
  },
];

const RAIN_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uDensity", key: "density" },
  { kind: "number", name: "uIntensity", key: "intensity" },
];

const RAIN_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uDensity;
uniform float uIntensity;

// 真正斜落且基于屏幕像素宽度抗锯齿的雨丝（彻底消除摩尔纹闪烁）
float slantedRain(vec2 p, float t, float scaleX, float scaleY, float fallSpeed, float seed, float px) {
  vec2 slanted = vec2(p.x + p.y * 0.22, p.y);
  vec2 st = vec2(slanted.x * scaleX, slanted.y * scaleY + t * fallSpeed);
  vec2 id = floor(st);
  vec2 f = fract(st);
  float rnd = hash21(id + seed);
  float threshold = 0.72 - uDensity * 0.42;
  if (rnd < threshold) return 0.0;

  float lane = 0.25 + 0.50 * fract(rnd * 37.13);
  float span = px * scaleX * 1.22;
  float streakX = lineCoverage(abs(f.x - lane), 0.021, span);
  float dropLen = 0.32 + 0.48 * fract(rnd * 17.7);
  float startY = 0.08 + 0.14 * fract(rnd * 9.3);
  float streakY = smoothstep(startY, startY + 0.08, f.y)
    * (1.0 - smoothstep(startY + 0.08, startY + dropLen, f.y));
  return streakX * streakY * smoothstep(threshold, threshold + 0.12, rnd);
}

// 3x3 邻域采样的焦外散景光斑，无论多大都不会在格子边界被切方
vec3 bokehLayer(vec2 p, float t, float scale, float seed, vec3 ca, vec3 cb) {
  vec2 st = vec2(p.x * scale, p.y * scale - t * 0.09);
  vec2 baseId = floor(st);
  vec2 baseF = fract(st);
  vec3 acc = vec3(0.0);

  for (int oy = -1; oy <= 1; oy++) {
    for (int ox = -1; ox <= 1; ox++) {
      vec2 neighbor = vec2(float(ox), float(oy));
      vec2 id = baseId + neighbor;
      float rnd = hash21(id + seed);
      if (rnd < 0.64) continue;
      vec2 jitter = vec2(hash21(id + 3.7 + seed), hash21(id + 8.3 + seed));
      jitter += vec2(sin(t * 0.5 + rnd * 15.0), cos(t * 0.4 + rnd * 19.0)) * 0.08;
      vec2 diff = neighbor + jitter - baseF;
      float d = length(diff);
      float rad = 0.22 + 0.30 * fract(rnd * 23.1);
      if (d > rad * 1.45) continue;

      float disc = 1.0 - smoothstep(rad * 0.65, rad, d);
      float rim = smoothstep(rad * 0.62, rad * 0.90, d) * (1.0 - smoothstep(rad * 0.90, rad * 1.12, d));
      float glow = exp(-d * d / max(rad * rad * 0.75, 0.01)) * 0.38;
      float pulse = 0.76 + 0.24 * sin(uTime * (0.8 + rnd * 1.4) + rnd * 40.0);
      vec3 tint = mix(ca, cb, fract(rnd * 11.3));
      acc += tint * (disc * 0.28 + rim * 0.62 + glow) * pulse;
    }
  }
  return acc;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float px = 1.0 / max(uRes.y, 1.0);
  float t = uTime * max(uSpeed, 0.02);
  vec2 par = (uPointer - 0.5) * vec2(0.07, 0.03);

  float horizon = -0.18;
  // 雨夜城市天际渐变
  vec3 skyTop = vec3(0.012, 0.016, 0.042);
  vec3 skyLow = vec3(0.055, 0.028, 0.088);
  vec3 col = mix(skyLow, skyTop, smoothstep(horizon, 0.55, p.y));

  // 远景大面积霓虹雾霭光晕
  vec2 hp = p + par * 0.4;
  col += uColorA * exp(-dot((hp - vec2(-0.42, 0.02)) * vec2(1.4, 2.2), (hp - vec2(-0.42, 0.02)) * vec2(1.4, 2.2))) * 0.32 * uIntensity;
  col += uColorB * exp(-dot((hp - vec2(0.40, 0.08)) * vec2(1.4, 2.2), (hp - vec2(0.40, 0.08)) * vec2(1.4, 2.2))) * 0.30 * uIntensity;

  // 朦胧城市建筑天际线剪影与柔焦窗灯
  float bCol = floor((p.x + par.x * 0.3) * 14.0);
  float bRand = hash21(vec2(bCol, 3.7));
  float bHeight = horizon + 0.06 + bRand * 0.26;
  if (p.y >= horizon && p.y < bHeight) {
    vec3 bldg = mix(vec3(0.018, 0.016, 0.036), mix(uColorA, uColorB, bRand) * 0.08, 0.4);
    // 建筑柔焦小窗灯
    vec2 winUv = vec2(fract((p.x + par.x * 0.3) * 14.0) * 4.0, (p.y - horizon) * 44.0);
    vec2 winId = floor(winUv);
    vec2 winF = fract(winUv);
    float wOn = step(0.76, hash21(winId + bCol * 17.0));
    float wShape = smoothstep(0.18, 0.32, winF.x) * (1.0 - smoothstep(0.68, 0.82, winF.x))
      * smoothstep(0.22, 0.38, winF.y) * (1.0 - smoothstep(0.62, 0.78, winF.y));
    vec3 wTint = mix(uColorA, uColorB, hash21(winId + 9.2));
    bldg += wTint * wOn * wShape * 0.28 * uIntensity;
    col = mix(col, bldg, 0.86);
  }

  // 湿润柏油路面霓虹倒影
  if (p.y < horizon) {
    float d = horizon - p.y;
    float rip = (valueNoise(vec2(p.x * 12.0 + t * 0.35, d * 55.0)) - 0.5) * 0.06;
    float reflA = exp(-sq((p.x + par.x * 0.4 + rip + 0.42) * 2.2));
    float reflB = exp(-sq((p.x + par.x * 0.4 - rip - 0.40) * 2.2));
    float strip = 0.65 + 0.35 * valueNoise(vec2((p.x + rip) * 24.0, d * 42.0 - t * 0.9));
    vec3 road = vec3(0.014, 0.014, 0.030);
    road += (uColorA * reflA * 0.48 + uColorB * reflB * 0.44) * strip * exp(-d * 2.8) * uIntensity;
    road += mix(uColorA, uColorB, 0.5) * exp(-d * 18.0) * 0.22 * uIntensity;
    col = road;
  }

  // 双层大光圈圆润焦外光斑（无切方）
  vec2 bp = p + par * 0.9;
  col += bokehLayer(bp, t, 3.6, 1.3, uColorA, uColorB) * 0.50 * uIntensity;
  col += bokehLayer(bp * 1.15, t * 1.25 + 3.0, 2.1, 19.7, uColorB, uColorA) * 0.62 * uIntensity;

  // 三层景深斜落雨丝
  vec2 rp = p + par * 1.5;
  float rain = 0.0;
  rain += slantedRain(rp, t, 26.0, 5.5, 4.2, 0.0, px) * 0.45;
  rain += slantedRain(rp, t, 42.0, 8.5, 6.8, 11.4, px) * 0.65;
  rain += slantedRain(rp, t, 64.0, 12.0, 9.6, 27.9, px) * 0.80;
  vec3 rainCol = mix(mix(uColorB, uColorA, (1.0 - smoothstep(-0.6, 0.6, p.x))), vec3(0.90, 0.95, 1.0), 0.45);
  col += rainCol * rain * (0.28 + 0.24 * uIntensity);

  col = col / (1.0 + col * 0.34);
  col = hueShift(col, 0.03 * sin(uTime * 0.11));
  col *= 1.0 - 0.34 * clamp(dot(p * 0.72, p * 0.72), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const RAIN: ScenePreset = {
  id: "rain",
  name: "雨夜霓虹",
  summary: "斜落雨丝穿过圆润霓虹焦外与湿润街面倒影",
  accent: "#ff4d8d",
  tags: ["雨夜", "霓虹", "赛博"],
  params: RAIN_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: RAIN_PARAMS,
      fragment: RAIN_FRAGMENT,
      uniforms: RAIN_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 4. snow —— 落雪静冬（Canvas2D 粒子，保留原风格并补强首帧 resize 防护）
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
 * 5. fluid —— 熔岩流体（丝绸黑曜石质感 + 连续流体平流 + 立体高光）
 * ================================================================== */

const FLUID_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·熔岩橙", kind: "color", default: "#ff6a1a" },
  { key: "colorB", label: "副色·品红", kind: "color", default: "#ff2d7a" },
  {
    key: "speed",
    label: "流动速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.4,
  },
  {
    key: "intensity",
    label: "熔岩亮度",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 1.05,
  },
];

const FLUID_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uIntensity", key: "intensity" },
];

const FLUID_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uIntensity;

float fluidHeight(vec2 q, float t) {
  // 持续平滑向前的流体平流，无往复抖动感
  vec2 w1 = vec2(
    fbm3(q * 0.9 + vec2(t * 0.14, -t * 0.09)),
    fbm3(q * 0.9 + vec2(4.2, 1.8) + vec2(-t * 0.10, t * 0.12))
  );
  vec2 w2 = vec2(
    fbm3(q * 1.1 + 1.9 * w1 + vec2(1.5, 7.6) + vec2(t * 0.07, t * 0.05)),
    fbm3(q * 1.1 + 1.9 * w1 + vec2(6.8, 2.4) + vec2(-t * 0.06, -t * 0.04))
  );
  return fbm4(q + 2.1 * w2 + vec2(t * 0.05, -t * 0.03));
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float t = uTime * max(uSpeed, 0.02);
  vec2 par = (uPointer - 0.5) * 0.22;
  vec2 q = p * 1.55 + par;

  // 有限差分求液面法线，赋予真实 3D 流动光泽
  float eps = clamp(2.0 / uRes.y, 0.002, 0.012);
  float h = fluidHeight(q, t);
  float hx = fluidHeight(q + vec2(eps, 0.0), t);
  float hy = fluidHeight(q + vec2(0.0, eps), t);
  vec3 normal = normalize(vec3((vec2(h) - vec2(hx, hy)) * (0.135 / eps), 1.0));

  vec3 lightDir = normalize(vec3(0.45, 0.55, 0.85));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfDir = normalize(lightDir + viewDir);
  float diff = max(dot(normal, lightDir), 0.0);
  float spec = pow(max(dot(normal, halfDir), 0.0), 42.0);
  float fresnel = pow(1.0 - max(normal.z, 0.0), 2.4);

  // 黑曜石基底 -> 熔岩副色 -> 炽热主色 -> 金白核心
  float heat = smoothstep(0.26, 0.78, h);
  float hot = pow(max(smoothstep(0.46, 0.86, h), 0.0), 2.0);
  float core = pow(max(smoothstep(0.62, 0.92, h), 0.0), 2.8);

  vec3 obsidian = vec3(0.032, 0.016, 0.036) * (0.65 + 0.55 * diff);
  vec3 col = mix(obsidian, uColorB * 0.72, heat * 0.85);
  col = mix(col, uColorA * 1.15, hot * 0.90);
  col += mix(uColorA, vec3(1.0, 0.93, 0.76), 0.65) * core * 1.05 * uIntensity;

  // 液面菲涅耳边缘光与镜面高光
  col += mix(uColorB, uColorA, heat) * fresnel * 0.45 * uIntensity;
  col += vec3(1.0, 0.90, 0.84) * spec * (0.28 + 0.32 * heat);

  // 柔和高光压缩
  col = col / (1.0 + col * 0.35);
  col = hueShift(col, 0.04 * sin(uTime * 0.12));
  col *= 1.0 - 0.30 * clamp(dot(p * 0.70, p * 0.70), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const FLUID: ScenePreset = {
  id: "fluid",
  name: "熔岩流体",
  summary: "黑曜石液面立体流淌，炽热熔岩光带涌动",
  accent: "#ff6a1a",
  tags: ["流体", "暖色", "立体光泽"],
  params: FLUID_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: FLUID_PARAMS,
      fragment: FLUID_FRAGMENT,
      uniforms: FLUID_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 6. grid —— 赛博电网（抗锯齿透视网格 + 复古落日 + 发光山脊 + 统一视差）
 * ================================================================== */

const GRID_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·电网青", kind: "color", default: "#22d3ee" },
  { key: "colorB", label: "副色·霓虹品红", kind: "color", default: "#ff2d7a" },
  {
    key: "speed",
    label: "推进速度",
    kind: "number",
    min: 0.05,
    max: 2,
    step: 0.01,
    default: 0.5,
  },
  {
    key: "intensity",
    label: "网格亮度",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 1.05,
  },
  {
    key: "glow",
    label: "地平线辉光",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 1,
  },
];

const GRID_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uIntensity", key: "intensity" },
  { kind: "number", name: "uGlow", key: "glow" },
];

const GRID_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uIntensity;
uniform float uGlow;

float synthStars(vec2 p) {
  vec2 g = p * 38.0;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float rnd = hash21(id + 7.3);
  if (rnd < 0.90) return 0.0;
  vec2 off = (vec2(hash21(id + 2.1), hash21(id + 5.7)) - 0.5) * 0.62;
  float d = length(f - off);
  float twinkle = 0.6 + 0.4 * sin(uTime * (1.2 + rnd * 2.0) + rnd * 41.0);
  return (1.0 - smoothstep(0.02, 0.10, d)) * twinkle;
}

float ridgeHeight(float x) {
  // 中央留出落日谷口，两侧山脉起伏
  float valley = smoothstep(0.14, 0.55, abs(x));
  float n = valueNoise(vec2(x * 3.8 + 4.2, 1.5)) * 0.65
    + valueNoise(vec2(x * 9.5 + 1.3, 3.7)) * 0.35;
  return (0.02 + n * 0.16) * (0.35 + 0.65 * valley);
}

// 解析抗锯齿透视网格：随 z 距离自适应滤除高频，零摩尔纹闪烁
float aaGrid(vec2 cam, float horizon, float t, float px) {
  float below = horizon - cam.y;
  if (below <= 0.002) return 0.0;
  float z = 0.42 / below;
  if (z > 28.0) return 0.0;

  float u = cam.x * z * 1.15;
  float v = z * 1.15 + t * 1.45;

  // 解析屏幕像素在世界坐标中的步长（等效 fwidth，兼容 WebGL1/2）
  float dv = z * z * (1.15 / 0.42) * px;
  // 透视斜线同时沿 x、y 跨越像素，离中轴越远斜率越大。
  float du = z * 1.15 * px + abs(cam.x) * dv;
  float distU = abs(fract(u + 0.5) - 0.5);
  float distV = abs(fract(v + 0.5) - 0.5);
  float fadeU = 1.0 - smoothstep(0.16, 0.46, du);
  float fadeV = 1.0 - smoothstep(0.16, 0.46, dv);
  float lineU = lineCoverage(distU, 0.011, du) * fadeU;
  float lineV = lineCoverage(distV, 0.011, dv) * fadeV;
  float glowU = exp(-distU * 20.0) * fadeU * 0.42;
  float glowV = exp(-distV * 20.0) * fadeV * 0.42;

  float distFade = exp(-z * 0.12) * smoothstep(0.0, 0.035, below);
  return (max(lineU, lineV) + max(glowU, glowV)) * distFade;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float px = 1.0 / max(uRes.y, 1.0);
  float t = uTime * max(uSpeed, 0.02);

  // 整个 3D 场景共享同一个相机偏移，地平线永不脱节
  vec2 cam = p + (uPointer - 0.5) * vec2(0.10, 0.045);
  float horizon = 0.04;
  float below = horizon - cam.y;

  // 暮光赛博夜空
  vec3 skyTop = vec3(0.014, 0.012, 0.048);
  vec3 skyMid = vec3(0.068, 0.022, 0.115);
  vec3 skyHor = mix(uColorB * 0.42, uColorA * 0.32, 0.45);
  vec3 col = mix(skyHor, skyMid, smoothstep(horizon, horizon + 0.24, cam.y));
  col = mix(col, skyTop, smoothstep(horizon + 0.20, 0.56, cam.y));

  if (cam.y >= horizon) {
    // 星空
    float st = synthStars(cam);
    col += vec3(0.82, 0.90, 1.0) * st * smoothstep(horizon + 0.06, horizon + 0.32, cam.y) * 0.85;

    // 经典合成波分层落日
    vec2 sunPos = vec2(0.0, horizon + 0.155);
    float sunR = 0.165;
    float dSun = length(cam - sunPos);
    // 落日柔和外光晕
    col += mix(uColorB, uColorA, 0.25) * exp(-dSun * 4.2) * 0.48 * uGlow;

    if (dSun < sunR + px * 2.0) {
      float sunMask = 1.0 - smoothstep(sunR - px * 0.7, sunR + px * 0.7, dSun);
      float sunGrad = clamp((cam.y - (sunPos.y - sunR)) / (sunR * 2.0), 0.0, 1.0);
      vec3 sunCol = mix(uColorB, vec3(1.0, 0.86, 0.42), smoothstep(0.08, 0.92, sunGrad));
      // 落日下半部水平条纹切口
      float stripePhase = (cam.y - (sunPos.y - sunR)) * 42.0 - t * 0.45;
      float phase = fract(stripePhase);
      float cut = smoothstep(0.08, 0.28 + sunGrad * 0.45, phase)
                * (1.0 - smoothstep(1.0 - 42.0 * px, 1.0, phase));
      float stripeMask = mix(cut, 1.0, smoothstep(0.32, 0.62, sunGrad));
      col = mix(col, sunCol * 1.25, sunMask * stripeMask);
    }

    // 远景赛博山脉剪影与霓虹轮廓光
    float mh = horizon + ridgeHeight(cam.x);
    float mMask = 1.0 - smoothstep(mh - px * 1.5, mh + px * 1.5, cam.y);
    float mEdge = exp(-abs(cam.y - mh) * 180.0);
    vec3 mFill = vec3(0.018, 0.012, 0.044);
    col = mix(col, mFill, mMask);
    col += mix(uColorB, uColorA, 0.5) * mEdge * 0.70 * uGlow;
  } else {
    // 暗色透视镜面地面
    col = mix(vec3(0.024, 0.014, 0.055), vec3(0.008, 0.010, 0.026), smoothstep(0.0, 0.48, below));
    // 地面落日竖向余晖反射
    float sunRefl = exp(-sq(cam.x * 4.2)) * exp(-below * 4.8);
    col += mix(uColorB, vec3(1.0, 0.72, 0.42), 0.35) * sunRefl * 0.42 * uGlow;

    // 抗锯齿透视发光网格
    float g = aaGrid(cam, horizon, t, px);
    vec3 gridCol = mix(uColorB, uColorA, smoothstep(0.03, 0.36, below));
    col += gridCol * g * (0.65 + 0.85 * uIntensity);
  }

  // 地平线柔光带
  float hGlow = exp(-abs(below) * 26.0);
  col += mix(uColorA, uColorB, 0.5) * hGlow * 0.62 * uGlow;
  col += vec3(0.95, 0.98, 1.0) * exp(-abs(below) * 140.0) * 0.38 * uGlow;

  col = col / (1.0 + col * 0.32);
  col *= 1.0 - 0.32 * clamp(dot(p * 0.68, p * 0.68), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const GRID: ScenePreset = {
  id: "grid",
  name: "赛博电网",
  summary: "抗锯齿霓虹透视网格，伴复古落日与发光山脊",
  accent: "#22d3ee",
  tags: ["赛博", "网格", "落日"],
  params: GRID_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: GRID_PARAMS,
      fragment: GRID_FRAGMENT,
      uniforms: GRID_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 7. particles —— 星尘粒子（Canvas2D 归一化坐标 + 发光精灵 + 精致星图连线）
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
 * 8. waves —— 声波海洋（多层半透明丝绸光带 + 柔和泛光 + 细腻指针涟漪）
 * ================================================================== */

const WAVES_PARAMS: SceneParamSpec[] = [
  { key: "colorA", label: "主色·声波青", kind: "color", default: "#3ad1ff" },
  { key: "colorB", label: "副色·声波粉", kind: "color", default: "#ff5bb0" },
  {
    key: "speed",
    label: "波动速度",
    kind: "number",
    min: 0.05,
    max: 1.5,
    step: 0.01,
    default: 0.48,
  },
  {
    key: "intensity",
    label: "波形亮度",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 1.05,
  },
  {
    key: "ripple",
    label: "指针涟漪",
    kind: "number",
    min: 0,
    max: 2,
    step: 0.01,
    default: 0.85,
  },
];

const WAVES_UNIFORMS: UniformSpec[] = [
  { kind: "color", name: "uColorA", key: "colorA" },
  { kind: "color", name: "uColorB", key: "colorB" },
  { kind: "number", name: "uSpeed", key: "speed" },
  { kind: "number", name: "uIntensity", key: "intensity" },
  { kind: "number", name: "uRipple", key: "ripple" },
];

const WAVES_FRAGMENT = `
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uSpeed;
uniform float uIntensity;
uniform float uRipple;

float silkWave(float x, float t, float freq, float amp, float phase) {
  return sin(x * freq + t + phase) * amp
    + sin(x * freq * 1.63 - t * 0.78 + phase * 1.9) * amp * 0.42
    + sin(x * freq * 0.48 + t * 0.41 + phase * 3.1) * amp * 0.55;
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float px = 1.0 / max(uRes.y, 1.0);
  float t = uTime * max(uSpeed, 0.02);

  // 丝滑局部指针引力涟漪（柔和无锯齿）
  vec2 ptr = (uPointer - 0.5) * vec2(aspect, 1.0);
  float ptrDist = length(p - ptr);
  float ptrWave = sin(ptrDist * 11.0 - t * 2.8) * exp(-ptrDist * ptrDist * 3.8) * 0.045 * uRipple;
  float ptrLift = exp(-ptrDist * ptrDist * 4.5) * 0.032 * uRipple;

  // 深邃午夜海面渐变背景
  vec3 bgTop = vec3(0.010, 0.014, 0.038);
  vec3 bgMid = vec3(0.018, 0.026, 0.068);
  vec3 bgBot = vec3(0.008, 0.012, 0.030);
  vec3 col = mix(bgBot, bgMid, smoothstep(-0.5, 0.02, p.y));
  col = mix(col, bgTop, smoothstep(0.02, 0.52, p.y));

  // 中央柔雾底光
  col += mix(uColorA, uColorB, smoothstep(-0.8, 0.8, p.x))
    * exp(-sq(p.y * 2.6)) * 0.14 * uIntensity;

  // 9 层半透明丝绸光带叠加，细锐光脊 + 向下垂坠的丝绸光幕
  vec3 ribbons = vec3(0.0);
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float norm = fi / 8.0;
    float freq = 2.0 + norm * 2.2;
    float amp = 0.095 + 0.045 * sin(fi * 1.4);
    float phase = fi * 0.72;
    float baseY = -0.18 + norm * 0.34;

    float h = silkWave(p.x, t * (0.65 + norm * 0.45), freq, amp, phase);
    float center = baseY + h + (ptrWave + ptrLift) * (1.15 - abs(norm - 0.5));
    float dy = p.y - center;

    // 清晰细锐的发光脊线（抗锯齿）
    float ridgeW = max(0.0012 + norm * 0.0006, px * 0.88);
    float ridge = 0.78 * exp(-sq(dy / ridgeW)) + 0.32 * exp(-abs(dy) * 170.0);
    // 柔滑的对称泛光
    float aura = exp(-abs(dy) * (20.0 - norm * 5.0)) * 0.36;
    // 向下垂落的半透明丝绸薄纱
    float veil = (1.0 - smoothstep(-0.015, 0.008, dy)) * exp(-max(-dy, 0.0) * 6.5) * 0.22;

    // 随横向位置与层序平滑过渡的双色光谱
    float colorT = clamp(norm * 0.78 + (p.x * 0.32 + 0.22), 0.0, 1.0);
    vec3 tint = mix(uColorA, uColorB, colorT);
    vec3 ridgeTint = mix(tint, vec3(1.0), 0.32);

    float layerAlpha = 0.72 + 0.28 * sin(norm * 3.14159);
    ribbons += (ridgeTint * ridge * 0.61 + tint * (aura + veil)) * layerAlpha;
  }

  col += ribbons * (0.48 + 0.56 * uIntensity);

  // 指针处微弱发光涟漪圈
  col += mix(uColorA, uColorB, 0.5) * exp(-ptrDist * ptrDist * 9.0) * 0.10 * uRipple;

  col = col / (1.0 + col * 0.38);
  col = hueShift(col, 0.035 * sin(uTime * 0.09));
  col *= 1.0 - 0.28 * clamp(dot(p * 0.70, p * 0.70), 0.0, 1.0);
  col += grain(gl_FragCoord.xy) * 0.0045;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const WAVES: ScenePreset = {
  id: "waves",
  name: "声波海洋",
  summary: "多层半透明丝绸光带层叠流淌，随指针泛起涟漪",
  accent: "#3ad1ff",
  tags: ["声波", "丝绸", "光带"],
  params: WAVES_PARAMS,
  create(canvas) {
    return createShaderScene(canvas, {
      specs: WAVES_PARAMS,
      fragment: WAVES_FRAGMENT,
      uniforms: WAVES_UNIFORMS,
    });
  },
};

/* ================================================================== *
 * 注册表
 * ================================================================== */

export const PRESETS: ScenePreset[] = [
  AURORA,
  NEBULA,
  RAIN,
  SNOW,
  FLUID,
  GRID,
  DUST,
  WAVES,
];
