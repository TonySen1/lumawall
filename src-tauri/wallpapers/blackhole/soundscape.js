/* 声景合成引擎 — 原样取自 “Still” 壁纸的 soundscape.js（源码第 1–1309 行：scapeEngine 函数及其导出）。
   这个独立壁纸只用到其中 hymn（宇宙圣歌）这一层；其余六种声音（雨、溪、风、浪、火、棕噪声）随引擎原样保留。
   下面一直到文件末尾都是源码原文，未作改动。 */
/* Still — Soundscapes: rain, a stream, wind, waves, fire, brown noise and a cosmic hymn,
   made live in the wallpaper. There are no recordings: each sound is modelled
   on how it happens, so nothing loops and nothing repeats.
   - Rain: a far wash, a dense patter, near drops on leaves and stone, plinks
     in puddles and two slow drips close by, swelling and easing.
   - Stream: bubbles ringing as they surface (van den Doel's model: pitch from
     the bubble's size, rising as it nears the surface), babbling in clusters
     at three spots across the stream, over the rush of the water.
   - Wind: gusts that cross from one side to the other, with rustling leaves,
     a low buffeting and a faint whistle when it blows hardest.
   - Waves: each one builds, breaks, fizzes as the foam settles and drags the
     pebbles back, over the surf further out.
   - Fire: Farnell's three parts (lapping flames, hissing and crackling),
     plus the odd louder pop and, now and then, a log settling.
   - Brown noise: deep and steady.
   - Cosmic hymn: a slow choir in a vast hall, for the black hole.
   The engine runs on the audio thread (an AudioWorklet built from its own
   source), or on the page if worklets aren't there. */
(function () {
  'use strict';

  // The engine on its own, for the listening page (audition.html).
  window.StillScape = { engine: scapeEngine };

  const S = window.Still;
  if (!S || !S.pill || !S.widgets) return;

  const set = S.settings;
  const { ToolPill, h, fromHTML, load, store, audio } = S.pill;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ================= The engine =================
     One self-contained function, so its source can be handed to the audio
     thread as it is. render() fills two channels; set() takes each sound's
     level (0–1), which it eases toward so nothing ever cuts in or out. */

  function scapeEngine(sr) {
    const TAU = Math.PI * 2;
    let seed = (Math.random() * 4294967295) >>> 0 || 1;
    const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
    const wn = () => rnd() * 2 - 1;
    const range = (a, b) => a + (b - a) * rnd();
    const logr = (a, b) => a * Math.pow(b / a, rnd());
    const db = (d) => Math.pow(10, d / 20);
    const panL = (p) => Math.cos((p + 1) * Math.PI / 4);
    const panR = (p) => Math.sin((p + 1) * Math.PI / 4);
    // Samples until the next event of a random (Poisson) stream at `rate` per second.
    const wait = (rate) => (rate > 1e-6 ? (-Math.log(1 - rnd()) / rate) * sr : 1e12);

    /* ---------- Building blocks ---------- */

    // RBJ biquad: low-pass, high-pass, or band-pass with a 0 dB peak.
    class BQ {
      constructor(type, f, q) { this.type = type; this.z1 = 0; this.z2 = 0; this.tune(f, q); }
      tune(f, q) {
        const w = TAU * Math.min(f, sr * 0.45) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
        if (this.type === 'lp') { this.b1 = (1 - cs) / a0; this.b0 = this.b2 = this.b1 / 2; }
        else if (this.type === 'hp') { this.b1 = -(1 + cs) / a0; this.b0 = this.b2 = -this.b1 / 2; }
        else { this.b0 = al / a0; this.b1 = 0; this.b2 = -this.b0; }
        this.a1 = -2 * cs / a0;
        this.a2 = (1 - al) / a0;
      }
      run(x) {
        const y = this.b0 * x + this.z1;
        this.z1 = this.b1 * x - this.a1 * y + this.z2;
        this.z2 = this.b2 * x - this.a2 * y;
        return y;
      }
    }

    // Pink noise (Paul Kellet's refined filter).
    class Pink {
      constructor() { this.b0 = this.b1 = this.b2 = this.b3 = this.b4 = this.b5 = this.b6 = 0; }
      run() {
        const w = wn();
        this.b0 = 0.99886 * this.b0 + w * 0.0555179;
        this.b1 = 0.99332 * this.b1 + w * 0.0750759;
        this.b2 = 0.969 * this.b2 + w * 0.153852;
        this.b3 = 0.8665 * this.b3 + w * 0.3104856;
        this.b4 = 0.55 * this.b4 + w * 0.5329522;
        this.b5 = -0.7616 * this.b5 - w * 0.016898;
        const y = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362;
        this.b6 = w * 0.115926;
        return y * 0.11;
      }
    }

    // Brown noise: a gently leaking random walk.
    class Brown {
      constructor() { this.y = 0; }
      run() { this.y = (this.y + 0.02 * wn()) / 1.02; return this.y * 3.5; }
    }

    // A smooth random value in 0–1 that wanders about `rate` times a second.
    class Drift {
      constructor(rate) { this.rate = rate; this.a = rnd(); this.b = rnd(); this.t = rnd(); }
      step(dt) {
        this.t += dt * this.rate;
        while (this.t >= 1) { this.t -= 1; this.a = this.b; this.b = rnd(); }
        const s = this.t * this.t * (3 - 2 * this.t);
        return this.a + (this.b - this.a) * s;
      }
    }

    // Impacts too many and too small to tell apart: random clicks into a few resonances.
    class Patter {
      constructor(freqs, qs) { this.f = freqs.map((f, i) => new BQ('bp', f, qs[i])); }
      run(p) {
        const n = this.f.length;
        let hit = -1, a = 0;
        if (rnd() < p) { hit = Math.floor(rnd() * n); const m = rnd(); a = (rnd() < 0.5 ? -1 : 1) * m * m; }
        let y = 0;
        for (let j = 0; j < n; j++) y += this.f[j].run(j === hit ? a : 0);
        return y;
      }
    }

    /* ---------- Voices: short events with a life of their own ---------- */

    // A burst of noise ringing through a resonance: a drop on a leaf, a crackle, a pebble.
    class Tick {
      start(at, f, q, decay, amp, p) {
        const w = TAU * Math.min(f, sr * 0.45) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
        this.b0 = al / a0; this.a1 = -2 * Math.cos(w) / a0; this.a2 = (1 - al) / a0;
        this.z1 = this.z2 = 0;
        this.env = amp;
        this.k = Math.exp(-1 / (decay * sr));
        this.n = Math.ceil((7 * decay + (7 * q) / (Math.PI * f)) * sr);  // the burst, then the ring dying away
        this.gl = panL(p); this.gr = panR(p);
        this.at = at;
      }
    }

    /* A bubble (van den Doel 2005; Moss et al. 2010): it rings at Minnaert's
       frequency, f0 ≈ 3 / radius (m/s), dies away at β = 0.043 f0 + 0.0014 f0^1.5
       per second, and rises in pitch, f(t) = f0 (1 + ξβt), as it nears the surface. */
    class Bubble {
      start(at, f0, amp, xi, p) {
        f0 = Math.min(f0, sr * 0.42);
        const beta = 0.043 * f0 + 0.0014 * Math.pow(f0, 1.5);
        this.ph = 0;
        this.w = TAU * f0 / sr;
        this.dw = (TAU * f0 * xi * beta) / (sr * sr);
        this.amp = amp;
        this.k = Math.exp(-beta / sr);
        this.n = Math.ceil((6.9 / beta) * sr);
        this.gl = panL(p); this.gr = panR(p);
        this.at = at;
      }
    }

    class Pool {
      constructor(Kind, max) { this.act = []; this.free = []; for (let i = 0; i < max; i++) this.free.push(new Kind()); }
      get() { const v = this.free.pop(); if (v) this.act.push(v); return v; }
      done(j) { const A = this.act, v = A[j]; A[j] = A[A.length - 1]; A.pop(); this.free.push(v); }
    }

    // Voices may start later in the block, or in a later one (a cluster scheduled ahead).
    function runTicks(P, L, R, n) {
      const A = P.act;
      for (let j = A.length - 1; j >= 0; j--) {
        const v = A[j];
        if (v.at >= n) { v.at -= n; continue; }
        const b0 = v.b0, a1 = v.a1, a2 = v.a2, k = v.k, gl = v.gl, gr = v.gr;
        let env = v.env, z1 = v.z1, z2 = v.z2;
        const s = v.at, e = Math.min(n, s + v.n);
        for (let i = s; i < e; i++) {
          const x = wn() * env;
          env *= k;
          const y = b0 * x + z1;
          z1 = -a1 * y + z2;
          z2 = -b0 * x - a2 * y;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        v.n -= e - s; v.at = 0; v.env = env; v.z1 = z1; v.z2 = z2;
        if (v.n <= 0) P.done(j);
      }
    }

    function runBubbles(P, L, R, n) {
      const A = P.act;
      for (let j = A.length - 1; j >= 0; j--) {
        const v = A[j];
        if (v.at >= n) { v.at -= n; continue; }
        const k = v.k, dw = v.dw, gl = v.gl, gr = v.gr;
        let ph = v.ph, w = v.w, amp = v.amp;
        const s = v.at, e = Math.min(n, s + v.n);
        for (let i = s; i < e; i++) {
          const y = Math.sin(ph) * amp;
          ph += w; w += dw; amp *= k;
          L[i] += y * gl;
          R[i] += y * gr;
        }
        v.n -= e - s; v.at = 0; v.ph = ph; v.w = w; v.amp = amp;
        if (v.n <= 0) P.done(j);
      }
    }

    // Fires each event of a Poisson stream that falls in this block.
    function events(o, key, rate, n, fire) {
      let t = o[key] || 0;
      if (t > 1e11) t = wait(rate);
      while (t < n) { fire(Math.max(0, Math.floor(t))); t += wait(rate); }
      o[key] = t - n;
    }

    /* ---------- Rain ---------- */

    /* Each style is a set of numbers for the same model: the far wash (bed,
       low, air), the dense patter in the middle distance, near drops (pitch,
       ring, decay, spread of loudness), bubbles left by drops, plinks in
       puddles, drips close by, and optionally a wall in between (muffle).
       Gains were balanced by measurement; `gain` evens the styles out. */
    const RAIN = {
      // The one Still uses: tuned by ear in the tuner (audition.html). The wash's level
      // and the wall (muffle) follow the Rain intensity and Muffled settings.
      still: {
        swell: 0.25, bedF: 1200, bedQ: 0.45, bed: 0.9, airF: 7000, air: 0.05, lowF: 170, low: 0,
        patF: [1200, 1884, 2916], patQ: [2.85, 3.05, 2.85], patRate: 2810, patter: 1.75,
        dropRate: 79, dropF: [800, 4750], dropQ: [0.7, 5], dropDecay: [0.0015, 0.006], dropDb: [3, 29], drops: 4.45,
        dropBubble: 0, bubR: [0.9, 1.8], plinkRate: 0, plinkR: [0.9, 4], plinks: 0.4,
        drips: [{ f: 1690, every: 3, jit: [0.91, 1.2], p: -0.55 }, { f: 1318, every: 4.35, jit: [0.91, 1.2], p: 0.5 }], drip: 0.74,
        muffle: 5474, gain: 1.514,
      },
      // As first made.
      a: {
        swell: 0.4, bedF: 2500, bedQ: 0.45, bed: 1, airF: 7000, air: 0.058, lowF: 170, low: 0.56,
        patF: [1600, 2900, 5200], patQ: [2.4, 2.6, 2.2], patRate: 1100, patter: 3,
        dropRate: 48, dropF: [1100, 8500], dropQ: [1.2, 4.5], dropDecay: [0.0008, 0.005], dropDb: [0, 34], drops: 2.5,
        dropBubble: 0.2, bubR: [0.9, 2.6], plinkRate: 7, plinkR: [1.1, 3.6], plinks: 1.26,
        drips: [{ f: 1180, every: 1.7, jit: [0.75, 1.3], p: -0.62 }, { f: 860, every: 2.9, jit: [0.75, 1.3], p: 0.5 }], drip: 1.6,
        muffle: 0, gain: 1,
      },
      // Soft drops, higher and gentler; a bubble now and then; one drip, unhurried and irregular.
      b: {
        swell: 0.4, bedF: 2700, bedQ: 0.5, bed: 1, airF: 7500, air: 0.07, lowF: 170, low: 0.45,
        patF: [2800, 4400, 6800], patQ: [1.4, 1.5, 1.4], patRate: 1300, patter: 2.6,
        dropRate: 40, dropF: [2600, 9500], dropQ: [0.8, 2.2], dropDecay: [0.0015, 0.006], dropDb: [8, 32], drops: 2.6,
        dropBubble: 0.04, bubR: [0.9, 1.8], plinkRate: 1.2, plinkR: [0.9, 2.2], plinks: 1.1,
        drips: [{ f: 1450, every: 5, jit: [0.35, 2.4], p: -0.55 }], drip: 1.1,
        muffle: 0, gain: 0.99,
      },
      // A steady downpour: wide and full, few drops you could pick out, no drips.
      c: {
        swell: 0.3, bedF: 2400, bedQ: 0.4, bed: 1.25, airF: 7000, air: 0.11, lowF: 200, low: 0.8,
        patF: [2600, 4200, 6400], patQ: [1.2, 1.3, 1.2], patRate: 2600, patter: 2.2,
        dropRate: 24, dropF: [3000, 9000], dropQ: [0.8, 1.8], dropDecay: [0.002, 0.006], dropDb: [12, 34], drops: 2,
        dropBubble: 0.02, bubR: [0.9, 1.8], plinkRate: 0.8, plinkR: [0.9, 2], plinks: 1,
        drips: [], drip: 0,
        muffle: 0, gain: 0.733,
      },
      // Rain on leaves overhead: many light, high taps, almost no water underfoot.
      d: {
        swell: 0.45, bedF: 3200, bedQ: 0.55, bed: 0.8, airF: 8000, air: 0.09, lowF: 160, low: 0.3,
        patF: [3400, 5200, 7600], patQ: [1.1, 1.2, 1.1], patRate: 1800, patter: 3.6,
        dropRate: 70, dropF: [3500, 10000], dropQ: [0.7, 1.5], dropDecay: [0.001, 0.004], dropDb: [10, 36], drops: 2.4,
        dropBubble: 0, bubR: [0.9, 1.8], plinkRate: 0.3, plinkR: [0.9, 1.8], plinks: 0.9,
        drips: [{ f: 1700, every: 7, jit: [0.3, 2.5], p: 0.4 }], drip: 0.8,
        muffle: 0, gain: 0.851,
      },
      // Light rain: a thin wash, sparse gentle drops, a drip now and then.
      e: {
        swell: 0.5, bedF: 2800, bedQ: 0.5, bed: 0.6, airF: 7500, air: 0.05, lowF: 160, low: 0.25,
        patF: [2900, 4600, 7000], patQ: [1.4, 1.5, 1.4], patRate: 450, patter: 2.8,
        dropRate: 18, dropF: [2400, 9000], dropQ: [0.9, 2.4], dropDecay: [0.0015, 0.006], dropDb: [4, 30], drops: 3,
        dropBubble: 0.05, bubR: [0.9, 1.8], plinkRate: 1, plinkR: [0.9, 2.2], plinks: 1.1,
        drips: [{ f: 1350, every: 6, jit: [0.3, 2.2], p: -0.5 }], drip: 1,
        muffle: 0, gain: 1.496,
      },
      // Indoors with the window open a crack: the same rain through a wall, soft and round.
      f: {
        swell: 0.35, bedF: 2000, bedQ: 0.5, bed: 1.1, airF: 7000, air: 0.02, lowF: 200, low: 0.9,
        patF: [2600, 3800, 5600], patQ: [1.2, 1.3, 1.2], patRate: 1500, patter: 2.4,
        dropRate: 30, dropF: [2500, 8000], dropQ: [0.8, 1.8], dropDecay: [0.0015, 0.005], dropDb: [8, 32], drops: 2.4,
        dropBubble: 0.03, bubR: [0.9, 1.8], plinkRate: 0.8, plinkR: [0.9, 2.2], plinks: 1,
        drips: [{ f: 1250, every: 4.5, jit: [0.35, 2.3], p: 0.55 }], drip: 1.4,
        muffle: 2600, gain: 1.641,
      },
    };

    class Rain {
      constructor() {
        this.pL = new Pink(); this.pR = new Pink(); this.bL = new Brown(); this.bR = new Brown();
        // The far wash: drops beyond counting.
        this.bedL = new BQ('bp', 2300, 0.45); this.bedR = new BQ('bp', 2700, 0.45);
        this.airL = new BQ('hp', 7000, 0.6); this.airR = new BQ('hp', 7400, 0.6);
        this.lowL = new BQ('lp', 170, 0.6); this.lowR = new BQ('lp', 190, 0.6);
        this.muL = new BQ('lp', 2600, 0.6); this.muR = new BQ('lp', 2600, 0.6);
        this.swellD = new Drift(0.06);
        this.gust = new Drift(0.4);
        this.ticks = new Pool(Tick, 96);
        this.bubbles = new Pool(Bubble, 48);
        this.nx = {};
        this.I = 0.8;
        this.W = 1;
        // The first change comes no sooner than a minute in.
        this.dy = { stage: 'rest', s: 0, t: range(60, 240), from: 0, to: 0, dur: 1 };
        this.use(RAIN.still);
      }
      /* Dynamic intensity: every 2½–8 minutes the rain picks up (more often) or eases
         off for a while. It comes on quickly (4–12 s; easing off, 10–25 s), holds for
         ½–2½ minutes, then settles back over 20–60 s to where it was set. */
      surge(dt) {
        const d = this.dy;
        const ramp = (stage, to, dur) => { d.stage = stage; d.from = d.s; d.to = to; d.dur = d.t = dur; };
        if (!this.p.dynamic && (d.stage === 'rise' || d.stage === 'hold')) ramp('fall', 0, 20);
        d.t -= dt;
        if (d.t <= 0) {
          if (d.stage === 'rest') {
            if (this.p.dynamic) {
              const up = rnd() < 0.6;
              ramp('rise', (up ? 1 : -0.7) * range(0.45, 1), up ? range(4, 12) : range(10, 25));
            } else d.t = 30;
          } else if (d.stage === 'rise') { d.stage = 'hold'; d.t = range(30, 150); }
          else if (d.stage === 'hold') ramp('fall', 0, range(20, 60));
          else { d.stage = 'rest'; d.t = range(150, 480); d.s = 0; }
        }
        if (d.stage === 'rise' || d.stage === 'fall') {
          const x = clamp(1 - d.t / d.dur, 0, 1), e = x * x * (3 - 2 * x);
          d.s = d.from + (d.to - d.from) * e;
        }
        return d.s;
      }
      // Takes a style, or the same style with a few numbers changed while it plays:
      // filters are retuned in place and drips keep their timing, so nothing jumps.
      use(p) {
        this.p = p;
        this.bedL.tune(p.bedF * 0.92, p.bedQ); this.bedR.tune(p.bedF * 1.08, p.bedQ);
        this.airL.tune(p.airF, 0.6); this.airR.tune(p.airF * 1.06, 0.6);
        this.lowL.tune(p.lowF, 0.6); this.lowR.tune(p.lowF * 1.1, 0.6);
        if (p.muffle) { this.muL.tune(p.muffle, 0.6); this.muR.tune(p.muffle * 1.05, 0.6); }
        this.mf = p.muffle;
        // The middle distance: a dense patter.
        if (this.patL && this.patL.f.length === p.patF.length) {
          p.patF.forEach((f, j) => { this.patL.f[j].tune(f, p.patQ[j]); this.patR.f[j].tune(f * 1.08, p.patQ[j]); });
        } else {
          this.patL = new Patter(p.patF, p.patQ);
          this.patR = new Patter(p.patF.map((f) => f * 1.08), p.patQ);
        }
        const was = this.drips || [];
        this.drips = p.drips.map((d, i) => Object.assign({}, d, { t: was[i] ? was[i].t : sr * (0.7 + 1.3 * i + rnd()) }));
        this.g = { bed: p.bed, air: p.air, low: p.low, patter: p.patter, drops: p.drops, plinks: p.plinks, drips: p.drip };
      }
      block(L, R, n) {
        const dt = n / sr, G = this.g, p = this.p, I0 = this.I;
        const I1 = clamp(1 - p.swell + p.swell * this.swellD.step(dt) * (0.8 + 0.4 * this.gust.step(dt)), 0, 1);
        this.I = I1;
        // A surge moves everything together; pouring, the wall lets a little more through.
        const s = this.surge(dt), W0 = this.W, W1 = Math.max(0.3, 1 + 0.6 * s);
        this.W = W1;
        if (p.muffle) {
          const f = p.muffle * (1 + 0.12 * s);
          if (Math.abs(f - this.mf) > 1) { this.muL.tune(f, 0.6); this.muR.tune(f * 1.05, 0.6); this.mf = f; }
        }

        // Near drops on leaves, stone and earth, each ringing at its own pitch;
        // some land in water and leave a small bubble behind.
        events(this.nx, 'drop', p.dropRate * I1 * I1 * Math.max(0.2, 1 + 0.75 * s), n, (at) => {
          const v = this.ticks.get();
          if (!v) return;
          const amp = db(-range(p.dropDb[0], p.dropDb[1])) * G.drops, pan = range(-0.95, 0.95);
          v.start(at, logr(p.dropF[0], p.dropF[1]), range(p.dropQ[0], p.dropQ[1]), logr(p.dropDecay[0], p.dropDecay[1]), amp, pan);
          if (rnd() < p.dropBubble) {
            const b = this.bubbles.get();
            if (b) b.start(at, 3000 / range(p.bubR[0], p.bubR[1]), amp * range(0.3, 0.7), range(0.08, 0.3), pan);
          }
        });
        // Puddles: a plink that rises as its bubble surfaces.
        events(this.nx, 'plink', p.plinkRate * I1, n, (at) => {
          const b = this.bubbles.get();
          if (b) b.start(at, 3000 / range(p.plinkR[0], p.plinkR[1]), db(-range(4, 26)) * G.plinks, range(0.1, 0.28), range(-0.8, 0.8));
        });
        // Drips close by, each in its own time (now and then one holds back).
        for (const d of this.drips) {
          if (d.t < n) {
            const at = Math.max(0, Math.floor(d.t));
            if (rnd() > 0.08) {
              const b = this.bubbles.get(), v = this.ticks.get();
              if (b) b.start(at, d.f * range(0.94, 1.06), 0.5 * G.drips, range(0.15, 0.25), d.p);
              if (v) v.start(at, 3200, 1.5, 0.0007, 0.22 * G.drips, d.p);
            }
            d.t += d.every * range(d.jit[0], d.jit[1]) * (1 - 0.3 * Math.max(0, s)) * sr;
          }
          d.t -= n;
        }

        const pp = ((p.patRate * (I0 + I1)) / 2 / sr) * Math.max(0.25, 1 + 0.8 * s);
        const dI = (I1 - I0) / n, dW = (W1 - W0) / n;
        let I = I0, W = W0;
        for (let i = 0; i < n; i++, I += dI, W += dW) {
          const bed = G.bed * (0.55 + 0.45 * I) * W, low = G.low * I * I * W, air = G.air * I * W;
          L[i] += this.bedL.run(this.pL.run()) * bed + this.lowL.run(this.bL.run()) * low + this.airL.run(wn()) * air + this.patL.run(pp) * G.patter;
          R[i] += this.bedR.run(this.pR.run()) * bed + this.lowR.run(this.bR.run()) * low + this.airR.run(wn()) * air + this.patR.run(pp) * G.patter;
        }
        runTicks(this.ticks, L, R, n);
        runBubbles(this.bubbles, L, R, n);
        // Through a wall, and evened out against the other styles.
        const gain = p.gain;
        if (p.muffle) for (let i = 0; i < n; i++) { L[i] = this.muL.run(L[i]) * gain; R[i] = this.muR.run(R[i]) * gain; }
        else if (gain !== 1) for (let i = 0; i < n; i++) { L[i] *= gain; R[i] *= gain; }
      }
    }

    /* ---------- Stream ---------- */

    /* The stream's styles: where and how the water babbles (bubbles: how many,
       how bursty, their sizes and how far their pitch rises as they surface),
       the odd deep glug, the rush and depth of the moving water, fine spray,
       water folding over itself (gurgle), and how far away you are. */
    const STREAM = {
      // The one Still uses: tuned by ear in the tuner (from C, the mountain stream, with the
      // spray and gurgle off). Intensity and distance follow the Stream settings.
      still: {
        spots: 3, spread: 1.1, burst: 3.4, flow: 0.12, rate: 80, cluster: 1, rMin: 0.5, rMax: 5.505, rise: 0.3, babble: 1,
        glugRate: 0.65, glugR: 10, glug: 1, rushF: 1100, rushQ: 0.5, rush: 0.5, deepF: 280, deep: 0.25,
        sprayF: 5000, sprayRate: 1.8, spray: 0, gurF: 500, gurQ: 7, gurgle: 0, distance: 6744, gain: 1.265,
      },
      // As first made.
      a: {
        spots: 3, spread: 1, burst: 2.6, flow: 0.08, rate: 95, cluster: 1, rMin: 0.7, rMax: 6.5, rise: 0.32, babble: 1,
        glugRate: 0.7, glugR: 11, glug: 1.1, rushF: 770, rushQ: 0.55, rush: 0.35, deepF: 250, deep: 0.22,
        sprayF: 5400, sprayRate: 1.3, spray: 0.14, gurF: 440, gurQ: 7, gurgle: 0.37, distance: 0, gain: 1,
      },
      // A gentle brook: fewer, softer bubbles over a fuller flow.
      b: {
        spots: 2, spread: 0.8, burst: 1.8, flow: 0.06, rate: 55, cluster: 0.6, rMin: 0.9, rMax: 5, rise: 0.15, babble: 0.9,
        glugRate: 0.3, glugR: 10, glug: 0.8, rushF: 650, rushQ: 0.5, rush: 0.45, deepF: 220, deep: 0.25,
        sprayF: 5800, sprayRate: 1, spray: 0.06, gurF: 400, gurQ: 6, gurgle: 0.3, distance: 0, gain: 1.413,
      },
      // A mountain stream: quick, bright and busy, with spray off the rocks.
      c: {
        spots: 3, spread: 1.1, burst: 3.4, flow: 0.12, rate: 150, cluster: 1, rMin: 0.5, rMax: 5.5, rise: 0.3, babble: 1,
        glugRate: 1, glugR: 10, glug: 1, rushF: 1100, rushQ: 0.5, rush: 0.5, deepF: 280, deep: 0.25,
        sprayF: 5000, sprayRate: 1.8, spray: 0.25, gurF: 500, gurQ: 7, gurgle: 0.35, distance: 0, gain: 0.851,
      },
      // A trickle: one small run of water close by.
      d: {
        spots: 1, spread: 0.5, burst: 2.2, flow: 0.1, rate: 45, cluster: 0.9, rMin: 0.6, rMax: 3.2, rise: 0.35, babble: 1.2,
        glugRate: 0, glugR: 9, glug: 0, rushF: 1400, rushQ: 0.6, rush: 0.12, deepF: 200, deep: 0.05,
        sprayF: 6000, sprayRate: 1, spray: 0.05, gurF: 600, gurQ: 8, gurgle: 0.1, distance: 0, gain: 3.936,
      },
      // A river: wide and deep, mostly the weight of the water.
      e: {
        spots: 3, spread: 1.2, burst: 1.5, flow: 0.05, rate: 40, cluster: 0.5, rMin: 1.2, rMax: 8, rise: 0.12, babble: 0.7,
        glugRate: 0.5, glugR: 12, glug: 0.9, rushF: 550, rushQ: 0.45, rush: 0.75, deepF: 300, deep: 0.45,
        sprayF: 5000, sprayRate: 0.8, spray: 0.08, gurF: 350, gurQ: 5, gurgle: 0.45, distance: 0, gain: 0.832,
      },
    };

    const SPOTS = { 1: [0], 2: [-0.45, 0.45], 3: [-0.55, 0.05, 0.62] };

    class Stream {
      constructor() {
        this.bubbles = new Pool(Bubble, 200);
        this.nx = {};
        this.pL = new Pink(); this.pR = new Pink(); this.bL = new Brown(); this.bR = new Brown();
        this.rushL = new BQ('bp', 720, 0.55); this.rushR = new BQ('bp', 820, 0.55);
        this.deepL = new BQ('lp', 240, 0.6); this.deepR = new BQ('lp', 260, 0.6);
        this.sprayL = new BQ('hp', 5200, 0.7); this.sprayR = new BQ('hp', 5600, 0.7);
        this.farL = new BQ('lp', 4000, 0.6); this.farR = new BQ('lp', 4000, 0.6);
        this.spray = new Drift(1.3);
        this.sp = 0;
        // Water folding over itself: two narrow resonances wandering low down.
        this.gur = [new BQ('bp', 400, 7), new BQ('bp', 520, 7)];
        this.gurD = [new Drift(3.5), new Drift(4.4)];
        this.use(STREAM.still);
      }
      use(p) {
        const old = this.p;
        this.p = p;
        // The places where the water breaks over stones, each babbling in its own bursts.
        if (!old || old.spots !== p.spots || old.spread !== p.spread || old.burst !== p.burst || old.flow !== p.flow) {
          this.spots = SPOTS[p.spots].map((x) => ({ p: x * p.spread, babble: new Drift(p.burst * range(0.8, 1.2)), flow: new Drift(p.flow) }));
        }
        this.rushL.tune(p.rushF * 0.935, p.rushQ); this.rushR.tune(p.rushF * 1.065, p.rushQ);
        this.deepL.tune(p.deepF * 0.96, 0.6); this.deepR.tune(p.deepF * 1.04, 0.6);
        this.sprayL.tune(p.sprayF * 0.963, 0.7); this.sprayR.tune(p.sprayF * 1.037, 0.7);
        this.spray.rate = p.sprayRate;
        if (p.distance) { this.farL.tune(p.distance, 0.6); this.farR.tune(p.distance * 1.05, 0.6); }
        this.g = { babble: p.babble, glug: p.glug, rush: p.rush, deep: p.deep, spray: p.spray, gurgle: p.gurgle };
      }
      block(L, R, n) {
        const dt = n / sr, G = this.g, p = this.p;
        const c = p.cluster, inv0 = 1 / p.rMin, inv1 = 1 / p.rMax;
        this.spots.forEach((s, i) => {
          const b = s.babble.step(dt), f = s.flow.step(dt);
          events(this.nx, `b${i}`, p.rate * (1 - c + c * (0.2 + 1.6 * b * b)) * (0.75 + 0.5 * f), n, (at) => {
            const v = this.bubbles.get();
            if (!v) return;
            // Radii from the smallest to the largest, most of them small; most excitations gentle (1–10% of the radius).
            const r = 1 / (inv0 - rnd() * (inv0 - inv1));
            const eps = 0.01 * Math.pow(10, rnd() * rnd());
            v.start(at, 3000 / r, eps * r * 2.2 * G.babble, range(p.rise * 0.19, p.rise), s.p + range(-0.22, 0.22) * p.spread);
          });
        });
        // Now and then a deep glug from a larger pocket of air.
        events(this.nx, 'glug', p.glugRate, n, (at) => {
          const v = this.bubbles.get();
          if (v) v.start(at, 3000 / range(p.glugR * 0.6, p.glugR), range(0.15, 0.35) * G.glug, range(0.08, 0.16), range(-0.6, 0.6) * p.spread);
        });
        this.gur[0].tune(p.gurF * (0.57 + 0.86 * this.gurD[0].step(dt)), p.gurQ);
        this.gur[1].tune(p.gurF * (0.75 + 1.05 * this.gurD[1].step(dt)), p.gurQ);
        const sp0 = this.sp, s1 = this.spray.step(dt), sp1 = s1 * s1 * s1;
        this.sp = sp1;
        const dsp = (sp1 - sp0) / n;
        let sp = sp0;
        for (let i = 0; i < n; i++, sp += dsp) {
          const g = (this.gur[0].run(wn()) + this.gur[1].run(wn())) * G.gurgle;
          L[i] += this.rushL.run(this.pL.run()) * G.rush + this.deepL.run(this.bL.run()) * G.deep + this.sprayL.run(wn()) * sp * G.spray + g * 0.8;
          R[i] += this.rushR.run(this.pR.run()) * G.rush + this.deepR.run(this.bR.run()) * G.deep + this.sprayR.run(wn()) * sp * G.spray + g * 0.6;
        }
        runBubbles(this.bubbles, L, R, n);
        // Further off, the high detail fades first; evened out against the other styles.
        const gain = p.gain;
        if (p.distance) for (let i = 0; i < n; i++) { L[i] = this.farL.run(L[i]) * gain; R[i] = this.farR.run(R[i]) * gain; }
        else if (gain !== 1) for (let i = 0; i < n; i++) { L[i] *= gain; R[i] *= gain; }
      }
    }

    /* ---------- Wind ---------- */

    /* The wind's styles: how strong it is at its calmest, how far the slow tide and
       the gusts carry it, the body of moving air (its pitch rising with strength),
       the low buffeting, a whistle in the strongest gusts, leaves rustling, how long
       a gust takes to cross from left to right, and how far off it is. */
    const WIND = {
      // The one Still uses: tuned by ear (from A, gentler gusts, more buffeting, no leaves).
      // Intensity follows the Wind setting; it's always softened above 7 kHz.
      still: {
        calm: 0.1, tide: 0.55, tideRate: 0.03, gusts: 0.25, gustRate: 0.2,
        body: 1, bodyF: 160, bodyRise: 620, bodyQ: 0.75, air: 0.86, rumble: 2, rumbleF: 90,
        whistle: 2, whistleF: 380, whistleFrom: 0.5, rustle: 0, rustleRate: 2200, rustleF: 2020,
        cross: 0.43, distance: 7000, gain: 1.4,
      },
      // As first made.
      a: {
        calm: 0.15, tide: 0.55, tideRate: 0.03, gusts: 0.45, gustRate: 0.2,
        body: 1, bodyF: 160, bodyRise: 620, bodyQ: 0.75, air: 0.86, rumble: 1, rumbleF: 90,
        whistle: 2, whistleF: 380, whistleFrom: 0.5, rustle: 0.73, rustleRate: 2200, rustleF: 3600,
        cross: 0.43, distance: 0, gain: 1,
      },
      // A breeze: soft and steady, leaves moving, no whistle.
      b: {
        calm: 0.12, tide: 0.35, tideRate: 0.04, gusts: 0.2, gustRate: 0.15,
        body: 0.9, bodyF: 150, bodyRise: 450, bodyQ: 0.7, air: 0.6, rumble: 0.4, rumbleF: 80,
        whistle: 0, whistleF: 380, whistleFrom: 0.6, rustle: 1.3, rustleRate: 2600, rustleF: 4200,
        cross: 0.6, distance: 0, gain: 1.758,
      },
      // A gale: strong and gusting hard, buffeting and whistling.
      c: {
        calm: 0.35, tide: 0.45, tideRate: 0.05, gusts: 0.7, gustRate: 0.35,
        body: 1.1, bodyF: 180, bodyRise: 800, bodyQ: 0.8, air: 1.2, rumble: 1.8, rumbleF: 100,
        whistle: 3, whistleF: 420, whistleFrom: 0.45, rustle: 0.6, rustleRate: 1800, rustleF: 3600,
        cross: 0.3, distance: 0, gain: 0.26,
      },
      // Through trees: mostly the leaves, the air itself further back.
      d: {
        calm: 0.2, tide: 0.5, tideRate: 0.03, gusts: 0.45, gustRate: 0.22,
        body: 0.6, bodyF: 160, bodyRise: 500, bodyQ: 0.7, air: 0.7, rumble: 0.5, rumbleF: 85,
        whistle: 0.5, whistleF: 380, whistleFrom: 0.6, rustle: 2.2, rustleRate: 3500, rustleF: 3800,
        cross: 0.8, distance: 0, gain: 0.589,
      },
    };

    class Wind {
      constructor() {
        this.slow = new Drift(0.03);
        this.gustD = new Drift(0.2);
        this.turb = new Drift(6);
        this.wob = new Drift(1.2);
        this.hist = new Float32Array(1024);
        this.h = 0;
        this.v = 0.4; this.vR = 0.4;
        this.pL = new Pink(); this.pR = new Pink(); this.bL = new Brown(); this.bR = new Brown();
        this.bodyL = new BQ('bp', 400, 0.75); this.bodyR = new BQ('bp', 400, 0.75);
        this.airL = new BQ('bp', 1000, 1.4); this.airR = new BQ('bp', 1000, 1.4);
        this.rumL = new BQ('lp', 85, 0.7); this.rumR = new BQ('lp', 95, 0.7);
        this.wh1 = new BQ('bp', 700, 45); this.wh2 = new BQ('bp', 1070, 40);
        this.rusL = new Patter([3600, 6100], [1.4, 1.6]);
        this.rusR = new Patter([3900, 6600], [1.4, 1.6]);
        this.farL = new BQ('lp', 4000, 0.6); this.farR = new BQ('lp', 4000, 0.6);
        this.gk = null;
        this.use(WIND.still);
      }
      use(p) {
        this.p = p;
        this.slow.rate = p.tideRate;
        this.gustD.rate = p.gustRate;
        this.rumL.tune(p.rumbleF * 0.94, 0.7); this.rumR.tune(p.rumbleF * 1.06, 0.7);
        this.rusL.f[0].tune(p.rustleF, 1.4); this.rusL.f[1].tune(p.rustleF * 1.69, 1.6);
        this.rusR.f[0].tune(p.rustleF * 1.08, 1.4); this.rusR.f[1].tune(p.rustleF * 1.83, 1.6);
        if (p.distance) { this.farL.tune(p.distance, 0.6); this.farR.tune(p.distance * 1.05, 0.6); }
        this.g = { body: p.body, air: p.air, rumble: p.rumble, whistle: p.whistle, rustle: p.rustle };
      }
      gains(v, tb) {
        return [0.1 + 0.9 * Math.pow(v, 1.7), Math.pow(v, 2.2), v * v * (0.6 + 0.6 * tb), Math.pow(Math.max(0, v - this.p.whistleFrom), 2) * 4];
      }
      block(L, R, n) {
        const dt = n / sr, G = this.g, p = this.p;
        // The wind's strength: a slow tide, and gusts riding on it.
        const gd = this.gustD.step(dt);
        const v1 = clamp(p.calm + p.tide * this.slow.step(dt) + p.gusts * Math.pow(gd, 2.5), 0, 1);
        this.hist[this.h & 1023] = v1;
        this.h++;
        // Each gust reaches the right a moment after the left: it crosses in front of you.
        const lag = Math.min(1000, Math.round((p.cross * sr) / n));
        const vR1 = this.h > lag ? this.hist[(this.h - lag) & 1023] : v1;
        const tb = this.turb.step(dt), wobble = 1 + 0.02 * (this.wob.step(dt) - 0.5);
        this.bodyL.tune(p.bodyF + p.bodyRise * v1, p.bodyQ); this.bodyR.tune(p.bodyF + p.bodyRise * vR1, p.bodyQ);
        this.airL.tune((p.bodyF + p.bodyRise * v1) * 2.6, 1.4); this.airR.tune((p.bodyF + p.bodyRise * vR1) * 2.6, 1.4);
        const fw = (p.whistleF + 900 * v1) * wobble;
        this.wh1.tune(fw, 45);
        this.wh2.tune(fw * 1.53, 40);
        const a = this.gk || this.gains(this.v, tb), b = this.gains(v1, tb);
        const aR = this.gkR || this.gains(this.vR, tb), bR = this.gains(vR1, tb);
        this.gk = b; this.gkR = bR; this.v = v1; this.vR = vR1;
        const rus = (60 + p.rustleRate * v1 * v1 * (0.4 + 0.9 * tb)) / sr;
        for (let i = 0; i < n; i++) {
          const t = i / n;
          const gb = a[0] + (b[0] - a[0]) * t, ga = a[1] + (b[1] - a[1]) * t, gr = a[2] + (b[2] - a[2]) * t, gw = a[3] + (b[3] - a[3]) * t;
          const gbR = aR[0] + (bR[0] - aR[0]) * t, gaR = aR[1] + (bR[1] - aR[1]) * t, grR = aR[2] + (bR[2] - aR[2]) * t;
          const w = wn(), wh = (this.wh1.run(w) + 0.6 * this.wh2.run(w)) * gw * G.whistle;
          L[i] += this.bodyL.run(this.pL.run()) * gb * G.body + this.airL.run(wn()) * ga * G.air + this.rumL.run(this.bL.run()) * gr * G.rumble + wh * 0.8 + this.rusL.run(rus) * G.rustle;
          R[i] += this.bodyR.run(this.pR.run()) * gbR * G.body + this.airR.run(wn()) * gaR * G.air + this.rumR.run(this.bR.run()) * grR * G.rumble + wh * 0.55 + this.rusR.run(rus) * G.rustle;
        }
        finish(L, R, n, p, this.farL, this.farR);
      }
    }

    /* ---------- Waves ---------- */

    /* The waves' styles: how far apart they come and how big, how long each builds
       and foams, how wide the shore is; the spray as each one breaks (it rises and
       settles gradually; the old sudden break, a slap, is kept but off), the foam
       and its fizz, the backwash and its pebbles, the open sea further out, and how
       far off it all is. */
    const WAVES = {
      // The one Still uses: tuned by ear (F, rolling in 3D, with the foam off). Intensity and
      // distance follow the Waves settings.
      still: {
        gapMin: 6, gapMax: 10, sizeMin: 0.6, sizeMax: 1, build: 3.6, foamLen: 7, width: 1.1,
        rumble: 0.8, crash: 0, crashDecay: 0.9, bright: 4000, foam: 0, fizz: 0, fizzRate: 0,
        spray: 0.7, sprayF: 3200, sprayRise: 2.6, sprayFade: 5.5, sprayFlutter: 0.3, sprayRate: 0.8,
        back: 0.45, pebbles: 2, pebbleRate: 120, sea: 0.45, seaF: 300,
        sets: 0.6, setPeriod: 90, variety: 0.6, ripples: 3, depth: 0.8, space3d: 0.8, distance: 5000, gain: 1.096,
      },
      // As first made, with spray in place of the break.
      a: {
        gapMin: 6.5, gapMax: 11.5, sizeMin: 0.55, sizeMax: 1, build: 2.6, foamLen: 4.5, width: 1,
        rumble: 0.44, crash: 0, crashDecay: 0.9, bright: 6000, foam: 0.15, fizz: 0.68, fizzRate: 1400,
        spray: 1, sprayF: 5000, sprayRise: 1.6, sprayFade: 3.5, sprayFlutter: 0.5, sprayRate: 1.3,
        back: 0.58, pebbles: 11.7, pebbleRate: 320, sea: 0.2, seaF: 370,
        sets: 0, setPeriod: 90, variety: 0, ripples: 0, depth: 0, space3d: 0, distance: 0, gain: 1,
      },
      // A calm shore: small, slow waves and a long hush between them.
      b: {
        gapMin: 9, gapMax: 16, sizeMin: 0.35, sizeMax: 0.7, build: 3.2, foamLen: 5.5, width: 0.8,
        rumble: 0.35, crash: 0, crashDecay: 1.2, bright: 3500, foam: 0.13, fizz: 0.8, fizzRate: 1600,
        spray: 0.8, sprayF: 5500, sprayRise: 2.2, sprayFade: 4.5, sprayFlutter: 0.4, sprayRate: 1,
        back: 0.5, pebbles: 8, pebbleRate: 260, sea: 0.25, seaF: 330,
        sets: 0, setPeriod: 90, variety: 0, ripples: 0, depth: 0, space3d: 0, distance: 0, gain: 1.216,
      },
      // A rough sea: big waves close together, the surf never settling.
      c: {
        gapMin: 4.5, gapMax: 8, sizeMin: 0.75, sizeMax: 1.1, build: 2, foamLen: 4, width: 1,
        rumble: 0.6, crash: 0, crashDecay: 0.8, bright: 7500, foam: 0.18, fizz: 0.6, fizzRate: 1400,
        spray: 1.2, sprayF: 4500, sprayRise: 1, sprayFade: 3, sprayFlutter: 0.6, sprayRate: 1.8,
        back: 0.6, pebbles: 10, pebbleRate: 320, sea: 0.4, seaF: 420,
        sets: 0, setPeriod: 90, variety: 0, ripples: 0, depth: 0, space3d: 0, distance: 0, gain: 0.61,
      },
      // A pebble beach: each wave drags the stones back with a long rattle.
      d: {
        gapMin: 7, gapMax: 12, sizeMin: 0.5, sizeMax: 0.9, build: 2.6, foamLen: 4, width: 1,
        rumble: 0.4, crash: 0, crashDecay: 0.9, bright: 5000, foam: 0.1, fizz: 0.4, fizzRate: 1000,
        spray: 0.9, sprayF: 5000, sprayRise: 1.6, sprayFade: 3, sprayFlutter: 0.5, sprayRate: 1.3,
        back: 0.9, pebbles: 30, pebbleRate: 800, sea: 0.2, seaF: 370,
        sets: 0, setPeriod: 90, variety: 0, ripples: 0, depth: 0, space3d: 0, distance: 0, gain: 1.161,
      },
      // Rolling, for sleep: slow waves on sand that overlap, a long wash, a deep roll, dark spray.
      e: {
        gapMin: 6, gapMax: 10, sizeMin: 0.6, sizeMax: 1, build: 3.6, foamLen: 7, width: 1.1,
        rumble: 0.8, crash: 0, crashDecay: 0.9, bright: 4000, foam: 0.12, fizz: 0.35, fizzRate: 900,
        spray: 0.7, sprayF: 3200, sprayRise: 2.6, sprayFade: 5.5, sprayFlutter: 0.3, sprayRate: 0.8,
        back: 0.45, pebbles: 2, pebbleRate: 120, sea: 0.45, seaF: 300,
        sets: 0, setPeriod: 90, variety: 0, ripples: 0, depth: 0, space3d: 0, distance: 5000, gain: 0.889,
      },
      // Rolling, in 3D: E with sets and lulls, every wave different, small ones in between,
      // and waves breaking at different distances around you.
      f: {
        gapMin: 6, gapMax: 10, sizeMin: 0.6, sizeMax: 1, build: 3.6, foamLen: 7, width: 1.1,
        rumble: 0.8, crash: 0, crashDecay: 0.9, bright: 4000, foam: 0.12, fizz: 0.35, fizzRate: 900,
        spray: 0.7, sprayF: 3200, sprayRise: 2.6, sprayFade: 5.5, sprayFlutter: 0.3, sprayRate: 0.8,
        back: 0.45, pebbles: 2, pebbleRate: 120, sea: 0.45, seaF: 300,
        sets: 0.6, setPeriod: 90, variety: 0.6, ripples: 3, depth: 0.8, space3d: 0.8, distance: 5000, gain: 0.946,
      },
    };

    // One wave: it builds, breaks, foams up the shore and drags back down it.
    class Wave {
      constructor() {
        this.on = false;
        this.bL = new Brown(); this.bR = new Brown(); this.pL = new Pink(); this.pR = new Pink();
        this.rumL = new BQ('lp', 200, 0.7); this.rumR = new BQ('lp', 200, 0.7);
        this.crL = new BQ('lp', 6000, 0.6); this.crR = new BQ('lp', 6000, 0.6);
        this.foL = new BQ('bp', 2600, 0.5); this.foR = new BQ('bp', 2900, 0.5);
        this.fhL = new BQ('hp', 5000, 0.7); this.fhR = new BQ('hp', 5400, 0.7);
        this.bkL = new BQ('bp', 2600, 0.8); this.bkR = new BQ('bp', 2600, 0.8);
        this.spL = new BQ('hp', 5000, 0.7); this.spR = new BQ('hp', 5000, 0.7);
        // Depth: a further wave is darker (and quieter, and narrower).
        this.zL = new BQ('lp', 16000, 0.6); this.zR = new BQ('lp', 16000, 0.6);
        // Placement: a few samples' delay to one ear puts the wave to that side.
        this.dlL = new Float32Array(64); this.dlR = new Float32Array(64);
        this.wi = 0;
        this.flut = new Drift(1.3);
        this.fl = 1;
        this.nx = {};
      }
      // z: how far out this wave breaks (0 near … 1 far); small: a little wave between the big ones.
      start(s, p, dir, P, z, small) {
        this.on = true;
        this.t = 0; this.s = s; this.p = p; this.dir = dir; this.P = P;
        // Variety: each wave its own build, foam, and spray timing and pitch.
        const v = P.variety || 0, vr = (k) => (v ? 1 + k * v * (2 * rnd() - 1) : 1);
        const short = small ? 0.6 : 1;
        this.T1 = Math.max(0.6, range(P.build - 0.5, P.build + 0.5) * vr(0.35) * short);   // building, until it breaks
        this.F = Math.max(1, range(P.foamLen - 1, P.foamLen + 1) * vr(0.4) * short);      // the foam's life
        this.sRise = Math.max(0.2, P.sprayRise * vr(0.4));
        this.sFade = Math.max(0.3, P.sprayFade * vr(0.4));
        const sf = P.sprayF * vr(0.25);
        this.spL.tune(sf * 0.963, 0.7); this.spR.tune(sf * 1.037, 0.7);
        this.flut.rate = P.sprayRate;
        this.z = z || 0;
        this.itd = P.space3d || 0;
        this.zg = 1 - 0.65 * this.z;
        // Narrower further out; and with placement, a shared core both ears hear,
        // which is what the delay between them needs to place it.
        this.keep = 1 - Math.min(0.85, 0.8 * this.z + 0.35 * this.itd);
        const zf = 16000 * Math.pow(0.1, this.z);
        this.zL.tune(zf, 0.6); this.zR.tune(zf * 1.03, 0.6);
        this.deep = this.z > 0.001 || this.itd > 0;
        this.len = Math.max(this.T1 + this.F + 3.4, this.T1 + 0.4 * this.sRise + this.sFade + 0.2);
        this.e = this.env(0);
      }
      env(t) {
        const T1 = this.T1, s = this.s, tc = t - T1, P = this.P;
        const rum = (t < T1 ? Math.pow(t / T1, 2) : Math.exp(-tc / 0.45)) * s;
        const crash = tc < 0 ? 0 : (tc < 0.09 ? tc / 0.09 : Math.exp(-(tc - 0.09) / P.crashDecay)) * s;
        // Spray: swelling in just before the break, settling slowly after; never a slap.
        const s0 = T1 - 0.6 * this.sRise, s1 = T1 + 0.4 * this.sRise;
        let spray = 0;
        if (t > s0 && t <= s1) { const x = (t - s0) / this.sRise; spray = x * x * (3 - 2 * x); }
        else if (t > s1 && t < s1 + this.sFade) spray = 0.5 * (1 + Math.cos((Math.PI * (t - s1)) / this.sFade));
        spray *= s;
        const tf = tc - 0.15;
        const foam = tf < 0 ? 0 : (tf < 0.5 ? Math.pow(tf / 0.5, 0.7) : Math.exp(-(tf - 0.5) / (this.F * 0.42))) * s;
        const tb = t - (T1 + this.F * 0.5), back = tb < 0 || tb > 3.2 ? 0 : Math.pow(Math.sin((Math.PI * tb) / 3.2), 2) * 0.7 * s;
        return {
          rum, rumF: 120 + 650 * Math.min(1, t / T1),
          crash, crashF: 1400 + P.bright * s * Math.exp(-Math.max(0, tc) / 1.2), spray,
          foam, back, backF: 2600 - 1400 * clamp(tb / 3.2, 0, 1),
          pan: this.p + this.dir * Math.min(1, t / this.len),
        };
      }
      block(L, R, n, W) {
        const G = W.g, P = W.p, a = this.e;
        this.t += n / sr;
        const b = this.env(this.t);
        this.e = b;
        // The spray comes and goes a little within its swell.
        const fl0 = this.fl, fl1 = 1 - this.P.sprayFlutter * (1 - this.flut.step(n / sr));
        this.fl = fl1;
        this.rumL.tune(b.rumF, 0.7); this.rumR.tune(b.rumF * 1.05, 0.7);
        this.crL.tune(b.crashF, 0.6); this.crR.tune(b.crashF * 1.04, 0.6);
        this.bkL.tune(b.backF, 0.8); this.bkR.tune(b.backF * 1.06, 0.8);
        // Foam fizzing as its bubbles burst; the backwash rattling the pebbles (both fainter further out).
        const zg = this.zg, near = 1 - this.z;
        events(this.nx, 'fizz', P.fizzRate * b.foam * near, n, (at) => {
          const v = W.bubbles.get();
          if (v) v.start(at, 3000 / range(0.25, 1), db(-range(18, 38)) * G.fizz * zg, 0.1, b.pan + range(-0.5, 0.5) * P.width * this.keep);
        });
        events(this.nx, 'peb', P.pebbleRate * b.back * near, n, (at) => {
          const v = W.ticks.get();
          if (v) v.start(at, logr(1800, 5200), range(2, 4), logr(0.0006, 0.002), db(-range(10, 30)) * G.pebbles * zg, b.pan + range(-0.4, 0.4) * P.width * this.keep);
        });
        // Placement: the ear away from the wave hears it up to 0.6 ms later.
        const dS = this.itd ? Math.min(30, Math.round(this.itd * 30 * Math.abs(b.pan))) : 0;
        const dLs = b.pan > 0 ? dS : 0, dRs = b.pan < 0 ? dS : 0;
        const deep = this.deep, keep = this.keep, bufL = this.dlL, bufR = this.dlR;
        let wi = this.wi;
        // Balance rather than pan, so the wave keeps its width as it moves.
        const bl0 = Math.min(1, 1 - a.pan), br0 = Math.min(1, 1 + a.pan), bl1 = Math.min(1, 1 - b.pan), br1 = Math.min(1, 1 + b.pan);
        const doRum = a.rum + b.rum > 1e-4, doFo = a.foam + b.foam > 1e-4, doBk = a.back + b.back > 1e-4;
        const doCr = (a.crash + b.crash) * G.crash > 1e-4, doSp = (a.spray + b.spray) * G.spray > 1e-4;
        const rm0 = a.rum * G.rumble, rm1 = b.rum * G.rumble, cr0 = a.crash * G.crash, cr1 = b.crash * G.crash;
        const fo0 = a.foam * G.foam, fo1 = b.foam * G.foam, bk0 = a.back * G.back, bk1 = b.back * G.back;
        // At level 1 the spray peaks 3 dB under where the old break did (measured).
        const sp0 = a.spray * G.spray * fl0 * 0.16, sp1 = b.spray * G.spray * fl1 * 0.16;
        for (let i = 0; i < n; i++) {
          const t = i / n;
          let l = 0, r = 0;
          if (doRum) { const g = rm0 + (rm1 - rm0) * t; l += this.rumL.run(this.bL.run()) * g; r += this.rumR.run(this.bR.run()) * g; }
          if (doCr) { const g = cr0 + (cr1 - cr0) * t; l += this.crL.run(this.pL.run()) * g; r += this.crR.run(this.pR.run()) * g; }
          if (doSp) { const g = sp0 + (sp1 - sp0) * t; l += this.spL.run(wn()) * g; r += this.spR.run(wn()) * g; }
          if (doFo) {
            const g = fo0 + (fo1 - fo0) * t;
            const wl = wn(), wr = wn();
            l += (this.foL.run(wl) + 0.5 * this.fhL.run(wl)) * g;
            r += (this.foR.run(wr) + 0.5 * this.fhR.run(wr)) * g;
          }
          if (doBk) { const g = bk0 + (bk1 - bk0) * t; l += this.bkL.run(this.pL.run()) * g; r += this.bkR.run(this.pR.run()) * g; }
          l *= bl0 + (bl1 - bl0) * t;
          r *= br0 + (br1 - br0) * t;
          if (deep) {
            // Further out: darker, quieter, narrower; then placed with the delay.
            l = this.zL.run(l); r = this.zR.run(r);
            const m = (l + r) * 0.5;
            l = (m + (l - m) * keep) * zg; r = (m + (r - m) * keep) * zg;
            bufL[wi & 63] = l; bufR[wi & 63] = r;
            l = bufL[(wi - dLs) & 63]; r = bufR[(wi - dRs) & 63];
            wi++;
          }
          L[i] += l;
          R[i] += r;
        }
        this.wi = wi & 0xffff;
        if (this.t > this.len) this.on = false;
      }
    }

    class Waves {
      constructor() {
        // Up to six at once: with depth, near and far waves overlap.
        this.voices = [new Wave(), new Wave(), new Wave(), new Wave(), new Wave(), new Wave()];
        this.next = sr * 0.6;
        this.nextR = sr * 4;
        // Sets: a slow cycle between runs of bigger waves and quieter lulls.
        this.setD = new Drift(1 / 90);
        this.bubbles = new Pool(Bubble, 160);
        this.ticks = new Pool(Tick, 120);
        // The surf further out never quite stops.
        this.bL = new Brown(); this.bR = new Brown(); this.pL = new Pink(); this.pR = new Pink();
        this.seaL = new BQ('lp', 360, 0.6); this.seaR = new BQ('lp', 380, 0.6);
        this.farL = new BQ('bp', 950, 0.6); this.farR = new BQ('bp', 1050, 0.6);
        this.dL = new BQ('lp', 4000, 0.6); this.dR = new BQ('lp', 4000, 0.6);
        this.swell = new Drift(0.1);
        this.sw = 0.5;
        this.use(WAVES.still);
      }
      use(p) {
        this.p = p;
        this.seaL.tune(p.seaF * 0.973, 0.6); this.seaR.tune(p.seaF * 1.027, 0.6);
        if (p.distance) { this.dL.tune(p.distance, 0.6); this.dR.tune(p.distance * 1.05, 0.6); }
        this.setD.rate = 1 / (p.setPeriod || 90);
        // Set against the break, the loudest moment: the build, foam and drag back each below it.
        this.g = { rumble: p.rumble, crash: p.crash, spray: p.spray, foam: p.foam, back: p.back, fizz: p.fizz, pebbles: p.pebbles, sea: p.sea };
      }
      block(L, R, n) {
        const dt = n / sr, G = this.g, p = this.p;
        // In a set the waves come bigger and closer together; in a lull, smaller and further apart.
        const setK = p.sets ? (2 * this.setD.step(dt) - 1) * p.sets : 0;
        // Depth: each wave breaks somewhere between the near shore and the furthest set by Depth.
        const far = (bias) => (p.depth ? p.depth * Math.pow(rnd(), bias) : 0);
        this.next -= n;
        if (this.next <= 0) {
          const w = this.voices.find((x) => !x.on);
          if (w) w.start(range(p.sizeMin, p.sizeMax) * (1 + 0.35 * setK), range(-0.35, 0.35) * p.width, range(-0.3, 0.3) * p.width, p, far(0.9), false);
          this.next = range(p.gapMin, Math.max(p.gapMin, p.gapMax)) * (1 - 0.35 * setK) * sr;
        }
        // Small waves in between, mostly further out.
        if (p.ripples) {
          this.nextR -= n;
          if (this.nextR <= 0) {
            const w = this.voices.find((x) => !x.on);
            if (w) w.start(range(0.18, 0.35) * p.sizeMax, range(-0.6, 0.6) * p.width, range(-0.3, 0.3) * p.width, p, far(0.5), true);
            this.nextR = wait(p.ripples / 60);
          }
        }
        const s0 = this.sw, s1 = 0.65 + 0.35 * this.swell.step(dt);
        this.sw = s1;
        const ds = (s1 - s0) / n;
        let s = s0;
        for (let i = 0; i < n; i++, s += ds) {
          L[i] += (this.seaL.run(this.bL.run()) + 0.35 * this.farL.run(this.pL.run())) * s * G.sea;
          R[i] += (this.seaR.run(this.bR.run()) + 0.35 * this.farR.run(this.pR.run())) * s * G.sea;
        }
        for (const w of this.voices) if (w.on) w.block(L, R, n, this);
        runBubbles(this.bubbles, L, R, n);
        runTicks(this.ticks, L, R, n);
        finish(L, R, n, p, this.dL, this.dR);
      }
    }

    /* ---------- Fire ---------- */

    /* The fire's styles: the flames (Farnell's lapping, its two tones and how fast
       it flickers; the low roar), the crackles (how many, how bursty, their pitch,
       length and how often they come in quick doubles), the louder pops, the hiss,
       a log now and then settling, and how wide and how far off it sits. */
    const FIRE = {
      // The one Still uses: tuned by ear (from B, the fireplace): the crackle, with the
      // flames and hiss barely there.
      still: {
        lap: 0.04, lapLow: 230, lapHigh: 670, flicker: 3, roar: 0.05, roarF: 345, hiss: 0.01,
        crackle: 1.6, crackleRate: 2, crackleBurst: 12, crackleLo: 1200, crackleHi: 9000, crackleLen: 5, doubles: 0.3,
        pop: 4, popEvery: 14, settle: 1.8, settleEvery: 60, width: 0.22, distance: 6134, gain: 4,
      },
      // As first made.
      a: {
        lap: 1, lapLow: 600, lapHigh: 1200, flicker: 2.2, roar: 0.4, roarF: 220, hiss: 0.1,
        crackle: 2.5, crackleRate: 3, crackleBurst: 22, crackleLo: 1500, crackleHi: 16000, crackleLen: 4, doubles: 0.35,
        pop: 6, popEvery: 8, settle: 1.5, settleEvery: 75, width: 0.35, distance: 0, gain: 1,
      },
      // A fireplace: fuller flames, gentler crackling, the odd log settling.
      b: {
        lap: 1.1, lapLow: 500, lapHigh: 1000, flicker: 1.6, roar: 0.7, roarF: 200, hiss: 0.06,
        crackle: 1.6, crackleRate: 2, crackleBurst: 12, crackleLo: 1200, crackleHi: 9000, crackleLen: 5, doubles: 0.3,
        pop: 4, popEvery: 14, settle: 1.8, settleEvery: 60, width: 0.25, distance: 0, gain: 0.822,
      },
      // A campfire: lively and snapping, sparks and pops.
      c: {
        lap: 1, lapLow: 650, lapHigh: 1400, flicker: 2.8, roar: 0.5, roarF: 240, hiss: 0.15,
        crackle: 3, crackleRate: 5, crackleBurst: 32, crackleLo: 1500, crackleHi: 16000, crackleLen: 3, doubles: 0.45,
        pop: 7, popEvery: 5, settle: 1.5, settleEvery: 70, width: 0.5, distance: 0, gain: 0.912,
      },
      // Embers: low flames and a slow, soft crackle.
      d: {
        lap: 0.5, lapLow: 400, lapHigh: 900, flicker: 1.2, roar: 0.3, roarF: 160, hiss: 0.04,
        crackle: 1.6, crackleRate: 1, crackleBurst: 6, crackleLo: 1500, crackleHi: 8000, crackleLen: 2.5, doubles: 0.2,
        pop: 2, popEvery: 25, settle: 2, settleEvery: 45, width: 0.3, distance: 0, gain: 1.841,
      },
    };

    class Fire {
      constructor() {
        // Lapping (Farnell): noise ringing at 30 Hz, driven hard into clipping, then coloured.
        const lap = () => ({ bp: new BQ('bp', 30, 5), h1: new BQ('hp', 25, 0.7), h2: new BQ('hp', 25, 0.7), c1: new BQ('bp', 600, 0.2), c2: new BQ('bp', 1200, 0.6) });
        this.lapL = lap(); this.lapR = lap();
        this.bL = new Brown(); this.bR = new Brown();
        this.roarL = new BQ('lp', 210, 0.7); this.roarR = new BQ('lp', 230, 0.7);
        this.flick = new Drift(2.2);
        this.fl = 0.5;
        // Hissing (Farnell): high noise, opened in bursts by slow noise to the fourth power.
        this.hHP = new BQ('hp', 1600, 0.7); this.hLP = new BQ('lp', 7000, 0.7);
        this.hm = 0;
        this.hc = 1 - Math.exp(-TAU / sr);
        this.hs = 0.57735 * Math.sqrt(this.hc / (2 - this.hc));
        this.farL = new BQ('lp', 4000, 0.6); this.farR = new BQ('lp', 4000, 0.6);
        this.ticks = new Pool(Tick, 200);
        this.crk = new Drift(0.6);
        this.nx = {};
        this.use(FIRE.still);
      }
      use(p) {
        this.p = p;
        this.flick.rate = p.flicker;
        for (const A of [this.lapL, this.lapR]) { A.c1.tune(p.lapLow, 0.2); A.c2.tune(p.lapHigh, 0.6); }
        this.roarL.tune(p.roarF * 0.95, 0.7); this.roarR.tune(p.roarF * 1.05, 0.7);
        if (p.distance) { this.farL.tune(p.distance, 0.6); this.farR.tune(p.distance * 1.05, 0.6); }
        // The crackle is what makes a fire; the flames sit under it and the hiss comes and goes.
        this.g = { lap: p.lap, roar: p.roar, hiss: p.hiss, crackle: p.crackle, pop: p.pop, settle: p.settle };
      }
      crackle(at, scale, low) {
        const v = this.ticks.get(), p = this.p;
        if (!v) return;
        // Farnell's crackles sit at 1.5–16 kHz, in 30 steps; a settling log's are lower and softer.
        const f = low ? logr(700, 3500) : p.crackleLo + ((p.crackleHi - p.crackleLo) * Math.floor(rnd() * 30)) / 29;
        const amp = db(-range(0, 30)) * scale, pan = range(-1, 1) * p.width;
        v.start(at, f, range(0.8, 2), logr(0.0003, Math.max(0.0004, p.crackleLen / 1000)), amp, pan);
        // Wood seldom cracks just once: a few more follow within milliseconds.
        if (rnd() < p.doubles) {
          for (let i = 0, m = 1 + Math.floor(rnd() * 3); i < m; i++) {
            const u = this.ticks.get();
            if (!u) break;
            u.start(at + Math.floor(range(0.002, 0.014) * sr * (i + 1)), f * range(0.8, 1.25), range(0.8, 2), logr(0.0003, 0.002), amp * range(0.3, 0.8), pan + range(-0.05, 0.05));
          }
        }
      }
      block(L, R, n) {
        const dt = n / sr, G = this.g, p = this.p, c = this.crk.step(dt);
        events(this.nx, 'crackle', p.crackleRate + p.crackleBurst * c * c * c, n, (at) => this.crackle(at, G.crackle, false));
        // A pocket of sap bursting: a louder, lower pop and a spray of sparks.
        events(this.nx, 'pop', 1 / p.popEvery, n, (at) => {
          const v = this.ticks.get();
          if (v) v.start(at, range(450, 1300), 2.5, range(0.012, 0.03), 0.8 * G.pop, range(-0.7, 0.7) * p.width);
          for (let i = 0, m = 3 + Math.floor(rnd() * 6); i < m; i++) this.crackle(at + Math.floor(range(0.01, 0.25) * sr), 0.7 * G.crackle, false);
        });
        // Once in a while a log settles: a soft thud and a crumble of embers.
        events(this.nx, 'settle', 1 / p.settleEvery, n, (at) => {
          const v = this.ticks.get();
          if (v) v.start(at, 160, 0.7, 0.12, 0.7 * G.settle, range(-0.6, 0.6) * p.width);
          for (let i = 0, m = 18 + Math.floor(rnd() * 14); i < m; i++) this.crackle(at + Math.floor(range(0.02, 1.2) * sr), 0.45 * G.settle, true);
        });
        const f0 = this.fl, f1 = this.flick.step(dt);
        this.fl = f1;
        const df = (f1 - f0) / n;
        const hc = this.hc, hs = this.hs;
        let fl = f0;
        for (let i = 0; i < n; i++, fl += df) {
          const lapG = (0.55 + 0.45 * fl) * G.lap, roarG = (0.4 + 0.6 * fl) * G.roar;
          this.hm += hc * (wn() - this.hm);
          const u = this.hm / hs, m = Math.min(2, (u * u * u * u) / 30);
          const hiss = this.hLP.run(this.hHP.run(wn())) * m * G.hiss;
          const A = this.lapL, B = this.lapR;
          let xl = A.h1.run(A.bp.run(wn()) * 100); xl = xl > 0.9 ? 0.9 : xl < -0.9 ? -0.9 : xl; xl = A.h2.run(xl) * 0.6;
          let xr = B.h1.run(B.bp.run(wn()) * 100); xr = xr > 0.9 ? 0.9 : xr < -0.9 ? -0.9 : xr; xr = B.h2.run(xr) * 0.6;
          const lapl = (A.c1.run(xl) * 0.6 + A.c2.run(xl) * 0.35 + xl * 0.05) * lapG;
          const lapr = (B.c1.run(xr) * 0.6 + B.c2.run(xr) * 0.35 + xr * 0.05) * lapG;
          L[i] += lapl + this.roarL.run(this.bL.run()) * roarG + hiss;
          R[i] += lapr + this.roarR.run(this.bR.run()) * roarG + hiss * 0.85;
        }
        runTicks(this.ticks, L, R, n);
        finish(L, R, n, p, this.farL, this.farR);
      }
    }

    /* ---------- Brown noise ---------- */

    /* Brown noise's styles: where its lows stop, how dark it is, how far it leans
       toward lighter pink noise, a slow rise and fall like distant surf, and how
       wide it sits. */
    const BROWN = {
      // The one Still uses: rolling (D), its softness following the Brown noise setting.
      still: { lowCut: 24, dark: 0.3, pink: 0, move: 0.35, moveRate: 0.08, width: 1, gain: 1.167 },
      // As first made: deep and steady.
      a: { lowCut: 24, dark: 0, pink: 0, move: 0, moveRate: 0.05, width: 1, gain: 1 },
      // Softer: the top rounded off, a little narrower.
      b: { lowCut: 30, dark: 0.5, pink: 0, move: 0, moveRate: 0.05, width: 0.8, gain: 1.318 },
      // Lighter: leaning toward pink noise.
      c: { lowCut: 24, dark: 0, pink: 0.45, move: 0, moveRate: 0.05, width: 1, gain: 0.733 },
      // Rolling: a slow rise and fall, like surf a long way off.
      d: { lowCut: 24, dark: 0.3, pink: 0, move: 0.35, moveRate: 0.08, width: 1, gain: 1.096 },
    };

    class BrownNoise {
      constructor() {
        this.bL = new Brown(); this.bR = new Brown(); this.pL = new Pink(); this.pR = new Pink();
        this.hL = new BQ('hp', 24, 0.7); this.hR = new BQ('hp', 24, 0.7);
        this.dL = new BQ('lp', 2000, 0.6); this.dR = new BQ('lp', 2000, 0.6);
        this.moveD = new Drift(0.05);
        this.mv = 1;
        this.use(BROWN.still);
      }
      use(p) {
        this.p = p;
        this.hL.tune(p.lowCut, 0.7); this.hR.tune(p.lowCut, 0.7);
        const f = 6000 * Math.pow(150 / 6000, p.dark);
        this.dL.tune(f, 0.6); this.dR.tune(f, 0.6);
        this.moveD.rate = p.moveRate;
        this.g = { brown: 1 };
      }
      block(L, R, n) {
        const p = this.p, dt = n / sr, g = this.g.brown * p.gain;
        const m0 = this.mv, m1 = 1 + p.move * (2 * this.moveD.step(dt) - 1);
        this.mv = m1;
        const dm = (m1 - m0) / n, pk = p.pink, w = p.width, dark = p.dark > 0.005;
        let m = m0;
        for (let i = 0; i < n; i++, m += dm) {
          let l = this.hL.run(this.bL.run()) * (1 - pk), r = this.hR.run(this.bR.run()) * (1 - pk);
          if (pk) { l += this.pL.run() * pk * 2.5; r += this.pR.run() * pk * 2.5; }
          if (dark) { l = this.dL.run(l); r = this.dR.run(r); }
          const mid = (l + r) * 0.5;
          L[i] += (mid + (l - mid) * w) * g * m;
          R[i] += (mid + (r - mid) * w) * g * m;
        }
      }
    }

    // Further off (a low-pass over the whole sound), and evened out against the other styles.
    function finish(L, R, n, p, fL, fR) {
      const gain = p.gain;
      if (p.distance) for (let i = 0; i < n; i++) { L[i] = fL.run(L[i]) * gain; R[i] = fR.run(R[i]) * gain; }
      else if (gain !== 1) for (let i = 0; i < n; i++) { L[i] *= gain; R[i] *= gain; }
    }

    /* ---------- Cosmic hymn ---------- */

    /* A slow choir in a vast, dark hall, for the black hole. Each chord is sung by five
       voices; each voice is a choir "aah" (a wavetable of its harmonics weighted by the
       vowel's formants) sung by three singers a few cents apart, each swaying in pitch.
       The chords drift every 12–20 s round a calm cycle in D, one fading as the next
       swells, over a deep drone; now and then a far-off chime rings over it. The hall is
       an eight-line feedback delay network with a long, darkening tail. */
    const HYMN = {
      // chord: seconds per chord; fade: how long one takes to swell and to die away;
      // chimes: how often they ring; hall: how much of it is the hall; t60: its tail (s).
      still: { chord: 16, fade: 7, chimes: 0.5, drone: 0.5, bright: 0.5, air: 0.4, hall: 0.62, t60: 9, gain: 1 },
    };
    const HYMN_CHORDS = [
      [50, 57, 62, 64, 69],   // D sus2
      [47, 54, 62, 66, 69],   // B minor 7
      [43, 50, 59, 62, 66],   // G major 7
      [45, 52, 57, 62, 64],   // A sus4
      [40, 47, 55, 62, 66],   // E minor 9
    ];
    const HYMN_NEXT = [[1, 2, 4], [2, 4], [3, 0], [0, 1], [2, 3]];
    // The vowel: formant frequency (Hz), strength, width.
    const HYMN_FORM = [[450, 1, 140], [850, 0.45, 180], [2700, 0.08, 300]];
    const HYMN_HALL = [61.3, 71.9, 83.1, 97.7, 109.3, 127.9, 139.1, 151.7];
    const TN = 2048, TM = TN - 1, SINT = new Float32Array(TN + 1);
    for (let i = 0; i <= TN; i++) SINT[i] = Math.sin(TAU * i / TN);
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

    class Hymn {
      constructor() {
        this.voices = [];
        this.bells = [];
        this.chord = 0;
        this.next = 0;
        this.bellWait = wait(0.05);
        this.lines = HYMN_HALL.map((ms) => { const n = Math.max(8, Math.round(ms * sr / 1000)); return { buf: new Float32Array(n), i: 0, n, lp: 0, g: 1 }; });
        this.o = new Float32Array(8);
        this.dL = new Float32Array(128); this.dR = new Float32Array(128);
        this.aL = new Pink(); this.aR = new Pink();
        this.fL = new BQ('bp', 2600, 0.5); this.fR = new BQ('bp', 3100, 0.5);
        this.airD = new Drift(0.04);
        this.use(HYMN.still);
        this.sing(4);
      }
      use(p) {
        this.p = p;
        for (const l of this.lines) l.g = Math.pow(10, -3 * l.n / (sr * p.t60));
      }
      // One voice's wavetable: its harmonics, weighted by the vowel, at random phases so it's smooth.
      table(f0, pure) {
        const sh = 0.85 + 0.3 * this.p.bright, H = pure ? 2 : Math.max(1, Math.min(16, Math.floor(5200 / f0)));
        const amp = [], off = [];
        let pow = 0;
        for (let h = 1; h <= H; h++) {
          const f = h * f0;
          let a = pure ? (h === 1 ? 1 : 0.12) : 0.3 / Math.pow(h, 0.8);
          if (!pure) for (const [F, g, bw] of HYMN_FORM) a += g * Math.exp(-Math.pow((f - F * sh) / bw, 2));
          amp.push(a); off.push(Math.floor(rnd() * TN)); pow += a * a;
        }
        const t = new Float32Array(TN + 1), k = 1 / Math.sqrt(pow);
        for (let i = 0; i < TN; i++) {
          let v = 0;
          for (let h = 1; h <= H; h++) v += amp[h - 1] * SINT[(h * i + off[h - 1]) & TM];
          t[i] = v * k;
        }
        t[TN] = t[0];
        return t;
      }
      voice(m, amp, pan, pure, att) {
        const f = mtof(m), n = pure ? 2 : 3;
        const singers = [];
        for (let j = 0; j < n; j++) {
          const cents = pure ? (j ? 3 : -3) : (j - 1) * 7 + range(-2, 2), sp = clamp(pan + (pure ? 0 : (j - 1) * 0.3), -1, 1);
          singers.push({ ph: rnd(), inc: f * Math.pow(2, cents / 1200) / sr, vph: rnd(), vr: range(4.2, 5.6), vd: pure ? 0 : 0.0012,
            dr: new Drift(0.15), gl: panL(sp) / Math.sqrt(n), gr: panR(sp) / Math.sqrt(n) });
        }
        this.voices.push({ tbl: this.table(f, pure), singers, amp, age: 0, att: att * sr, rel: -1, rls: 1 });
      }
      // The next chord swells in as the voices singing now let go.
      sing(att) {
        const p = this.p, notes = HYMN_CHORDS[this.chord];
        for (const v of this.voices) if (v.rel < 0) { v.rel = v.age; v.rls = p.fade * sr; }
        const a = att || p.fade * 0.9;
        notes.forEach((m, i) => this.voice(m, i === 0 ? 0.2 : i === notes.length - 1 ? 0.13 : 0.17, (i / (notes.length - 1) - 0.5) * 1.1 + range(-0.1, 0.1), false, a * range(0.85, 1.15)));
        let d = notes[0] - 12;
        while (d < 33) d += 12;
        this.voice(d, 0.32 * p.drone, 0, true, a * 1.3);
        this.next = p.chord * range(0.8, 1.25) * sr;
      }
      env(v, age) {
        const x = Math.min(1, age / v.att), s = x * x * (3 - 2 * x);
        return v.rel < 0 || age <= v.rel ? s : Math.min(1, v.rel / v.att) * Math.exp(-(age - v.rel) / (v.rls / 4.6));
      }
      // A chime: a tone of the chord two octaves up, struck softly and ringing out.
      ring() {
        if (this.bells.length >= 8) return;
        const notes = HYMN_CHORDS[this.chord];
        let m = notes[1 + Math.floor(rnd() * (notes.length - 1))] + (rnd() < 0.7 ? 24 : 12);
        while (mtof(m) > 2600) m -= 12;
        const f = mtof(m), T = range(4, 8), pan = range(-0.8, 0.8), a = range(0.04, 0.1);
        const parts = [[1, 1, 1], [2, 0.3, 0.6], [2.76, 0.22, 0.45], [5.4, 0.07, 0.25]];
        this.bells.push({ parts: parts.map(([r, g, d]) => ({ ph: rnd(), inc: Math.min(f * r, sr * 0.45) / sr, a: a * g, k: Math.exp(-1 / (T * d * sr)) })),
          gl: panL(pan), gr: panR(pan), at: 0 });
      }
      block(L, R, n) {
        const p = this.p, dt = n / sr;
        if (this.dL.length < n) { this.dL = new Float32Array(n); this.dR = new Float32Array(n); }
        const dL = this.dL, dR = this.dR;
        dL.fill(0, 0, n); dR.fill(0, 0, n);
        if ((this.next -= n) <= 0) {
          const nx = HYMN_NEXT[this.chord];
          this.chord = nx[Math.floor(rnd() * nx.length)];
          this.sing();
        }
        if ((this.bellWait -= n) <= 0) { this.bellWait = wait(0.22 * p.chimes); this.ring(); }

        const V = this.voices;
        for (let j = V.length - 1; j >= 0; j--) {
          const v = V[j], e0 = this.env(v, v.age), e1 = this.env(v, v.age + n);
          v.age += n;
          if (v.rel >= 0 && e0 < 1e-4) { V[j] = V[V.length - 1]; V.pop(); continue; }
          const tb = v.tbl, settle = Math.min(1, v.age / (sr * 3));
          for (const s of v.singers) {
            s.vph += dt * s.vr;
            const inc = s.inc * (1 + Math.sin(TAU * s.vph) * s.vd * settle + (s.dr.step(dt) - 0.5) * 0.0035);
            let ph = s.ph, g = e0 * v.amp;
            const dg = (e1 - e0) * v.amp / n, gl = s.gl, gr = s.gr;
            for (let i = 0; i < n; i++) {
              ph += inc;
              if (ph >= 1) ph -= 1;
              const x = ph * TN, k = x | 0, y = (tb[k] + (tb[k + 1] - tb[k]) * (x - k)) * g;
              g += dg;
              dL[i] += y * gl; dR[i] += y * gr;
            }
            s.ph = ph;
          }
        }

        const B = this.bells, atk = 0.02 * sr;
        for (let j = B.length - 1; j >= 0; j--) {
          const b = B[j];
          for (let i = 0; i < n; i++) {
            const up = b.at < atk ? ++b.at / atk : 1;
            let y = 0;
            for (const q of b.parts) {
              q.ph += q.inc;
              if (q.ph >= 1) q.ph -= 1;
              const x = q.ph * TN, k = x | 0;
              y += (SINT[k] + (SINT[k + 1] - SINT[k]) * (x - k)) * q.a;
              q.a *= q.k;
            }
            y *= up;
            dL[i] += y * b.gl; dR[i] += y * b.gr;
          }
          if (b.parts[0].a < 1e-5) { B[j] = B[B.length - 1]; B.pop(); }
        }

        // A faint breath of air through it all, rising and falling.
        const air = 0.05 * p.air * (0.3 + 0.7 * this.airD.step(dt));
        if (air > 1e-4) for (let i = 0; i < n; i++) { dL[i] += this.fL.run(this.aL.run()) * air; dR[i] += this.fR.run(this.aR.run()) * air; }

        const Ls = this.lines, o = this.o, dry = (1 - 0.4 * p.hall) * p.gain, wet = 0.6 * p.hall * p.gain, damp = 0.32;
        for (let i = 0; i < n; i++) {
          let sum = 0;
          for (let k = 0; k < 8; k++) { const l = Ls[k]; o[k] = l.buf[l.i]; sum += o[k]; }
          sum *= 0.25;
          const inL = dL[i] * 0.3, inR = dR[i] * 0.3;
          let wl = 0, wr = 0;
          for (let k = 0; k < 8; k++) {
            const l = Ls[k];
            l.lp += ((o[k] - sum) * l.g - l.lp) * damp;
            l.buf[l.i] = l.lp + (k & 1 ? inR : inL);
            if (++l.i >= l.n) l.i = 0;
            if (k & 1) wr += o[k]; else wl += o[k];
          }
          L[i] += dL[i] * dry + wl * wet;
          R[i] += dR[i] * dry + wr * wet;
        }
      }
    }

    /* ---------- Mixing ---------- */

    const MAKE = { rain: Rain, stream: Stream, wind: Wind, waves: Waves, fire: Fire, brown: BrownNoise, hymn: Hymn };
    const KEYS = Object.keys(MAKE);
    // Each sound's gain at full level, measured (K-weighted, as LUFS) so all six sit
    // at about −18 LUFS; the waves a little under on average, as each break rises above it.
    const NORM = { rain: 0.582, stream: 0.977, wind: 1.245, waves: 1.778, fire: 1.189, brown: 0.537, hymn: 0.5 };
    const layers = {}, lv = {};
    KEYS.forEach((k) => { lv[k] = { cur: 0, target: 0 }; });
    let tl = new Float32Array(128), tr = new Float32Array(128);
    const layer = (k) => layers[k] || (layers[k] = new MAKE[k]());
    // Untouched below 0.75; above it, rounded off rather than clipped.
    const soft = (x) => (x > 0.75 ? 0.75 + 0.25 * Math.tanh((x - 0.75) / 0.25) : x < -0.75 ? -0.75 + 0.25 * Math.tanh((x + 0.75) / 0.25) : x);

    const STYLES = { rain: RAIN, stream: STREAM, wind: WIND, waves: WAVES, fire: FIRE, brown: BROWN, hymn: HYMN };

    return {
      KEYS, NORM, STYLES, layer,
      // How far the rain's dynamic intensity has carried it from where it's set (−0.7 to 1).
      surge: () => (layers.rain ? layers.rain.dy.s : 0),
      // Levels by sound ({ rain: 0.8 }), optionally a style for one ({ style: { rain: 'b' } }),
      // or a style's numbers to change ({ tune: { rain: { dropRate: 30 } } }).
      set(m) {
        if (!m) return;
        if (m.style) for (const k in m.style) if (STYLES[k] && STYLES[k][m.style[k]]) layer(k).use(STYLES[k][m.style[k]]);
        if (m.tune) for (const k in m.tune) if (STYLES[k]) layer(k).use(Object.assign({}, layer(k).p, m.tune[k]));
        for (const k of KEYS) if (k in m) lv[k].target = Math.max(0, Math.min(1, +m[k] || 0));
      },
      render(L, R, n) {
        if (tl.length < n) { tl = new Float32Array(n); tr = new Float32Array(n); }
        L.fill(0, 0, n);
        R.fill(0, 0, n);
        let any = false;
        for (const k of KEYS) {
          const s = lv[k], from = s.cur;
          let to = from + (s.target - from) * (1 - Math.exp(-n / (0.4 * sr)));
          if (Math.abs(to - s.target) < 1e-4) to = s.target;
          s.cur = to;
          if (from < 1e-4 && to < 1e-4) continue;
          any = true;
          tl.fill(0, 0, n);
          tr.fill(0, 0, n);
          layer(k).block(tl, tr, n);
          // Level is squared: the slider's middle sounds like the middle.
          const g0 = from * from * NORM[k], g1 = to * to * NORM[k], dg = (g1 - g0) / n;
          for (let i = 0, g = g0; i < n; i++, g += dg) { L[i] += tl[i] * g; R[i] += tr[i] * g; }
        }
        if (any) for (let i = 0; i < n; i++) { L[i] = soft(L[i]); R[i] = soft(R[i]); }
      },
    };

    function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  }
})();
