/* Still — the black hole (Settings → Background → Black hole), tuned in blackhole-tuner.html.
   A non-spinning black hole with a thin disk of gas round it, its light bent, shifted and
   beamed as general relativity says. Every ray from the camera stays in one plane through
   the hole, where 1/r = u(φ) obeys u'' + u = 3Mu² (exact for a Schwarzschild hole). A ray
   is fixed by its impact parameter alone, so u(b, φ) is solved once here (RK4) into a
   table, rebuilt only when the distance or the lensing changes; the shader only reads it.
   One pass, no accumulation: about 1–2 ms a frame at 1080p. Needs WebGL 2. */
(function () {
  'use strict';

  /* The owner's three looks (10 December 2026), as tuned. */
  const LOOK_BASE = {
    side: 'left', rin: 6, opacity: 1, colorMode: 'bb', ramp0: '#ffffff', ramp1: '#ffd9a0', ramp2: '#f39a4a', ramp3: '#b8402a', ramp4: '#3a1016',
    contrast: 1, sat: 1.05, glowSize: 1, streakScale: 1, spiral: 0, sparkle: 0, sparkColor: '#64615e', ringTint: 0, ringColor: '#ffffff',
    accent: 0, accentColor: '#6aa8ff', envColor: '#31323a', nearFade: 1, starBright: 0.8, starSize: 0.1, starVar: 0,
    haze: 0.14, hazeColor: '#4a2f2a', nebScale: 2.58, nebA: '#0b2f80', nebB: '#3d86e0', vignette: 0.21, rampJit: 0.2,
  };
  const STYLES = {
    gargantua: Object.assign({}, LOOK_BASE, {
      incl: 82, dist: 58.5, size: 0.89, roll: -20, posX: 0.01, posY: 0, rout: 80, orders: 3, lens: 1, doppler: 0.59, gravred: 0.44,
      temp: 4200, exposure: 0.25, glow: 0.8, detail: 0.6, bands: 0.42, streaks: 0.04, ringLine: 0.25, ringWidth: 0.075,
      envelope: 1.5, stars: 0.06, nebula: 0.02,
    }),
    pantagruel: Object.assign({}, LOOK_BASE, {
      incl: 84, dist: 73, size: 0.89, roll: -14, posX: 0.01, posY: 0, rin: 14, rout: 8, orders: 1, lens: 0.9, doppler: 1, gravred: 0.44,
      temp: 4200, exposure: 0.25, glow: 1, detail: 0.6, bands: 0.42, streaks: 0.04, ringLine: 0.5, ringWidth: 0.02,
      envelope: 1.5, stars: 0.02, starBright: 0.98, nebula: 0.005, nebScale: 2.37, nebA: '#737373', nebB: '#7aa2ff', vignette: 0.36,
    }),
    grandgousier: Object.assign({}, LOOK_BASE, {
      incl: 79, dist: 64, size: 1.03, roll: -18, posX: 0.01, posY: 0.03, rout: 46.5, orders: 1, lens: 0.77, doppler: 0, gravred: 1,
      temp: 12700, colorMode: 'ramp', ramp0: '#fff7dc', rampJit: 0, exposure: 1, contrast: 0.25, sat: 1.01, glow: 0.4, glowSize: 1.05,
      detail: 0.09, bands: 2.5, streaks: 0.61, streakScale: 0.57, spiral: -1, sparkle: 0.01, sparkColor: '#fffaf0', ringLine: 0.39, ringWidth: 0.02,
      accent: 1, accentColor: '#5f9dff', envelope: 0.12, envColor: '#828ee3', nearFade: 0.62,
      stars: 0.04, starBright: 1.13, starVar: 0.14, haze: 0, hazeColor: '#b32c14', nebula: 0.03, nebScale: 2.82, vignette: 0.45,
    }),
  };

  /* ---------- Colour ---------- */
  // CIE 1931 colour matching functions, the multi-lobe fit of Wyman, Sloan & Shirley (2013).
  function cmf(l) {
    const g = (x, m, s1, s2) => { const t = (x - m) / (x < m ? s1 : s2); return Math.exp(-0.5 * t * t); };
    return [
      1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2),
      0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1),
      1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8),
    ];
  }
  const CMF = [];
  for (let l = 380; l <= 780; l += 5) CMF.push([l, cmf(l)]);
  // Planck's law seen through the eye: linear sRGB, in arbitrary but consistent units.
  function blackbody(T) {
    let X = 0, Y = 0, Z = 0;
    for (const [l, c] of CMF) {
      const um = l * 1e-3, B = 1 / (Math.pow(um, 5) * (Math.exp(14387.77 / (um * T)) - 1));
      X += B * c[0]; Y += B * c[1]; Z += B * c[2];
    }
    const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z, g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z, b = 0.0557 * X - 0.2040 * Y + 1.0570 * Z;
    return { rgb: [Math.max(r, 0), Math.max(g, 0), Math.max(b, 0)], Y };
  }
  const BB_T0 = Math.log10(400), BB_T1 = Math.log10(80000), BB_N = 256;
  const linCache = new Map();
  function hexLin(h) {
    let c = linCache.get(h);
    if (!c) {
      const n = parseInt(h.slice(1), 16);
      c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      linCache.set(h, c);
    }
    return c;
  }
  const yCache = new Map();
  function blackbodyY(T) { let y = yCache.get(T); if (y == null) { y = blackbody(T).Y; yCache.set(T, y); } return y; }

  /* ---------- Light paths ---------- */
  const NB = 1024, NP = 512, PHI_MAX = 3 * Math.PI + 0.25;
  function geoParams(D, lam) {
    const sq = Math.sqrt(1 - 2 * lam / D);
    // The shadow's edge: the photon sphere's 3√3 M, or the horizon itself when lensing is weak.
    const bc = lam >= 2 / 3 ? 3 * Math.sqrt(3) * lam : 2 / Math.sqrt(1 - lam);
    return { sq, bmax: D / sq, bc };
  }
  // Table columns are packed densely round the shadow's edge, where paths change fastest.
  function tToB(t, bc, bmax) { return t < 0.5 ? bc * (1 - (1 - 2 * t) * (1 - 2 * t)) : bc + (bmax - bc) * (2 * t - 1) * (2 * t - 1); }
  function buildGeo(D, lam) {
    const { bmax, bc, sq } = geoParams(D, lam);
    const data = new Float32Array(NB * NP * 2);
    const dRow = PHI_MAX / (NP - 1);
    const f = (u) => -u + 3 * lam * u * u;
    for (let j = 0; j < NB; j++) {
      const b = Math.max(1e-3, Math.min(tToB(j / (NB - 1), bc, bmax), bmax * 0.99999));
      let u = 1 / D, v = Math.sqrt(Math.max(0, 1 / (b * b) - u * u * (1 - 2 * lam * u)));
      let phi = 0, i = 0, end = 0, phiEnd = 0;
      for (;;) {
        const h = phi > PHI_MAX + 0.05 ? 0.012 : 0.004;
        const k1u = v, k1v = f(u);
        const k2u = v + 0.5 * h * k1v, k2v = f(u + 0.5 * h * k1u);
        const k3u = v + 0.5 * h * k2v, k3v = f(u + 0.5 * h * k2u);
        const k4u = v + h * k3v, k4v = f(u + h * k3u);
        const un = u + h / 6 * (k1u + 2 * k2u + 2 * k3u + k4u);
        const vn = v + h / 6 * (k1v + 2 * k2v + 2 * k3v + k4v);
        let top = phi + h;
        if (un >= 0.5) { end = 1; top = phi + h * (0.5 - u) / (un - u); }     // crossed the horizon
        else if (un <= 0) { end = 2; top = phi + h * u / (u - un); }          // gone to infinity
        while (i < NP && i * dRow <= top) { const w = (i * dRow - phi) / h; data[(i * NB + j) * 2] = 2 * (u + (un - u) * w); i++; }
        if (end) { phiEnd = top; break; }
        u = un; v = vn; phi += h;
        if (phi > 60 * Math.PI) { end = 1; break; }                           // circling forever: caught
      }
      for (; i < NP; i++) data[(i * NB + j) * 2] = end === 1 ? 1 : 0;
      // Where an escaping ray ends up, as the bending beyond a straight line (π − α), so the
      // half-float precision goes where it matters: far from the hole the bending is tiny.
      const g = end === 2 ? phiEnd - (Math.PI - Math.asin(Math.min(1, b * sq / D))) : 0;
      for (let r = 0; r < NP; r++) data[(r * NB + j) * 2 + 1] = g;
    }
    return data;
  }
  // The disk's brightness: Novikov–Thorne (Page–Thorne) flux, zero torque at the inner edge.
  function flux(r, rin) {
    const s = Math.sqrt(r), si = Math.sqrt(rin), s3 = Math.sqrt(3);
    const I = s - si - (s3 / 2) * Math.log(((s - s3) * (si + s3)) / ((s + s3) * (si - s3)));
    return Math.max(I, 0) / ((r - 3) * r * r * s);
  }
  function fluxMax(rin) { let m = 0; for (let r = rin; r < rin * 6; r += 0.01) m = Math.max(m, flux(r, rin)); return m; }

  /* ---------- Shader ---------- */
  const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

  const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 fragColor;
uniform vec2 u_res, u_pos;
uniform float u_roll, u_tanH, u_pix;
uniform vec3 u_n, u_up, u_right;
uniform float u_D, u_sq, u_bc, u_bmax, u_phiMax;
uniform sampler2D u_geo, u_bb;
uniform float u_rin, u_rout, u_spin, u_fmaxInv;
uniform vec2 u_logT;
uniform float u_temp, u_logLref, u_contrast, u_expo, u_dopp, u_grav;
uniform int u_orders, u_mode;
uniform float u_opacity, u_detail, u_bands, u_tau, u_time;
uniform float u_stars, u_starB, u_haze, u_starSize, u_starVar;
uniform vec3 u_hazeCol;
uniform vec3 u_ramp[5];
uniform float u_rampJit, u_sat, u_glow, u_glowSize, u_vig;
uniform float u_streaks, u_streakScale, u_spiral, u_sparkle;
uniform vec3 u_sparkCol;
uniform float u_ringLine, u_ringWidth, u_ringTint;
uniform vec3 u_ringCol;
uniform float u_accent, u_env, u_nearFade;
uniform vec3 u_accentCol, u_envCol;
uniform float u_nebula, u_nebScale;
uniform vec3 u_nebA, u_nebB;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const float NB = ${NB}.0;
const float NP = ${NP}.0;

float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s / 0.875; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float bToT(float b) { return b < u_bc ? 0.5 * (1.0 - sqrt(max(0.0, 1.0 - b / u_bc))) : 0.5 + 0.5 * sqrt(min(1.0, (b - u_bc) / (u_bmax - u_bc))); }
vec2 geo(float t, float phi) { return texture(u_geo, vec2((t * (NB - 1.0) + 0.5) / NB, (phi / u_phiMax * (NP - 1.0) + 0.5) / NP)).rg; }
vec4 bbAt(float T) { float x = (log(T) * 0.4342945 - u_logT.x) / (u_logT.y - u_logT.x); return texture(u_bb, vec2((clamp(x, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)); }
// A blackbody at T: its colour, and its visible brightness against the disk's peak.
vec3 shade(float T) { vec4 L = bbAt(T); return L.rgb * exp2((L.a - u_logLref) * 3.3219281 * u_contrast); }
vec3 rampAt(float x) {
  x = clamp(x, 0.0, 1.0) * 4.0;
  vec3 c = mix(u_ramp[0], u_ramp[1], clamp(x, 0.0, 1.0));
  c = mix(c, u_ramp[2], clamp(x - 1.0, 0.0, 1.0));
  c = mix(c, u_ramp[3], clamp(x - 2.0, 0.0, 1.0));
  return mix(c, u_ramp[4], clamp(x - 3.0, 0.0, 1.0));
}
float flux(float r) {
  float s = sqrt(r), si = sqrt(u_rin), s3 = 1.7320508;
  float I = s - si - 0.8660254 * log(((s - s3) * (si + s3)) / ((s + s3) * (si - s3)));
  return max(I, 0.0) / ((r - 3.0) * r * r * s);
}

// The gas: x = clumps and rings, y = fine streaks along the flow. Each ring turns at its own
// Kepler speed, which would wind any pattern up tight, so two copies half a cycle apart
// cross-fade, each restarting while it's hidden.
vec2 diskLayer(float lr, float th, float seed, float saa) {
  float ths = th + u_spiral * 5.0 * lr;
  vec3 q = vec3(cos(ths) * 2.2, sin(ths) * 2.2, lr * 9.0 * u_bands + seed * 3.17);
  float n = fbm(q);
  float rings = 0.5 + 0.5 * sin(lr * 46.0 * u_bands + n * 6.0 + seed);
  float st = 0.5;
  if (u_streaks > 0.0 || u_rampJit > 0.0) {
    vec3 w = vec3(cos(ths) * 1.3, sin(ths) * 1.3, lr * 70.0 * u_streakScale + n * 1.6 + seed * 5.1);
    st = mix(0.5, vnoise(w) * 0.65 + vnoise(w * vec3(1.9, 1.9, 2.3) + 3.3) * 0.35, saa);
  }
  return vec2(n * (0.7 + 0.6 * rings), st);
}
vec2 diskTex(float r, float th, float saa) {
  float om = u_spin * pow(r, -1.5), P = 140.0, ph = u_tau / P, lr = log(r);
  float a = fract(ph), b = fract(ph + 0.5), wa = 1.0 - abs(2.0 * a - 1.0);
  vec2 A = diskLayer(lr, th - om * a * P, floor(ph), saa);
  vec2 B = diskLayer(lr, th - om * b * P, floor(ph + 0.5) + 0.5, saa);
  vec2 n = mix(B, A, wa);
  float dens = mix(1.0, smoothstep(0.12, 0.9, n.x) * 1.6, u_detail);
  float st = clamp((n.y - 0.5) * 2.8 + 0.5, 0.0, 1.0);
  dens *= mix(1.0, 0.12 + 1.75 * st * st, u_streaks);
  return vec2(dens, st);
}
// The gas cloud's wisps: orbiting at Kepler speed and drifting slowly in, cross-faded the same way.
float wispAt(float lr, float th, float seed) {
  float the = th + u_spiral * 4.0 * lr;
  vec3 wq = vec3(cos(the) * 2.5, sin(the) * 2.5, lr * 6.0 + seed * 3.1);
  return vnoise(wq) * 0.6 + vnoise(wq * vec3(2.2, 2.2, 3.5) + 4.0) * 0.4;
}
float gasWisp(float r, float th) {
  float om = u_spin * pow(max(r, 2.6), -1.5), P = 90.0, ph = u_tau / P;
  float a = fract(ph), b = fract(ph + 0.5), wa = 1.0 - abs(2.0 * a - 1.0);
  float lr = log(r) + u_tau * 0.002;
  float w = mix(wispAt(lr, th - om * b * P, floor(ph + 0.5) + 0.5), wispAt(lr, th - om * a * P, floor(ph)), wa);
  return clamp((w - 0.5) * 1.5 + 0.5, 0.0, 1.0);
}
// Bright specks riding the disk; each thin ring of cells turns rigidly at its own Kepler speed.
float sparkles(float r, float th, float fb) {
  float lr = log(r) * 60.0, row = floor(lr);
  float rc = exp((row + 0.5) / 60.0);
  float tb = (th - u_spin * pow(rc, -1.5) * u_tau) / TAU * 377.0;
  float col = mod(floor(tb), 377.0);
  vec3 h = h33(vec3(row, col, 7.0));
  if (h.x > u_sparkle * 0.3) return 0.0;
  vec3 h2 = h33(vec3(row, col, 19.0));
  vec2 c = vec2(fract(lr), fract(tb)) - (0.2 + 0.6 * h2.xy);
  float sz0 = 0.035 + 0.06 * h2.z, sz = max(sz0, 0.7 * fb / (rc / 60.0));
  float k = length(c) / sz;
  float tw = 0.55 + 0.45 * sin(u_time * (1.2 + 2.5 * h.y) + h.z * 40.0);
  return exp(-k * k) * (sz0 / sz) * tw * (0.4 + 4.0 * pow(h.y, 4.0));
}
vec3 starLayer(vec3 d, float scale, float dens, float fw, float bright) {
  vec3 p = d * scale, c = floor(p), h = h33(c);
  if (h.x > dens) return vec3(0.0);
  vec3 sp = normalize(c + 0.25 + 0.5 * h33(c + 19.7));
  // Blurred by half a pixel, so the smallest is one crisp pixel; lensing's smear spreads it thinner.
  float vary = mix(1.0, 0.55 + 2.6 * pow(h.y, 3.0), u_starVar);
  float sz0 = u_pix * 0.65 * u_starSize * vary;
  float pixR = 0.5 * u_pix, lensR = 0.6 * max(fw - 1.42 * u_pix, 0.0);
  float sz1 = sqrt(sz0 * sz0 + pixR * pixR);
  float sz = sqrt(sz1 * sz1 + lensR * lensR);
  float k = length(d - sp) / sz;
  float mag = pow(h.y, 7.0) * 7.0 + 0.2;
  return bbAt(mix(3200.0, 14000.0, h.z * h.z)).rgb * exp(-k * k) * 1.25 * (sz1 / sz) * mag * bright;
}
vec3 nebulaAt(vec3 d) {
  vec3 p = d * u_nebScale * 2.2;
  vec3 w = vec3(vnoise(p * 0.7 + 3.0), vnoise(p * 0.7 + 9.0), vnoise(p * 0.7 + 15.0)) - 0.5;
  float n = fbm(p + w * 2.2);
  float m = vnoise(p * 1.4 + 5.0);
  float dens = smoothstep(0.3, 0.85, n) * (0.35 + 0.9 * exp(-d.z * d.z * 5.0));
  return mix(u_nebA, u_nebB, smoothstep(0.25, 0.75, m * 0.6 + n * 0.5)) * dens;
}
vec3 skyAt(vec3 d, float fw) {
  vec3 s = starLayer(d, 36.0, u_stars * 0.5, fw, 1.0) + starLayer(d, 90.0, u_stars * 0.9, fw, 0.3);
  float band = dot(d, normalize(vec3(0.3, 0.55, 0.78)));
  float n = fbm(d * 2.4 + 4.0);
  float neb = exp(-band * band * 7.0) * (0.3 + n) + 0.3 * smoothstep(0.55, 0.95, n);
  vec3 c = s * u_starB * 0.6 + u_hazeCol * u_haze * neb * 0.5;
  if (u_nebula > 0.0) c += nebulaAt(d) * u_nebula * 0.6;
  return c;
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y - u_pos;
  float cr = cos(u_roll), sr = sin(u_roll);
  uv = vec2(cr * uv.x - sr * uv.y, sr * uv.x + cr * uv.y);
  vec3 F = -u_n;
  vec3 d = normalize(F + (uv.x * u_right + uv.y * u_up) * (2.0 * u_tanH));

  // The ray's plane: e1 from the hole to the camera, e2 along the ray's sideways motion.
  float cosA = clamp(dot(d, F), 0.0, 1.0), sinA = sqrt(1.0 - cosA * cosA);
  float b = min(u_D * sinA / u_sq, u_bmax);
  vec3 e1 = u_n, pe = d - dot(d, e1) * e1;
  float pl = length(pe);
  vec3 e2 = pl > 1e-6 ? pe / pl : u_up;
  float t = bToT(b);
  bool caught = b < u_bc;

  float phiInf = geo(max(t, 512.0 / 1023.0), 0.0).g + PI - acos(cosA);
  vec3 dOut = cos(phiInf) * e1 + sin(phiInf) * e2;
  float fw = length(fwidth(dOut));
  float fb = fwidth(b);
  float saa = clamp(1.6 - fb * 70.0 * u_streakScale * 0.12, 0.0, 1.0);

  // The disk's plane cuts the ray's plane along a line; the ray meets it at phi0, phi0 + π, ...
  float phi0 = atan(-e1.z, e2.z);
  if (phi0 < 0.0) phi0 += PI;
  float Lz = b * cross(e1, e2).z;
  float lnR = log(u_rout / u_rin);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  for (int k = 0; k < 3; k++) {
    if (k >= u_orders) break;
    float ph = phi0 + float(k) * PI;
    if (ph > u_phiMax) break;
    float s = geo(t, ph).r;
    if (s > 0.995 || s < 2e-4) break;
    float r = 2.0 / s;
    vec3 p = r * (cos(ph) * e1 + sin(ph) * e2);
    float th = atan(p.y, p.x);
    float envW = 0.0;
    if (k == 0 && u_env > 0.0 && r > 2.05) {
      float wisp = gasWisp(r, th);
      float reach = r < u_rin ? smoothstep(2.05, 3.2, r) : r < u_rout ? 1.0 : exp(-(r - u_rout) / (u_rout * 0.6));
      envW = u_env * reach * (0.1 + 1.6 * wisp * wisp) * 0.35;
    }
    if (r < u_rin || r > u_rout) { col += trans * envW * u_envCol; continue; }
    float om = u_spin * pow(r, -1.5);
    float gG = sqrt(1.0 - 2.0 / r) / sqrt(1.0 - 2.0 / u_D);
    float gK = sqrt((1.0 - 3.0 / r) / (1.0 - 2.0 / r)) / (1.0 + om * Lz);
    float g = pow(gG, u_grav) * pow(gK, u_dopp);
    float T = u_temp * pow(flux(r) * u_fmaxInv, 0.25);
    vec2 tx = diskTex(r, th, saa);
    float dens = tx.x;
    float al = u_opacity * smoothstep(u_rout, u_rout * 0.8, r) * smoothstep(u_rin, u_rin * 1.08, r);
    // Near-side fade: a disk wider than the camera's distance passes under it; thinned there,
    // the light looping under the hole still shows.
    al *= mix(1.0, smoothstep(0.3 * u_D, 0.75 * u_D, length(p - u_n * u_D)), u_nearFade);
    float xr = log(r / u_rin) / lnR;
    vec3 em;
    if (u_mode == 2) {
      float lum = pow(g, 4.0) * pow(u_rin / r, 1.5 * u_contrast) * smoothstep(u_rin, u_rin * 1.08, r);
      em = rampAt(xr - (tx.y - 0.5) * u_rampJit) * lum * dens;
    } else {
      // A blackbody at T, seen with frequency shift g, is exactly a blackbody at g·T.
      em = shade(T * g * (0.9 + 0.1 * dens)) * dens;
    }
    if (u_sparkle > 0.0) em += u_sparkCol * sparkles(r, th, fb) * 3.0 * pow(g, 2.0);
    float side = dot(p, u_n) / r;
    if (u_accent > 0.0) em = mix(em, u_accentCol * luma(em) * 1.7, u_accent * smoothstep(0.1, -0.7, side) * smoothstep(0.4, 0.95, xr));
    col += trans * (al * em + (1.0 - al) * envW * u_envCol);
    trans *= 1.0 - al;
    if (trans < 0.01) break;
  }
  if (!caught) col += trans * skyAt(dOut, fw);

  float db = b - u_bc;
  vec3 ringC = mix(u_mode == 2 ? u_ramp[0] : bbAt(u_temp).rgb, u_ringCol, u_ringTint);
  if (u_env > 0.0 && !caught) {
    float c2 = cos(u_tau * 0.002), s2 = sin(u_tau * 0.002);
    col += trans * u_envCol * u_env * 0.12 * exp(-max(db, 0.0) / (u_rout * 0.3)) * (0.4 + vnoise(vec3(c2 * dOut.x - s2 * dOut.y, s2 * dOut.x + c2 * dOut.y, dOut.z) * 6.0));
  }
  // The photon ring: a thin line just outside the shadow, hidden where the disk is in front.
  if (u_ringLine > 0.0) {
    float w = max(u_ringWidth, fb * 0.7);
    col += trans * u_ringLine * ringC * exp(-pow((db - w * 0.7) / w, 2.0)) * (u_ringWidth / w) * 1.5;
  }
  // Its glow: a soft halo round the shadow's edge, standing in for bloom.
  float gs = u_glowSize;
  float ring = db > 0.0 ? exp(-db * 2.0 / gs) + 0.3 * exp(-db * 0.3 / gs) : exp(db * 5.0 / gs);
  col += u_glow * 0.1 * ring * ringC;

  col *= exp2(u_expo);
  col = aces(col);
  col = max(mix(vec3(luma(col)), col, u_sat), 0.0);
  vec2 q = gl_FragCoord.xy / u_res - 0.5;
  col *= 1.0 - u_vig * dot(q, q) * 1.6;
  fragColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
}`;

  /* The renderer for one WebGL 2 context, or null where it can't run. draw() paints the
     bound framebuffer: p is the look (a style with the user's sliders over it), v the camera's
     motion { tau, time, dInc, dAz, intro, energy }. tri() draws the screen's triangle
     with its corners on attribute 0. */
  function create(gl) {
    if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return null;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const pg = gl.createProgram();
    gl.attachShader(pg, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(pg, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(pg, 0, 'a_pos');
    gl.linkProgram(pg);
    if (!gl.getProgramParameter(pg, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pg));
    gl.useProgram(pg);
    const U = {};
    const n = gl.getProgramParameter(pg, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(pg, i); U[a.name] = gl.getUniformLocation(pg, a.name); }
    const tex = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    gl.activeTexture(gl.TEXTURE0);
    const geoTex = tex(), bbTex = tex();
    // Blackbody table: colour at unit luminance in rgb, log10 of the luminance in a.
    const bb = new Float32Array(BB_N * 4);
    for (let i = 0; i < BB_N; i++) {
      const T = Math.pow(10, BB_T0 + (BB_T1 - BB_T0) * i / (BB_N - 1)), c = blackbody(T), Y = Math.max(c.Y, 1e-300);
      bb.set([c.rgb[0] / Y, c.rgb[1] / Y, c.rgb[2] / Y, Math.log10(Y)], i * 4);
    }
    gl.bindTexture(gl.TEXTURE_2D, bbTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, BB_N, 1, 0, gl.RGBA, gl.FLOAT, bb);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.uniform1i(U.u_geo, 0);
    gl.uniform1i(U.u_bb, 1);
    gl.uniform2f(U.u_logT, BB_T0, BB_T1);
    gl.uniform1f(U.u_phiMax, PHI_MAX);
    let geoKey = '', fluxKey = -1, fmaxInv = 1;
    // The music's running state: when it last drew, the track's loudness, the extra spin it has given.
    const mus = { at: 0, peak: 0.12, spin: 0 };
    const f1 = (k, v) => gl.uniform1f(U[k], v), c3 = (k, h) => gl.uniform3fv(U[k], hexLin(h));
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

    function draw(W, H, p, v, tri) {
      gl.useProgram(pg);
      const key = p.dist + '|' + p.lens;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, geoTex);
      if (geoKey !== key) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, NB, NP, 0, gl.RG, gl.FLOAT, buildGeo(p.dist, p.lens));
        geoKey = key;
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bbTex);
      if (fluxKey !== p.rin) { fluxKey = p.rin; fmaxInv = 1 / fluxMax(p.rin); }
      const P = geoParams(p.dist, p.lens), rad = Math.PI / 180;

      /* The arrival: from high over the disk and far off, the camera swings a third of the
         way round, sinks to the disk's edge and closes in, while the light comes up out of
         the dark. Eased at both ends, so it settles where the look sits. */
      let incl = p.incl, az = 0, size = p.size, roll = p.roll, expo = p.exposure;
      if (v.intro < 1) {
        const x = Math.max(0, v.intro), k = ease(x), z = 1 - Math.pow(1 - x, 3);
        incl = 22 + (p.incl - 22) * k;
        az = -120 * (1 - k);
        size = p.size * (0.32 + 0.68 * z);
        roll = p.roll + 28 * (1 - k);
        expo = p.exposure - 7 * (1 - Math.min(1, x / 0.35)) * (1 - Math.min(1, x / 0.35));
      }
      /* Music glow. The bass is measured against the track's own loudness (a slow peak that
         halves in about five seconds, with a floor so near-silence stays still), so quiet
         and loud music both reach the full swing. The level lifts the disk and spins it
         faster; each beat flares the halo and the photon ring. The flare sits in the dark
         round the shadow, where the tone curve leaves room to see it; the near-white disk
         alone squashed a lift flat. */
      const now = performance.now(), dt = mus.at ? Math.min(0.1, (now - mus.at) / 1000) : 0;
      mus.at = now;
      let lvl, beat, g;
      if (v.bass !== undefined) {
        mus.peak = Math.max(v.bass, 0.12, mus.peak * Math.exp(-dt * 0.14));
        lvl = Math.min(1, v.bass / mus.peak);
        beat = Math.min(1.5, v.kick / mus.peak);
        g = v.glow;
      } else {
        lvl = Math.min(1, (v.energy || 0) / 2); beat = 0; g = 1;
      }
      // Held back while the camera arrives: from afar the halo filled the screen.
      const arrive = Math.min(1, Math.max(0, v.intro)) ** 2, ge = g * arrive;
      expo += ge * (0.45 * lvl + 0.8 * beat);
      const flare = 1 + ge * (1.4 * lvl + 2.6 * beat);
      // Pulse to music: the beats swell the hole (up to about a tenth at full), on its own slider.
      size *= 1 + (v.pulse || 0) * arrive * 0.08 * Math.min(1.25, beat);
      mus.spin += dt * 6 * 0.8 * ge * lvl;
      const inc = Math.min(179.5, Math.max(0.5, incl + v.dInc)) * rad, a = (az + v.dAz) * rad;
      const si = Math.sin(inc), ci = Math.cos(inc), sa = Math.sin(a), ca = Math.cos(a);
      const nn = [si * sa, -si * ca, ci], up = [-ci * sa, ci * ca, si], f = [-nn[0], -nn[1], -nn[2]];
      const right = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
      const tanH = 0.36 / size;
      gl.uniform2f(U.u_res, W, H);
      gl.uniform2f(U.u_pos, p.posX, p.posY);
      f1('u_roll', roll * rad); f1('u_tanH', tanH); f1('u_pix', 2 * tanH / H);
      gl.uniform3fv(U.u_n, nn); gl.uniform3fv(U.u_up, up); gl.uniform3fv(U.u_right, right);
      f1('u_D', p.dist); f1('u_sq', P.sq); f1('u_bc', P.bc); f1('u_bmax', P.bmax);
      f1('u_rin', p.rin); f1('u_rout', Math.max(p.rout, p.rin + 0.5));
      f1('u_spin', p.side === 'left' ? 1 : -1);
      f1('u_fmaxInv', fmaxInv);
      f1('u_temp', p.temp); f1('u_logLref', Math.log10(blackbodyY(p.temp))); f1('u_contrast', p.contrast);
      f1('u_expo', expo); f1('u_dopp', p.doppler); f1('u_grav', p.gravred);
      gl.uniform1i(U.u_orders, Math.round(p.orders));
      gl.uniform1i(U.u_mode, p.colorMode === 'ramp' ? 2 : 0);
      f1('u_opacity', p.opacity); f1('u_detail', p.detail); f1('u_bands', p.bands);
      f1('u_tau', v.tau + mus.spin); f1('u_time', v.time);
      f1('u_stars', p.stars); f1('u_starB', p.starBright); f1('u_haze', p.haze); f1('u_starSize', p.starSize); f1('u_starVar', p.starVar);
      c3('u_hazeCol', p.hazeColor);
      gl.uniform3fv(U['u_ramp[0]'], [p.ramp0, p.ramp1, p.ramp2, p.ramp3, p.ramp4].flatMap(hexLin));
      f1('u_rampJit', p.rampJit);
      f1('u_glowSize', p.glowSize);
      f1('u_streaks', p.streaks); f1('u_streakScale', p.streakScale); f1('u_spiral', p.spiral);
      f1('u_sparkle', p.sparkle); c3('u_sparkCol', p.sparkColor);
      f1('u_ringLine', p.ringLine * flare); f1('u_ringWidth', p.ringWidth); f1('u_ringTint', p.ringTint); c3('u_ringCol', p.ringColor);
      f1('u_accent', p.accent); c3('u_accentCol', p.accentColor);
      f1('u_env', p.envelope); c3('u_envCol', p.envColor); f1('u_nearFade', p.nearFade);
      f1('u_nebula', p.nebula); f1('u_nebScale', p.nebScale); c3('u_nebA', p.nebA); c3('u_nebB', p.nebB);
      f1('u_sat', p.sat); f1('u_glow', p.glow * flare); f1('u_vig', p.vignette);
      tri();
      // Leave the units as the other looks expect them: nothing of ours where they sample.
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    }
    return { draw };
  }

  window.StillBlackHole = { STYLES, create };
})();
