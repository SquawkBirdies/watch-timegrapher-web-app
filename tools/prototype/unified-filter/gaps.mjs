// Scratch: what the gap between timed beats does over a long recording, from a log of run.mjs.
//   node gaps.mjs <log.json> [--teeth 20]
// The gap of a cycle is the tock less the midpoint of its two ticks. Its scatter from cycle to cycle,
// whether neighbouring cycles share their errors, and whether it turns with a wheel.
import { readFileSync } from 'node:fs';
import { med, mad } from './joint.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const teeth = args.includes('--teeth') ? Number(args[args.indexOf('--teeth') + 1]) : 20;
const log = JSON.parse(readFileSync(file, 'utf8'));
const bph = log.bph ?? log.status.find((s) => s.bph)?.bph;
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const variance = (xs) => { const m = mean(xs); return xs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, xs.length - 1); };

// Gaps by cycle number, so that a beat left out leaves a hole and does not shift the rest.
const byN = new Map();
for (const [n, t, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(n, { t, type });
const cyc = new Map();
for (const [n, b] of byN) {
  if (b.type !== 1) continue;
  const a = byN.get(n - 1);
  const c = byN.get(n + 1);
  if (a && c) cyc.set((n - 1) / 2, { t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) });
}
const keys = [...cyc.keys()].sort((a, b) => a - b);
const first = keys[0];
const last = keys[keys.length - 1];
const all = keys.map((k) => cyc.get(k).g);
const m0 = med(all);
const s0 = mad(all);
console.log(`${file.replace(/.*\//, '')}: ${bph} vph, ${log.seconds.toFixed(0)} s; ${keys.length} cycles timed of ${last - first + 1} (${log.beats.filter((b) => !b[3]).length} beats not confident, ${log.beats.filter((b) => b[4] !== 1).length} averaged over more than one cycle)`);
console.log(`  gap: median ${f(m0)} ms; scatter from cycle to cycle ${f(s0)} ms (robust), ${f(Math.sqrt(variance(all)))} ms (plain); further than 5 scatters from the median: ${all.filter((v) => Math.abs(v - m0) > 5 * s0).length}`);

// Leave the slow part out before asking about neighbours: a 30 s running median.
const perSec = bph / 7200;
const half = Math.round(15 * perSec);
const resid = new Map();
for (let i = 0; i < keys.length; i++) {
  const lo = Math.max(0, i - half);
  const hi = Math.min(keys.length, i + half + 1);
  const base = med(all.slice(lo, hi));
  const r = all[i] - base;
  if (Math.abs(r) <= 5 * s0) resid.set(keys[i], r);
}
const rv = [...resid.values()];
const v0 = variance(rv);
console.log(`  with a 30 s running median taken out: scatter ${f(Math.sqrt(v0))} ms over ${rv.length} cycles`);
const ac = (lag) => {
  let s = 0;
  let n = 0;
  for (const [k, v] of resid) { const w = resid.get(k + lag); if (w !== undefined) { s += v * w; n++; } }
  return n > 20 ? s / n / v0 : null;
};
const lags = [1, 2, 3, 4, 5, 8, 10, teeth / 2, teeth, 2 * teeth, 3 * teeth, 60, 120].filter((v, i, a) => Number.isInteger(v) && a.indexOf(v) === i).sort((a, b) => a - b);
console.log(`  how far neighbours share their errors (1 = wholly, 0 = not; chance alone gives about ±${f(2 / Math.sqrt(rv.length), 2)}):`);
console.log('    cycles apart ' + lags.map((l) => String(l).padStart(6)).join(''));
console.log('    shared       ' + lags.map((l) => f(ac(l), 2).padStart(6)).join(''));

// Means of n cycles running: how their scatter falls against what independent cycles would give.
console.log('  means of n cycles in a row (their scatter, against scatter/sqrt(n) for independent cycles):');
for (const n of [1, 4, 8, 13, 20, 40, 80]) {
  const means = [];
  for (let k = first; k + n - 1 <= last; k += n) {
    const xs = [];
    for (let j = 0; j < n; j++) { const v = resid.get(k + j); if (v !== undefined) xs.push(v); }
    if (xs.length >= Math.ceil(0.8 * n)) means.push(mean(xs));
  }
  if (means.length < 8) continue;
  const sdm = Math.sqrt(variance(means));
  console.log(`    n ${String(n).padStart(3)} (${f(n / perSec, 1).padStart(5)} s): ${f(sdm)} ms against ${f(Math.sqrt(v0 / n))}; ratio ${f(sdm / Math.sqrt(v0 / n), 2)} over ${means.length} means`);
}

// Does the gap turn with a wheel? The size of a steady wave of each period, with the size chance gives.
const N = rv.length;
const wave = (period) => {
  let c = 0;
  let s = 0;
  let n = 0;
  for (const [k, v] of resid) { const ph = (2 * Math.PI * k) / period; c += v * Math.cos(ph); s += v * Math.sin(ph); n++; }
  return (2 * Math.hypot(c, s)) / n;
};
const chance = 2 * Math.sqrt(v0 / N); // rms size of a wave fitted to noise alone
const periods = [];
for (let p = 2; p <= 320; p += p < 40 ? 0.25 : p < 100 ? 1 : 4) periods.push(p);
const sized = periods.map((p) => ({ p, a: wave(p) })).sort((x, y) => y.a - x.a);
const top = [];
for (const x of sized) { if (top.every((y) => Math.abs(y.p - x.p) / y.p > 0.06)) top.push(x); if (top.length === 6) break; }
console.log(`  steady waves in the gap (chance alone gives about ${f(chance)} ms, and ${f(chance * Math.sqrt(Math.log(periods.length)))} ms for the largest of ${periods.length} periods tried):`);
for (const x of top) console.log(`    period ${f(x.p, 2).padStart(7)} cycles = ${f(x.p / perSec, 2).padStart(6)} s: ${f(x.a)} ms`);
console.log(`    the escape wheel's turn, ${teeth} cycles = ${f(teeth / perSec, 2)} s: ${f(wave(teeth))} ms; half a turn: ${f(wave(teeth / 2))} ms; twice: ${f(wave(2 * teeth))} ms`);

// The slow part: 10 s medians of the gap over the recording.
const tens = [];
for (let t = 10; t + 10 <= log.seconds; t += 10) {
  const xs = keys.map((k) => cyc.get(k)).filter((x) => x.t >= t && x.t < t + 10).map((x) => x.g);
  if (xs.length >= 10) tens.push({ t, g: med(xs), se: (1.2533 * mad(xs)) / Math.sqrt(xs.length) });
}
if (tens.length) {
  console.log(`  10 s medians of the gap: ${f(Math.min(...tens.map((x) => x.g)))} to ${f(Math.max(...tens.map((x) => x.g)))} ms (each ±${f(med(tens.map((x) => x.se)))}), sd ${f(Math.sqrt(variance(tens.map((x) => x.g))))}`);
  console.log('    ' + tens.map((x) => f(x.g)).join(' '));
}
