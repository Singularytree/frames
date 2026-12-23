/* Frames: camera sounds, synthesised
   Copyright 2026 Singularitree. Licensed under the Apache License 2.0, see LICENSE and NOTICE.
   https://github.com/Singularytree/frames */
'use strict';
/* Sound, made from scratch the way a camera makes it: latches, blades, gears, a mirror. Nothing here plays a note. No samples. */
const SFX = (() => {
  const LV = 2.4;
  let C = null,
    bus,
    send,
    noise,
    vol = 0.7,
    sv = null,
    last = {},
    lx = null;
  try {
    const v = localStorage.getItem('frames.vol');
    if (v != null) vol = +v;
  } catch (e) {}
  function init(ctx) {
    C = ctx || new AudioContext({ latencyHint: 'interactive' });
    const cp = C.createDynamicsCompressor();
    cp.threshold.value = -14;
    cp.ratio.value = 2.5;
    cp.attack.value = 0.004;
    cp.release.value = 0.16;
    bus = C.createGain();
    bus.gain.value = vol * vol * LV;
    /* warmth: a touch of saturation, weight below, the harsh top taken off */
    const sh = C.createWaveShaper(),
      cu = new Float32Array(1025);
    for (let i = 0; i < 1025; i++) {
      const x = i / 512 - 1;
      cu[i] = Math.tanh(1.35 * x) / 1.35;
    }
    sh.curve = cu;
    const hs = C.createBiquadFilter(),
      ls = C.createBiquadFilter();
    hs.type = 'highshelf';
    hs.frequency.value = 5200;
    hs.gain.value = -2;
    ls.type = 'lowshelf';
    ls.frequency.value = 150;
    ls.gain.value = 1;
    bus.connect(sh);
    sh.connect(hs);
    hs.connect(ls);
    ls.connect(cp);
    cp.connect(C.destination);
    const n = C.sampleRate;
    noise = C.createBuffer(1, n, n);
    const d = noise.getChannelData(0);
    let s = 7;
    const R = () => {
      s = (s * 1664525 + 1013904223) | 0;
      return s / 2147483648;
    };
    for (let i = 0; i < n; i++) d[i] = R();
    /* a quiet, carpeted studio: a few early walls, then a soft dark tail that opens out to the sides */
    const L = Math.round(n * 1.5),
      ir = C.createBuffer(2, L, n);
    for (let c = 0; c < 2; c++) {
      const o = ir.getChannelData(c);
      let l1 = 0,
        l2 = 0;
      for (let i = 0; i < L; i++) {
        const t = i / n,
          k = 0.5 * Math.exp(-t * 5) + 0.035;
        l1 += (R() - l1) * k;
        l2 += (l1 - l2) * k;
        o[i] = i < n * 0.009 ? 0 : l2 * Math.exp(-t * 5.2) * Math.min(1, (t - 0.009) / 0.02) * 2.1;
      }
      [
        [0.0071, 0.5],
        [0.0113, 0.38],
        [0.0174, 0.3],
        [0.0231, 0.22],
        [0.0317, 0.16],
      ].forEach(([t, g], k) => {
        const i = Math.round(n * (t + (c ? 0.0013 : 0) * (k + 1)));
        o[i] += g * (k & 1 ? -1 : 1) * 0.55;
        o[i + 1] += g * 0.3;
      });
      let en = 0;
      for (let i = 0; i < L; i++) en += o[i] * o[i];
      en = 1 / Math.sqrt(en);
      for (let i = 0; i < L; i++) o[i] *= en;
    }
    const cv = C.createConvolver();
    cv.normalize = false;
    cv.buffer = ir;
    send = C.createGain();
    send.gain.value = 0.42;
    send.connect(cv);
    cv.connect(bus);
    return C;
  }
  const on = () => {
    if (vol <= 0) return false;
    if (!C) {
      try {
        init();
      } catch (e) {
        return false;
      }
    }
    if (C.state === 'suspended') C.resume?.();
    return true;
  };
  const rnd = (a, b) => a + Math.random() * (b - a);
  function out(g, wet = 0.25, pan = 0) {
    const p = C.createStereoPanner();
    p.pan.value = pan;
    g.connect(p);
    p.connect(bus);
    const w = C.createGain();
    w.gain.value = wet;
    p.connect(w);
    w.connect(send);
  }
  /* metal on metal: one grain of noise heard through a few broad, uneven resonances. Too damped to carry a pitch */
  function hit(t, f, d, g, o = {}) {
    const m = C.createGain(),
      n = C.createBufferSource(),
      x = rnd(0.95, 1.05),
      hp = C.createBiquadFilter(),
      q = o.q || 3.2;
    n.buffer = noise;
    n.loop = true;
    hp.type = 'highpass';
    hp.frequency.value = o.hp || 180;
    m.gain.value = g * 4;
    n.connect(hp);
    f.forEach((w, i) => {
      const b = C.createBiquadFilter(),
        e = C.createGain();
      b.type = 'bandpass';
      b.frequency.value = w * x * rnd(0.97, 1.03);
      b.Q.value = q;
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(Math.sqrt(q) / (1 + i * 0.45), t + 0.0007);
      e.gain.setTargetAtTime(0, t + 0.0012, d[i]);
      hp.connect(b);
      b.connect(e);
      e.connect(m);
    });
    /* the instant of contact */
    const c = C.createBiquadFilter(),
      e = C.createGain();
    c.type = 'highpass';
    c.frequency.value = 3800;
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(0.32, t + 0.0003);
    e.gain.setTargetAtTime(0, t + 0.0006, 0.0011);
    n.connect(c);
    c.connect(e);
    e.connect(m);
    out(m, o.wet, o.pan);
    n.start(t, Math.random() * 0.9);
    n.stop(t + Math.max(...d) * 8 + 0.02);
  }
  /* the weight behind it: a padded thud, felt more than heard */
  function knock(t, f, g, d = 0.09, o = {}) {
    const m = C.createGain(),
      n = C.createBufferSource(),
      l = C.createBiquadFilter(),
      e = C.createGain(),
      s = C.createOscillator(),
      k = C.createGain(),
      lo = Math.min(f, 96);
    n.buffer = noise;
    n.loop = true;
    l.type = 'lowpass';
    l.frequency.setValueAtTime(Math.max(240, f * 3.2), t);
    l.frequency.exponentialRampToValueAtTime(Math.max(110, f * 1.3), t + d);
    l.Q.value = 0.5;
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(g * 3, t + 0.0014);
    e.gain.setTargetAtTime(0, t + 0.003, d * 0.28);
    n.connect(l);
    l.connect(e);
    e.connect(m);
    s.frequency.setValueAtTime(lo * 1.5, t);
    s.frequency.exponentialRampToValueAtTime(lo * 0.7, t + d * 0.6);
    k.gain.setValueAtTime(0, t);
    k.gain.linearRampToValueAtTime(g * 0.42, t + 0.002);
    k.gain.setTargetAtTime(0, t + 0.004, d * 0.2);
    s.connect(k);
    k.connect(m);
    out(m, o.wet ?? 0.2, o.pan);
    n.start(t, Math.random() * 0.9);
    n.stop(t + d * 2.6 + 0.02);
    s.start(t);
    s.stop(t + d * 2 + 0.02);
  }
  function air(t, f, q, dur, g, o = {}) {
    const s = C.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const b = C.createBiquadFilter();
    b.type = o.type || 'bandpass';
    b.frequency.setValueAtTime(f, t);
    if (o.to) b.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    b.Q.value = q;
    const e = C.createGain();
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(g, t + (o.a ?? 0.001));
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let n = b;
    if (o.am) {
      const a = C.createGain(),
        l = C.createOscillator(),
        k = C.createGain();
      a.gain.value = 0.5;
      l.type = 'sawtooth';
      l.frequency.setValueAtTime(o.am, t);
      if (o.amTo) l.frequency.linearRampToValueAtTime(o.amTo, t + dur);
      k.gain.value = 0.5;
      l.connect(k);
      k.connect(a.gain);
      b.connect(a);
      n = a;
      l.start(t);
      l.stop(t + dur);
    }
    s.connect(b);
    n.connect(e);
    out(e, o.wet, o.pan);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.02);
  }
  const lim = (k, ms) => {
    const n = performance.now();
    if (n - (last[k] || 0) < ms) return false;
    last[k] = n;
    return true;
  };
  const P = {
    /* a small button: half-press of a release */
    press(t) {
      hit(t, [1900, 3700], [0.0035, 0.002], 0.1, { pan: rnd(-0.08, 0.08), wet: 0.3 });
      knock(t, 130, 0.07, 0.03);
    },
    /* the focus group arrives and rests against its stop */
    lock(t) {
      hit(t, [1250, 2700, 4600], [0.007, 0.0045, 0.002], 0.17, { pan: -0.06, wet: 0.45 });
      knock(t, 105, 0.24, 0.045);
      hit(t + 0.042, [1700, 3300], [0.004, 0.0025], 0.08, { pan: 0.08, wet: 0.45 });
      knock(t + 0.042, 120, 0.05, 0.03);
    },
    /* one third of a stop: a detent ball drops, the blades follow */
    iris(t, x = 0.5) {
      const r = 1.15 - x * 0.3;
      hit(t, [1500 * r, 2900 * r, 4700], [0.0045, 0.003, 0.002], 0.095, { pan: rnd(-0.2, 0.2), wet: 0.35 });
      knock(t, 140, 0.08, 0.026);
      air(t + 0.004, 4600, 0.9, 0.026, 0.045, { to: 3000 });
    },
    /* bayonet: release, quarter turn, seat, latch */
    mount(t) {
      hit(t, [760, 1650, 3100], [0.01, 0.007, 0.004], 0.13, { pan: -0.25, wet: 0.4 });
      knock(t, 120, 0.13, 0.05, { pan: -0.2 });
      air(t + 0.05, 950, 0.9, 0.2, 0.11, { to: 2200, am: 46, amTo: 88, a: 0.05, pan: 0.05, wet: 0.4 });
      const s = t + 0.255;
      knock(s, 62, 0.5, 0.15, { wet: 0.35 });
      hit(s, [420, 980, 2150, 3900], [0.022, 0.016, 0.009, 0.004], 0.24, { wet: 0.6, pan: 0.12, q: 2.6 });
      air(s, 700, 0.7, 0.06, 0.12);
      hit(s + 0.085, [1700, 3400], [0.006, 0.004], 0.13, { pan: 0.25, wet: 0.5 });
      knock(s + 0.085, 110, 0.1, 0.03, { pan: 0.25 });
    },
    /* the zoom cam steps past two notches and settles */
    focal(t) {
      [0, 0.036, 0.078].forEach((d, i) => {
        hit(t + d, [1350 + i * 170, 2800 + i * 200], [0.005, 0.003], 0.07 + i * 0.012, {
          pan: -0.18 + i * 0.18,
          wet: 0.4,
        });
      });
      knock(t + 0.078, 92, 0.26, 0.07);
      hit(t + 0.078, [620, 1400], [0.012, 0.008], 0.1, { wet: 0.5 });
    },
    /* heavier: a body set down, the plate clicks home, the curtain opens */
    body(t) {
      knock(t, 50, 0.62, 0.2, { wet: 0.4 });
      hit(t, [260, 640, 1500, 3000], [0.026, 0.018, 0.01, 0.005], 0.24, { wet: 0.6, q: 2.4 });
      air(t, 420, 0.7, 0.08, 0.13);
      hit(t + 0.105, [1100, 2500], [0.008, 0.005], 0.11, { pan: 0.15, wet: 0.45 });
      knock(t + 0.105, 115, 0.09, 0.03, { pan: 0.15 });
      air(t + 0.21, 2600, 0.9, 0.035, 0.05, { pan: -0.1, wet: 0.5 });
      hit(t + 0.245, [1500, 3300], [0.005, 0.003], 0.055, { pan: -0.1, wet: 0.5 });
    },
    /* the back swings open and is pressed shut */
    open(t) {
      hit(t, [1300, 2900], [0.006, 0.004], 0.085, { pan: -0.15, wet: 0.4 });
      air(t + 0.02, 420, 0.7, 0.26, 0.07, { to: 1300, a: 0.12, wet: 0.5 });
      knock(t + 0.27, 78, 0.34, 0.1, { wet: 0.4 });
      hit(t + 0.27, [520, 1250, 2700], [0.016, 0.01, 0.005], 0.12, { wet: 0.55, pan: 0.08 });
    },
    /* film wound on by one frame: the ratchet runs, the lever comes home */
    ready(t) {
      for (let i = 0; i < 6; i++) {
        const d = i * 0.031 - i * i * 0.0011;
        hit(t + d, [1500 + i * 40, 3100], [0.0035, 0.002], 0.04 + i * 0.004, { pan: -0.2 + i * 0.06, wet: 0.4 });
      }
      air(t, 1500, 0.8, 0.17, 0.028, { to: 2300, a: 0.05, wet: 0.4 });
      knock(t + 0.2, 95, 0.17, 0.055, { wet: 0.35 });
      hit(t + 0.2, [800, 1900, 3600], [0.009, 0.006, 0.003], 0.095, { pan: 0.12, wet: 0.5 });
    },
    /* keyframe: a pin pressed in */
    key(t) {
      hit(t, [1600, 3500], [0.005, 0.003], 0.1, { wet: 0.4 });
      knock(t, 110, 0.14, 0.04);
    },
    /* and drawn out again, softer */
    unkey(t) {
      hit(t, [2300, 4200], [0.003, 0.002], 0.05, { wet: 0.35 });
      hit(t + 0.045, [1100, 2300], [0.005, 0.003], 0.05, { wet: 0.35 });
      knock(t + 0.045, 120, 0.06, 0.03);
    },
    /* film stepping through the gate */
    frame(t) {
      hit(t, [1700, 3200], [0.0028, 0.0018], 0.036, { pan: rnd(-0.15, 0.15) });
      knock(t, 120, 0.045, 0.02);
    },
    play(t) {
      hit(t, [900, 2200], [0.008, 0.005], 0.1, { wet: 0.35 });
      knock(t, 100, 0.2, 0.055);
      air(t + 0.03, 900, 0.9, 0.2, 0.03, { to: 1500, am: 48, a: 0.07, wet: 0.4 });
    },
    stop(t) {
      air(t, 1300, 0.9, 0.05, 0.03, { to: 800 });
      hit(t + 0.02, [720, 1700], [0.01, 0.006], 0.1, { wet: 0.4 });
      knock(t + 0.02, 86, 0.23, 0.07);
    },
    /* a finder slid into its shoe */
    look(t) {
      air(t, 1500, 0.8, 0.05, 0.05, { to: 2600, a: 0.015, wet: 0.4 });
      hit(t + 0.048, [1500, 3000], [0.005, 0.003], 0.085, { wet: 0.45 });
      knock(t + 0.048, 115, 0.09, 0.03);
    },
    /* mirror up, curtains, mirror down */
    shutter(t) {
      knock(t, 104, 0.4, 0.06, { wet: 0.35 });
      hit(t, [700, 1600, 3100], [0.011, 0.007, 0.004], 0.19, { pan: -0.12, wet: 0.45 });
      air(t, 1500, 0.8, 0.035, 0.14);
      air(t + 0.052, 3600, 0.9, 0.028, 0.1, { pan: -0.1 });
      air(t + 0.098, 3000, 0.9, 0.028, 0.1, { pan: 0.12 });
      knock(t + 0.15, 68, 0.5, 0.11, { wet: 0.45 });
      hit(t + 0.15, [520, 1200, 2500], [0.015, 0.01, 0.005], 0.21, { pan: 0.12, wet: 0.6 });
      air(t + 0.15, 1000, 0.8, 0.05, 0.12);
    },
  };
  /* focus motor: gears and grease, no hum. It runs only while the glass really moves, and rustles faster with it */
  function motor() {
    const g = C.createGain();
    g.gain.value = 0;
    const n = C.createBufferSource(),
      bp = C.createBiquadFilter(),
      am = C.createGain(),
      lf = C.createOscillator(),
      lg = C.createGain(),
      lo = C.createBiquadFilter(),
      gl = C.createGain();
    n.buffer = noise;
    n.loop = true;
    bp.type = 'bandpass';
    bp.frequency.value = 1700;
    bp.Q.value = 0.8;
    am.gain.value = 0.72;
    lf.type = 'triangle';
    lg.gain.value = 0.22;
    lf.connect(lg);
    lg.connect(am.gain);
    n.connect(bp);
    bp.connect(am);
    am.connect(g);
    lo.type = 'lowpass';
    lo.frequency.value = 260;
    gl.gain.value = 0.9;
    n.connect(lo);
    lo.connect(gl);
    gl.connect(g);
    out(g, 0.4, 0.05);
    n.start();
    lf.start();
    return { g, bp, lf };
  }
  function servo(x, dt) {
    if (lx == null || !C || vol <= 0 || dt <= 0) {
      lx = x;
      return;
    }
    const v = Math.abs(x - lx) / dt;
    lx = x;
    if (v < 0.004 && !sv) return;
    sv = sv || motor();
    const k = Math.min(1, Math.pow(v / 1.6, 0.55)),
      t = C.currentTime,
      q = (p, y, c) => p.setTargetAtTime(y, t, c);
    q(sv.g.gain, v < 0.004 ? 0 : 0.03 + 0.11 * k, v < 0.004 ? 0.07 : 0.04);
    q(sv.lf.frequency, 24 + 34 * k, 0.05);
    q(sv.bp.frequency, 1350 + 650 * k, 0.06);
  }
  return {
    init,
    P,
    kit: { hit, air, knock },
    servo,
    rest() {
      lx = null;
      if (sv) sv.g.gain.setTargetAtTime(0, C.currentTime, 0.04);
    },
    play(n, a, ms = 0) {
      if (!on()) return;
      if (ms && !lim(n, ms)) return;
      P[n](C.currentTime + 0.002, a);
    },
    get vol() {
      return vol;
    },
    set vol(v) {
      vol = v;
      try {
        localStorage.setItem('frames.vol', v);
      } catch (e) {}
      if (C) bus.gain.setTargetAtTime(v * v * LV, C.currentTime, 0.02);
      if (v <= 0 && sv) sv.g.gain.value = 0;
    },
    wake: on,
  };
})();
