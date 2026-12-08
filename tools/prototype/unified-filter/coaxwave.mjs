// Scratch: steady waves in the co-axial's block-by-block quantities, from the output of sounds6.mjs.
//   node coaxwave.mjs <s6.json> [block seconds] [detrend seconds]
// Each quantity of each block (lift time, gaps) has a slow running median taken out and is then fitted
// with a sine wave at each period tried. Chance is judged from the other periods tried.
import { readFileSync } from 'node:fs';
const [file, blockArg, trendArg] = process.argv.slice(2);
const B = Number(blockArg) || 2;
const TREND = Number(trendArg) || 60;
const d = JSON.parse(readFileSync(file, 'utf8'));
const f = (v, n = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(n));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };
const lifts = d.ref.at.map((x) => x[2] - x[0]);
const L = lifts[0] >= lifts[1] ? 0 : 1;
const S = 1 - L;
const sign = L === 0 ? 1 : -1;
const rows = [];
for (const b of d.ref.blocks[B]) {
  if (!b.shifts || b.gap.median === null) continue;
  const place = (j, k) => (b.shifts[j][k] === null ? null : d.ref.at[j][k] + b.shifts[j][k]);
  const p = { uL: place(L, 0), iL: place(L, 1), lL: place(L, 2), uS: place(S, 0), iS: place(S, 1), lS: place(S, 2) };
  if (Object.values(p).some((v) => v === null)) continue;
  const g = sign * b.gap.median;
  rows.push({ at: b.start + B / 2, gap: g, t: 0.5 * (p.lL - p.uL + p.lS - p.uS), e: g + p.uS - p.uL, gI: g + p.iS - p.iL, gK: g + p.lS - p.lL, I: 0.5 * (p.lL - p.iL + p.lS - p.iS), J: 0.5 * (p.iL - p.uL + p.iS - p.uS), liftL: p.lL - p.uL, liftS: p.lS - p.uS });
}
const amp = (t) => d.liftAngle / (2 * Math.sin(Math.PI * (d.bph / 7200) * t * 1e-3));
console.log(`${file.replace(/.*\//, '')}: ${rows.length} blocks of ${B} s with every sound placed; a ${TREND} s running median taken out; mean lift ${f(med(rows.map((r) => r.t)), 2)} ms = ${f(amp(med(rows.map((r) => r.t))), 0)} deg`);
const periods = [];
for (let p = 4 * B; p <= 90; p *= 1.03) periods.push(p);
const special = [22.5, 60, 8 / 3];
for (const key of ['gap', 't', 'e', 'gI', 'gK', 'I', 'J']) {
  const x = rows.map((r) => r.at);
  const raw = rows.map((r) => r[key]);
  const y = raw.map((v, i) => v - med(raw.filter((_, j) => Math.abs(x[j] - x[i]) <= TREND / 2)));
  const sdy = mad(y);
  const fit = (p) => { let cc = 0; let ss = 0; let cs = 0; let yc = 0; let ys = 0; for (let i = 0; i < x.length; i++) { const c = Math.cos((2 * Math.PI * x[i]) / p); const s = Math.sin((2 * Math.PI * x[i]) / p); cc += c * c; ss += s * s; cs += c * s; yc += y[i] * c; ys += y[i] * s; } const det = cc * ss - cs * cs; const a = (yc * ss - ys * cs) / det; const b = (ys * cc - yc * cs) / det; return { amp: Math.hypot(a, b), phase: Math.atan2(b, a) }; };
  const all = periods.map((p) => ({ p, ...fit(p) })).sort((a, b) => b.amp - a.amp);
  const typical = med(all.map((a) => a.amp));
  console.log(`  ${key.padEnd(4)} block scatter ${f(sdy)} ms; waves: typical ${f(typical)}, largest ${all.slice(0, 4).map((a) => `${f(a.amp)} at ${f(a.p, 1)} s`).join(', ')}; at 22.5 s: ${f(fit(22.5).amp)} (phase ${f(fit(22.5).phase, 2)}), at 60 s: ${f(fit(60).amp)}`);
}
