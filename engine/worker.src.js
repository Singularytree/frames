/* Frames: depth and fill worker (readable source of worker.js)
   Copyright 2026 Singularitree. Licensed under the Apache License 2.0, see LICENSE and NOTICE.
   https://github.com/Singularytree/frames */
/* Runs beside the page: depth from one photo, and what lies behind each object. `ort` is prepended. */
let depth,
  fill,
  ep = 'wasm';
const post = (m, t) => postMessage(m, t || []);
async function mk(buf) {
  const o = {
    executionProviders: ep === 'webgpu' ? ['webgpu'] : ['wasm'],
    graphOptimizationLevel: 'all',
    logSeverityLevel: 3,
  };
  return ort.InferenceSession.create(buf, o);
}
async function runDepth(rgba, w, h) {
  const n = w * h,
    x = new Float32Array(n * 3),
    r = 1 / (255 * 0.229),
    g = 1 / (255 * 0.224),
    b = 1 / (255 * 0.225);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    x[i] = rgba[j] * r - 2.1179039;
    x[i + n] = rgba[j + 1] * g - 2.0357143;
    x[i + 2 * n] = rgba[j + 2] * b - 1.8044444;
  }
  const out = await depth.run({ pixel_values: new ort.Tensor('float32', x, [1, 3, h, w]) });
  const t = out.predicted_depth;
  const d = new Float32Array(await t.getData());
  t.dispose?.();
  return d;
}
/* Calm reconstruction: colours flow in from what is really visible, mostly sideways, so sky stays sky and ground stays ground. */
function calm(px, m, W, H) {
  const lv = [];
  let w = W,
    h = H,
    c = new Float32Array(W * H * 4);
  for (let i = 0; i < W * H; i++)
    if (!m[i]) {
      const j = i * 4;
      c[j] = px[j];
      c[j + 1] = px[j + 1];
      c[j + 2] = px[j + 2];
      c[j + 3] = 1;
    }
  lv.push([c, w, h]);
  let n = 0;
  while (w > 2 || h > 2) {
    const fx = w > 1 ? 2 : 1,
      fy = (n >= 3 || w <= 2) && h > 1 ? 2 : 1,
      W2 = Math.ceil(w / fx),
      H2 = Math.ceil(h / fy),
      d = new Float32Array(W2 * H2 * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4,
          a = c[s + 3];
        if (!a) continue;
        const t = (((y / fy) | 0) * W2 + ((x / fx) | 0)) * 4;
        d[t] += c[s] * a;
        d[t + 1] += c[s + 1] * a;
        d[t + 2] += c[s + 2] * a;
        d[t + 3] += a;
      }
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a) {
        d[i] /= a;
        d[i + 1] /= a;
        d[i + 2] /= a;
        d[i + 3] = Math.min(1, a);
      }
    }
    c = d;
    w = W2;
    h = H2;
    lv.push([c, w, h]);
    n++;
  }
  for (let k = lv.length - 2; k >= 0; k--) {
    const [A, aw, ah] = lv[k],
      [B, bw, bh] = lv[k + 1];
    for (let y = 0; y < ah; y++) {
      const v = ((y + 0.5) * bh) / ah - 0.5,
        y0 = Math.max(0, Math.floor(v)),
        y1 = Math.min(bh - 1, y0 + 1),
        fy = Math.min(1, Math.max(0, v - y0));
      for (let x = 0; x < aw; x++) {
        const s = (y * aw + x) * 4,
          a = A[s + 3];
        if (a >= 1) continue;
        const u = ((x + 0.5) * bw) / aw - 0.5,
          x0 = Math.max(0, Math.floor(u)),
          x1 = Math.min(bw - 1, x0 + 1),
          fx = Math.min(1, Math.max(0, u - x0));
        for (let q = 0; q < 3; q++) {
          const b =
            (B[(y0 * bw + x0) * 4 + q] * (1 - fx) + B[(y0 * bw + x1) * 4 + q] * fx) * (1 - fy) +
            (B[(y1 * bw + x0) * 4 + q] * (1 - fx) + B[(y1 * bw + x1) * 4 + q] * fx) * fy;
          A[s + q] = A[s + q] * a + b * (1 - a);
        }
        A[s + 3] = 1;
      }
    }
  }
  return lv[0][0];
}
/* how far each hidden cell is from something really visible */
function reach(m, W, H) {
  const d = new Float32Array(W * H),
    I = 1e6;
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? I : 0;
  const g = (i, x, y, dx, dy, c) => {
    x += dx;
    y += dy;
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const v = d[y * W + x] + c;
    if (v < d[i]) d[i] = v;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (d[i]) {
        g(i, x, y, -1, 0, 1);
        g(i, x, y, 0, -1, 1);
        g(i, x, y, -1, -1, 1.414);
        g(i, x, y, 1, -1, 1.414);
      }
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      if (d[i]) {
        g(i, x, y, 1, 0, 1);
        g(i, x, y, 0, 1, 1);
        g(i, x, y, 1, 1, 1.414);
        g(i, x, y, -1, 1, 1.414);
      }
    }
  return d;
}
/* The network only weaves texture into a thin band beside real pixels. It is never given a hole big enough to invent a subject. */
async function runFill(px, m, W, H) {
  const D = 22,
    soft = calm(px, m, W, H),
    far = reach(m, W, H),
    p2 = new Uint8ClampedArray(px),
    m2 = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++)
    if (m[i]) {
      if (far[i] <= D) m2[i] = 1;
      const j = i * 4;
      p2[j] = soft[j];
      p2[j + 1] = soft[j + 1];
      p2[j + 2] = soft[j + 2];
    }
  const o = await weave(p2, m2, W, H);
  for (let i = 0; i < W * H; i++)
    if (m[i]) {
      const j = i * 4,
        t = Math.min(1, Math.max(0, (far[i] - D * 0.25) / (D * 0.75))),
        k = m2[i] ? 0.85 * (1 - t * t * (3 - 2 * t)) : 0;
      for (let q = 0; q < 3; q++) {
        /* and may not stray far from the calm estimate */ const e = Math.max(
          -46,
          Math.min(46, o[j + q] - soft[j + q]),
        );
        o[j + q] = Math.max(0, Math.min(255, soft[j + q] + e * k));
      }
    }
  return o;
}
async function weave(px, m, W, H) {
  const L = Math.max(W, H),
    wide = W >= H,
    n = L <= 520 ? 1 : Math.ceil((L - 512) / 416) + 1,
    acc = new Float32Array(W * H * 4),
    S = 512,
    N = S * S;
  for (let q = 0; q < n; q++) {
    const o = n === 1 ? 0 : Math.round((q * (L - S)) / (n - 1)),
      ox = wide ? o : 0,
      oy = wide ? 0 : o;
    let any = 0;
    const x = new Float32Array(N * 4);
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const s = (j + oy) * W + i + ox,
          k = m[s] ? 0 : 1,
          d = j * S + i;
        any |= !k;
        x[d] = k - 0.5;
        if (k) {
          x[d + N] = px[s * 4] / 127.5 - 1;
          x[d + 2 * N] = px[s * 4 + 1] / 127.5 - 1;
          x[d + 3 * N] = px[s * 4 + 2] / 127.5 - 1;
        }
      }
    let y = null;
    if (any) {
      const r = await fill.run({ x: new ort.Tensor('float32', x, [1, 4, S, S]) });
      y = await r.y.getData();
      r.y.dispose?.();
    }
    for (let j = 0; j < S; j++)
      for (let i = 0; i < S; i++) {
        const a = wide ? i : j;
        let w = Math.min(a + 1, S - a, 96);
        if (q === 0 && a < 256) w = 96;
        if (q === n - 1 && a >= 256) w = 96;
        const s = ((j + oy) * W + i + ox) * 4,
          d = j * S + i;
        if (y) {
          acc[s] += y[d] * w;
          acc[s + 1] += y[d + N] * w;
          acc[s + 2] += y[d + 2 * N] * w;
        } else {
          acc[s] += x[d + N] * w;
          acc[s + 1] += x[d + 2 * N] * w;
          acc[s + 2] += x[d + 3 * N] * w;
        }
        acc[s + 3] += w;
      }
  }
  const o = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    if (m[i] && acc[j + 3]) {
      const w = 127.5 / acc[j + 3];
      o[j] = acc[j] * w + 127.5;
      o[j + 1] = acc[j + 1] * w + 127.5;
      o[j + 2] = acc[j + 2] * w + 127.5;
    } else {
      o[j] = px[j];
      o[j + 1] = px[j + 1];
      o[j + 2] = px[j + 2];
    }
    o[j + 3] = 255;
  }
  return new Uint8Array(o.buffer);
}

/* ---------- video ---------- */
let V = null;
function vstart(m) {
  V = {
    n: m.n,
    eq: m.eq,
    w: m.w,
    h: m.h,
    prev: null,
    pl: null,
    scale: 0,
    a0: 0,
    q: 1,
    mean: 4,
    tw: 0,
    th: 0,
    luma: [],
    dep: [],
    shot: [],
    cs: 0,
    hist: null,
  };
  V.tw = 320;
  V.th = Math.max(2, Math.round((320 * m.h) / m.w));
  if (m.h > m.w) {
    V.th = 320;
    V.tw = Math.max(2, Math.round((320 * m.w) / m.h));
  }
}
/* metres per depth unit from the ground plane, as for a photo */
function calib(d, w, h, eq) {
  const F = (eq / 36) * Math.max(w, h),
    v = [];
  for (let i = 0; i < d.length; i += 13) v.push(d[i]);
  v.sort((a, b) => a - b);
  const hi = v[Math.floor(v.length * 0.985)] || 1,
    P = [];
  for (let y = Math.floor(h * 0.62); y < h; y += 3) {
    const r = [];
    for (let x = Math.floor(w * 0.08); x < w * 0.92; x += 5) r.push(d[y * w + x]);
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
    k = c / vx,
    r2 = (c * c) / (vx * vy + 1e-12),
    v0 = (sx - sy / k) / n;
  if (r2 > 0.96 && k > 0 && v0 > h * 0.05 && v0 < h * 0.72) {
    const a = 1 / (k * F * 1.25),
      zn = 1 / (a * hi);
    if (zn > 0.35 && zn < 25) return a;
  }
  let sky = 0;
  for (const q of v) if (q < 0.02 * hi) sky++;
  return 1 / (hi * (sky / v.length > 0.04 ? 1.8 : 1.1));
}
/* one frame: depth, tied to the frame before so it never pumps or flickers */
async function vframe(m) {
  const { w, h, i, px } = m,
    n = w * h,
    L = new Uint8Array(n);
  for (let k = 0, j = 0; k < n; k++, j += 4) L[k] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
  const d = await runDepth(px, w, h);
  let cut = !V.prev;
  if (V.prev) {
    let s = 0,
      c = 0,
      ha = new Float32Array(32),
      hb = new Float32Array(32);
    for (let k = 0; k < n; k += 7) {
      const e = L[k] - V.pl[k];
      s += e < 0 ? -e : e;
      c++;
      ha[L[k] >> 3]++;
      hb[V.pl[k] >> 3]++;
    }
    s /= c;
    let hd = 0;
    for (let q = 0; q < 32; q++) hd += Math.abs(ha[q] - hb[q]);
    hd /= 2 * c;
    /* a pan keeps the composition, a cut does not: compare block averages */
    const G = (I) => {
        const a = new Float32Array(24 * 14),
          c = new Float32Array(24 * 14);
        for (let y = 0; y < h; y += 3)
          for (let x = 0; x < w; x += 3) {
            const t = (((y * 14) / h) | 0) * 24 + (((x * 24) / w) | 0);
            a[t] += I[y * w + x];
            c[t]++;
          }
        let m = 0;
        for (let t = 0; t < a.length; t++) {
          a[t] /= c[t] || 1;
          m += a[t];
        }
        m /= a.length;
        let v = 0;
        for (let t = 0; t < a.length; t++) {
          a[t] -= m;
          v += a[t] * a[t];
        }
        return [a, Math.sqrt(v) + 1e-3];
      },
      [ga, va] = G(L),
      [gb, vb] = G(V.pl);
    let r = 0;
    for (let t = 0; t < ga.length; t++) r += ga[t] * gb[t];
    r /= va * vb;
    cut =
      (r < 0.55 && (hd > 0.1 || s > 16)) ||
      (r < 0.8 && hd > 0.38) ||
      (s > 18 && s > V.mean * 3.2 && (hd > 0.22 || s > 45));
    if (!cut) V.mean = V.mean * 0.85 + s * 0.15;
  }
  if (!cut) {
    if (V.q !== 1)
      for (let k = 0; k < n; k++)
        d[k] *= V.q; /* robust scale and offset against the previous frame, trusting only what did not change */
    let a = 1,
      b = 0;
    for (let it = 0; it < 3; it++) {
      let sw = 0,
        sx = 0,
        sy = 0,
        xx = 0,
        xy = 0;
      for (let k = 0; k < n; k += 5) {
        const e = (L[k] - V.pl[k]) / 11,
          p = V.prev[k],
          r = (a * d[k] + b - p) / (0.05 * p + 0.02 * V.hi);
        const W = Math.exp(-e * e) / (1 + (it ? r * r : 0));
        const x = d[k];
        sw += W;
        sx += W * x;
        sy += W * p;
        xx += W * x * x;
        xy += W * x * p;
      }
      const v = sw * xx - sx * sx;
      if (sw < 20 || v < 1e-9) break;
      a = (sw * xy - sx * sy) / v;
      b = (sy - a * sx) / sw;
      if (!(a > 0.55 && a < 1.8)) {
        a = Math.min(1.8, Math.max(0.55, a || 1));
        b = (sy - a * sx) / sw;
      }
    }
    for (let k = 0; k < n; k++) {
      let q = a * d[k] + b;
      if (q < 0) q = 0;
      const p = V.prev[k],
        e = (L[k] - V.pl[k]) / 10,
        r = (q - p) / (0.07 * p + 0.012 * V.hi),
        W = 0.62 * Math.exp(-e * e - r * r);
      d[k] = q + (p - q) * W;
    }
  } else {
    /* a new shot: measure it, then express it on the clip's scale */
    const A = calib(d, w, h, V.eq);
    if (!V.a0) V.a0 = A;
    else {
      V.q = A / V.a0;
      for (let k = 0; k < n; k++) d[k] *= V.q;
    }
    V.shot.push(i);
    V.hist = null;
    V.mean = 4;
  }
  let mx = 0;
  const v = [];
  for (let k = 0; k < n; k += 11) {
    v.push(d[k]);
  }
  v.sort((x, y) => x - y);
  V.hi = v[Math.floor(v.length * 0.985)] || 1;
  mx = v[v.length - 1];
  if (!V.scale) V.scale = Math.max(mx, V.hi) * 2.2;
  V.prev = d;
  V.pl = L;
  const u = new Uint16Array(n),
    z = 65535 / V.scale;
  for (let k = 0; k < n; k++) {
    const q = d[k] * z;
    u[k] = q > 65535 ? 65535 : q;
  }
  /* small copies for tracking */
  const { tw, th } = V,
    tl = new Uint8Array(tw * th),
    td = new Uint16Array(tw * th),
    fx = w / tw,
    fy = h / th;
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++) {
      const X = Math.min(w - 1, ((x + 0.5) * fx) | 0),
        Y = Math.min(h - 1, ((y + 0.5) * fy) | 0),
        X1 = Math.min(w - 1, X + 1),
        Y1 = Math.min(h - 1, Y + 1);
      tl[y * tw + x] = (L[Y * w + X] + L[Y * w + X1] + L[Y1 * w + X] + L[Y1 * w + X1]) >> 2;
      td[y * tw + x] = u[Y * w + X];
    }
  V.luma[i] = tl;
  V.dep[i] = td;
  V.cs = i;
  const bins = new Float32Array(64);
  for (let k = 0; k < n; k += 17) bins[Math.min(63, (Math.pow(Math.min(1, d[k] / V.scale), 0.42) * 64) | 0)]++;
  const f = vcalm(px, d, w, h);
  return { i, u, cut, bins, hi: V.hi, scale: V.scale, a: V.a0, fill: f };
}
/* what lies behind, as calm low-resolution plates: smooth in space and in time */
function vcalm(px, d, w, h) {
  const k = 72 / Math.min(w, h),
    W = Math.round(w * k),
    H = Math.round(h * k),
    N = W * H,
    near = new Float32Array(N).fill(-1),
    far = new Float32Array(N).fill(1e9),
    rgb = new Float32Array(N * 4);
  for (let y = 0; y < h; y += 2) {
    const Y = Math.min(H - 1, (y * k) | 0);
    for (let x = 0; x < w; x += 2) {
      const X = Math.min(W - 1, (x * k) | 0),
        t = Y * W + X,
        s = y * w + x,
        v = d[s];
      if (v > near[t]) near[t] = v;
      if (v < far[t]) far[t] = v;
    }
  }
  /* colour of a cell comes from its farthest part, so outlines never tint the background */
  for (let y = 0; y < h; y += 2) {
    const Y = Math.min(H - 1, (y * k) | 0);
    for (let x = 0; x < w; x += 2) {
      const X = Math.min(W - 1, (x * k) | 0),
        t = Y * W + X,
        s = y * w + x,
        v = d[s];
      if (v > far[t] + 0.12 * far[t] + 0.015 * V.hi) continue;
      const j = s * 4;
      rgb[t * 4] += px[j];
      rgb[t * 4 + 1] += px[j + 1];
      rgb[t * 4 + 2] += px[j + 2];
      rgb[t * 4 + 3]++;
    }
  }
  for (let t = 0; t < N; t++) {
    const c = rgb[t * 4 + 3] || 1;
    rgb[t * 4] /= c;
    rgb[t * 4 + 1] /= c;
    rgb[t * 4 + 2] /= c;
  }
  /* where outlines sit in depth, remembered over time so the cuts between layers hold still */
  const B = 72,
    h0 = new Float32Array(B),
    lo = Math.log(V.scale) - 6,
    st = 6 / B;
  let c = 0;
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const t = y * W + x,
        q = near[t];
      const f = Math.min(far[t], far[t - 1], far[t + 1], far[t - W], far[t + W]);
      if (q - f > 0.02 * V.hi + 0.05 * q) {
        h0[Math.max(0, Math.min(B - 1, ((Math.log(q) - lo) / st) | 0))] += (q - f) / q;
        c++;
      }
    }
  if (!V.hist) V.hist = h0;
  else for (let q = 0; q < B; q++) V.hist[q] = V.hist[q] * 0.85 + h0[q] * 0.15;
  const S = V.hist.map((_, i) => {
    let v = 0,
      g = 0;
    for (let q = -4; q <= 4; q++) {
      const z = i + q;
      if (z < 0 || z >= B) continue;
      const e = Math.exp((-q * q) / 5);
      v += V.hist[z] * e;
      g += e;
    }
    return v / g;
  });
  let tot = 0;
  for (const q of V.hist) tot += q;
  if (tot < 4 || c < 6) return [];
  let first = 0;
  while (first < B && V.hist[first] < tot * 0.002) first++;
  const cand = [];
  for (let i = first + 2; i < B - 2; i++) {
    if (S[i] > S[i - 1] || S[i] > S[i + 1]) continue;
    let l = 0,
      r = 0,
      a = 0,
      b = 0;
    for (let z = 0; z < B; z++)
      if (z < i) {
        l = Math.max(l, S[z]);
        a += V.hist[z];
      } else {
        r = Math.max(r, S[z]);
        b += V.hist[z];
      }
    if (Math.min(a, b) > tot * 0.03)
      cand.push([i, ((Math.min(l, r) - S[i]) / (Math.min(l, r) + 1e-9)) * Math.sqrt(Math.min(a, b) / tot)]);
  }
  cand.sort((x, y) => y[1] - x[1]);
  const pick = [];
  for (const [i, q] of cand) {
    if (q < 0.04 || pick.length >= 2) break;
    if (pick.every((p) => Math.abs(p - i) * st > 0.3)) pick.push(i);
  }
  const cuts = [
    Math.exp(lo + first * st) * 0.9,
    ...pick.sort((x, y) => x - y).map((i) => Math.exp(lo + (i + 0.5) * st)),
  ];
  return cuts.map((t, li) => {
    const m = new Uint8Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          q = near[i];
        if (q <= t) continue;
        const u = near[Math.max(0, y - 1) * W + x],
          v = near[Math.min(H - 1, y + 1) * W + x];
        m[i] = far[i] <= t || (((v - u) / q) * H) / 2 < 0.9 ? 1 : 0;
      }
    for (let x = 0; x < W; x++) {
      let g = true;
      for (let y = H - 1; y >= 0; y--) {
        const i = y * W + x;
        if (m[i] || near[i] <= t) g = false;
        else if (!g) m[i] = 1;
      }
    }
    const m2 = new Uint8Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let j = -1; j <= 1 && !v; j++)
          for (let q = -1; q <= 1; q++) {
            const X = x + q,
              Y = y + j;
            if (X >= 0 && Y >= 0 && X < W && Y < H && m[Y * W + X]) {
              v = 1;
              break;
            }
          }
        m2[y * W + x] = v;
      }
    const f = calm(rgb, m2, W, H),
      o = new Uint8Array(N * 4),
      key = 'c' + li,
      p = V[key] && V[key].length === N * 4 && V.hist !== h0 ? V[key] : null,
      F = p || new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) {
      F[i] = p ? F[i] * 0.6 + f[i] * 0.4 : f[i];
      o[i] = (i & 3) === 3 ? 255 : F[i];
    }
    V[key] = F;
    return { t, w: W, h: H, data: o };
  });
}
/* follow a point through the shot, both ways, and read how far away it is in every frame */
function vtrack(f, u, v) {
  const { tw, th } = V,
    n = V.luma.length,
    pos = new Float32Array(n * 2).fill(-1),
    dep = new Float32Array(n).fill(-1),
    R = 8,
    cl = (a, b, c) => (a < b ? b : a > c ? c : a);
  let s0 = 0,
    s1 = n - 1;
  for (const s of V.shot) {
    if (s <= f) s0 = s;
    else {
      s1 = s - 1;
      break;
    }
  }
  const patch = (I, x, y) => {
    const o = new Float32Array((2 * R + 1) ** 2);
    let k = 0,
      m = 0;
    for (let j = -R; j <= R; j++)
      for (let i = -R; i <= R; i++) {
        const X = cl(x + i, 0, tw - 1.001),
          Y = cl(y + j, 0, th - 1.001),
          a = X | 0,
          b = Y | 0,
          fx = X - a,
          fy = Y - b,
          p = b * tw + a;
        const q = (I[p] * (1 - fx) + I[p + 1] * fx) * (1 - fy) + (I[p + tw] * (1 - fx) + I[p + tw + 1] * fx) * fy;
        o[k++] = q;
        m += q;
      }
    m /= k;
    let s = 0;
    for (let i = 0; i < k; i++) {
      o[i] -= m;
      s += o[i] * o[i];
    }
    s = Math.sqrt(s) + 1e-3;
    for (let i = 0; i < k; i++) o[i] /= s;
    return o;
  };
  const ncc = (I, x, y, T, st) => {
    let k = 0,
      m = 0,
      mm = 0,
      c = 0,
      q = 0;
    const W = 2 * R + 1;
    for (let j = -R; j <= R; j += st)
      for (let i = -R; i <= R; i += st) {
        const v = I[cl(y + j, 0, th - 1) * tw + cl(x + i, 0, tw - 1)],
          t = T[(j + R) * W + i + R];
        m += v;
        mm += v * v;
        c += v * t;
        q += t;
        k++;
      }
    const s = Math.sqrt(Math.max(1e-3, mm - (m * m) / k));
    return (c - (m * q) / k) / s;
  };
  const near = (D, x, y, ref) => {
    const a = [];
    for (let j = -2; j <= 2; j++)
      for (let i = -2; i <= 2; i++) a.push(D[cl(Math.round(y) + j, 0, th - 1) * tw + cl(Math.round(x) + i, 0, tw - 1)]);
    if (ref == null) {
      a.sort((p, q) => p - q);
      return a[a.length >> 1];
    }
    const b = a.filter((q) => Math.abs(q - ref) < 0.22 * ref + 250).sort((p, q) => p - q);
    return b.length > 4 ? b[b.length >> 1] : null;
  };
  const x0 = u * tw,
    y0 = v * th,
    D0 = (() => {
      const D = V.dep[f];
      return D[cl(Math.round(y0), 0, th - 1) * tw + cl(Math.round(x0), 0, tw - 1)];
    })();
  pos[f * 2] = u;
  pos[f * 2 + 1] = v;
  dep[f] = D0;
  const T0 = patch(V.luma[f], x0, y0);
  for (const dir of [1, -1]) {
    let x = x0,
      y = y0,
      vx = 0,
      vy = 0,
      T = T0,
      d = D0,
      lost = 0;
    for (let i = f + dir; i >= s0 && i <= s1; i += dir) {
      const I = V.luma[i],
        D = V.dep[i];
      if (!I) break;
      const px = x + vx,
        py = y + vy,
        S = 10 + Math.min(14, lost * 3);
      let bx = Math.round(px),
        by = Math.round(py),
        bs = -9;
      const cx = bx,
        cy = by;
      const sc = (X, Y, st) => {
        if (X < 0 || Y < 0 || X >= tw || Y >= th) return -9;
        const q = ncc(I, X, Y, T, st) * 0.6 + ncc(I, X, Y, T0, st) * 0.4,
          z = D[Y * tw + X],
          e = Math.abs(z - d) / (0.3 * d + 400);
        return q - 0.35 * Math.min(1, e * e) - 0.0012 * ((X - px) ** 2 + (Y - py) ** 2);
      };
      for (let Y = cy - S; Y <= cy + S; Y += 2)
        for (let X = cx - S; X <= cx + S; X += 2) {
          const s = sc(X, Y, 2);
          if (s > bs) {
            bs = s;
            bx = X;
            by = Y;
          }
        }
      bs = -9;
      const ax = bx,
        ay = by;
      for (let Y = ay - 1; Y <= ay + 1; Y++)
        for (let X = ax - 1; X <= ax + 1; X++) {
          const s = sc(X, Y, 1);
          if (s > bs) {
            bs = s;
            bx = X;
            by = Y;
          }
        }
      if (bs > 0.38) {
        const l = sc(bx - 1, by, 1),
          r = sc(bx + 1, by, 1),
          t = sc(bx, by - 1, 1),
          b = sc(bx, by + 1, 1),
          q = (a, b, c) => {
            const e = a - 2 * b + c;
            return e < -1e-4 ? cl((0.5 * (a - c)) / e, -0.5, 0.5) : 0;
          };
        const nx = bx + q(l, bs, r),
          ny = by + q(t, bs, b);
        vx = vx * 0.5 + (nx - x) * 0.5;
        vy = vy * 0.5 + (ny - y) * 0.5;
        x = nx;
        y = ny;
        lost = 0;
        const z = near(D, x, y, d);
        if (z != null) d = d * 0.35 + z * 0.65;
        if (bs > 0.72) {
          const N = patch(I, x, y);
          T = T.map((q, k) => q * 0.7 + N[k] * 0.3);
        }
      } else {
        lost++;
        x = cl(x + vx, 0, tw - 1);
        y = cl(y + vy, 0, th - 1);
        vx *= 0.7;
        vy *= 0.7;
      }
      pos[i * 2] = x / tw;
      pos[i * 2 + 1] = y / th;
      dep[i] = d;
    }
  }
  /* a focus puller is smooth */
  const o = dep.slice();
  for (let i = s0; i <= s1; i++) {
    if (dep[i] < 0) continue;
    let s = 0,
      w = 0;
    for (let k = -4; k <= 4; k++) {
      const j = i + k;
      if (j < s0 || j > s1 || dep[j] < 0) continue;
      const g = Math.exp((-k * k) / 6);
      s += dep[j] * g;
      w += g;
    }
    o[i] = s / w;
  }
  for (let i = 0; i < n; i++) {
    o[i] = o[i] < 0 ? -1 : (o[i] / 65535) * V.scale;
  }
  return { pos, dep: o };
}
let chain = Promise.resolve();
onmessage = (e) => {
  const m = e.data;
  chain = chain.then(() => handle(m)).catch((x) => post({ id: m.id, error: String((x && x.message) || x) }));
};
async function handle(m) {
  if (m.type === 'init') {
    ort.env.wasm.wasmBinary = m.wasm;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
    ort.env.logLevel = 'error';
    let gpu = '';
    try {
      const a =
        !m.cpu && navigator.gpu && (await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }));
      if (a && !(a.info && a.info.isFallbackAdapter) && !a.isFallbackAdapter) {
        ep = 'webgpu';
        gpu = [a.info?.vendor, a.info?.architecture].filter(Boolean).join(' ');
      }
    } catch (x) {}
    const d = m.depth.slice(0),
      f = m.fill;
    try {
      depth = await mk(new Uint8Array(m.depth));
      if (ep === 'webgpu') await runDepth(new Uint8Array(518 * 294 * 4), 518, 294);
    } catch (x) {
      if (ep !== 'webgpu') throw x;
      ep = 'wasm';
      depth = await mk(new Uint8Array(d));
    }
    post({ id: m.id, ep, gpu });
    fill = await mk(new Uint8Array(f));
    if (ep === 'webgpu')
      await fill.run({ x: new ort.Tensor('float32', new Float32Array(4 * 512 * 512), [1, 4, 512, 512]) });
    return;
  }
  if (m.type === 'depth') {
    const t = performance.now(),
      d = await runDepth(m.px, m.w, m.h);
    let mx = 1e-6;
    for (let i = 0; i < d.length; i++) if (d[i] > mx) mx = d[i];
    post({ id: m.id, data: d, w: m.w, h: m.h, max: mx, ms: performance.now() - t }, [d.buffer]);
  }
  if (m.type === 'vstart') {
    vstart(m);
    post({ id: m.id });
    return;
  }
  if (m.type === 'vframe') {
    const r = await vframe(m);
    post({ id: m.id, ...r }, [r.u.buffer, ...r.fill.map((f) => f.data.buffer)]);
    return;
  }
  if (m.type === 'vtrack') {
    const r = vtrack(m.f, m.u, m.v);
    post({ id: m.id, ...r });
    return;
  }
  if (m.type === 'fill') {
    const t = performance.now(),
      o = [];
    for (const l of m.levels) {
      const r = await runFill(m.px, l.m, m.W, m.H);
      o.push({ t: l.t, data: r, w: m.W, h: m.H });
    }
    post(
      { id: m.id, levels: o, ms: performance.now() - t },
      o.map((l) => l.data.buffer),
    );
  }
}
