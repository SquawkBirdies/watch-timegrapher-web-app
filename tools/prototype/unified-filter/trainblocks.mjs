// Scratch: waves at the going train's slower periods in the block-by-block lift time and gaps (from sounds6.mjs).
//   node trainblocks.mjs <s6.json> [block seconds] [period in seconds ...]
import { readFileSync } from 'node:fs';
const [file, blockArg, ...rest] = process.argv.slice(2);
const B = Number(blockArg) || 2;
const periods = rest.length ? rest.map(Number) : [16, 22.5, 45, 60];
const d = JSON.parse(readFileSync(file, 'utf8'));
const f = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '-');
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const lifts = d.ref.at.map((x) => x[2] - x[0]);
const L = lifts[0] >= lifts[1] ? 0 : 1; const S = 1 - L; const sign = L === 0 ? 1 : -1;
const rows = [];
for (const b of d.ref.blocks[B]) {
  if (!b.shifts || b.gap.median === null) continue;
  const place = (j, k) => (b.shifts[j][k] === null ? null : d.ref.at[j][k] + b.shifts[j][k]);
  const p = { uL: place(L, 0), iL: place(L, 1), lL: place(L, 2), uS: place(S, 0), iS: place(S, 1), lS: place(S, 2) };
  if (Object.values(p).some((v) => v === null)) continue;
  const g = sign * b.gap.median;
  rows.push({ at: b.start + B / 2, gap: g, t: 0.5 * (p.lL - p.uL + p.lS - p.uS), e: g + p.uS - p.uL, gK: g + p.lS - p.lL, I: 0.5 * (p.lL - p.iL + p.lS - p.iS) });
}
const x = rows.map((r) => r.at);
const tMed = med(rows.map((r) => r.t));
const degPerMs = (d.liftAngle / (2 * Math.sin(Math.PI * (d.bph / 7200) * tMed * 1e-3))) / tMed;
console.log(`${file.replace(/.*\//, '')}: ${rows.length} blocks of ${B} s; lift time ${f(tMed, 2)} ms, where 0.1 ms is ${f(0.1 * degPerMs, 1)} deg`);
// cubic trend out, by least squares
const detrend = (v) => {
  const n = v.length; const xm = x.reduce((s, q) => s + q, 0) / n; const sc = Math.max(...x) - Math.min(...x);
  const X = x.map((q) => { const z = (q - xm) / sc; return [1, z, z * z, z * z * z]; });
  const A = Array.from({ length: 4 }, () => new Array(5).fill(0));
  for (let i = 0; i < n; i++) for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) A[a][b] += X[i][a] * X[i][b]; A[a][4] += X[i][a] * v[i]; }
  for (let a = 0; a < 4; a++) { let piv = a; for (let r = a + 1; r < 4; r++) if (Math.abs(A[r][a]) > Math.abs(A[piv][a])) piv = r; [A[a], A[piv]] = [A[piv], A[a]]; for (let r = 0; r < 4; r++) if (r !== a) { const m = A[r][a] / A[a][a]; for (let c = a; c < 5; c++) A[r][c] -= m * A[a][c]; } }
  const co = A.map((r, a) => r[4] / r[a]);
  return v.map((q, i) => q - X[i].reduce((s, z, a) => s + z * co[a], 0));
};
let seed = 4321; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (const key of ['t', 'gap', 'e', 'gK', 'I']) {
  let y = detrend(rows.map((r) => r[key]));
  const sd = 1.4826 * med(y.map(Math.abs)); y = y.map((v) => Math.max(-4 * sd, Math.min(4 * sd, v)));
  const fit = (P, from = 0, to = y.length) => { let cc = 0; let ss = 0; let cs = 0; let yc = 0; let ys = 0; for (let i = from; i < to; i++) { const a = (2 * Math.PI * x[i]) / P; const c = Math.cos(a); const s = Math.sin(a); cc += c * c; ss += s * s; cs += c * s; yc += y[i] * c; ys += y[i] * s; } const det = cc * ss - cs * cs; const A = (yc * ss - ys * cs) / det; const Bq = (ys * cc - yc * cs) / det; return { amp: Math.hypot(A, Bq), phase: (Math.atan2(Bq, A) * 180) / Math.PI }; };
  const half = y.length >> 1;
  const others = []; while (others.length < 300) { const Q = 10 + 60 * rnd(); if (periods.some((p) => Math.abs(Q - p) < 0.06 * Q)) continue; others.push(fit(Q).amp); } others.sort((p, q) => p - q);
  let line = `  ${key.padEnd(3)} block scatter ${f(sd)}; chance ${f(others[150])} typical, ${f(others[284])} at 1 in 20;`;
  for (const P of periods) { const all = fit(P); const a = fit(P, 0, half); const b = fit(P, half); let dph = Math.abs(a.phase - b.phase); if (dph > 180) dph = 360 - dph; line += ` ${P} s: ${f(all.amp)} (${f(a.amp)}, ${f(b.amp)}, ${f(dph, 0)} deg; phase ${f(all.phase, 0)});`; }
  console.log(line);
}
