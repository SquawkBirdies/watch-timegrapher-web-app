// Scratch: does the gap between timed beats carry waves at the going train's own periods?
//   node trainwaves.mjs <log.json> [period in cycles ...]
// Each period is fitted with a sine wave over the whole recording and over each half. A period that belongs to the
// train keeps its phase from one half to the other. Chance is judged from 300 other periods nearby.
import { readFileSync } from 'node:fs';
import { numberedGaps } from './lever2.mjs';
const [file, ...rest] = process.argv.slice(2);
const periods = rest.length ? rest.map(Number) : [3, 8, 18, 48, 67.5, 135, 180];
const log = JSON.parse(readFileSync(file, 'utf8'));
const f = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '-');
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const gaps = numberedGaps(log.beats);
const k = gaps.map((g) => g.k);
const raw = gaps.map((g) => g.g);
// take out the slow drift (running median over 301 cycles) and clip the wildest gaps
const y0 = raw.map((v, i) => { const lo = Math.max(0, i - 150); const hi = Math.min(raw.length, i + 151); return v - med(raw.slice(lo, hi)); });
const sd = 1.4826 * med(y0.map(Math.abs));
const y = y0.map((v) => Math.max(-4 * sd, Math.min(4 * sd, v)));
const fit = (P, from = 0, to = y.length) => {
  let cc = 0; let ss = 0; let cs = 0; let yc = 0; let ys = 0;
  for (let i = from; i < to; i++) { const a = (2 * Math.PI * k[i]) / P; const c = Math.cos(a); const s = Math.sin(a); cc += c * c; ss += s * s; cs += c * s; yc += y[i] * c; ys += y[i] * s; }
  const det = cc * ss - cs * cs; const A = (yc * ss - ys * cs) / det; const B = (ys * cc - yc * cs) / det;
  return { amp: Math.hypot(A, B), phase: (Math.atan2(B, A) * 180) / Math.PI };
};
console.log(`${file.replace(/.*\//, '')}: ${gaps.length} cycles; a cycle's gap scatters by ${f(sd)} ms`);
const half = y.length >> 1;
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (const P of periods) {
  const all = fit(P); const a = fit(P, 0, half); const b = fit(P, half);
  let dph = Math.abs(a.phase - b.phase); if (dph > 180) dph = 360 - dph;
  const others = [];
  while (others.length < 300) { const Q = P * (0.6 + 0.9 * rnd()); if (periods.some((p) => [1, 2, 3, 0.5, 1 / 3].some((h) => Math.abs(Q - p * h) < 0.04 * Q))) continue; others.push(fit(Q).amp); }
  others.sort((x, z) => x - z);
  console.log(`  ${String(P).padStart(5)} cycles = ${f(P / (log.bph / 7200), 2).padStart(6)} s: ${f(all.amp)} ms (chance: ${f(others[150])} typical, ${f(others[284])} at 1 in 20); halves ${f(a.amp)} and ${f(b.amp)} ms, ${f(dph, 0)} deg apart`);
}
