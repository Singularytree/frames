/* Checks the lens maths in engine/app.js against the textbook thin lens. Run: node tests/optics_test.mjs
   Copyright 2026 Singularitree. Apache License 2.0. */
import fs from 'node:fs';
import vm from 'node:vm';

const read = (name) => fs.readFileSync(new URL(`../engine/${name}`, import.meta.url), 'utf8');
const app = read('app.js');
const from = app.indexOf('const fnum =');
const to = app.indexOf('/* ---------- opening a photo');
if (from < 0 || to < from) throw new Error('Could not find the camera maths in engine/app.js');

/* the real optics() from the app, on a stand-in scene of 1920 by 1080 at true scale (a = 1) */
const box = vm.createContext({ Math, Infinity });
vm.runInContext(
  read('data.js') +
    `;const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));const scene={w:1920,h:1080};let pick=null;
     const S={field:'hold',chr:0,hi:.5,eq:32,a:1,cx:.5,cy:.5,mode:0,foc:1};const curN=()=>S.N;` +
    app.slice(from, to) +
    ';globalThis.api={S,CAMERAS,LENSES,optics,fnum};',
  box,
);
const { S, CAMERAS, LENSES, optics, fnum } = box.api;

let cases = 0;
let worst = 0;
const fail = (text) => {
  console.error('FAIL ' + text);
  process.exit(1);
};
for (const cam of CAMERAS)
  for (const lens of LENSES)
    lens.set.forEach(([f, widest], fi) => {
      Object.assign(S, { cam, lens, fi });
      const squeeze = lens.sq || 1;
      for (const N of [widest, widest * 2, widest * 4])
        for (const s of [1.5, 3, 8])
          for (const z of [1, 2, 5, 40]) {
            const fm = f / 1000;
            if (s < fm * 3 || z === s) continue;
            const o = optics(1 / s, N);
            /* blur diameter the renderer draws, in metres on the sensor */
            const drawn = ((2 * o.K * Math.abs(1 / z - o.foc)) / 1920) * (cam.w / 1000) * squeeze;
            /* the textbook circle of confusion of a thin lens */
            const exact = ((fm / fnum(lens, N)) * fm * Math.abs(z - s)) / (z * (s - fm));
            /* Frames leaves out the small growth in magnification at close focus: exactly s / (s - f) */
            const error = Math.abs(drawn * (s / (s - fm)) - exact) / exact;
            worst = Math.max(worst, error);
            cases++;
            if (!(error < 1e-9)) fail(`${cam.n}, ${lens.n} ${f} mm, N ${N}, focus ${s} m, point ${z} m: off by ${error}`);
          }
    });

/* at the two printed limits of sharpness, the exact blur must be the printed tolerance, to within 1 percent */
let limits = 0;
let loosest = 0;
for (const lens of LENSES)
  lens.set.forEach(([f, widest], fi) => {
    Object.assign(S, { cam: CAMERAS[1], lens, fi });
    const o = optics(1 / 4, widest * 1.4);
    const fm = f / 1000;
    const coc = Math.hypot(S.cam.w, S.cam.h) / 1500 / 1000;
    for (const z of [o.near, o.far]) {
      if (!Number.isFinite(z)) continue;
      const blur = ((fm / fnum(lens, widest * 1.4)) * fm * Math.abs(z - 4)) / (z * (4 - fm));
      loosest = Math.max(loosest, Math.abs(blur / coc - 1));
      if (loosest > 0.01) fail(`${lens.n} ${f} mm: limit ${z} m has blur ${blur / coc} times the tolerance`);
      limits++;
    }
  });
console.log(
  `PASS lens maths: ${cases} blur circles from ${CAMERAS.length} cameras and ${LENSES.length} lenses match the thin lens ` +
    `once its close-focus factor s/(s-f) is allowed for. ${limits} depth-of-field limits agree to ${(loosest * 100).toFixed(2)} percent.`,
);
