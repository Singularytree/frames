/* Frames: interface, camera maths, still export
   Copyright 2026 Singularitree. Licensed under the Apache License 2.0, see LICENSE and NOTICE.
   https://github.com/Singularytree/frames */
'use strict';
const $ = (i) => document.getElementById(i),
  clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
  OK = '#5dff80';
/* ---------- assets: plain files over http, script-wrapped when opened from a folder ---------- */
const PACK = window.FRAMES_PACK;
async function asset(name, onp) {
  if (PACK) {
    await new Promise((r, j) => {
      const s = document.createElement('script');
      s.src = 'engine/' + name + '.js';
      s.onload = r;
      s.onerror = () => j(Error('Missing engine/' + name + '.js'));
      document.head.append(s);
    });
    const b = await (await fetch('data:application/octet-stream;base64,' + window.__A[name])).arrayBuffer();
    delete window.__A[name];
    onp?.(1);
    return b;
  }
  const parts = window.FRAMES_PARTS?.[name] || [name],
    bufs = await Promise.all(
      parts.map(async (p) => {
        const r = await fetch('engine/' + p);
        if (!r.ok) throw Error(p + ' ' + r.status);
        return r.arrayBuffer();
      }),
    );
  onp?.(1);
  if (bufs.length === 1) return bufs[0];
  const n = bufs.reduce((a, b) => a + b.byteLength, 0),
    o = new Uint8Array(n);
  let k = 0;
  for (const b of bufs) {
    o.set(new Uint8Array(b), k);
    k += b.byteLength;
  }
  return o.buffer;
}
const gunzip = async (b) =>
  new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/* ---------- worker ---------- */
let W = null,
  aiReady = null,
  aiInfo = { ep: '', gpu: '' },
  rid = 0;
const wait = new Map();
function ask(m, t) {
  return new Promise((res, rej) => {
    m.id = ++rid;
    wait.set(m.id, [res, rej]);
    W.postMessage(m, t || []);
  });
}
const needAI = () => aiReady || startAI();
function startAI() {
  return (aiReady = (async () => {
    const [src, wasm, depth, fill] = await Promise.all([
      asset('ort.bin'),
      asset('ort.wasm'),
      asset('depth.onnx'),
      asset('fill.onnx'),
    ]);
    W = new Worker(URL.createObjectURL(new Blob([src, '\n', window.FRAMES_WORKER], { type: 'text/javascript' })));
    W.onerror = (e) => {
      for (const [, j] of wait.values()) j(Error(e.message || 'The depth engine could not start'));
      wait.clear();
    };
    W.onmessage = (e) => {
      const m = e.data,
        p = wait.get(m.id);
      if (!p) return;
      wait.delete(m.id);
      m.error ? p[1](Error(m.error)) : p[0](m);
    };
    aiInfo = await ask({ type: 'init', wasm, depth, fill, cpu: /[?&#]cpu/.test(location.href) }, [wasm, depth, fill]);
    $('gpuT').textContent =
      aiInfo.ep === 'webgpu'
        ? 'Depth runs on your graphics card.'
        : 'No WebGPU here, so depth runs on the processor and takes longer. Current Chrome or Edge will use the graphics card.';
    return aiInfo;
  })());
}

/* ---------- state ---------- */
const S = {
  cam: CAMERAS[0],
  lens: LENSES[1],
  fi: 4,
  N: 1.5,
  foc: 0,
  field: 'hold',
  chr: 1,
  hi: 0.5,
  eq: 32,
  unit: 'm',
  a: 1,
  cx: 0.5,
  cy: 0.5,
  mode: 0,
  A: null,
  B: null,
  dur: 1.8,
};
let E,
  scene = null,
  pick = null,
  photo = null,
  name = 'photo',
  job = 0,
  dirty = true,
  hist = null;
const view = { frame: 0, spp: 12, ms: 0, sync: null, t0: 0, moving: 0, rs: 1, done: false, sig: '' };
let O = null; /* current optics */
const cv = $('view');

/* ---------- camera maths ---------- */
const fnum = (l, N) => (l.t ? N * 0.95 : N); /* a T-stop is the f-number plus glass losses */
function optics(foc = S.foc, N_ = curN()) {
  const w = scene.w,
    h = scene.h,
    l = S.lens,
    [f, Nmax] = l.set[S.fi],
    sq = l.sq || 1,
    tall = h > w,
    gw = tall && sq === 1 ? S.cam.h : S.cam.w,
    gh = tall && sq === 1 ? S.cam.w : S.cam.h;
  const N = Math.max(N_, Nmax),
    q = N / Nmax,
    A = f / 1000 / fnum(l, N),
    F = (S.eq / 36) * Math.max(w, h);
  /* held: blur as a share of the frame is exactly what this gate records. true: the picture also crops to the lens. */
  const D = 0;
  let Fp = (f / (gw * sq)) * w,
    vw = w,
    vh = h,
    cover = 1;
  if (S.field === 'true') {
    Fp = F;
    const Wc = (F * gw * sq) / f,
      Hc = (Wc * gh) / (gw * sq),
      c = Math.min(1, w / Wc, h / Hc);
    vw = Wc * c;
    vh = Hc * c;
    cover = c;
  }
  const zmin = 0.05,
    scale = S.a;
  const inv = (d) => {
    let z = 1 / Math.max(d * scale, 1e-5) + D;
    if (z < zmin) z = zmin * Math.exp((z - zmin) / zmin);
    return 1 / z;
  };
  const fd = inv(foc),
    s = 1 / fd,
    K = (A / 2) * Fp;
  /* breathing: a unit-focus lens narrows as it racks closer */
  const br = 1 + (l.br || 0) * S.chr * Math.min(0.12, f / 1000 / Math.max(s - f / 1000, 0.05));
  vw /= br;
  vh /= br;
  const cx = clamp(S.cx * w, vw / 2, w - vw / 2),
    cy = clamp(S.cy * h, vh / 2, h - vh / 2);
  /* sharpness limits, circle of confusion = gate diagonal / 1500 */
  const coc = Math.hypot(gw, gh) / 1500 / 1000,
    fm = f / 1000,
    H = (fm * fm) / (fnum(l, N) * coc) + fm,
    near = (H * s) / (H + (s - fm)),
    far = s >= H ? Infinity : (H * s) / (H - (s - fm));
  const ql = clamp((q - 1) / 0.45, 0, 1),
    round = Math.max(l.cv ?? 1, 1 - (1 - (l.cv ?? 1)) * ql * ql * (3 - 2 * ql)),
    ch = S.chr;
  return {
    w,
    h,
    f,
    N,
    q,
    A,
    D,
    cover,
    s,
    near,
    far,
    H,
    inv,
    scale,
    zmin,
    vw,
    vh,
    org: [cx - vw / 2, cy - vh / 2],
    K: Math.max(K, 0.01),
    foc: fd,
    rmax: Math.min(w, h) * 0.17,
    ana: [1 / sq, 1],
    cen: [cx, cy],
    hdiag: Math.hypot(vw, vh) / 2,
    blades: l.bl,
    round_: round,
    brot: 0.3,
    ce: (l.ce || 0) * ch * q,
    ceR: 1.02 * q,
    sa: ((l.sa || 0) * ch) / (q * q),
    ca: ((l.ca || 0) * ch) / q,
    apo: (l.ap || 0) / (q * q),
    obs: l.ob || 0,
    hi: S.hi * 8,
    vig: ((l.vg || 0) * ch) / (q * q),
    grain: 0,
    seed: 0,
    cocpx: (((coc * 1000) / (gw * sq)) * (S.field === 'hold' ? w : vw) * br) / 2,
    fade: 1,
    mode: S.mode,
    dnear: pick ? inv(pick.hi) : 1,
    dfar: 0,
    fm: 0,
    fp: [0, 0],
    fr: [1, 1],
    fs: 0,
  };
}

/* ---------- opening a photo ---------- */
function exif(buf) {
  const v = new DataView(buf),
    r = {};
  if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return r;
  let p = 2;
  while (p + 4 < v.byteLength) {
    const m = v.getUint16(p),
      l = v.getUint16(p + 2);
    if (m === 0xffe1 && v.getUint32(p + 4) === 0x45786966) {
      const t = p + 10,
        le = v.getUint16(t) === 0x4949,
        u2 = (o) => v.getUint16(o, le),
        u4 = (o) => v.getUint32(o, le);
      const walk = (o) => {
        const n = u2(o);
        for (let i = 0; i < n; i++) {
          const e = o + 2 + i * 12,
            g = u2(e);
          if (g === 0x8769) walk(t + u4(e + 8));
          if (g === 0xa405) r.eq = u2(e + 8);
          if (g === 0x920a) {
            const a = t + u4(e + 8);
            r.f = u4(a) / u4(a + 4);
          }
          if (g === 0x0110) {
            const c = u4(e + 4),
              a = c > 4 ? t + u4(e + 8) : e + 8;
            r.model = '';
            for (let k = 0; k < c - 1; k++) r.model += String.fromCharCode(v.getUint8(a + k));
          }
        }
      };
      try {
        walk(t + u4(t + 4));
      } catch (x) {}
      return r;
    }
    if ((m & 0xff00) !== 0xff00 || m === 0xffda) break;
    p += 2 + l;
  }
  return r;
}
async function openFile(f) {
  if (!f) return;
  if (isVideo(f)) return openVideo(f);
  closeClip();
  SFX.play('open');
  panels();
  const j = ++job;
  name = (f.name || 'photo').replace(/\.[^.]+$/, '');
  let bm;
  try {
    const buf = await f.arrayBuffer(),
      x = exif(buf);
    bm = await createImageBitmap(new Blob([buf], { type: f.type || 'image/jpeg' }), {
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
    S.eq = clamp(Math.round(x.eq || 32), 13, 200);
  } catch (e) {
    return say('This file is not a picture the browser can read');
  }
  await setPhoto(bm, j, null);
}
async function setPhoto(bm, j, known) {
  photo = bm;
  const lim = Math.min(2560, E.maxTex),
    k = Math.min(1, lim / Math.max(bm.width, bm.height)),
    w = Math.round(bm.width * k),
    h = Math.round(bm.height * k);
  const src = surf(bm, w, h);
  prog(0.12);
  S.A = S.B = null;
  S.cx = S.cy = 0.5;
  S.mode = 0;
  $('depB').ariaPressed = false;
  marks();
  if (known) {
    adopt(E.build(src, w, h, known.depth), known.depth);
    if (known.set) known.set();
    else begin();
    prog(0.6);
  } else {
    const flat = { data: new Float32Array(16).fill(1), w: 4, h: 4, max: 1 };
    adopt(E.build(src, w, h, flat), flat);
    S.foc = 1;
    S.a = 0.3;
    redraw();
    say(W ? 'Reading depth' : 'Starting the depth engine, first time only', 6e4);
  }
  if (known && known.fills) {
    fills = known.fills;
    E.split(scene, fills);
    E.slim(scene);
    redraw();
    prog(1);
    return;
  }
  try {
    await needAI();
  } catch (e) {
    prog(1);
    return say('Depth engine: ' + e.message, 9000);
  }
  if (j !== job) return;
  const gpu = aiInfo.ep === 'webgpu';
  if (!known) {
    const d1 = await depthAt(bm, 518);
    if (j !== job) return;
    adopt(E.build(src, w, h, d1), d1);
    begin();
    prog(0.45);
    say(gpu ? '' : 'Refining outlines', gpu ? 1 : 6e4);
    const d2 = await depthAt(bm, gpu ? 1036 : 840);
    if (j !== job) return;
    align(d2, d1);
    const keep = S.foc;
    adopt(E.build(src, w, h, d2), d2);
    S.foc = keep;
    redraw();
    prog(0.7);
  }
  await doFill(src, w, h, j);
  if (j !== job) return;
  prog(1);
  say('');
  SFX.play('ready');
}
function surf(bm, w, h) {
  const c = new OffscreenCanvas(w, h),
    x = c.getContext('2d', { colorSpace: 'srgb' });
  x.imageSmoothingQuality = 'high';
  /* halve first: a single big step would alias */
  let s = bm,
    sw = bm.width,
    sh = bm.height;
  while (sw > w * 2.2) {
    const t = new OffscreenCanvas(Math.round(sw / 2), Math.round(sh / 2)),
      y = t.getContext('2d');
    y.imageSmoothingQuality = 'high';
    y.drawImage(s, 0, 0, t.width, t.height);
    s = t;
    sw = t.width;
    sh = t.height;
  }
  x.drawImage(s, 0, 0, w, h);
  return c;
}
const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
async function depthAt(bm, L) {
  const k = L / Math.max(bm.width, bm.height),
    w = Math.max(1, Math.round((bm.width * k) / 14)) * 14,
    h = Math.max(1, Math.round((bm.height * k) / 14)) * 14,
    px = pixels(surf(bm, w, h));
  return ask({ type: 'depth', px, w, h }, [px.buffer]);
}
let fills = null;
async function doFill(src, w, h, j) {
  const s = scene,
    G = E.grid(s);
  fills = null;
  if (!G.levels.length) return E.slim(s);
  const px = pixels(surf(src, G.W, G.H));
  try {
    const r = await ask({ type: 'fill', px, W: G.W, H: G.H, levels: G.levels.map((l) => ({ t: l.t, m: l.m })) });
    if (j !== job || s !== scene) return;
    fills = r.levels;
    E.split(s, fills);
    E.slim(s);
    redraw();
  } catch (e) {
    console.warn(e);
  }
}
/* keep the first map's scale when a finer one replaces it */
function align(d, r) {
  let sx = 0,
    sy = 0,
    xx = 0,
    xy = 0,
    n = 0;
  for (let y = 0; y < 60; y++)
    for (let x = 0; x < 60; x++) {
      const a = d.data[Math.floor(((y + 0.5) / 60) * d.h) * d.w + Math.floor(((x + 0.5) / 60) * d.w)],
        b = r.data[Math.floor(((y + 0.5) / 60) * r.h) * r.w + Math.floor(((x + 0.5) / 60) * r.w)];
      sx += a;
      sy += b;
      xx += a * a;
      xy += a * b;
      n++;
    }
  const v = xx / n - (sx / n) ** 2,
    m = v > 1e-9 ? (xy / n - (sx * sy) / n / n) / v : 1,
    c = sy / n - (m * sx) / n;
  let mx = 1e-6;
  for (let i = 0; i < d.data.length; i++) {
    const q = Math.max(0, d.data[i] * m + c);
    d.data[i] = q;
    if (q > mx) mx = q;
  }
  d.max = mx;
  return m;
}
let depthRaw = null;
function adopt(s, d) {
  if (scene) E.free(scene);
  scene = s;
  depthRaw = d;
  pick = E.readDepth(s);
  const v = [];
  for (let i = 0; i < pick.data.length; i += 7) v.push(pick.data[i]);
  v.sort((a, b) => a - b);
  pick.hi = v[Math.floor(v.length * 0.985)] || 1;
  pick.max = v[v.length - 1];
  hist = null;
  layout();
}
/* metric scale: a ground plane seen from chest height, or a sensible nearest distance */
function calibrate() {
  const d = pick,
    F = (S.eq / 36) * Math.max(d.w, d.h),
    P = [];
  for (let y = Math.floor(d.h * 0.62); y < d.h; y += 3) {
    const r = [];
    for (let x = Math.floor(d.w * 0.08); x < d.w * 0.92; x += 5) r.push(d.data[y * d.w + x]);
    r.sort((a, b) => a - b);
    P.push([y, r[Math.floor(r.length * 0.4)]]);
  }
  let n = P.length,
    sx = 0,
    sy = 0,
    xx = 0,
    xy = 0,
    yy = 0;
  for (const [x, y] of P) {
    sx += x;
    sy += y;
    xx += x * x;
    xy += x * y;
    yy += y * y;
  }
  const c = xy - (sx * sy) / n,
    vx = xx - (sx * sx) / n,
    vy = yy - (sy * sy) / n,
    m = c / vx,
    r2 = (c * c) / (vx * vy + 1e-12),
    v0 = (sx - sy / m) / n;
  if (r2 > 0.96 && m > 0 && v0 > d.h * 0.05 && v0 < d.h * 0.72) {
    const a = 1 / (m * F * 1.25),
      zn = 1 / (a * pick.hi);
    if (zn > 0.35 && zn < 25) return a;
  }
  const sky = pick.data.reduce((q, v) => q + (v < 0.02 * pick.hi ? 1 : 0), 0) / pick.data.length;
  return 1 / (pick.hi * (sky > 0.04 ? 1.8 : 1.1));
}
function begin() {
  S.a = calibrate();
  /* subject: near the middle, nearer than its surroundings */
  const d = pick,
    v = [];
  for (let y = 0; y < d.h; y += 6)
    for (let x = 0; x < d.w; x += 6) {
      const X = (x / d.w - 0.5) / 0.22,
        Y = (y / d.h - 0.48) / 0.24,
        g = Math.exp(-X * X - Y * Y);
      if (g > 0.05) v.push([d.data[y * d.w + x], g]);
    }
  v.sort((a, b) => a[0] - b[0]);
  let t = 0;
  for (const q of v) t += q[1];
  let c = 0,
    f = v[0][0];
  for (const q of v) {
    c += q[1];
    if (c > t * 0.68) {
      f = q[0];
      break;
    }
  }
  matchLens();
  intro(f);
}
/* cropping: start on the photo's own view so nothing jumps. held: start on a portrait-length lens so depth of field shows at once */
function matchLens() {
  const sq = S.lens.sq || 1,
    g = scene.h > scene.w ? S.cam.h : S.cam.w,
    w = ((S.eq * g * sq) / 36) * (Math.max(scene.w, scene.h) / scene.w) * (S.field === 'hold' ? 1.9 : 1);
  let b = 0;
  S.lens.set.forEach(([f], i) => {
    if (Math.abs(Math.log(f / w)) < Math.abs(Math.log(S.lens.set[b][0] / w))) b = i;
  });
  S.fi = b;
  S.N = S.lens.set[b][1];
  lensUI();
}
function intro(f) {
  S.foc = f;
  const N = S.lens.set[S.fi][1],
    t0 = performance.now();
  S.N = 16;
  anim = (t) => {
    const x = clamp((t - t0) / 650, 0, 1),
      e = 1 - (1 - x) ** 3;
    S.N = 16 * Math.pow(N / 16, e);
    if (x >= 1) {
      S.N = N;
      anim = null;
    }
  };
  redraw();
}

/* ---------- layout and the render loop ---------- */
let rect = [0, 0, 1, 1],
  dpr = 1;
function layout() {
  if (clip) requestAnimationFrame(tlLayout);
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(innerWidth * dpr),
    h = Math.round(innerHeight * dpr);
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  redraw();
}
addEventListener('resize', () => {
  layout();
  scales();
});
/* a clip sits clear of its timeline; a photo, or full view, takes the whole window */
let full = false;
function fit(o) {
  const c = clip && !full,
    t = c ? Math.round(56 * dpr) : 0,
    b = c ? Math.round(($('deck').offsetHeight + 14) * dpr) : 0,
    H = Math.max(120, cv.height - t - b),
    k = Math.min(cv.width / o.vw, H / o.vh);
  const w = Math.round(o.vw * k),
    h = Math.round(o.vh * k);
  return [Math.round((cv.width - w) / 2), t + Math.round((H - h) / 2), w, h];
}
function setFull(v) {
  full = v;
  document.body.classList.toggle('full', v);
  if (v) say('Press F or Esc to go back', 2600);
  redraw();
  if (clip) setTimeout(subject, 200);
}
function redraw(m) {
  dirty = true;
  view.frame = 0;
  view.done = false;
  if (m !== 0) view.moving = performance.now();
}
let anim = null,
  busy = false;
const TARGET = 400;
function poll() {
  const g = E.g;
  if (!view.sync) return true;
  const r = g.clientWaitSync(view.sync, 0, 0);
  if (r === g.TIMEOUT_EXPIRED) return false;
  view.ms = performance.now() - view.t0;
  g.deleteSync(view.sync);
  view.sync = null;
  return true;
}
let lt = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (t - lt) / 1000);
  lt = t;
  if (!E || !scene || busy) return;
  clipTick();
  if (anim) {
    anim(t);
    redraw();
  }
  finTick(t);
  const fk = fin.u ? fin.u.fp + '|' + fin.u.fm + '|' + fin.u.fs : '';
  if (view.done && !dirty) {
    /* nothing to trace: only the finder's own optics move */ if (fk !== fin.key && poll()) {
      fin.key = fk;
      present();
    }
    if (!clip) SFX.servo(clamp(fx(O.foc), 0, 1), dt);
    return;
  }
  if (!poll()) return;
  const moving = t - view.moving < 120;
  if (view.ms) {
    const goal = moving ? 11 : 22,
      r = clamp(goal / Math.max(view.ms, 1), 0.4, 1.5);
    let s = view.spp * r;
    if (moving && view.spp <= 6.5 && view.ms > 26 && view.rs > 0.4) {
      view.rs = Math.max(0.4, view.rs * 0.8);
      s = 6;
    } else if (moving && view.ms < 9 && view.rs < 1 && view.spp > 14) view.rs = Math.min(1, view.rs * 1.2);
    view.spp = clamp(s, 4, moving ? 40 : 64);
  }
  O = optics();
  const R = fit(O),
    max = 2560 / Math.max(R[2], R[3]),
    q = Math.min(1, max) * (moving ? view.rs : 1);
  let tw = Math.max(2, Math.round(R[2] * q)),
    th = Math.max(2, Math.round(R[3] * q));
  rect = R;
  if (E.tg && (E.tg.w !== tw || E.tg.h !== th || E.tg.hq)) view.frame = 0;
  const T = E.target(tw, th, 0);
  O.cap = TARGET;
  O.px = O.vw / tw;
  E.remap(scene, { scale: O.scale, dolly: O.D, zmin: O.zmin });
  /* the sample sequence is indexed by frame·spp, so spp is held while a picture settles */
  if (view.frame === 0) {
    view.lock = Math.max(4, Math.round(view.spp));
    view.n = 0;
  }
  const spp = view.lock;
  view.t0 = performance.now();
  E.trace(scene, T, O, view.frame, spp, !moving);
  view.frame++;
  view.n += spp;
  E.resolve(T, view.n);
  view.P = [T, R, tw, th];
  fin.key = fk;
  present();
  if (clip && !anim) SFX.rest();
  else SFX.servo(clamp(fx(O.foc), 0, 1), dt);
  const si = Math.round(Math.log2(O.N) * 3);
  if (si !== view.si) {
    if (view.si != null && t - irisT < 250) SFX.play('iris', clamp(sx(O.N), 0, 1), 18);
    view.si = si;
  }
  view.sync = E.g.fenceSync(E.g.SYNC_GPU_COMMANDS_COMPLETE, 0);
  E.g.flush();
  if (dirty) {
    dirty = false;
    if (!hist) scales();
    readout();
  }
  if (!moving && view.frame * spp >= TARGET) view.done = true;
  if (moving && view.frame > 3 && view.rs < 1 && !(clip && clip.playing)) {
    view.frame = 0;
  }
}
let irisT = 0;
function present() {
  const [T, R, tw, th] = view.P;
  E.show(
    scene,
    T,
    {
      ...O,
      ...fin.u,
      rect: R.slice(0, 2),
      rsize: R.slice(2),
      px: O.vw / R[2],
      asc: [tw / R[2], th / R[3]],
      dith: 1,
      mode: cmp ? 1 : S.mode,
    },
    null,
    cv.width,
    cv.height,
    1,
  );
}

/* ---------- read-outs and engraved scales ---------- */
const FT = 0.3048;
function dist(m, p) {
  if (!isFinite(m) || m > 900) return '∞';
  if (S.unit === 'ft') {
    const f = m / FT;
    if (f < 20) {
      let i = Math.round(f * 12);
      return Math.floor(i / 12) + '′ ' + (i % 12) + '″';
    }
    return Math.round(f) + ' ft';
  }
  return (m < 10 ? m.toFixed(p ?? 2) : m < 100 ? m.toFixed(1) : Math.round(m)) + ' m';
}
const stopT = (N) =>
  (S.lens.t ? 'T' : 'f/') +
  (N < 1 ? N.toFixed(2).replace(/0$/, '') : N < 10 ? (Math.round(N * 10) / 10).toString() : Math.round(N));
function readout() {
  const o = O;
  $('fd').textContent = dist(o.s);
  $('dof').textContent = o.far === Infinity ? `Sharp from ${dist(o.near)}` : `Sharp ${dist(o.near)} to ${dist(o.far)}`;
  $('st').textContent = stopT(o.N);
  $('stN').textContent = `${(o.A * 1000).toFixed(o.A < 0.01 ? 1 : 0)} mm iris`;
  $('fsc').setAttribute('aria-valuetext', dist(o.s));
  $('ssc').setAttribute('aria-valuetext', stopT(o.N));
  drawF();
  drawS();
  $('fieldT').textContent =
    S.field === 'hold'
      ? 'Your picture stays whole. The blur is exactly what this camera and lens record at these distances.'
      : o.cover < 0.995
        ? `This lens sees wider than the photo, which fills ${Math.round(o.cover * 100)}% of the gate.`
        : 'The picture crops to what this lens sees from the same spot.';
  const mi = $('mini');
  mi.hidden = !(S.field === 'true' && o.vw < o.w * 0.985);
  if (!mi.hidden) {
    const b = mi.firstElementChild.style;
    b.left = (o.org[0] / o.w) * 100 + '%';
    b.top = (o.org[1] / o.h) * 100 + '%';
    b.width = (o.vw / o.w) * 100 + '%';
    b.height = (o.vh / o.h) * 100 + '%';
  }
  if (document.activeElement !== $('tape')) $('tape').value = S.unit === 'ft' ? (o.s / FT).toFixed(1) : o.s.toFixed(2);
}
const G = 0.42;
const fx = (d) => 1 - Math.pow(clamp(d / O.dnear, 0, 1.35), G) * 0.86;
const fxi = (x) => O.dnear * Math.pow(clamp((1 - x) / 0.86, 0, 1.4), 1 / G);
function prep(c) {
  const w = c.clientWidth,
    h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const x = c.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, w, h);
  return [x, w, h];
}
let hover = null;
function scales() {
  if (!scene || !pick) return;
  if (!O) O = optics();
  const n = 110,
    b = new Float32Array(n);
  for (let i = 0; i < pick.data.length; i += 11) b[clamp(Math.floor(fx(O.inv(pick.data[i])) * n), 0, n - 1)]++;
  let m = 0;
  for (const v of b) m = Math.max(m, Math.sqrt(v));
  hist = Array.from(b, (v) => Math.sqrt(v) / m);
  hist.k = O.D + '|' + O.scale;
  drawF();
  drawS();
}
function drawF() {
  if (!O || !hist) return;
  if (hist.k !== O.D + '|' + O.scale) return scales();
  const [x, w, h] = prep($('fsc')),
    n = hist.length,
    base = h - 19,
    X = (v) => Math.round(v * (w - 2)) + 1;
  const a = X(fx(1 / Math.max(O.near, 1e-3))),
    b = X(O.far === Infinity ? 1 : fx(1 / O.far)),
    p = X(fx(O.foc));
  /* where things stand in the scene */
  for (let i = 0; i < n; i++) {
    const q = (i / n) * w,
      c = q >= a - 1 && q <= b;
    x.fillStyle = c ? 'rgba(93,255,128,.55)' : 'rgba(255,255,255,.2)';
    const H = hist[i] * 15;
    x.fillRect(q, base - H, w / n - 1.2, H);
  }
  x.fillStyle = 'rgba(255,255,255,.4)';
  x.fillRect(0, base, w, 1);
  x.fillStyle = OK;
  x.fillRect(a, base - 0.5, Math.max(2, b - a), 2);
  x.font = '500 14px "Barlow Semi Condensed","Arial Narrow",sans-serif';
  x.textAlign = 'center';
  let last = -99;
  const L =
    S.unit === 'ft'
      ? [0.5, 1, 1.5, 2, 3, 4, 5, 7, 10, 15, 20, 30, 50, 100, 200]
      : [0.2, 0.3, 0.4, 0.5, 0.7, 1, 1.5, 2, 3, 4, 5, 7, 10, 15, 20, 30, 50, 100];
  x.fillStyle = 'rgba(255,255,255,.62)';
  for (const v of L) {
    const m = S.unit === 'ft' ? v * FT : v,
      q = fx(1 / m) * (w - 2) + 1;
    if (1 / m > O.dnear * 1.4 || q < 8 || q > w - 22) continue;
    x.fillRect(q, base + 1, 1, 5);
    if (q - last < 30) continue;
    x.fillText(v, q, h - 3);
    last = q;
  }
  x.fillText('∞', w - 8, h - 3);
  x.fillRect(w - 1, base + 1, 1, 5);
  for (const [k, v] of [
    ['A', S.A],
    ['B', S.B],
  ])
    if (v != null) {
      const q = X(fx(O.inv(v)));
      x.fillStyle = '#fff';
      x.fillRect(q, 2, 1.5, base);
      x.fillText(k, q + (q > w - 14 ? -8 : 9), 13);
    }
  if (hover != null) {
    x.fillStyle = 'rgba(255,255,255,.9)';
    x.fillRect(X(fx(O.inv(hover))), 4, 1, base + 3);
  }
  x.fillStyle = OK;
  x.fillRect(p - 1, 1, 2.5, base + 7);
}
const SN = 22,
  sx = (N) => Math.log2(N / S.lens.set[S.fi][1]) / Math.log2(SN / S.lens.set[S.fi][1]),
  sxi = (x) => S.lens.set[S.fi][1] * Math.pow(SN / S.lens.set[S.fi][1], clamp(x, 0, 1));
function drawS() {
  if (!O) return;
  const [x, w, h] = prep($('ssc')),
    base = h - 19,
    m = S.lens.set[S.fi][1];
  x.fillStyle = 'rgba(255,255,255,.4)';
  x.fillRect(0, base, w, 1);
  x.font = '500 14px "Barlow Semi Condensed","Arial Narrow",sans-serif';
  x.textAlign = 'center';
  if (S.lens.fix) {
    x.fillStyle = 'rgba(255,255,255,.62)';
    x.textAlign = 'left';
    x.fillText('Fixed aperture', 0, h - 3);
    return;
  }
  let last = -99;
  for (const v of [m, ...STOPS.filter((s) => s > m * 1.08)]) {
    const q = clamp(sx(v), 0, 1) * (w - 2) + 1;
    x.fillStyle = 'rgba(255,255,255,.62)';
    x.fillRect(q - 0.5, base + 1, 1, 5);
    const c = clamp(q, 9, w - 9);
    if (c - last < 20) continue;
    x.fillText(v, c, h - 3);
    last = c;
  }
  for (let e = Math.log2(m); e < Math.log2(SN); e += 1 / 3) {
    const q = sx(2 ** e) * (w - 2) + 1;
    x.fillStyle = 'rgba(255,255,255,.28)';
    x.fillRect(q - 0.5, base - 4, 1, 4);
  }
  const q = clamp(sx(O.N), 0, 1) * (w - 2) + 1;
  x.fillStyle = OK;
  x.fillRect(q - 1, 1, 2.5, base + 7);
}
function lensUI() {
  const l = S.lens;
  $('lensN').textContent = l.mk + ' ' + l.n;
  $('focals').replaceChildren(
    ...l.set.map(([f], i) => {
      const b = document.createElement('button');
      b.textContent = f;
      b.ariaPressed = i === S.fi;
      b.title = f + ' mm';
      b.onclick = () => {
        setLens(l, i);
      };
      return b;
    }),
  );
  $('camN').textContent =
    (S.cam.mk === 'Film' || S.cam.mk === 'Stills' || S.cam.mk === 'Phone' ? '' : S.cam.mk + ' ') + S.cam.n;
  $('camS').textContent = `${S.cam.w.toFixed(1)} × ${S.cam.h.toFixed(1)} mm`;
  document.querySelectorAll('#cams button').forEach((b, i) => (b.ariaPressed = CAMERAS[i] === S.cam));
  document.querySelectorAll('#lenses button').forEach((b, i) => (b.ariaPressed = LENSES[i] === l));
}
function setLens(l, i) {
  const same = l === S.lens;
  SFX.play(same ? 'focal' : 'mount');
  const old = S.lens.set[S.fi],
    open = S.N <= old[1] * 1.02,
    f = old[0];
  if (i == null) {
    i = 0;
    l.set.forEach(([q], k) => {
      if (Math.abs(q - f) < Math.abs(l.set[i][0] - f)) i = k;
    });
  }
  S.lens = l;
  S.fi = i;
  S.N = open || l.fix ? l.set[i][1] : Math.max(S.N, l.set[i][1]);
  lensUI();
  redraw();
}

/* ---------- focus ---------- */
function depthAtPoint(u, v) {
  const x = clamp(Math.floor(u * pick.w), 0, pick.w - 1),
    y = clamp(Math.floor(v * pick.h), 0, pick.h - 1),
    a = [];
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) a.push(pick.data[clamp(y + j, 0, pick.h - 1) * pick.w + clamp(x + i, 0, pick.w - 1)]);
  return a.sort((p, q) => p - q)[4];
}
function toPhoto(e) {
  const x = e.clientX * dpr - rect[0],
    y = e.clientY * dpr - rect[1];
  if (!O || x < 0 || y < 0 || x >= rect[2] || y >= rect[3]) return null;
  return [(O.org[0] + (x / rect[2]) * O.vw) / O.w, (O.org[1] + (y / rect[3]) * O.vh) / O.h];
}
function pull(to, ms, done) {
  const from = S.foc,
    p = (v) => Math.pow(v / pick.hi, G),
    a = p(from),
    b = p(to),
    t0 = performance.now();
  anim = (t) => {
    const x = clamp((t - t0) / ms, 0, 1),
      e = x * x * x * (x * (6 * x - 15) + 10);
    S.foc = pick.hi * Math.pow(Math.max(0, a + (b - a) * e), 1 / G);
    if (x >= 1) {
      S.foc = to;
      anim = null;
      done?.();
    }
  };
}
/* ---------- the finder: five ways to aim ---------- */
const mid = (w, h, s) =>
    `<svg width="${w}" height="${h}" viewBox="${-w / 2} ${-h / 2} ${w} ${h}" style="left:${-w / 2}px;top:${-h / 2}px" fill="none" stroke="currentColor" stroke-width="2">${s}</svg>`,
  DOT = '<circle r="1.7" fill="currentColor" stroke="none"/>';
const FIND = [
  {
    id: 'brackets',
    n: 'Brackets',
    d: 'Classic autofocus frame. Green means sharp.',
    fm: 0,
    svg: mid(60, 40, '<path d="M-20-17h-8v34h8M20-17h8v34h-8"/>' + DOT),
  },
  {
    id: 'range',
    n: 'Rangefinder',
    d: 'Two images in the patch. They meet when the distance is right.',
    fm: 1,
    r: [46, 30],
    svg: mid(100, 68, '<rect x="-46" y="-30" width="92" height="60" rx="2" stroke-width="1.5"/>'),
  },
  {
    id: 'split',
    n: 'Split prism',
    d: 'Lines break and the collar shimmers until you are in focus.',
    fm: 2,
    r: [50, 50],
    svg: mid(108, 108, '<circle r="50" stroke-width="1.5"/><circle r="25" stroke-width="1" opacity=".7"/>'),
  },
  {
    id: 'loupe',
    n: 'Loupe',
    d: 'Magnifies 2.6 times and paints sharp edges green.',
    fm: 3,
    r: [88, 88],
    svg: mid(186, 186, '<circle r="88" stroke-width="2.5"/>' + DOT),
  },
  {
    id: 'subject',
    n: 'Subject box',
    d: 'Grows to fit whatever is under the pointer.',
    fm: 0,
    box: 1,
    svg: '<svg width="1" height="1" fill="none" stroke="currentColor" stroke-width="2"><path/>' + DOT + '</svg>',
  },
];
const fin = { k: 0, x: 0, y: 0, on: false, h: null, b: null, t: null, off: 0, key: '' },
  br = $('br'),
  tip = $('tip');
try {
  fin.k = clamp(+localStorage.getItem('frames.finder') || 0, 0, 4);
} catch (e) {}
const glyphs = [
  '<path d="M-20-15h-7v30h7M20-15h7v30h-7"/>' + DOT,
  '<rect x="-34" y="-21" width="68" height="42" rx="2"/><path d="M-9-12v24M3-12v24" stroke-width="5" opacity=".45"/>',
  '<circle r="25"/><circle r="13"/><path d="M-5-12V0M4 0v12" stroke-width="3"/><path d="M-13 0h26" stroke-width="1"/>',
  '<circle cx="-5" cy="-3" r="20"/><path d="M10 12l12 12" stroke-width="3"/><path d="M-5-10v14M-12-3h14" stroke-width="1.5"/>',
  '<path d="M-32-12v-10h10M22-22h10v10M32 12v10H22M-22 22h-10V12"/><path d="M-9 15c0-12 18-12 18 0M0-3a5 5 0 1 0 0-10 5 5 0 0 0 0 10" stroke-width="1.5"/>',
];
$('fins').append(
  ...FIND.map((q, i) => {
    const b = document.createElement('button');
    b.innerHTML = `<i><svg width="92" height="58" viewBox="-46 -29 92 58" fill="none" stroke="currentColor" stroke-width="2">${glyphs[i]}</svg></i><div><span>${q.n}</span><small>${q.d}</small></div>`;
    b.onclick = () => finder(i);
    return b;
  }),
);
function finder(i, quiet) {
  fin.k = i;
  br.innerHTML = FIND[i].svg;
  fin.b = null;
  document.querySelectorAll('#fins button').forEach((b, k) => (b.ariaPressed = k === i));
  if (!quiet) {
    try {
      localStorage.setItem('frames.finder', i);
    } catch (e) {}
    SFX.play('look');
    fin.x = fin.x || innerWidth / 2;
    fin.y = fin.y || innerHeight / 2;
    fin.on = true;
    fin.off = performance.now() + 1600;
  }
}
finder(fin.k, true);
/* everything joined to this point at about the same distance */
let exK = '',
  exV = null;
function extent(u, v) {
  const k = u + '|' + v + '|' + (clip ? clip.cur : job);
  if (k === exK) return exV;
  exK = k;
  return (exV = extent_(u, v));
}
function extent_(u, v) {
  const d = pick,
    st = Math.max(1, Math.ceil(Math.max(d.w, d.h) / 150)),
    W = Math.floor(d.w / st),
    H = Math.floor(d.h / st),
    X = clamp((u * W) | 0, 0, W - 1),
    Y = clamp((v * H) | 0, 0, H - 1),
    at = (i) => d.data[(((i / W) | 0) * st + (st >> 1)) * d.w + (i % W) * st + (st >> 1)],
    s = Y * W + X,
    z0 = at(s),
    seen = new Uint8Array(W * H),
    q = [s],
    xs = new Uint16Array(W),
    ys = new Uint16Array(H);
  seen[s] = 1;
  let n = 0;
  const ok = (a, i) => {
    if (seen[i]) return;
    const z = at(i);
    if (Math.abs(z - a) < 0.03 * a + 0.006 * d.hi && Math.abs(z - z0) < 0.13 * z0 + 0.012 * d.hi) {
      seen[i] = 1;
      q.push(i);
    }
  };
  while (q.length) {
    const i = q.pop(),
      x = i % W,
      y = (i / W) | 0,
      a = at(i);
    xs[x]++;
    ys[y]++;
    n++;
    if (x) ok(a, i - 1);
    if (x < W - 1) ok(a, i + 1);
    if (y) ok(a, i - W);
    if (y < H - 1) ok(a, i + W);
  }
  if (n > W * H * 0.36 || n < 6) return null;
  const lim = (a, m) => {
    let c = 0,
      l = 0,
      r = m - 1;
    for (let i = 0; i < m; i++) {
      c += a[i];
      if (c > n * 0.03) {
        l = i;
        break;
      }
    }
    c = 0;
    for (let i = m - 1; i >= 0; i--) {
      c += a[i];
      if (c > n * 0.03) {
        r = i + 1;
        break;
      }
    }
    return [l / m, r / m];
  };
  return [...lim(xs, W), ...lim(ys, H)];
}
const curN = () => (clip && clip.irisKey && clip.eN ? clip.eN : S.N);
function finTick(t) {
  if (!O || !pick) return;
  const f = FIND[fin.k];
  if (fin.off && t > fin.off && !drag) {
    fin.off = 0;
    if (!fin.mouse) fin.on = false;
  }
  const p = fin.on ? toPhoto({ clientX: fin.x, clientY: fin.y }) : null,
    h = p ? depthAtPoint(...p) : null;
  if (h !== hover) {
    hover = h;
    if (!clip || !clip.playing) drawF();
  }
  const ok = h != null && !anim && Math.abs(O.inv(h) - O.foc) * O.K < O.cocpx * 1.25 + 0.35;
  br.classList.toggle('on', !!p);
  br.classList.toggle('ok', ok);
  document.body.classList.toggle('fine', !!p && !!fin.mouse);
  if (!p) {
    fin.u = null;
    return;
  }
  br.style.transform = `translate(${fin.x}px,${fin.y}px)`;
  if (f.box) {
    const e = extent(...p),
      sx = (u) => (((u * O.w - O.org[0]) / O.vw) * rect[2] + rect[0]) / dpr - fin.x,
      sy = (v) => (((v * O.h - O.org[1]) / O.vh) * rect[3] + rect[1]) / dpr - fin.y;
    let g = e ? [sx(e[0]) - 7, sx(e[1]) + 7, sy(e[2]) - 7, sy(e[3]) + 7] : [-30, 30, -22, 22];
    if (g[1] - g[0] < 44) {
      const m = (g[0] + g[1]) / 2;
      g[0] = m - 22;
      g[1] = m + 22;
    }
    if (g[3] - g[2] < 36) {
      const m = (g[2] + g[3]) / 2;
      g[2] = m - 18;
      g[3] = m + 18;
    }
    const A = g.map((v, i) => v + (i < 2 ? fin.x : fin.y));
    fin.b = fin.b ? fin.b.map((v, i) => v + (A[i] - v) * 0.28) : A;
    const [a, b, c, d] = fin.b.map((v, i) => v - (i < 2 ? fin.x : fin.y)),
      L = Math.min(16, (b - a) / 3, (d - c) / 3);
    br.querySelector('path').setAttribute(
      'd',
      `M${a} ${c + L}V${c}H${a + L}M${b - L} ${c}H${b}V${c + L}M${b} ${d - L}V${d}H${b - L}M${a + L} ${d}H${a}V${d - L}`,
    );
  }
  if (f.fm && !cmp && S.mode !== 2 && !full && !document.body.classList.contains('idle')) {
    const R = f.r.map((v) => v * dpr),
      k = O.vw / rect[2];
    fin.u = {
      fm: f.fm,
      fp: [fin.x * dpr - rect[0], fin.y * dpr - rect[1]],
      fr: R,
      fs: clamp(((O.inv(h) - O.foc) * O.K * 2) / k, -0.9 * R[0], 0.9 * R[0]),
    };
  } else fin.u = null;
}
function mark() {
  br.classList.remove('hit');
  void br.offsetWidth;
  br.classList.add('hit');
}
const locked = () => SFX.play('lock', clamp(fx(O.foc), 0, 1));
let drag = null;
const PULL = 380;
cv.addEventListener('pointerdown', (e) => {
  if (e.button || !scene || !pick) return;
  SFX.wake();
  panels();
  const p = toPhoto(e);
  if (!p) return;
  cv.setPointerCapture(e.pointerId);
  fin.x = e.clientX;
  fin.y = e.clientY;
  fin.on = true;
  fin.mouse = e.pointerType !== 'touch';
  fin.off = fin.mouse ? 0 : performance.now() + 1400;
  drag = { y: e.clientY, y0: e.clientY, x: e.clientX, N: curN(), on: false };
  const d = depthAtPoint(...p);
  mark();
  if (clip) {
    if (clip.n < 1) return;
    const c = clip,
      live = c.playing;
    /* while it plays, the pull starts now and lands a moment later, like a real puller answering a call */
    const k = putKey(
      { u: p[0], v: p[1], d, follow: true, f: c.cur },
      live ? Math.min(c.n - 1, c.cur + Math.max(2, Math.round(c.livePull * c.fps))) : c.cur,
    );
    if (live) k.pull = c.livePull;
    else
      pull(d, PULL, () => {
        locked();
        applyFocus();
        redraw();
      });
    return;
  }
  SFX.play('press');
  pull(d, PULL, locked);
});
cv.addEventListener('pointermove', (e) => {
  wake();
  if (drag) {
    const dy = drag.y - e.clientY;
    if (!drag.on && Math.abs(dy) > 7 && !S.lens.fix) {
      drag.on = true;
      drag.y = e.clientY;
      return;
    }
    if (drag.on) {
      const m = S.lens.set[S.fi][1];
      setStop(clamp(drag.N * Math.pow(2, -dy / 95), m, SN));
      tip.textContent = stopT(curN());
      tip.style.left = drag.x + (fin.k === 3 ? 100 : 62) + 'px';
      tip.style.top = drag.y0 + 'px';
      tip.style.marginTop = '-11px';
      tip.className = 'on';
      redraw();
    }
    return;
  }
  fin.x = e.clientX;
  fin.y = e.clientY;
  fin.mouse = e.pointerType !== 'touch';
  if (fin.mouse) {
    fin.on = true;
    fin.off = 0;
  }
});
const up = () => {
  if (!drag) return;
  drag = null;
  tip.className = '';
  if (clip) drawTL();
};
cv.addEventListener('pointerup', up);
cv.addEventListener('pointercancel', up);
cv.addEventListener('pointerleave', () => {
  if (!drag) {
    fin.on = false;
  }
});
/* turning the ring by hand: in a clip this writes a key at the playhead */
function ride() {
  const c = clip;
  if (!c) return;
  c.riding = true;
  clearTimeout(c.rt);
  c.rt = setTimeout(() => {
    if (clip !== c) return;
    c.riding = false;
    const k = putKey({ u: null, v: null, d: S.foc, follow: false }, c.cur);
    if (c.playing) k.pull = 0.3;
    else applyFocus();
    redraw();
  }, 320);
}
cv.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (!scene) return;
    anim = null;
    const d = fxi(clamp(fx(O.foc) - e.deltaY * 0.00022, 0, 1));
    setFoc(d);
    ride();
    wake();
  },
  { passive: false },
);
function setFoc(inv) {
  /* seen distance back to scene depth */ const z = 1 / Math.max(inv, 1e-5) - O.D;
  S.foc = clamp(1 / (Math.max(z, 1 / (S.a * pick.max * 1.3)) * S.a), 0, pick.max * 1.3);
  redraw();
}
function slider(c, fn, step) {
  let on = false;
  const go = (e) => {
    const r = c.getBoundingClientRect();
    fn(clamp((e.clientX - r.left) / r.width, 0, 1));
  };
  c.addEventListener('pointerdown', (e) => {
    if (!scene) return;
    on = true;
    anim = null;
    c.setPointerCapture(e.pointerId);
    go(e);
  });
  c.addEventListener('pointermove', (e) => on && go(e));
  c.addEventListener('pointerup', () => (on = false));
  c.addEventListener('pointercancel', () => (on = false));
  c.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (d && scene) {
      e.preventDefault();
      e.stopPropagation();
      anim = null;
      step(d);
    }
  });
}
slider(
  $('fsc'),
  (x) => {
    setFoc(x > 0.995 ? 1e-5 : fxi(x));
    ride();
  },
  (d) => {
    setFoc(fxi(clamp(fx(O.foc) + d * 0.006, 0, 1)));
    ride();
  },
);
const nudge = (d) => {
  if (S.lens.fix) return;
  setStop(clamp(curN() * Math.pow(2, d / 3), S.lens.set[S.fi][1], SN));
  redraw();
};
slider(
  $('ssc'),
  (x) => {
    if (S.lens.fix) return;
    setStop(sxi(x));
    redraw();
  },
  nudge,
);

/* ---------- panels ---------- */
const P = { openB: 'openP', optB: 'optP', finB: 'finP', pulB: 'pulP', expB: 'expP', camB: 'camP', lensB: 'lensP' };
function panels(id) {
  if (id) SFX.play('look');
  for (const b in P) {
    const s = b === id && $(P[b]).hidden;
    $(P[b]).hidden = !s;
    $(b).ariaExpanded = s;
  }
  if (id === 'expB' && scene) {
    const o = exportSize();
    $('expT').textContent = `${o.w} × ${o.h} pixels, traced with ${XS} rays per pixel.`;
    if (clip) {
      const c = clip,
        k = Math.min(1, 3840 / Math.max(c.vw, c.vh)),
        o = O,
        t = S.field === 'true';
      $('vidT').textContent = c.done
        ? `${Math.round((c.vw * k * (t ? o.vw / o.w : 1)) / 2) * 2} × ${Math.round((c.vh * k * (t ? o.vh / o.h : 1)) / 2) * 2}, ${+c.fps.toFixed(2)} fps MP4${c.au ? ', original sound kept' : ''}. Every frame is traced with 128 rays per pixel.`
        : 'Ready once every frame has been measured.';
      $('vidB').disabled = !c.done;
    }
  }
}
for (const b in P) $(b).onclick = () => panels(b);
$('cams').append(
  ...CAMERAS.map((c) => {
    const b = document.createElement('button'),
      k = 0.98;
    b.innerHTML = `<div class="g"><i style="width:${Math.max(6, c.w * k)}px;height:${Math.max(5, c.h * k)}px"></i></div><div><span></span><small></small></div>`;
    b.querySelector('span').textContent = c.n;
    b.querySelector('small').textContent = `${c.f}, ${c.w} × ${c.h}`;
    b.onclick = () => {
      SFX.play('body');
      S.cam = c;
      lensUI();
      redraw();
    };
    return b;
  }),
);
function glyph(c, l) {
  const x = c.getContext('2d');
  c.width = 208;
  c.height = 104;
  x.scale(2, 2);
  const im = x.createImageData(208, 104),
    q = 1.7;
  const put = (cx, R, fx_, q) => {
    const ro = q < 1.02 ? 1 : (l.cv ?? 1),
      ce = (l.ce || 0) * q;
    for (let y = 0; y < 104; y++)
      for (let i = 0; i < 104; i++) {
        const X = ((i - 52) / R) * (l.sq || 1),
          Y = (y - 52) / R,
          r = Math.hypot(X, Y),
          t = Math.atan2(Y, X);
        let e = 1;
        if (l.bl > 2) {
          const g = 6.28318 / l.bl,
            m = ((((t + 0.3) % g) + g) % g) - g / 2;
          e = ro + ((1 - ro) * Math.cos(g / 2)) / Math.cos(m);
        }
        let a = clamp((e - r) * R * 0.7, 0, 1);
        if (l.ob) a *= clamp((r - l.ob) * R * 0.7, 0, 1);
        const d = Math.hypot(X + fx_ * ce * 0.75, Y + fx_ * ce * 0.45);
        a *= clamp((1.02 * q - d) * R * 0.7, 0, 1);
        let w = 0.6 * (1 + (l.sa || 0) * (2.2 * r ** 4 - 0.733));
        if (l.ap) w *= 1.3 * Math.exp(-l.ap * r * r);
        const k = (y * 208 + i + cx) * 4,
          v = a * w;
        if (v > 0) {
          const f = (l.ca || 0) * 0.5 * (2 * r * r - 1);
          im.data[k] = 255 * clamp(v * (1 + f * 0.9) * 1.05, 0, 1);
          im.data[k + 1] = 255 * clamp(v * (1 - f) * 0.98, 0, 1);
          im.data[k + 2] = 255 * clamp(v * (1 + f * 0.8) * 0.86, 0, 1);
          im.data[k + 3] = 255;
        }
      }
  };
  put(0, 44, 0, 1);
  put(104, 44, l.fix || l.cv >= 0.8 ? 1 : 0, l.fix || l.cv >= 0.8 ? 1 : q);
  x.putImageData(im, 0, 0);
}
$('lenses').append(
  ...LENSES.map((l) => {
    const b = document.createElement('button');
    b.innerHTML = '<canvas></canvas><div><span></span><small></small></div>';
    b.querySelector('span').textContent = l.mk + ' ' + l.n;
    b.querySelector('small').textContent = l.d;
    glyph(b.querySelector('canvas'), l);
    b.onclick = () => setLens(l);
    return b;
  }),
);
function seg(id, key, fn) {
  const u = () =>
    $(id)
      .querySelectorAll('button')
      .forEach((b) => (b.ariaPressed = b.dataset.v === S[key]));
  $(id).onclick = (e) => {
    const v = e.target.dataset?.v;
    if (v) {
      S[key] = v;
      u();
      fn?.();
      hist = null;
      redraw();
    }
  };
  u();
}
seg('field', 'field');
seg('unit', 'unit', () => marks());
const rng = (id, get, set, txt) => {
  const i = $(id),
    o = $(id + 'O'),
    u = () => {
      i.value = get();
      o.textContent = txt(get());
    };
  i.oninput = () => {
    set(+i.value);
    o.textContent = txt(+i.value);
    redraw();
  };
  u();
  return u;
};
const uEq = rng(
  'eq',
  () => S.eq,
  (v) => {
    S.eq = v;
  },
  (v) => v + ' mm equiv.',
);
rng(
  'chr',
  () => S.chr * 100,
  (v) => (S.chr = v / 100),
  (v) => (v ? v + '%' : 'none'),
);
rng(
  'hi',
  () => S.hi * 100,
  (v) => (S.hi = v / 100),
  (v) => (v ? v + '%' : 'off'),
);
rng(
  'dur',
  () => S.dur,
  (v) => (S.dur = v),
  (v) => v.toFixed(1) + ' s',
);
rng(
  'snd',
  () => Math.round(SFX.vol * 100),
  (v) => (SFX.vol = v / 100),
  (v) => (v ? v + '%' : 'off'),
);
$('snd').onchange = () => SFX.play('lock');
$('tape').onchange = () => {
  let v = +$('tape').value;
  if (!(v > 0) || !O) return;
  if (S.unit === 'ft') v *= FT;
  const c = v / O.s;
  S.a /= c;
  if (clip) clip.a = clip.tape = S.a;
  hist = null;
  redraw();
  marks();
};
$('depB').onclick = () => {
  S.mode = S.mode === 2 ? 0 : 2;
  $('depB').ariaPressed = S.mode === 2;
  redraw(0);
};
let cmp = false;
const setCmp = (v) => {
  if (cmp !== v) {
    cmp = v;
    view.done = false;
    dirty = true;
  }
};
$('cmpB').addEventListener('pointerdown', () => setCmp(true));
addEventListener('pointerup', () => setCmp(false));
/* reframe */
{
  const m = $('mini');
  let g = null;
  m.addEventListener('pointerdown', (e) => {
    g = 1;
    m.setPointerCapture(e.pointerId);
    mv(e);
  });
  const mv = (e) => {
    const r = m.getBoundingClientRect();
    S.cx = clamp((e.clientX - r.left) / r.width, O.vw / 2 / O.w, 1 - O.vw / 2 / O.w);
    S.cy = clamp((e.clientY - r.top) / r.height, O.vh / 2 / O.h, 1 - O.vh / 2 / O.h);
    redraw();
  };
  m.addEventListener('pointermove', (e) => g && mv(e));
  m.addEventListener('pointerup', () => (g = null));
}
const thumb = () => {
  const k = 336 / photo.width,
    c = document.createElement('canvas');
  c.width = 336;
  c.height = Math.round(photo.height * k);
  c.getContext('2d').drawImage(photo, 0, 0, c.width, c.height);
  $('mini').style.backgroundImage = `url(${c.toDataURL('image/jpeg', 0.8)})`;
  $('mini').style.aspectRatio = c.width + '/' + c.height;
};

/* ---------- focus pull ---------- */
function marks() {
  $('aB').className = S.A != null ? 'set' : '';
  $('bB').className = S.B != null ? 'set' : '';
  const d = (v) => (v == null || !O ? 'not set' : dist(1 / O.inv(v)));
  $('aT').textContent = d(S.A);
  $('bT').textContent = d(S.B);
  const k = S.A != null && S.B != null;
  $('plyB').disabled = !k;
  $('mp4B').disabled = !k;
  if (O && hist) drawF();
}
const setA = () => {
    if (!scene) return;
    S.A = S.foc;
    marks();
    say('A set at ' + dist(O.s));
  },
  setB = () => {
    if (!scene) return;
    S.B = S.foc;
    marks();
    say('B set at ' + dist(O.s));
  };
$('aB').onclick = $('aB2').onclick = setA;
$('bB').onclick = $('bB2').onclick = setB;
const play = () => {
  if (S.A == null || S.B == null) return;
  S.foc = S.A;
  redraw();
  setTimeout(() => pull(S.B, S.dur * 1000), 260);
};
$('plyB').onclick = play;

/* ---------- export ---------- */
const XS = 1024;
async function save(blob, file) {
  file = file.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
  say('Saved ' + file);
}
function exportSize() {
  const lim = Math.min(8192, E.maxTex),
    pw = clip ? clip.vw : photo.width,
    ph = clip ? clip.vh : photo.height,
    k = Math.min(1, lim / Math.max(pw, ph), Math.sqrt(40e6 / (pw * ph))),
    W0 = Math.round(pw * k),
    H0 = Math.round(ph * k),
    o = optics();
  return { W0, H0, w: Math.round((o.vw / o.w) * W0), h: Math.round((o.vh / o.h) * H0) };
}
const tick = () =>
  new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => r();
    c.port2.postMessage(0);
  });
async function gpuDone() {
  const g = E.g,
    s = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
  g.flush();
  for (;;) {
    const r = g.clientWaitSync(s, 0, 0);
    if (r === g.CONDITION_SATISFIED || r === g.ALREADY_SIGNALED || r === g.WAIT_FAILED) break;
    await tick();
  }
  g.deleteSync(s);
}
/* traces any size tile by tile into 16-bit RGB */
async function still(sc, w, h, rays, onp, keep) {
  const g = E.g,
    out = new Uint16Array(w * h * 3),
    old = scene;
  scene = sc;
  const o = optics();
  scene = old;
  const px = o.vw / w,
    T = Math.max(w, h) <= 1280 ? 1280 : 896;
  let n = 0;
  const tot = Math.ceil(w / T) * Math.ceil(h / T);
  let spp = 8;
  E.remap(sc, { scale: o.scale, dolly: o.D, zmin: o.zmin });
  for (let y = 0; y < h; y += T)
    for (let x = 0; x < w; x += T) {
      const tw = Math.min(T, w - x),
        th = Math.min(T, h - y);
      const P0 = 2,
        X0 = Math.max(0, x - P0),
        Y0 = Math.max(0, y - P0),
        X1 = Math.min(w, x + tw + P0),
        Y1 = Math.min(h, y + th + P0),
        cw = X1 - X0,
        ch = Y1 - Y0;
      const t = E.target(cw, ch);
      const oo = { ...o, px, off: [X0, Y0] };
      let done = 0,
        f = 0;
      while (done < rays) {
        const t0 = performance.now();
        E.trace(sc, t, oo, f, spp, 1);
        f++;
        done += spp;
        await gpuDone();
        const ms = performance.now() - t0;
        if (f === 1 && ms < 40 && spp < 64) {
          /* restart this tile with bigger batches */ spp = Math.min(64, spp * 2);
          f = 0;
          done = 0;
        }
      }
      E.resolve(t, done);
      const R = E.tex(cw, ch, g.RGBA32F),
        fb = E.fbo(R);
      E.show(
        sc,
        t,
        {
          ...o,
          px,
          org: [o.org[0] + X0 * px, o.org[1] + Y0 * px],
          rect: [0, 0],
          rsize: [cw, ch],
          asc: [1, 1],
          mode: 0,
          dith: 0,
          off: [0, 0],
        },
        fb,
        cw,
        ch,
        0,
      );
      const a = new Float32Array(cw * ch * 4);
      g.readPixels(0, 0, cw, ch, g.RGBA, g.FLOAT, a);
      g.deleteTexture(R);
      g.deleteFramebuffer(fb);
      for (let j = 0; j < th; j++)
        for (let i = 0; i < tw; i++) {
          const s = ((j + y - Y0) * cw + i + x - X0) * 4,
            d = ((y + j) * w + x + i) * 3;
          out[d] = a[s] * 65535 + 0.5;
          out[d + 1] = a[s + 1] * 65535 + 0.5;
          out[d + 2] = a[s + 2] * 65535 + 0.5;
        }
      onp?.(++n / tot);
    }
  return out;
}
function to8(a, w, h) {
  const c = new OffscreenCanvas(w, h),
    x = c.getContext('2d'),
    im = x.createImageData(w, h),
    d = im.data;
  let r = 1;
  for (let i = 0, j = 0, k = 0; i < w * h; i++) {
    for (let q = 0; q < 3; q++) {
      /* triangular dither: smooth gradients, no banding */ r = (r * 1664525 + 1013904223) | 0;
      const n = (((r >>> 8) & 0xffff) + ((r >>> 16) & 0xffff)) / 65536 - 1;
      d[k++] = clamp(a[j++] / 257 + 0.5 + n * 0.5, 0, 255) | 0;
    }
    d[k++] = 255;
  }
  x.putImageData(im, 0, 0);
  return c;
}
function tiff16(a, w, h) {
  const n = w * h * 6,
    H = 8 + 2 + 12 * 12 + 4 + 6 + 16 + 0,
    b = new ArrayBuffer(H + 16 + n),
    v = new DataView(b),
    off = H + 16;
  let p = 0;
  v.setUint16(0, 0x4949);
  v.setUint16(2, 42, true);
  v.setUint32(4, 8, true);
  v.setUint16(8, 12, true);
  p = 10;
  const ex = 10 + 144 + 4;
  const e = (t, y, c, x) => {
    v.setUint16(p, t, true);
    v.setUint16(p + 2, y, true);
    v.setUint32(p + 4, c, true);
    if (y === 3 && c === 1) v.setUint16(p + 8, x, true);
    else v.setUint32(p + 8, x, true);
    p += 12;
  };
  e(256, 4, 1, w);
  e(257, 4, 1, h);
  e(258, 3, 3, ex);
  e(259, 3, 1, 1);
  e(262, 3, 1, 2);
  e(273, 4, 1, off);
  e(277, 3, 1, 3);
  e(278, 4, 1, h);
  e(279, 4, 1, n);
  e(282, 5, 1, ex + 6);
  e(283, 5, 1, ex + 14);
  e(296, 3, 1, 2);
  for (let i = 0; i < 3; i++) v.setUint16(ex + i * 2, 16, true);
  v.setUint32(ex + 6, 300, true);
  v.setUint32(ex + 10, 1, true);
  v.setUint32(ex + 14, 300, true);
  v.setUint32(ex + 18, 1, true);
  const u = new Uint8Array(b);
  u.set(new Uint8Array(a.buffer, a.byteOffset, n), off);
  return new Blob([b], { type: 'image/tiff' });
}
const crcT = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
async function png16(a, w, h) {
  const raw = new Uint8Array(h * (w * 2 + 1));
  for (let y = 0, p = 0, i = 0; y < h; y++) {
    raw[p++] = 0;
    for (let x = 0; x < w; x++, i++) {
      raw[p++] = a[i] >> 8;
      raw[p++] = a[i] & 255;
    }
  }
  const z = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  );
  const ch = (t, d) => {
    const b = new Uint8Array(12 + d.length),
      v = new DataView(b.buffer);
    v.setUint32(0, d.length);
    for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i);
    b.set(d, 8);
    let c = ~0;
    for (let i = 4; i < 8 + d.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
    v.setUint32(8 + d.length, ~c >>> 0);
    return b;
  };
  const hd = new Uint8Array(13),
    v = new DataView(hd.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  hd[8] = 16;
  return new Blob(
    [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', hd), ch('IDAT', z), ch('IEND', new Uint8Array(0))],
    { type: 'image/png' },
  );
}
async function native(W0, H0) {
  if (W0 <= scene.w) return [scene, false];
  const s = E.build(surf(photo, W0, H0), W0, H0, depthRaw, fills);
  E.slim(s);
  return [s, true];
}
const label = () =>
  `${name}${clip ? ' ' + tc(clip.cur).replace(/[:.]/g, '-') : ''} ${S.lens.n} ${S.lens.set[S.fi][0]}mm ${stopT(O.N).replace('/', '')}`;
async function work(txt, fn) {
  if (busy) return;
  while (!poll()) await tick();
  anim = null;
  busy = true;
  if (clip) pause();
  panels();
  say(txt, 9e5);
  try {
    await fn();
  } catch (e) {
    console.error(e);
    say('Export failed: ' + e.message, 8000);
  }
  busy = false;
  prog(1);
  if (clip) seek(clip.want, true);
  redraw();
}
document.querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => scene && photo && exportStill(b.dataset.x)));
function exportStill(x) {
  return work('Rendering at full resolution', async () => {
    if (x === 'depth') {
      const g = E.g,
        a = new Uint16Array(scene.w * scene.h),
        f = new Float32Array(scene.w * scene.h * 4);
      g.bindFramebuffer(g.FRAMEBUFFER, scene.B[0]);
      g.readBuffer(g.COLOR_ATTACHMENT2);
      g.readPixels(0, 0, scene.w, scene.h, g.RGBA, g.FLOAT, f);
      g.readBuffer(g.COLOR_ATTACHMENT0);
      for (let i = 0; i < a.length; i++) a[i] = clamp(f[i * 4] / depthRaw.max, 0, 1) * 65535;
      return save(await png16(a, scene.w, scene.h), name + ' depth.png');
    }
    const o = exportSize(),
      was = photo;
    if (clip && clip.vw > photo.width) {
      const w = await new Mediabunny.CanvasSink(clip.tr, { width: clip.vw, height: clip.vh, fit: 'fill' }).getCanvas(
        clip.ts[clip.cur] + 1e-4,
      );
      if (w) photo = w.canvas;
    }
    const [s, own] = await native(o.W0, o.H0);
    photo = was;
    let a;
    try {
      a = await still(s, o.w, o.h, XS, prog);
    } finally {
      if (own) E.free(s);
    }
    if (x === 'tif') SFX.play('shutter');
    if (x === 'tif') return save(tiff16(a, o.w, o.h), label() + '.tif');
    const c = to8(a, o.w, o.h);
    SFX.play('shutter');
    return save(
      await c.convertToBlob({ type: x === 'png' ? 'image/png' : 'image/jpeg', quality: 0.96 }),
      label() + (x === 'png' ? '.png' : '.jpg'),
    );
  });
}
$('vidB').onclick = () => work('Rendering', exportVideo);
$('mp4B').onclick = () =>
  work('Rendering the focus pull', async () => {
    if (!window.VideoEncoder) throw Error('this browser has no video encoder');
    const o = optics(),
      k = Math.min(1, Math.min(3840, scene.w) / Math.max(o.vw, o.vh)),
      w = Math.round((o.vw * k) / 2) * 2,
      h = Math.round((o.vh * k) / 2) * 2,
      fps = 24,
      hold = Math.round(fps * 0.5),
      n = Math.round(S.dur * fps),
      tot = n + hold * 2;
    const M = Mediabunny,
      q = { width: w, height: h, bitrate: Math.round(w * h * fps * 0.45) },
      codec = await M.getFirstEncodableVideoCodec(new M.Mp4OutputFormat().getSupportedVideoCodecs(), q);
    if (!codec) throw Error('no encoder for this size');
    const mo = new M.Output({
        format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }),
        target: new M.BufferTarget(),
      }),
      vs = new M.VideoSampleSource({ codec, bitrate: q.bitrate, keyFrameInterval: 1, latencyMode: 'quality' });
    mo.addVideoTrack(vs, { frameRate: fps });
    await mo.start();
    const p = (v) => Math.pow(v / pick.hi, G),
      a = p(S.A),
      b = p(S.B),
      was = S.foc;
    let last = null;
    for (let i = 0; i < tot; i++) {
      const x = clamp((i - hold) / n, 0, 1),
        e = x * x * x * (x * (6 * x - 15) + 10);
      S.foc = pick.hi * Math.pow(Math.max(0, a + (b - a) * e), 1 / G);
      if (!last || (i > hold && i <= hold + n)) last = to8(await still(scene, w, h, 256), w, h);
      const f = new M.VideoSample(last, { timestamp: i / fps, duration: 1 / fps });
      await vs.add(f);
      f.close();
      prog((i + 1) / tot);
    }
    vs.close();
    await mo.finalize();
    S.foc = was;
    SFX.play('ready');
    await save(new Blob([mo.target.buffer], { type: 'video/mp4' }), name + ' focus pull.mp4');
  });

/* ---------- your own depth map ---------- */
async function readMap(f) {
  const b = new Uint8Array(await f.arrayBuffer()),
    v = new DataView(b.buffer);
  if (v.getUint32(0) === 0x89504e47 && b[24] === 16 && b[28] === 0) {
    const w = v.getUint32(16),
      h = v.getUint32(20),
      t = b[25],
      n = { 0: 1, 2: 3, 4: 2, 6: 4 }[t];
    let p = 8;
    const id = [];
    while (p < b.length) {
      const l = v.getUint32(p),
        c = String.fromCharCode(...b.subarray(p + 4, p + 8));
      if (c === 'IDAT') id.push(b.subarray(p + 8, p + 8 + l));
      p += 12 + l;
    }
    const r = new Uint8Array(
        await new Response(new Blob(id).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
      ),
      bp = n * 2,
      st = w * bp,
      d = new Float32Array(w * h);
    let q = new Uint8Array(st);
    for (let y = 0; y < h; y++) {
      const o = y * (st + 1),
        ft = r[o],
        c = r.subarray(o + 1, o + 1 + st);
      for (let i = 0; i < st; i++) {
        const A = i >= bp ? c[i - bp] : 0,
          B = q[i],
          C = i >= bp ? q[i - bp] : 0;
        let k = 0;
        if (ft === 1) k = A;
        else if (ft === 2) k = B;
        else if (ft === 3) k = (A + B) >> 1;
        else if (ft === 4) {
          const e = A + B - C,
            x = Math.abs(e - A),
            yy = Math.abs(e - B),
            z = Math.abs(e - C);
          k = x <= yy && x <= z ? A : yy <= z ? B : C;
        }
        c[i] = c[i] + k;
      }
      q = c;
      for (let x = 0; x < w; x++) d[y * w + x] = ((c[x * bp] << 8) | c[x * bp + 1]) / 65535;
    }
    return { data: d, w, h, max: 1 };
  }
  const bm = await createImageBitmap(new Blob([b])),
    c = surf(bm, bm.width, bm.height),
    px = pixels(c),
    d = new Float32Array(bm.width * bm.height);
  for (let i = 0; i < d.length; i++) d[i] = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 765;
  return { data: d, w: bm.width, h: bm.height, max: 1 };
}
$('mapB').onclick = () => $('mapF').click();
$('mapF').onchange = async () => {
  const f = $('mapF').files[0];
  $('mapF').value = '';
  if (!f || !photo || !depthRaw) return;
  const j = ++job;
  try {
    const d = await readMap(f);
    const m = align(d, depthRaw);
    if (m <= 0) return say('This map does not match the photo');
    const src = surf(photo, scene.w, scene.h);
    adopt(E.build(src, scene.w, scene.h, d), d);
    S.foc = clamp(S.foc, 0, pick.max);
    redraw();
    say('Using your depth map');
    panels();
    await needAI();
    await doFill(src, scene.w, scene.h, j);
  } catch (e) {
    console.warn(e);
    say('Could not read that depth map');
  }
};

/* ---------- small things ---------- */
let sayT = 0;
function say(t, ms = 2200) {
  const s = $('say');
  clearTimeout(sayT);
  if (!t) {
    s.className = '';
    return;
  }
  s.textContent = t;
  s.className = ms >= 1e9 ? 'on bad' : 'on';
  sayT = setTimeout(() => (s.className = ''), ms);
}
function prog(v) {
  const b = $('bar').style;
  b.opacity = 1;
  b.transform = `scaleX(${v})`;
  if (v >= 1)
    setTimeout(() => {
      b.opacity = 0;
      setTimeout(() => (b.transform = 'scaleX(0)'), 600);
    }, 250);
}
let idT = 0;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idT);
  idT = setTimeout(() => {
    if (
      Object.values(P).every((p) => $(p).hidden) &&
      !document.querySelector('header:hover,#deck:hover,#mini:hover') &&
      !busy &&
      (!clip || (clip.playing && full))
    )
      document.body.classList.add('idle');
  }, 4200);
}
addEventListener('pointermove', wake);
addEventListener('keydown', wake);
const okF = (f) => f.type.startsWith('image/') || isVideo(f),
  take = (f) => {
    if (!f) return say('Drop a photo or a video');
    openFile(f).then(() => {
      if (!clip) thumb();
    });
  };
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('button');
  if (b && e.detail) b.blur();
});
$('fileB').onclick = () => $('file').click();
$('file').onchange = () => {
  take($('file').files[0]);
  $('file').value = '';
};
addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('drag');
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('drag');
});
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drag');
  take([...e.dataTransfer.files].find(okF));
});
addEventListener('paste', (e) => {
  take([...e.clipboardData.files].find(okF));
});
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (e.target.matches('input:not([type=range])')) return;
  if ((e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    return undo();
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === ' ') {
    if (e.target.matches('button')) return;
    e.preventDefault();
    if (e.repeat) return;
    return clip ? (clip.playing ? pause() : playClip()) : setCmp(true);
  }
  if (k === 'escape') {
    if (full) setFull(false);
    return panels();
  }
  if (k === 'f' && clip) return setFull(!full);
  if (!scene || busy) return;
  if (k >= '1' && k <= '5' && k.length === 1) finder(k - 1);
  else if (k === 'd') $('depB').click();
  else if (k === 'o') $('file').click();
  else if (k === '[' || k === 'arrowdown') nudge(-1);
  else if (k === ']' || k === 'arrowup') nudge(1);
  else if (clip) {
    if (k === 'delete' || k === 'backspace') delKey();
    else if (k === 'arrowleft' || k === 'arrowright') {
      e.preventDefault();
      const d = k === 'arrowleft' ? -1 : 1;
      e.shiftKey ? jump(d) : step(d);
    } else if (k === ',' || k === '.') step(k === ',' ? -1 : 1);
  } else if (k === 'a') setA();
  else if (k === 'b') setB();
  else if (k === 'p') play();
  else if (k === 'arrowleft' || k === 'arrowright') {
    anim = null;
    setFoc(fxi(clamp(fx(O.foc) + (k === 'arrowleft' ? -0.006 : 0.006), 0, 1)));
  }
});
addEventListener('keyup', (e) => {
  if (e.key === ' ') setCmp(false);
});
cv.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  E = null;
  say('The graphics card stopped responding. Close and reopen the browser, then open Frames again.', 1e9);
});

/* ---------- sample photos ---------- */
async function sample(i) {
  closeClip();
  const q = SAMPLES[i];
  panels();
  const j = ++job;
  prog(0.05);
  const [b, z, fl] = await Promise.all([
    asset(q.id + '.jpg'),
    asset(q.id + '.dep'),
    asset(q.id + '.fil').then(async (a) =>
      Promise.all(
        JSON.parse(new TextDecoder().decode(a)).map(async (f) => {
          const m = await createImageBitmap(await (await fetch(f.s)).blob()),
            c = new OffscreenCanvas(f.w, f.h),
            x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(m, 0, 0);
          return { t: f.t, w: f.w, h: f.h, data: new Uint8Array(x.getImageData(0, 0, f.w, f.h).data.buffer) };
        }),
      ),
    ),
  ]);
  if (j !== job) return;
  name = q.id;
  const bm = await createImageBitmap(new Blob([b], { type: 'image/jpeg' }), { premultiplyAlpha: 'none' }),
    u = new Uint16Array(await gunzip(z)),
    d = new Float32Array(u.length);
  for (let k = 0; k < u.length; k++) d[k] = (u[k] / 65535) * q.max;
  S.eq = q.eq;
  uEq();
  const done = setPhoto(bm, j, {
    fills: fl,
    depth: { data: d, w: q.dw, h: q.dh, max: q.max },
    set() {
      S.cam = CAMERAS.find((c) => c.id === q.cam);
      S.lens = LENSES.find((l) => l.id === q.lens);
      S.a = calibrate();
      const f = depthAtPoint(...q.at);
      S.fi = S.lens.set.findIndex((s) => s[0] === q.f);
      lensUI();
      intro(f);
    },
  });
  thumb();
  await done;
}
$('shots').append(
  ...SAMPLES.map((q, i) => {
    const b = document.createElement('button');
    b.title = q.t;
    b.ariaLabel = q.t;
    b.style.backgroundImage = `url(${q.th})`;
    b.onclick = () => {
      SFX.play('open');
      sample(i);
    };
    return b;
  }),
);
$('cred').textContent =
  'Samples: ' +
  SAMPLES.map((s) => s.by)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(', ') +
  ' (CC BY-SA 3.0 or later). ';
$('cred').append(
  document.createElement('br'),
  Object.assign(document.createElement('a'), {
    href: 'https://github.com/Singularytree/frames',
    target: '_blank',
    rel: 'noopener',
    textContent: 'Frames by Singularitree, open source',
    style: 'color:#fff',
  }),
);
/* starts once video.js is in */
function boot() {
  lensUI();
  wake();
  say('Starting', 6e4);
  /* let the window appear before the graphics card gets to work */
  requestAnimationFrame(() =>
    setTimeout(() => {
      try {
        E = new Engine(cv);
      } catch (e) {
        E = null;
        console.error(e);
        return say(e.message, 1e9);
      }
      say('');
      requestAnimationFrame(loop);
      document.fonts?.ready.then(() => O && (drawF(), drawS()));
      sample(0)
        .then(() =>
          setTimeout(() => {
            if (!clip)
              needAI().catch((e) => {
                console.error(e);
                aiReady = null;
              });
          }, 2500),
        )
        .catch((e) => {
          console.error(e);
          say(e.message, 9000);
        });
    }, 30),
  );
}
