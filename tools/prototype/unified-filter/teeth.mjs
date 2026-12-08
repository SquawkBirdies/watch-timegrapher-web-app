// Scratch: the gap folded on the escape wheel's turn. node teeth.mjs <log.json> [teeth]
import { readFileSync } from 'node:fs';
import { med, mad } from './joint.mjs';
const [file, teethArg] = process.argv.slice(2);
const P = Number(teethArg || 20);
const log = JSON.parse(readFileSync(file, 'utf8'));
const bph = log.bph ?? log.status.find((s) => s.bph)?.bph;
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : (v >= 0 ? ' ' : '') + v.toFixed(d));
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
const byN = new Map();
for (const [n, t, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(n, { t, type });
const cyc = [];
for (const [n, b] of byN) { if (b.type !== 1) continue; const a = byN.get(n - 1); const c = byN.get(n + 1); if (a && c) cyc.push({ k: (n - 1) / 2, t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) }); }
cyc.sort((a, b) => a.k - b.k);
const perSec = bph / 7200;
const half = Math.round(15 * perSec);
const all = cyc.map((c) => c.g);
const s0 = mad(all);
cyc.forEach((c, i) => { c.r = c.g - med(all.slice(Math.max(0, i - half), Math.min(all.length, i + half + 1))); });
const fold = (rows) => Array.from({ length: P }, (_, j) => { const xs = rows.filter((c) => ((c.k % P) + P) % P === j && Math.abs(c.r) < 5 * s0).map((c) => c.r); return { m: mean(xs), se: sd(xs) / Math.sqrt(xs.length), n: xs.length, sd: sd(xs) }; });
const whole = fold(cyc);
const mid = cyc[Math.floor(cyc.length / 2)].k;
const a = fold(cyc.filter((c) => c.k < mid));
const b = fold(cyc.filter((c) => c.k >= mid));
const corr = (x, y) => { const mx = mean(x); const my = mean(y); let sxy = 0; let sxx = 0; let syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); };
console.log(`${file.replace(/.*\//, '')}: ${cyc.length} cycles, folded on ${P} cycles (${(P / perSec).toFixed(2)} s)`);
console.log('  tooth  ' + whole.map((_, j) => String(j).padStart(7)).join(''));
console.log('  whole  ' + whole.map((x) => f(x.m).padStart(7)).join(''));
console.log('  1st    ' + a.map((x) => f(x.m).padStart(7)).join(''));
console.log('  2nd    ' + b.map((x) => f(x.m).padStart(7)).join(''));
const pat = whole.map((x) => x.m);
const within = Math.sqrt(mean(whole.map((x) => x.sd ** 2)));
console.log(`  the pattern: ${f(Math.min(...pat))} to ${f(Math.max(...pat))} ms, rms ${f(Math.sqrt(mean(pat.map((v) => v * v))))}; each tooth's mean known to ±${f(med(whole.map((x) => x.se)))}; first half against second half r ${f(corr(a.map((x) => x.m), b.map((x) => x.m)), 2)}, rms difference ${f(Math.sqrt(mean(a.map((x, j) => (x.m - b[j].m) ** 2))))}`);
console.log(`  scatter of a cycle about its own tooth's mean: ${f(within)} ms, against ${f(sd(cyc.map((c) => c.r)))} ms about the running median`);
// What is left once the pattern is taken out: do neighbours still share?
const res = new Map(cyc.map((c) => [c.k, c.r - pat[((c.k % P) + P) % P]]));
const v0 = mean([...res.values()].map((v) => v * v));
const ac = (lag) => { let s = 0; let n = 0; for (const [k, v] of res) { const w = res.get(k + lag); if (w !== undefined) { s += v * w; n++; } } return s / n / v0; };
console.log('  left over, shared between cycles 1, 2, 3, 5, 10, 20 apart: ' + [1, 2, 3, 5, 10, 20].map((l) => f(ac(l), 2)).join(' '));
for (const n of [4, 8, 13, 20]) { const ms = []; for (let i = 0; i + n <= cyc.length; i += n) ms.push(mean(cyc.slice(i, i + n).map((c) => res.get(c.k)))); console.log(`    means of ${n}: ${f(sd(ms))} ms against ${f(Math.sqrt(v0 / n))} if independent (ratio ${(sd(ms) / Math.sqrt(v0 / n)).toFixed(2)})`); }
