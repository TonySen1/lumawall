/* Black hole web wallpaper — a standalone extraction of the black-hole look from
   "Still - Minimal Wallpaper for Your Focus" (Wallpaper Engine workshop 3829782620).

   blackhole.js is that wallpaper's renderer, copied unchanged: three looks (STYLES), the
   geodesic table, the shader and draw(). This file is everything that used to live around
   it: the settings keys, defaults and ranges (app.js), the motion clock and camera sway
   (app.js stepBh / look / processAudio / Spring), the sliders (panel.js blackholeControls),
   the canvas and the Wallpaper Engine hooks. */
(function () {
  'use strict';

  const BH = window.StillBlackHole;
  const STYLES = BH.STYLES;
  const STYLE_IDS = ['gargantua', 'pantagruel', 'grandgousier'];
  const STYLE_NAMES = { gargantua: 'Gargantua', pantagruel: 'Pantagruel', grandgousier: 'Grandgousier' };

  /* ---------- Settings: the black hole's own keys, defaults and ranges (from the source) ---------- */
  // slider key -> the look property it sets in blackhole.js (app.js BH_KEYS)
  const BH_KEYS = {
    bhIncl: 'incl', bhSize: 'size', bhBright: 'exposure', bhRoll: 'roll', bhPosX: 'posX', bhPosY: 'posY', bhDist: 'dist',
    bhRout: 'rout', bhTemp: 'temp', bhDoppler: 'doppler', bhLens: 'lens', bhOrders: 'orders', bhDetail: 'detail', bhBands: 'bands',
    bhStreaks: 'streaks', bhCloud: 'envelope', bhRing: 'ringLine', bhGlow: 'glow', bhStars: 'stars', bhNebula: 'nebula',
  };
  const bhSet = (L) => Object.fromEntries(Object.entries(BH_KEYS).map(([k, l]) => [k, L[l]]));
  // A style is the whole look; its sliders start at its own values (app.js BH_STYLES).
  const STYLE_SETS = Object.fromEntries(STYLE_IDS.map((id) => [id, bhSet(STYLES[id])]));
  const MOTION = ['bhSpeed', 'bhPulse', 'bhDrift', 'bhOrbit', 'bhTilt'];

  const DEFAULTS = Object.freeze(Object.assign({
    bhStyle: 'gargantua', ...STYLE_SETS.gargantua,
    bhSpeed: 1, bhPulse: 0.3, bhDrift: 0.58, bhOrbit: 1, bhTilt: 0,
    bhSound: true, hymnChimes: 0.5, soundVol: 0.8,
    parallax: false, audioGlow: 0.75, quality: 'high', audioSource: 'off',
  }));
  const RANGES = {
    bhIncl: [0, 90], bhSize: [0.4, 2], bhBright: [-2, 2], bhRoll: [-45, 45], bhPosX: [-0.5, 0.5], bhPosY: [-0.4, 0.4], bhDist: [12, 120],
    bhRout: [8, 80], bhTemp: [1500, 20000], bhDoppler: [0, 1], bhLens: [0, 1], bhOrders: [1, 3], bhDetail: [0, 1], bhBands: [0.1, 3],
    bhStreaks: [0, 1], bhCloud: [0, 1.5], bhRing: [0, 2], bhGlow: [0, 2], bhStars: [0, 0.3], bhNebula: [0, 0.3],
    bhSpeed: [0, 4], bhPulse: [0, 1], bhDrift: [0, 1], bhOrbit: [-12, 12], bhTilt: [0, 85], audioGlow: [0, 1], hymnChimes: [0, 1], soundVol: [0, 1],
  };
  const CHOICES = { bhStyle: STYLE_IDS, bhOrders: [1, 2, 3], quality: ['low', 'balanced', 'high'], audioSource: ['off', 'mic', 'system'] };
  const STORE_KEY = 'bhwall.settings.v1';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function sanitize(key, v) {
    const d = DEFAULTS[key];
    if (typeof d === 'boolean') return typeof v === 'boolean' ? v : d;
    if (typeof d === 'number') { const n = Number(v); return Number.isFinite(n) ? clamp(n, RANGES[key][0], RANGES[key][1]) : d; }
    if (CHOICES[key]) return CHOICES[key].includes(v) ? v : d;
    return d;
  }
  const settings = Object.assign({}, DEFAULTS);
  // Compare the host snapshot at the last panel edit with the next startup.
  // Unchanged host properties must not overwrite more recent in-wallpaper edits.
  const hostValues = Object.create(null);
  let savedHost = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    savedHost = saved.__host || {};
    for (const k of Object.keys(DEFAULTS)) if (k in saved) settings[k] = sanitize(k, saved[k]);
  } catch (err) { /* first run, or storage blocked: the wallpaper still runs */ }
  let saveTimer = 0;
  function flushSave() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...settings, __host: hostValues })); } catch (err) { /* read-only storage */ }
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 200);
  }
  window.addEventListener('change', flushSave);
  window.addEventListener('click', flushSave);

  /* ---------- Motion state (app.js stepBh / look / Spring) ---------- */
  const bh = { time: 0, orbit: 0, intro: 1 };   // camera clock, orbit angle, arrival 0..1
  let lookTime = Math.random() * 300;           // the disk's own clock (fieldTime * 0.5 in the source)

  class Spring {
    constructor(x, damping, response) {
      this.x = x; this.v = 0; this.target = x;
      const w = 2 * Math.PI / response;
      this.k = w * w;
      this.c = 2 * damping * w;
    }
    step(dt) {
      const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
      for (let i = 0; i < n; i++) {
        this.v += (-this.k * (this.x - this.target) - this.c * this.v) * h;
        this.x += this.v * h;
      }
      return this.x;
    }
  }
  const par = { x: new Spring(0, 1, 1.6), y: new Spring(0, 1, 1.6) };
  window.addEventListener('mousemove', (e) => {
    if (!settings.parallax) return;
    par.x.target = e.clientX / window.innerWidth - 0.5;
    par.y.target = e.clientY / window.innerHeight - 0.5;
  });

  /* ---------- Audio: bass level and beats (app.js processAudio) ---------- */
  // energy: the bass, eased; avg: its slow average; kick: how far a beat jumps above it.
  const audio = { raw: null, seen: 0, energy: 0, avg: 0, kick: 0 };

  function processAudio(dt, now) {
    let e = 0;
    if (audio.raw && now - audio.seen < 1000) {
      const a = audio.raw, half = a.length >> 1;
      let low = 0;
      for (let j = 0; j < 10; j++) low += a[j] + a[j + half];
      e = Math.min(1, (low / 20) * 1.4);
    }
    // Quick to rise, so the light pulses with the bass; slower to fall back.
    const rate = e > audio.energy ? 14 : 3.5;
    audio.energy += (e - audio.energy) * (1 - Math.exp(-dt * rate));
    // A beat: the bass jumping above where it's been lately.
    audio.avg += (e - audio.avg) * (1 - Math.exp(-dt * 1.6));
    const hit = Math.max(0, e - audio.avg - 0.04) * 3;
    audio.kick += (hit - audio.kick) * (1 - Math.exp(-dt * (hit > audio.kick ? 30 : 6)));
  }

  // Wallpaper Engine feeds 64 bins per channel, low to high, 0..1 (sound of what's playing).
  if (typeof window.wallpaperRegisterAudioListener === 'function') {
    window.wallpaperRegisterAudioListener((arr) => { audio.raw = arr; audio.seen = performance.now(); });
  }
  // Outside Wallpaper Engine the same shape is read off a microphone or shared audio.
  let audioStream = null, actx = null, analyser = null, bins = null, audioNote = '';
  function stopAudio() {
    if (audioStream) audioStream.getTracks().forEach((t) => { try { t.stop(); } catch (err) { /* already gone */ } });
    if (actx) { try { actx.close(); } catch (err) { /* already closed */ } }
    audioStream = null; actx = null; analyser = null; bins = null;
    audio.raw = null;
  }
  async function startAudio(kind) {
    stopAudio();
    audioNote = '';
    if (kind === 'off') return;
    try {
      if (!navigator.mediaDevices) throw new Error('浏览器不支持音频捕获');
      const stream = kind === 'mic'
        ? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (kind === 'system') stream.getVideoTracks().forEach((t) => t.stop());
      if (!stream.getAudioTracks().length) throw new Error('没有捕获到音频（共享时请勾选“分享音频”）');
      audioStream = stream;
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (settings.audioSource !== 'off') { settings.audioSource = 'off'; save(); sync(); }
      });
      const AC = window.AudioContext || window.webkitAudioContext;
      actx = new AC();
      if (actx.state === 'suspended') actx.resume();
      const src = actx.createMediaStreamSource(stream);
      analyser = actx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      bins = new Uint8Array(analyser.frequencyBinCount);
    } catch (err) {
      stopAudio();
      audioNote = '无法取得音频：' + (err && err.message ? err.message : err);
      if (settings.audioSource !== 'off') { settings.audioSource = 'off'; save(); sync(); }
      sync();
    }
  }
  // Lays the analyser's spectrum out as Wallpaper Engine's 64 bins per channel.
  function pollAnalyser(now) {
    if (!analyser) return;
    analyser.getByteFrequencyData(bins);
    const raw = audio.raw && audio.raw.length === 128 ? audio.raw : new Float32Array(128);
    const n = bins.length;
    for (let i = 0; i < 64; i++) {
      const v = bins[Math.min(n - 1, Math.round((i + 0.5) * n / 64))] / 255;
      raw[i] = raw[i + 64] = v;
    }
    audio.raw = raw;
    audio.seen = now;
  }

  /* ---------- Cosmic hymn: the soundscape engine's choir (soundscape.js, taken unchanged from
     the source wallpaper). The black hole brings its own sound: while it is the background the
     hymn plays, and the source's bhSound setting turns that off. engine → fade → volume →
     speakers, with the short made-up room the source gives its soundscapes; the engine runs on
     the audio thread when worklets are there, on the page when they aren't. ---------- */
  const SCAPE = window.StillScape ? window.StillScape.engine : null;
  const HYMN_LEVEL = 0.75;                     // the soundscape pill's default level for every sound
  // Wallpaper Engine registers its audio listener before this script runs; a plain browser has none.
  const inWE = typeof window.wallpaperRegisterAudioListener === 'function'
    || typeof window.wallpaperRegisterMediaStatusListener === 'function';
  const WORKLET = () => `const make = ${SCAPE.toString()};
class StillScape extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.e = make(sampleRate);
    this.e.set((options && options.processorOptions && options.processorOptions.levels) || {});
    this.port.onmessage = (m) => this.e.set(m.data);
  }
  process(inputs, outputs) {
    const o = outputs[0];
    this.e.render(o[0], o[1] || o[0], o[0].length);
    return true;
  }
}
registerProcessor('still-scape', StillScape);`;

  let hymnCtx = null, hymnG = null, hymnBuilding = null, hymnPlaying = false, hymnTimer = 0;
  // Level is squared: the slider's middle sounds like the middle (the source's volGain).
  const hymnVol = () => settings.soundVol * settings.soundVol;
  const hymnTune = () => ({ hymn: { chimes: settings.hymnChimes } });
  const hymnLevels = () => ({ hymn: hymnPlaying ? HYMN_LEVEL : 0 });

  function hymnAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    hymnCtx = hymnCtx || new AC();
    if (hymnCtx.state === 'suspended') hymnCtx.resume();
    return hymnCtx;
  }
  // Sound needs a gesture in a plain browser (and a suspended context woken again if the screen
  // slept): every press or key wakes it. Wallpaper Engine lets a wallpaper play at once.
  function hymnUnlock() {
    try { hymnAudio(); } catch (err) { /* no audio here */ }
    hymnSync();
  }

  // A short, soft tail that darkens as it fades: space around the sounds rather than an echo.
  function hymnSpace(ctx) {
    const sr = ctx.sampleRate, len = Math.floor(sr * 1.6), buf = ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        lp += (Math.random() * 2 - 1 - lp) * Math.min(1, 0.9 * Math.exp(-t * 2.2) + 0.05);
        d[i] = t < 0.012 ? 0 : lp * Math.exp(-t / 0.32);
      }
    }
    return buf;
  }
  function ramp(p, v, tau) {
    const t = hymnCtx.currentTime;
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
    else p.cancelScheduledValues(t);
    p.setTargetAtTime(v, t, tau);
  }
  function buildHymn() {
    if (hymnG) return Promise.resolve(hymnG);
    if (hymnBuilding) return hymnBuilding;
    hymnBuilding = (async () => {
      if (!SCAPE) return null;
      const ctx = hymnAudio();
      if (!ctx) return null;
      let node, send;
      try {
        if (!ctx.audioWorklet || typeof AudioWorkletNode !== 'function') throw new Error('no worklets');
        const url = URL.createObjectURL(new Blob([WORKLET()], { type: 'text/javascript' }));
        await ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        node = new AudioWorkletNode(ctx, 'still-scape', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
          processorOptions: { levels: hymnLevels(), tune: hymnTune() },
        });
        send = (m) => node.port.postMessage(m);
      } catch (err) {
        // No worklets here: the same engine, on the page.
        const e = SCAPE(ctx.sampleRate);
        e.set(Object.assign(hymnLevels(), { tune: hymnTune() }));
        node = ctx.createScriptProcessor(4096, 0, 2);
        node.onaudioprocess = (ev) => { const b = ev.outputBuffer; e.render(b.getChannelData(0), b.getChannelData(1), b.length); };
        send = (m) => e.set(m);
      }
      const fade = ctx.createGain(), vol = ctx.createGain(), verb = ctx.createConvolver(), wet = ctx.createGain();
      fade.gain.value = 0;
      vol.gain.value = hymnVol();
      wet.gain.value = 0.16;
      verb.buffer = hymnSpace(ctx);
      node.connect(fade);
      fade.connect(vol);
      vol.connect(ctx.destination);
      vol.connect(verb);
      verb.connect(wet);
      wet.connect(ctx.destination);
      hymnG = { ctx, node, send, fade, vol };
      return hymnG;
    })().catch((err) => { hymnBuilding = null; console.warn('[bhwall] hymn unavailable:', err); return null; });
    return hymnBuilding;
  }
  // The black hole brings its own sound (the source's hymnFollow, for a wallpaper that is always
  // the black hole): on with the bhSound setting, off with it, the fade out finishing in its time.
  function hymnSync() {
    if (!SCAPE) return;
    if (settings.bhSound) {
      if (hymnPlaying) return;
      hymnPlaying = true;
      clearTimeout(hymnTimer);
      buildHymn().then((g) => {
        if (!g || !hymnPlaying) return;
        g.send(Object.assign(hymnLevels(), { tune: hymnTune() }));
        ramp(g.fade.gain, 1, 0.6);
      });
    } else {
      if (!hymnPlaying) return;
      hymnPlaying = false;
      if (!hymnG) return;
      ramp(hymnG.fade.gain, 0, 0.45);
      // Once the fade is through, the engine rests (it costs nothing while silent).
      clearTimeout(hymnTimer);
      hymnTimer = setTimeout(() => { if (!hymnPlaying && hymnG) hymnG.send(hymnLevels()); }, 2600);
    }
  }
  function hymnSettings(key) {
    if (key === 'bhSound') { hymnSync(); return; }
    if (!hymnG) return;
    if (key === 'hymnChimes') hymnG.send({ tune: hymnTune() });
    if (key === 'soundVol') ramp(hymnG.vol.gain, hymnVol(), 0.06);
  }
  /* ---------- Canvas and the renderer (field.js buildBlackHole / renderBlackHole / resize) ---------- */
  const canvas = document.getElementById('bh');
  let gl = null, renderer = null, tri = null;
  try {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  } catch (err) { gl = null; }
  if (gl) {
    try { renderer = BH.create(gl); } catch (err) { console.warn('[bhwall] black hole unavailable:', err); renderer = null; }
  }
  if (gl) {
    // One oversized triangle covers the screen.
    tri = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, tri);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.disable(gl.DEPTH_TEST);
  }
  function drawTri() {
    gl.bindBuffer(gl.ARRAY_BUFFER, tri);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function resize() {
    const cap = settings.quality === 'low' ? 1 : settings.quality === 'balanced' ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    const w = Math.max(2, Math.round(window.innerWidth * dpr));
    const h = Math.max(2, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (gl) gl.viewport(0, 0, w, h);
  }
  resize();
  window.addEventListener('resize', resize);

  /* ---------- Panel ---------- */
  const ui = document.getElementById('ui');
  const gear = document.getElementById('gear');
  const panel = document.getElementById('panel');
  const LABEL = {
    bhIncl: '观察角度', bhSize: '大小', bhBright: '亮度', bhSpeed: '吸积盘速度', bhPulse: '随音乐脉动', bhOrbit: '镜头环绕',
    bhPosX: '水平位置', bhPosY: '垂直位置', bhDist: '镜头距离', bhRoll: '倾斜', bhTilt: '环绕倾斜', bhDrift: '镜头漂移',
    bhRout: '吸积盘外缘', bhTemp: '温度', bhDetail: '气体细节', bhBands: '环带', bhStreaks: '条纹', bhCloud: '气体云',
    bhLens: '引力透镜', bhOrders: '成像次数', bhDoppler: '多普勒', bhRing: '光子环', bhGlow: '辉光', bhStars: '星点', bhNebula: '星云',
    bhSound: '宇宙圣歌', hymnChimes: '风铃', soundVol: '音量',
    audioGlow: '音乐辉光', audioSource: '音频来源', quality: '画质',
  };
  function mk(tag, cls, props, kids) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (props) for (const k in props) n[k] = props[k];
    if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach((k) => n.append(k));
    return n;
  }
  const pct = (v) => `${Math.round(v * 100)}%`;
  const speedFmt = (v) => `${(Math.round(v * 10) / 10).toFixed(1)}×`;
  const degFmt = (v) => `${Math.round(v)}°`;
  const syncers = [];
  function sync() { syncers.forEach((fn) => fn()); }

  function sliderRow(key, min, max, fmt, step, enabled) {
    const out = mk('span', 'val');
    const input = mk('input', 'range', { type: 'range', min, max, step: step || 0.01 });
    input.addEventListener('input', () => set(key, Number(input.value)));
    const row = mk('div', 'row', null, [
      mk('div', 'row-top', null, [mk('span', 'name', { textContent: LABEL[key] }), out]), input,
    ]);
    syncers.push(() => {
      input.value = String(settings[key]);
      out.textContent = fmt(settings[key]);
      row.classList.toggle('is-changed', settings[key] !== DEFAULTS[key]);
      if (enabled) {
        const on = enabled();
        input.disabled = !on;
        row.classList.toggle('is-off', !on);
      }
    });
    return row;
  }
  function toggleRow(key, label) {
    const input = mk('input', 'bit', { type: 'checkbox' });
    input.addEventListener('change', () => set(key, input.checked));
    const row = mk('label', 'row row-toggle', null, [mk('span', 'name', { textContent: label }), input, mk('span', 'sw')]);
    syncers.push(() => { input.checked = !!settings[key]; });
    return row;
  }
  function selectRow(key, label, options) {
    const sel = mk('select', 'sel');
    options.forEach(([v, text]) => sel.append(mk('option', null, { value: String(v), textContent: text })));
    sel.addEventListener('change', () => {
      const m = options.find(([v]) => String(v) === sel.value);
      set(key, m ? m[0] : DEFAULTS[key]);
    });
    const row = mk('label', 'row row-select', null, [mk('span', 'name', { textContent: label }), sel]);
    syncers.push(() => { sel.value = String(settings[key]); });
    return row;
  }

  // Style cards: the three looks as pictures of themselves.
  const stylesBox = mk('div', 'bh-styles');
  for (const id of STYLE_IDS) {
    const pic = mk('span', 'bh-pic');
    pic.style.backgroundImage = `url("thumbs/bh-${id}.jpg")`;
    const b = mk('button', 'bh-style', { type: 'button', title: STYLE_NAMES[id] }, [pic, mk('span', 'bh-name', { textContent: STYLE_NAMES[id] })]);
    b.addEventListener('click', () => {
      settings.bhStyle = id;
      for (const [k, v] of Object.entries(STYLE_SETS[id])) settings[k] = v;
      bh.intro = 0; bh.orbit = 0;   // changing the style plays the camera's arrival, as in the source
      save(); sync();
    });
    syncers.push(() => b.classList.toggle('is-on', settings.bhStyle === id));
    stylesBox.append(b);
  }
  // Everything back to the style in use, motion to its defaults.
  const again = mk('button', 'btn', { type: 'button', textContent: '按风格还原' });
  again.addEventListener('click', () => {
    for (const [k, v] of Object.entries(STYLE_SETS[settings.bhStyle])) settings[k] = v;
    MOTION.forEach((k) => { settings[k] = DEFAULTS[k]; });
    save(); sync();
  });
  syncers.push(() => {
    const st = STYLE_SETS[settings.bhStyle];
    again.disabled = Object.keys(st).every((k) => settings[k] === st[k]) && MOTION.every((k) => settings[k] === DEFAULTS[k]);
  });
  const replay = mk('button', 'btn', { type: 'button', textContent: '重播镜头入场' });
  replay.addEventListener('click', () => { bh.intro = 0; bh.orbit = 0; });
  const reset = mk('button', 'btn', { type: 'button', textContent: '重置全部设置' });
  reset.addEventListener('click', () => {
    stopAudio();
    audioNote = '';
    Object.assign(settings, DEFAULTS);
    bh.intro = 1; bh.orbit = 0;
    // The hymn follows its switch and its two sliders back to their defaults.
    hymnSync();
    hymnSettings('hymnChimes');
    hymnSettings('soundVol');
    save(); sync();
  });

  const audioMsg = mk('p', 'note msg');
  syncers.push(() => { audioMsg.textContent = audioNote; audioMsg.hidden = !audioNote; });

  const adv = mk('details', 'adv', null, [mk('summary', null, { textContent: '高级' })]);
  adv.append(
    mk('div', 's-sub', { textContent: '镜头' }),
    sliderRow('bhDist', 12, 120, (v) => `${Math.round(v)} M`, 0.5),
    sliderRow('bhRoll', -45, 45, degFmt, 0.5),
    sliderRow('bhTilt', 0, 85, degFmt, 0.5),
    sliderRow('bhDrift', 0, 1, pct, 0.01),
    mk('div', 's-sub', { textContent: '吸积盘' }),
    sliderRow('bhRout', 8, 80, (v) => `${Math.round(v)} M`, 0.5),
    sliderRow('bhTemp', 1500, 20000, (v) => `${Math.round(v / 100) * 100} K`, 100,
      () => STYLES[settings.bhStyle].colorMode !== 'ramp'),
    sliderRow('bhDetail', 0, 1, pct, 0.01),
    sliderRow('bhBands', 0.1, 3, speedFmt, 0.01),
    sliderRow('bhStreaks', 0, 1, pct, 0.01),
    sliderRow('bhCloud', 0, 1.5, pct, 0.01),
    mk('div', 's-sub', { textContent: '光' }),
    sliderRow('bhLens', 0, 1, pct, 0.01),
    selectRow('bhOrders', '成像次数', [[1, '1'], [2, '2'], [3, '3']]),
    sliderRow('bhDoppler', 0, 1, pct, 0.01),
    sliderRow('bhRing', 0, 2, pct, 0.01),
    sliderRow('bhGlow', 0, 2, pct, 0.01),
    sliderRow('bhStars', 0, 0.3, (v) => pct(v / 0.3), 0.005),
    sliderRow('bhNebula', 0, 0.3, (v) => pct(v / 0.3), 0.005),
    mk('div', 's-sub', { textContent: '画面' }),
    selectRow('quality', '画质', [['low', '低（1× 像素）'], ['balanced', '均衡（最高 1.5×）'], ['high', '高（最高 2×）']]),
    mk('div', 'btns', null, [again, replay]),
  );

  const closeBtn = mk('button', 'p-close', { type: 'button', textContent: '×', title: '关闭' });
  closeBtn.addEventListener('click', () => togglePanel(false));

  panel.append(
    mk('div', 'p-head', null, [mk('span', 'p-title', { textContent: '黑洞' }), mk('span', 'p-sub', { textContent: 'Black hole' }), closeBtn]),
    mk('div', 'p-body', null, [
      mk('div', 's-title', { textContent: '风格' }),
      stylesBox,
      sliderRow('bhIncl', 0, 90, degFmt, 0.5),
      sliderRow('bhSize', 0.4, 2, pct, 0.01),
      sliderRow('bhBright', -2, 2, (v) => pct(Math.pow(2, v)), 0.05),
      sliderRow('bhSpeed', 0, 4, speedFmt, 0.05),
      sliderRow('bhPulse', 0, 1, pct, 0.01),
      sliderRow('bhOrbit', -12, 12, (v) => `${v.toFixed(1)}°/s`, 0.1),
      sliderRow('bhPosX', -0.5, 0.5, pct, 0.01),
      sliderRow('bhPosY', -0.4, 0.4, pct, 0.01),
      toggleRow('parallax', '鼠标视差'),
      mk('div', 's-title', { textContent: '声音' }),
      toggleRow('bhSound', '宇宙圣歌'),
      sliderRow('hymnChimes', 0, 1, pct, 0.01),
      sliderRow('soundVol', 0, 1, pct, 0.01),
      mk('div', 's-sub', { textContent: '随系统音乐脉动' }),
      selectRow('audioSource', '音频来源', [['off', '关闭'], ['mic', '麦克风（听周围的声音）'], ['system', '扬声器']]),
      audioMsg,
      sliderRow('audioGlow', 0, 1, pct, 0.01),
      mk('p', 'note', { textContent: '“随音乐脉动”和“音乐辉光”需要音频来源：在系统里自动使用正在播放的声音；在设置里选麦克风或扬声器。' }),
      adv,
      mk('p', 'note', { textContent: '观察角度是从盘面上方俯视的程度：0° 正上方俯视，90° 沿盘边缘看。距离以 M 为单位，即黑洞自身的尺度（阴影宽约 5 M）。温度像炽热的光一样为气体着色（Grandgousier 风格有自己的配色）。引力透镜为 0% 时光不再被引力弯曲。成像次数是光可绕黑洞再次映出吸积盘的次数，设为 1 时下方看到的吸积盘会消失。多普勒让朝你而来的一侧更亮。' }),
      mk('div', 'btns', null, [reset]),
    ]),
  );

  /* ---------- Panel show / hide ---------- */
  let uiTimer = 0;
  function showUi() {
    document.body.classList.add('ui-on');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      if (!panel.classList.contains('open')) document.body.classList.remove('ui-on');
    }, 2600);
  }
  function togglePanel(open) {
    const on = open === undefined ? !panel.classList.contains('open') : open;
    panel.classList.toggle('open', on);
    if (on) {
      document.body.classList.add('ui-on');
      clearTimeout(uiTimer);
      // Opened fresh at the top, whatever was scrolled before.
      const b = panel.querySelector('.p-body');
      if (b) b.scrollTop = 0;
    } else showUi();
  }
  window.addEventListener('pointermove', showUi, { passive: true });
  window.addEventListener('pointerdown', showUi, { passive: true });
  gear.addEventListener('click', () => togglePanel());
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') togglePanel(false); });

  /* ---------- Settings write path ---------- */
  function set(key, v) {
    const nv = sanitize(key, v);
    if (settings[key] === nv) return;
    settings[key] = nv;
    save();
    if (key === 'quality') resize();
    if (key === 'audioSource') startAudio(nv);
    hymnSettings(key);
    sync();
  }
  if (settings.audioSource !== 'off') {
    // Browsers only allow capture after a gesture; ask for it on the first click.
    const once = () => { window.removeEventListener('pointerdown', once, true); startAudio(settings.audioSource); };
    window.addEventListener('pointerdown', once, true);
  }

  /* ---------- Wallpaper Engine hooks ---------- */
  // The properties project.json exposes. WE sends them all at start-up, so a value still at
  // its own default is taken as untouched and the settings saved from the panel are kept.
  // Sliders come as 0..1 and `frac` maps that onto the setting's own range (RANGES), so the
  // value means the same whichever end Wallpaper Engine scales its sliders from.
  const WE_MAP = {
    bhstyle: { key: 'bhStyle', combo: STYLE_IDS },
    viewingangle: { key: 'bhIncl', frac: true },
    bhsize: { key: 'bhSize', frac: true },
    bhbrightness: { key: 'bhBright', frac: true },
    bhdiskspeed: { key: 'bhSpeed', frac: true },
    bhorbitspeed: { key: 'bhOrbit', frac: true },
    bhpulse: { key: 'bhPulse', frac: true },
    bhparallax: { key: 'parallax' },
    bhmusicglow: { key: 'audioGlow', frac: true },
    cosmichymn: { key: 'bhSound' },
    hymnchimes: { key: 'hymnChimes', frac: true },
    soundvolume: { key: 'soundVol', frac: true },
    bhquality: { key: 'quality', combo: ['low', 'balanced', 'high'] },
  };
  const weSeen = {};
  function applyWe(props) {
    let changed = false;
    let persist = false;
    for (const name of Object.keys(WE_MAP)) {
      const p = props[name];
      if (!p) continue;
      const m = WE_MAP[name];
      let v = p.value;
      if (m.combo) {
        // A combo comes as its option's value, or as its index in older engines.
        const s = String(v);
        v = m.combo.includes(s) ? s : (Number.isInteger(Number(s)) && m.combo[Number(s)] !== undefined ? m.combo[Number(s)] : DEFAULTS[m.key]);
      } else if (m.frac) {
        const lo = RANGES[m.key][0], hi = RANGES[m.key][1];
        v = Math.round((lo + clamp(Number(v), 0, 1) * (hi - lo)) * 1e4) / 1e4;
      } else if (typeof DEFAULTS[m.key] === 'number') v = Number(v);
      else if (typeof DEFAULTS[m.key] === 'boolean') v = v === true || v === 'true' || v === 1 || v === '1';
      const first = !weSeen[m.key];
      weSeen[m.key] = true;
      const same = typeof DEFAULTS[m.key] === 'number' ? Math.abs(v - DEFAULTS[m.key]) < 1e-3 : v === DEFAULTS[m.key];
      hostValues[m.key] = v;
      if (first && (Object.hasOwn(savedHost, m.key) ? savedHost[m.key] === v : same)) continue;
      // Loading a second display must not schedule a write of its startup defaults.
      if (!first || Object.hasOwn(savedHost, m.key)) persist = true;
      settings[m.key] = sanitize(m.key, v);
      changed = true;
      hymnSettings(m.key);
    }
    if (changed) { if (persist) save(); sync(); resize(); }
  }
  window.addEventListener('storage', (event) => {
    if (event.key !== STORE_KEY || !event.newValue || saveTimer) return;
    let incoming;
    try { incoming = JSON.parse(event.newValue); } catch { return; }
    if (!incoming || typeof incoming !== 'object') return;
    for (const k of Object.keys(DEFAULTS)) {
      if (!(k in incoming)) continue;
      const value = sanitize(k, incoming[k]);
      if (value === settings[k]) continue;
      settings[k] = value;
      hymnSettings(k);
    }
    sync();
    resize();
  });
  window.wallpaperPropertyListener = {
    applyUserProperties(props) { applyWe(props || {}); },
    applyGeneralProperties() { /* fps arrives here; the loop follows rAF */ },
    setPaused(p) { if (p) pause(); else resume(); },
  };

  /* ---------- Loop ---------- */
  let raf = 0, paused = false, last = 0, frames = 0;

  function render() {
    const p = Object.assign({}, STYLES[settings.bhStyle]);
    for (const k in BH_KEYS) p[BH_KEYS[k]] = settings[k];
    // The camera sways slowly (Camera drift), leans toward the mouse (Mouse parallax), and
    // circles the hole (Camera orbit), rising over the disk and dipping under it (Orbit tilt).
    const t = bh.time, o = bh.orbit, mx = par.x.x, my = -par.y.x;
    const v = {
      tau: lookTime * 6, time: t, intro: bh.intro,
      bass: audio.energy, kick: audio.kick, glow: settings.audioGlow, pulse: settings.bhPulse,
      dInc: settings.bhDrift * 2.5 * Math.sin(t * 0.043) - my * 3 - settings.bhTilt * Math.sin(o * Math.PI / 180),
      dAz: settings.bhDrift * 9 * Math.sin(t * 0.027 + 1.3) + mx * 6 + o,
    };
    renderer.draw(canvas.width, canvas.height, p, v, drawTri);
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    // The first WebView can load before its iframe has a viewport. WebView2
    // may not deliver a resize event when that initial layout completes.
    if ((canvas.width <= 2 || canvas.height <= 2) && innerWidth > 2 && innerHeight > 2) resize();
    frames++;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    pollAnalyser(now);
    processAudio(dt, now);
    // Choosing a style plays the camera's arrival (blackhole.js), settling over nine seconds.
    if (bh.intro < 1) bh.intro = Math.min(1, bh.intro + dt / 9);
    bh.time += dt;
    bh.orbit += dt * settings.bhOrbit;
    lookTime += dt * settings.bhSpeed;
    // Held still while the mouse parallax is off.
    if (!settings.parallax) { par.x.target = 0; par.y.target = 0; }
    par.x.step(dt);
    par.y.step(dt);
    if (renderer) {
      try { render(); } catch (err) { console.warn('[bhwall] draw failed:', err); renderer = null; }
    }
  }
  function pause() {
    paused = true;
    cancelAnimationFrame(raf);
    raf = 0;
    if (hymnCtx && hymnCtx.state === 'running') hymnCtx.suspend();
  }
  function resume() {
    if (!paused) return;
    paused = false;
    last = 0;
    if (hymnCtx && hymnPlaying) hymnAudio();
    raf = requestAnimationFrame(frame);
  }
  // The word to resume can be missed (a fullscreen app, the screen sleeping): restart when
  // the loop is not paused and has not run for a second or so.
  setInterval(() => {
    if (!paused && !raf) { last = 0; raf = requestAnimationFrame(frame); }
  }, 1000);
  ['pointerdown', 'pointermove', 'wheel'].forEach((type) => {
    window.addEventListener(type, () => { if (paused && inWE) resume(); }, { capture: true, passive: true });
  });

  if (!renderer) {
    // Before this can run, the desktop shows the plain dark page (style.css .no-bh).
    document.body.classList.add('no-bh');
    document.getElementById('fallback').hidden = false;
  }
  sync();
  // Wallpaper Engine lets a wallpaper make sound at once; a plain browser after the first press.
  if (inWE) hymnSync();
  window.addEventListener('pointerdown', hymnUnlock, { capture: true, passive: true });
  window.addEventListener('keydown', hymnUnlock, { capture: true, passive: true });
  raf = requestAnimationFrame(frame);

  // A read-only handle: what the wallpaper is doing, for a console or a test.
  window.blackHoleWallpaper = {
    settings,
    stats: () => ({
      frames, renderer: !!renderer, paused, canvas: [canvas.width, canvas.height],
      hymn: { on: hymnPlaying, graph: !!hymnG, ctx: hymnCtx ? hymnCtx.state : 'none' },
    }),
    // The hymn's output gain, to tap with an AnalyserNode while testing.
    hymnTap: () => (hymnG ? hymnG.vol : null),
  };
})();
