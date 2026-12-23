/* Frames: video, focus keyframes, tracking, video export
   Copyright 2026 Singularitree. Licensed under the Apache License 2.0, see LICENSE and NOTICE.
   https://github.com/Singularytree/frames */
'use strict';
/* ---------- video: frames, depth per frame, keyframes, timeline, playback, export ---------- */
let clip = null;
const MB = () => window.Mediabunny,
  tl = $('tlc'),
  KR = 7;
const isVideo = (f) => f && (/^video\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name || ''));
async function openVideo(f) {
  panels();
  closeClip();
  const j = ++job;
  name = (f.name || 'clip').replace(/\.[^.]+$/, '');
  SFX.play('open');
  prog(0.03);
  let input, tr;
  try {
    const M = MB();
    input = new M.Input({ formats: M.ALL_FORMATS, source: new M.BlobSource(f) });
    tr = await input.getPrimaryVideoTrack();
    if (!tr) throw 0;
    if (!(await tr.canDecode()))
      return say(
        'This browser cannot decode this video (' +
          ((await tr.getCodec()) || 'unknown codec') +
          '). Convert it to H.264 MP4.',
        9000,
      );
  } catch (e) {
    console.warn(e);
    return say('This file is not a video the browser can read', 6000);
  }
  const vw = await tr.getDisplayWidth(),
    vh = await tr.getDisplayHeight(),
    dur = await input.computeDuration([tr]),
    fm = await tr.computeFrameRateMetrics({ targetPacketCount: 120 }).catch(() => null),
    au = await input.getPrimaryAudioTrack().catch(() => null);
  if (j !== job) return;
  const fps = (fm && (fm.underlyingFrameRate || fm.bestGuessFrameRate || fm.averageFrameRate)) || 24,
    est = Math.max(1, Math.round(dur * fps));
  if (est > 5400) return say('Clips up to 3 minutes work here. This one is longer.', 8000);
  const k = Math.min(1, 1920 / Math.max(vw, vh)),
    w = Math.round((vw * k) / 2) * 2,
    h = Math.round((vh * k) / 2) * 2;
  const c = (clip = {
    job: j,
    f,
    input,
    tr,
    au,
    vw,
    vh,
    w,
    h,
    dur,
    fps,
    est,
    ts: [],
    n: 0,
    done: false,
    u: [],
    fill: [],
    bins: [],
    cut: [],
    hi: 1,
    scale: 1,
    a: 0.3,
    keys: [],
    sel: -1,
    cur: -1,
    want: 0,
    playing: false,
    undo: [],
    irisKey: false,
    livePull: 0.6,
    eN: S.N,
    gen: 0,
    heat: null,
  });
  c.sink = new (MB().CanvasSink)(tr, { width: w, height: h, fit: 'fill', poolSize: 0 });
  /* playback runs on a lighter copy; the moment it stops, the full frame is back */
  const pk = Math.min(1, 960 / Math.max(w, h));
  c.pw = Math.round((w * pk) / 2) * 2;
  c.ph = Math.round((h * pk) / 2) * 2;
  c.play = pk < 1 ? new (MB().CanvasSink)(tr, { width: c.pw, height: c.ph, fit: 'fill', poolSize: 0 }) : c.sink;
  c.sc = {};
  document.body.classList.add('vid');
  S.A = S.B = null;
  S.cx = S.cy = 0.5;
  S.mode = 0;
  $('depB').ariaPressed = false;
  S.eq = 32;
  uEq();
  const first = (await c.sink.getCanvas(await tr.getFirstTimestamp())) || (await c.sink.canvases().next()).value;
  if (j !== job || !first) return;
  photo = first.canvas;
  thumb();
  const flat = { data: new Float32Array(16).fill(1), w: 4, h: 4, max: 1 };
  depthRaw = flat;
  if (scene) E.free(scene);
  scene = E.build(first.canvas, w, h, flat);
  pick = { data: flat.data, w: 4, h: 4, hi: 1, max: 1 };
  hist = null;
  S.foc = 1;
  S.a = 0.3;
  layout();
  tlLayout();
  scales();
  if (au) {
    const v = (c.media = document.createElement('video'));
    v.src = c.url = URL.createObjectURL(f);
    v.preload = 'auto';
    v.playsInline = true;
    v.onended = () => {};
  }
  say(aiInfo.ep ? 'Measuring every frame' : 'Starting the depth engine', 9e5);
  try {
    await needAI();
  } catch (e) {
    return say('Depth engine: ' + e.message, 9000);
  }
  if (j !== job) return;
  analyse(c).catch((e) => {
    if (clip === c) {
      console.error(e);
      say('Stopped: ' + (e.message || e), 9000);
    }
  });
}
function closeClip() {
  if (!clip) return;
  const c = clip;
  pause();
  clip = null;
  for (const s of Object.values(c.sc || {})) if (s !== scene) E.free(s);
  c.input?.dispose?.();
  if (c.url) URL.revokeObjectURL(c.url);
  document.body.classList.remove('vid');
  setFull(false);
  $('sub').className = '';
  S.eq = 32;
}
/* depth for each frame, in order. The timeline fills in as it goes and is usable at once. */
async function analyse(c) {
  const gpu = aiInfo.ep === 'webgpu',
    budget = 8.5e8 / c.est / 2,
    L0 = Math.sqrt((budget * Math.max(c.w, c.h)) / Math.min(c.w, c.h)),
    L = clamp(L0, 336, gpu ? 546 : 350),
    k = L / Math.max(c.w, c.h);
  c.nw = Math.max(2, Math.round((c.w * k) / 14)) * 14;
  c.nh = Math.max(2, Math.round((c.h * k) / 14)) * 14;
  await ask({ type: 'vstart', n: c.est, eq: S.eq, w: c.nw, h: c.nh });
  const sink = new (MB().CanvasSink)(c.tr, { width: c.nw, height: c.nh, fit: 'fill', poolSize: 4 });
  const cx = new OffscreenCanvas(c.nw, c.nh),
    x = cx.getContext('2d', { willReadFrequently: true });
  const live = new Set();
  let i = 0;
  const t0 = performance.now();
  for await (const f of sink.canvases()) {
    if (clip !== c) return;
    x.drawImage(f.canvas, 0, 0);
    const px = x.getImageData(0, 0, c.nw, c.nh).data,
      q = i++;
    c.ts[q] = f.timestamp;
    const p = ask({ type: 'vframe', px, w: c.nw, h: c.nh, i: q }, [px.buffer]).then((r) => {
      live.delete(p);
      if (clip === c) gotFrame(c, r);
    });
    live.add(p);
    while (live.size > 2) await Promise.race(live);
  }
  await Promise.all(live);
  if (clip !== c) return;
  c.n = c.u.length;
  c.ts.length = c.n;
  c.done = true;
  c.ms = (performance.now() - t0) / c.n;
  prog(1);
  say('Ready. Move along the timeline and click what should be sharp.', 3500);
  SFX.play('ready');
  for (const q of c.keys) await track(c, q);
  if (clip === c) {
    drawTL();
    seek(Math.max(0, c.want), true);
  }
}
function gotFrame(c, r) {
  c.u[r.i] = r.u;
  c.fill[r.i] = Object.assign(r.fill, { calm: 1 });
  c.bins[r.i] = r.bins;
  if (r.cut && r.i) c.cut.push(r.i);
  c.scale = r.scale;
  c.a = S.a = c.tape ? c.tape : r.a;
  c.hi = r.i ? c.hi * 0.98 + Math.max(c.hi, r.hi) * 0.02 : r.hi;
  if (r.hi > c.hi) c.hi = c.hi * 0.8 + r.hi * 0.2;
  c.n = Math.max(c.n, r.i + 1);
  prog(0.05 + (0.93 * c.n) / Math.max(c.est, c.n));
  if (r.i === 0) {
    firstKey(c);
    lensForClip();
    seek(0, true);
  } else if (!c.playing && c.want === r.i) seek(r.i, true);
  if (r.i % 3 === 0 || r.i < 3) drawTL();
}
function lensForClip() {
  S.lens = S.lens.fix ? LENSES[1] : S.lens;
  scene.w > 0 && matchLens();
}
/* start focused on the likeliest subject */
function firstKey(c) {
  const d = depthF(c, 0),
    W = c.nw,
    H = c.nh,
    v = [];
  for (let y = 0; y < H; y += 5)
    for (let x = 0; x < W; x += 5) {
      const X = (x / W - 0.5) / 0.22,
        Y = (y / H - 0.48) / 0.24,
        g = Math.exp(-X * X - Y * Y);
      if (g > 0.05) v.push([d.data[y * W + x], g, x / W, y / H]);
    }
  v.sort((a, b) => a[0] - b[0]);
  let t = 0,
    s = 0;
  for (const q of v) t += q[1];
  let b = v[0];
  for (const q of v) {
    s += q[1];
    if (s > t * 0.68) {
      b = q;
      break;
    }
  }
  const m = v.filter((q) => Math.abs(q[0] - b[0]) < 0.06 * b[0] + 1e-4).sort((p, q) => q[1] - p[1])[0] || b;
  const k = { id: 1, t: 0, u: m[2], v: m[3], d: m[0], follow: true, pull: 0.8, N: null, auto: true };
  c.keys = [k];
  c.sel = 0;
  track(c, k);
  keyUI();
}
function depthF(c, i) {
  const u = c.u[i];
  if (!u) return null;
  if (!c.fbuf || c.fbuf.length !== u.length) c.fbuf = new Float32Array(u.length);
  const f = c.fbuf,
    z = c.scale / 65535;
  for (let k = 0; k < u.length; k++) f[k] = u[k] * z;
  return { data: f, w: c.nw, h: c.nh, max: c.hi * 1.05 };
}

/* ---------- keyframes. A key says: at this moment, this is sharp. The pull arrives there; then focus stays with the subject. ---------- */
async function track(c, k) {
  if (!k.follow || k.u == null) {
    k.tr = null;
    return;
  }
  k.busy = (k.busy || 0) + 1;
  const n = k.busy;
  try {
    const r = await ask({ type: 'vtrack', f: k.f ?? k.t, u: k.u, v: k.v });
    if (clip !== c || n !== k.busy) return;
    k.tr = r;
    if (r.dep[k.t] >= 0) k.d = r.dep[k.t];
    drawTL();
    if (!c.playing) {
      if (!anim && !c.riding) applyFocus();
      redraw();
    }
  } catch (e) {
    console.warn(e);
  }
}
const kval = (k, i) => {
  const r = k.follow && k.tr && k.tr.dep;
  if (!r) return k.d;
  let v = r[i];
  if (v >= 0) return v;
  /* outside its shot: hold the nearest known distance */ const s = i > k.t ? -1 : 1;
  for (let q = i; q >= 0 && q < r.length; q += s) if (r[q] >= 0) return r[q];
  return k.d;
};
const ease = (x) => x * x * x * (x * (6 * x - 15) + 10);
function keyAt(c, i) {
  const K = c.keys;
  let a = 0;
  for (let q = 1; q < K.length; q++) {
    const r = ramp(c, q);
    if (i > K[q].t - r) a = q;
  }
  return a;
}
const ramp = (c, q) => {
  const K = c.keys,
    g = K[q].t - K[q - 1].t;
  return Math.max(1e-3, Math.min(K[q].pull * c.fps, g));
};
/* a cut in the picture is a cut in focus too: never pull across it */
const cutIn = (c, a, b) => {
  for (const x of c.cut) if (x > a && x <= b) return x;
  return 0;
};
function stateAt(c, i) {
  const K = c.keys;
  if (!K.length) return { d: S.foc, N: S.N, q: -1 };
  const q = keyAt(c, i),
    k = K[q],
    r = q ? ramp(c, q) : 0,
    st = k.t - r,
    b = kval(k, i),
    Nb = k.N ?? S.N;
  let x = q && i < k.t ? (i - st) / r : 1;
  const cu = q ? cutIn(c, st, k.t) : 0;
  if (cu) x = i >= cu ? 1 : 0;
  if (x >= 1) return { d: b, N: Nb, q, x: 1 };
  const p = K[q - 1],
    a = kval(p, i),
    Na = p.N ?? S.N,
    e = ease(clamp(x, 0, 1)),
    f = (v) => Math.pow(Math.max(v, 0) / c.hi, G);
  return { d: c.hi * Math.pow(Math.max(0, f(a) + (f(b) - f(a)) * e), 1 / G), N: Na * Math.pow(Nb / Na, e), q, x };
}
function snap(c) {
  c.undo.push({ K: c.keys.map((k) => ({ ...k })), s: c.sel });
  if (c.undo.length > 60) c.undo.shift();
}
function undo() {
  const c = clip;
  if (!c || !c.undo.length) return;
  const u = c.undo.pop();
  c.keys = u.K;
  c.sel = Math.min(u.s, c.keys.length - 1);
  SFX.play('unkey');
  upd();
}
function upd() {
  keyUI();
  drawTL();
  if (clip && !clip.playing) {
    applyFocus();
    redraw();
  }
}
function applyFocus() {
  const c = clip,
    s = stateAt(c, c.cur);
  S.foc = s.d;
  c.eN = s.N;
  c.act = s.q;
  subject();
}
/* set or replace the key at a moment */
function putKey(o, at) {
  const c = clip;
  let i = at ?? c.cur;
  const near = c.keys.findIndex((k) => Math.abs(k.t - i) <= 1);
  snap(c);
  let k;
  if (near >= 0) {
    k = c.keys[near];
    const N = k.N;
    Object.assign(k, o, { auto: false });
    if (o.N === undefined) k.N = N;
  } else {
    const prev = c.keys[keyAt(c, i)];
    k = {
      id: Date.now() + Math.random(),
      t: i,
      pull: (prev && prev.pull) || 0.8,
      follow: true,
      N: c.irisKey ? S.N : null,
      ...o,
    };
    /* the automatic opening key gives way to the first real choice if it sits right beside it */
    c.keys.push(k);
    c.keys.sort((a, b) => a.t - b.t);
  }
  c.sel = c.keys.indexOf(k);
  SFX.play('key');
  if (k.follow) track(c, k);
  else k.tr = null;
  keyUI();
  drawTL();
  return k;
}
function delKey() {
  const c = clip;
  if (!c || c.sel < 0 || c.keys.length < 2) return say(c && c.keys.length < 2 ? 'A clip keeps at least one key' : '');
  snap(c);
  c.keys.splice(c.sel, 1);
  c.sel = Math.min(c.sel, c.keys.length - 1);
  SFX.play('unkey');
  upd();
}
const tc = (i) => {
  const c = clip,
    t = (c.ts[i] ?? i / c.fps) - (c.ts[0] || 0),
    s = Math.floor(t + 1e-6),
    f = Math.round((t - s) * c.fps);
  return (
    String(Math.floor(s / 60)).padStart(2, '0') +
    ':' +
    String(s % 60).padStart(2, '0') +
    '.' +
    String(Math.min(f, Math.ceil(c.fps) - 1)).padStart(2, '0')
  );
};
function keyUI() {
  const c = clip;
  if (!c) return;
  const k = c.keys[c.sel],
    on = !!k;
  $('ke').hidden = !on;
  if (on) {
    $('kn').textContent = `Key ${c.sel + 1} of ${c.keys.length}`;
    $('kp').value = k.pull;
    $('kpO').textContent = k.pull < 0.05 ? 'cut' : k.pull.toFixed(1) + ' s';
    $('kp').parentElement.style.visibility = c.sel ? '' : 'hidden';
    $('kf').ariaPressed = !!(k.follow && k.u != null);
    $('kf').disabled = k.u == null;
    $('kf').textContent = k.follow && k.u != null ? 'Following subject' : 'Fixed distance';
    $('kd').disabled = c.keys.length < 2;
  }
  $('irk').ariaPressed = c.irisKey;
}
$('kp').oninput = () => {
  const c = clip,
    k = c.keys[c.sel];
  if (!k) return;
  k.pull = +$('kp').value;
  keyUI();
  drawTL();
  if (!c.playing) {
    applyFocus();
    redraw();
  }
};
$('kf').onclick = () => {
  const c = clip,
    k = c.keys[c.sel];
  if (!k || k.u == null) return;
  snap(c);
  if (k.follow) k.d = kval(k, k.t);
  k.follow = !k.follow;
  SFX.play('press');
  if (k.follow) track(c, k);
  upd();
};
$('kd').onclick = delKey;
$('kpv').onclick = () => jump(-1);
$('knx').onclick = () => jump(1);
$('irk').onclick = () => {
  const c = clip;
  snap(c);
  c.irisKey = !c.irisKey;
  for (const k of c.keys) k.N = c.irisKey ? (k.N ?? S.N) : null;
  SFX.play('press');
  say(c.irisKey ? 'Each key now holds its own stop' : 'One stop for the whole clip');
  upd();
};
function jump(d) {
  const c = clip;
  if (!c) return;
  pause();
  const K = c.keys;
  let q = d > 0 ? K.findIndex((k) => k.t > c.cur) : K.length - 1 - [...K].reverse().findIndex((k) => k.t < c.cur);
  if (q < 0 || q >= K.length) q = d > 0 ? K.length - 1 : 0;
  c.sel = q;
  seek(K[q].t);
  keyUI();
  SFX.play('frame');
}
/* iris in a clip: whole clip, or the key that is in charge right now */
function setStop(N) {
  irisT = performance.now();
  const c = clip;
  if (!c || !c.irisKey) S.N = N;
  if (!c) return;
  if (c.irisKey) {
    const k = c.keys[c.act ?? 0];
    if (k) k.N = N;
  }
  c.eN = N;
  irisT = performance.now();
}

/* ---------- picture ---------- */
let seeking = false;
function seek(i, force) {
  const c = clip;
  if (!c) return;
  i = clamp(Math.round(i), 0, Math.max(0, (c.done ? c.n : Math.max(c.n, 1)) - 1));
  c.want = i;
  if (!c.playing && c.media) c.media.pause();
  if (i === c.cur && !force) return;
  c.force = force;
  if (!seeking) pump();
}
async function pump() {
  seeking = true;
  while (clip) {
    const c = clip,
      i = c.want;
    if (i === c.cur && !c.force) break;
    c.force = false;
    try {
      const w = await c.sink.getCanvas((c.ts[i] ?? 0) + 1e-4);
      if (clip !== c) break;
      if (w && c.u[i]) showFrame(c, i, w.canvas, true);
      else break;
    } catch (e) {
      console.warn(e);
      break;
    }
  }
  seeking = false;
}
function showFrame(c, i, cv2, settle) {
  const d = depthF(c, i);
  if (!d) return;
  {
    const W = cv2.width,
      H = cv2.height,
      k = W + 'x' + H;
    if (!c.sc[k]) {
      if (!Object.values(c.sc).includes(scene)) E.free(scene);
      c.sc[k] = E.alloc(W, H, d.w, d.h);
    }
    scene = c.sc[k];
  }
  E.pour(scene, cv2, d, c.fill[i], c.playing);
  photo = cv2;
  depthRaw = d;
  fills = c.fill[i];
  pick = { data: d.data, w: d.w, h: d.h, hi: c.hi, max: c.hi * 1.3 };
  c.cur = i;
  c.want = c.playing ? c.want : i;
  S.a = c.a;
  if (!c.riding) {
    const s = stateAt(c, i);
    S.foc = s.d;
    c.eN = s.N;
    c.act = s.q;
  }
  const now = performance.now();
  if (settle || now - (c.ht || 0) > 140) {
    c.ht = now;
    hist = null;
  }
  $('tcN').textContent = tc(i);
  drawHead();
  redraw();
  if (settle) view.moving = now - 90;
  subject();
}
/* the small corner marks that show what focus is holding on to */
function subject() {
  const c = clip,
    el = $('sub');
  if (!c || !O) return (el.className = '');
  const k = c.keys[c.act ?? 0],
    r = k && k.follow && k.tr;
  const u = r ? r.pos[c.cur * 2] : -1,
    v = r ? r.pos[c.cur * 2 + 1] : -1;
  if (u < 0 || S.mode === 2) return (el.className = '');
  const x = ((u * O.w - O.org[0]) / O.vw) * rect[2] + rect[0],
    y = ((v * O.h - O.org[1]) / O.vh) * rect[3] + rect[1];
  if (x < rect[0] || y < rect[1] || x > rect[0] + rect[2] || y > rect[1] + rect[3]) return (el.className = '');
  el.className = 'on';
  el.style.transform = `translate(${x / dpr}px,${y / dpr}px)`;
}

/* ---------- playback: sound is the clock when there is any ---------- */
function clock(c) {
  if (c.media && !c.media.paused && c.media.readyState > 2) {
    const m = c.media.currentTime,
      p = c.p0 + (performance.now() - c.w0) / 1000;
    if (Math.abs(m - p) > 0.06) {
      c.p0 = m;
      c.w0 = performance.now();
      return m;
    }
    return p;
  }
  return c.p0 + (performance.now() - c.w0) / 1000;
}
async function playClip() {
  const c = clip;
  if (!c || c.n < 2) return;
  if (c.cur >= c.n - 2) c.cur = 0;
  const g = ++c.gen;
  c.playing = true;
  c.buf = [];
  c.want = c.cur;
  $('plB').innerHTML = ICON.pause;
  $('plB').ariaLabel = 'Pause';
  SFX.play('play');
  SFX.rest();
  c.p0 = c.ts[c.cur] ?? 0;
  c.w0 = performance.now() + 60;
  if (c.media) {
    try {
      c.media.currentTime = c.p0;
      await c.media.play();
    } catch (e) {}
    if (c.gen !== g) return;
  }
  c.p0 = c.ts[Math.max(0, c.cur)] ?? 0;
  c.w0 = performance.now();
  let i = Math.max(0, c.cur);
  try {
    for await (const w of c.play.canvases(c.p0)) {
      if (c.gen !== g || clip !== c) return;
      while (i < c.n && c.ts[i] < w.timestamp - 1e-3) i++;
      if (!c.u[i]) break;
      c.buf.push([i, w.canvas]);
      while (c.buf.length > 7 && c.gen === g) await new Promise((r) => setTimeout(r, 4));
    }
  } catch (e) {
    console.warn(e);
  }
  if (c.gen === g) c.eof = g;
}
function clipTick() {
  const c = clip;
  if (!c || !c.playing || !c.buf) return;
  const t = clock(c) + 0.004;
  let b = null;
  while (c.buf.length && c.ts[c.buf[0][0]] <= t) b = c.buf.shift();
  if (b) {
    if (!poll()) {
      c.buf.unshift(b);
      return;
    }
    showFrame(c, b[0], b[1], false);
  } else if (c.eof === c.gen && !c.buf.length) {
    if (c.done && $('lop').ariaPressed === 'true') {
      c.cur = 0;
      playClip();
    } else pause();
  }
}
function pause() {
  const c = clip;
  if (!c || !c.playing) return;
  c.playing = false;
  c.gen++;
  c.buf = null;
  c.media?.pause();
  $('plB').innerHTML = ICON.play;
  $('plB').ariaLabel = 'Play';
  SFX.play('stop');
  c.want = c.cur;
  c.riding = false;
  keyUI();
  seek(c.cur, true);
  redraw();
}
const ICON = {
  play: '<svg viewBox="0 0 20 20" width="20"><path d="M4 2.5v15l13-7.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 20 20" width="20"><path d="M4 3h4v14H4zM12 3h4v14h-4z" fill="currentColor"/></svg>',
};
$('plB').innerHTML = ICON.play;
$('plB').onclick = () => (clip?.playing ? pause() : playClip());
$('lop').onclick = () => {
  $('lop').ariaPressed = $('lop').ariaPressed !== 'true';
  SFX.play('press');
};
$('ful').onclick = () => setFull(true);
const step = (d) => {
  if (!clip) return;
  pause();
  seek(clip.cur + d);
  SFX.play('frame', 0, 25);
};

/* ---------- timeline: time across, distance up. Bright bands are things in the scene, the green line is focus. ---------- */
let tlB = null,
  tlR = [0, 0];
function tlLayout() {
  if (!clip) return;
  tlB = null;
  drawTL();
}
const TY = (c, d, h) => {
  const v = clamp(Math.pow(Math.max(d, 0) / c.hi, G), 0, 1.12);
  return 9 + (h - 18) * Math.min(1, v / 1.06);
};
function drawTL() {
  const c = clip;
  if (!c) return;
  const [x, w, h] = prep(tl),
    N = c.done ? c.n : Math.max(c.est, c.n);
  tlR = [w, N];
  x.imageSmoothingEnabled = true;
  x.fillStyle = '#0b0b0b';
  x.fillRect(0, 0, w, h);
  /* scene */
  if (!c.heat || c.heat.width !== N) c.heat = Object.assign(new OffscreenCanvas(N, 48), { k: 0 });
  const hx = c.heat.getContext('2d');
  if (c.heat.k < c.n) {
    for (let i = c.heat.k; i < c.n; i++) {
      const b = c.bins[i];
      if (!b) break;
      const im = hx.createImageData(1, 48),
        f = Math.pow(c.scale / c.hi, G) / 1.06;
      let m = 1;
      for (const v of b) m = Math.max(m, v);
      for (let y = 0; y < 48; y++) {
        const v = ((y + 0.5) / 48 / f) * 64,
          q = v | 0,
          r = v - q,
          a = ((b[q] || 0) * (1 - r) + (b[q + 1] || 0) * r) / m,
          k = y * 4;
        im.data[k] = im.data[k + 1] = im.data[k + 2] = 255;
        im.data[k + 3] = Math.pow(a, 0.55) * 98;
      }
      hx.putImageData(im, i, 0);
      c.heat.k = i + 1;
    }
  }
  x.drawImage(c.heat, 0, 0, N, 48, 0, 9, w, h - 18);
  x.fillStyle = 'rgba(255,255,255,.5)';
  x.font = '500 13px "Barlow Semi Condensed","Arial Narrow",sans-serif';
  x.textAlign = 'right';
  x.fillText('Far', w - 7, 15);
  x.fillText('Near', w - 7, h - 6);
  const X = (i) => ((i + 0.5) / N) * w;
  for (const q of c.cut) {
    x.fillStyle = 'rgba(255,255,255,.5)';
    for (let y = 0; y < h; y += 6) x.fillRect(Math.round((q / N) * w), y, 1, 3);
  }
  if (c.keys.length && c.n > 1 && O) {
    const m = Math.min(c.n, Math.round(w / 2)),
      P = [];
    for (let q = 0; q <= m; q++) {
      const i = Math.min(c.n - 1, Math.round((q / m) * (c.n - 1))),
        s = stateAt(c, i),
        o = optics(s.d, s.N);
      P.push([X(i), TY(c, s.d, h), TY(c, 1 / o.near / S.a, h), o.far === Infinity ? 9 : TY(c, 1 / o.far / S.a, h)]);
    }
    x.fillStyle = 'rgba(93,255,128,.2)';
    x.beginPath();
    P.forEach((p, i) => (i ? x.lineTo(p[0], p[2]) : x.moveTo(p[0], p[2])));
    for (let i = P.length; i--;) x.lineTo(P[i][0], P[i][3]);
    x.fill();
    x.strokeStyle = OK;
    x.lineWidth = 2;
    x.lineJoin = 'round';
    x.beginPath();
    P.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
    x.stroke();
    c.keys.forEach((k, q) => {
      const kx = X(k.t),
        y = TY(c, kval(k, k.t), h),
        s = q === c.sel;
      x.beginPath();
      if (k.follow && k.u != null) x.arc(kx, y, s ? 6.5 : 5, 0, 7);
      else x.rect(kx - (s ? 5.5 : 4.5), y - (s ? 5.5 : 4.5), s ? 11 : 9, s ? 11 : 9);
      x.fillStyle = s ? '#fff' : '#0b0b0b';
      x.fill();
      x.strokeStyle = s ? '#fff' : OK;
      x.lineWidth = 2;
      x.stroke();
      k._x = kx;
      k._y = y;
    });
  }
  if (!c.done) {
    x.fillStyle = 'rgba(255,255,255,.06)';
    x.fillRect(X(c.n) - 0.5, 0, w, h);
  }
  drawHead();
}
function drawHead() {
  const c = clip,
    e = $('hd');
  if (!c) return;
  e.style.transform = `translateX(${((Math.max(0, c.playing ? c.cur : c.want < 0 ? 0 : c.cur < 0 ? 0 : c.cur) + 0.5) / tlR[1]) * tlR[0]}px)`;
}
{
  let g = null;
  tl.addEventListener('pointerdown', (e) => {
    const c = clip;
    if (!c || c.n < 1) return;
    const r = tl.getBoundingClientRect(),
      x = e.clientX - r.left;
    tl.setPointerCapture(e.pointerId);
    pause();
    const q = c.keys.reduce(
      (b, k, i) => (Math.abs(k._x - x) < Math.min(KR + 3, b[1]) ? [i, Math.abs(k._x - x)] : b),
      [-1, 99],
    )[0];
    if (q >= 0) {
      c.sel = q;
      g = { k: c.keys[q], x, t: c.keys[q].t, moved: false };
      seek(c.keys[q].t);
      keyUI();
      drawTL();
      SFX.play('press');
    } else {
      g = {};
      to(x);
    }
  });
  const to = (x) => {
    const c = clip,
      i = Math.floor((x / tlR[0]) * tlR[1]);
    if (i !== c.want) SFX.play('frame', 0, 28);
    seek(i);
  };
  tl.addEventListener('pointermove', (e) => {
    const c = clip;
    if (!c || !g) return;
    const x = e.clientX - tl.getBoundingClientRect().left;
    if (!g.k) return to(x);
    if (!g.moved && Math.abs(x - g.x) < 4) return;
    if (!g.moved) {
      snap(c);
      g.moved = true;
    }
    const i = clamp(Math.floor((x / tlR[0]) * tlR[1]), 0, c.n - 1);
    if (i === g.k.t || c.keys.some((k) => k !== g.k && k.t === i)) return;
    /* the subject is the same one, a little earlier or later */ const r = g.k.follow && g.k.tr;
    if (r && r.dep[i] >= 0) {
      g.k.u = r.pos[i * 2];
      g.k.v = r.pos[i * 2 + 1];
      g.k.d = r.dep[i];
      g.k.f = i;
    }
    g.k.t = i;
    c.keys.sort((a, b) => a.t - b.t);
    c.sel = c.keys.indexOf(g.k);
    SFX.play('frame', 0, 28);
    seek(i);
    keyUI();
    drawTL();
  });
  const up = () => {
    if (g && g.k && g.moved && g.k.follow && !(g.k.tr && g.k.tr.dep[g.k.t] >= 0)) track(clip, g.k);
    g = null;
  };
  tl.addEventListener('pointerup', up);
  tl.addEventListener('pointercancel', up);
  tl.addEventListener('dblclick', (e) => {
    const c = clip,
      x = e.clientX - tl.getBoundingClientRect().left;
    if (c && c.keys.some((k, i) => Math.abs(k._x - x) < KR + 3 && ((c.sel = i), true))) delKey();
  });
}

/* ---------- export ---------- */
async function exportVideo() {
  const c = clip,
    g = E.g,
    M = MB();
  if (!c.done) return say('Let the measuring finish first');
  if (!window.VideoEncoder) throw Error('this browser has no video encoder');
  const k = Math.min(1, 3840 / Math.max(c.vw, c.vh)),
    W = Math.round((c.vw * k) / 2) * 2,
    H = Math.round((c.vh * k) / 2) * 2,
    sc0 = scene,
    back = { cur: c.cur, foc: S.foc };
  const sink = new M.CanvasSink(c.tr, { width: W, height: H, fit: 'fill', poolSize: 3 }),
    sc = E.alloc(W, H, c.nw, c.nh);
  scene = sc;
  let ow, oh;
  {
    const o = optics(stateAt(c, 0).d, stateAt(c, 0).N),
      br = 1;
    const v = S.field === 'true';
    ow = v ? Math.round(o.vw / 2) * 2 : W;
    oh = v ? Math.round(o.vh / 2) * 2 : H;
  }
  const rate = Math.round(ow * oh * Math.min(60, c.fps) * (ow > 2600 ? 0.16 : 0.24)),
    codec = (await M.canEncodeVideo('avc', { width: ow, height: oh, bitrate: rate }))
      ? 'avc'
      : await M.getFirstEncodableVideoCodec(new M.Mp4OutputFormat().getSupportedVideoCodecs(), {
          width: ow,
          height: oh,
          bitrate: rate,
        });
  if (!codec) throw Error('no encoder for this size');
  const out = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() }),
    vs = new M.VideoSampleSource({ codec, bitrate: rate, keyFrameInterval: 2, latencyMode: 'quality' });
  out.addVideoTrack(vs, { frameRate: undefined });
  let au = null,
    copy = false;
  if (c.au) {
    try {
      const ac = await c.au.getCodec();
      copy = new M.Mp4OutputFormat().getSupportedAudioCodecs().includes(ac);
      au = copy ? new M.EncodedAudioPacketSource(ac) : new M.AudioSampleSource({ codec: 'aac', bitrate: 192e3 });
      out.addAudioTrack(au);
    } catch (e) {
      au = null;
    }
  }
  await out.start();
  const t0 = c.ts[0] || 0;
  const sound = (async () => {
    if (!au) return;
    if (copy) {
      const cfg = await c.au.getDecoderConfig();
      let first = true;
      for await (const p of new M.EncodedPacketSink(c.au).packets()) {
        const q = p.timestamp - t0;
        if (q < -1e-3) continue;
        await au.add(p.clone({ timestamp: Math.max(0, q) }), first ? { decoderConfig: cfg } : undefined);
        first = false;
      }
    } else
      for await (const s of new M.AudioSampleSink(c.au).samples()) {
        s.setTimestamp(Math.max(0, s.timestamp - t0));
        await au.add(s);
        s.close();
      }
    au.close();
  })();
  sound.catch(() => {});
  const T = E.target(ow, oh),
    R = E.tex(ow, oh, g.RGBA8),
    fb = E.fbo(R),
    buf = new Uint8Array(ow * oh * 4),
    big = ow * oh > 3e6,
    rays = 128;
  let spp = big ? 4 : 8,
    i = 0;
  try {
    for await (const w of sink.canvases()) {
      if (i >= c.n) break;
      const d = depthF(c, i);
      depthRaw = d;
      pick = { data: d.data, w: d.w, h: d.h, hi: c.hi, max: c.hi * 1.3 };
      S.a = c.a;
      E.pour(sc, w.canvas, d, c.fill[i]);
      const s = stateAt(c, i),
        o = optics(s.d, s.N);
      o.px = o.vw / ow;
      E.remap(sc, { scale: o.scale, dolly: 0, zmin: o.zmin });
      let f = 0,
        done = 0;
      while (done < rays) {
        const t = performance.now();
        E.trace(sc, T, o, f++, spp, 1);
        done += spp;
        await gpuDone();
        if (i === 0 && f === 1 && performance.now() - t < 30 && spp < 32) {
          spp *= 2;
          f = 0;
          done = 0;
        }
      }
      E.resolve(T, done);
      E.show(
        sc,
        T,
        { ...o, px: o.px, rect: [0, 0], rsize: [ow, oh], asc: [1, 1], den: 1, mode: 0, dith: 1, fm: 0 },
        fb,
        ow,
        oh,
        0,
      );
      g.readPixels(0, 0, ow, oh, g.RGBA, g.UNSIGNED_BYTE, buf);
      const ts = Math.max(0, w.timestamp - t0),
        v = new M.VideoSample(buf, {
          format: 'RGBX',
          codedWidth: ow,
          codedHeight: oh,
          timestamp: ts,
          duration: w.duration || 1 / c.fps,
        });
      await vs.add(v);
      v.close();
      prog(++i / c.n);
      say(`Rendering ${i} of ${c.n}`, 9e5);
    }
    vs.close();
    await sound;
    await out.finalize();
    SFX.play('ready');
    await save(new Blob([out.target.buffer], { type: 'video/mp4' }), name + ' Frames.mp4');
  } finally {
    g.deleteTexture(R);
    g.deleteFramebuffer(fb);
    scene = sc0;
    E.free(sc);
    S.foc = back.foc;
    c.cur = -1;
    c.want = Math.max(0, back.cur);
  }
}
boot();
