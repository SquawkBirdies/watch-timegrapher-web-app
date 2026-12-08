// Scratch: once the escape wheel's pattern is out of the gap, does what is left repeat with a slower wheel?
import { readFileSync } from 'node:fs';
import { med, mad } from './joint.mjs';
const [file, teethArg] = process.argv.slice(2);
const P = Number(teethArg || 20);
const log = JSON.parse(readFileSync(file, 'utf8'));
const bph = log.bph ?? log.status.find((s) => s.bph)?.bph;
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const byN = new Map();
for (const [n, t, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(n, { t, type });
const cyc = [];
for (const [n, b] of byN) { if (b.type !== 1) continue; const a = byN.get(n - 1); const c = byN.get(n + 1); if (a && c) cyc.push({ k: (n - 1) / 2, t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) }); }
cyc.sort((a, b) => a.k - b.k);
const perSec = bph / 7200;
const half = Math.round(15 * perSec);
const all = cyc.map((c) => c.g);
cyc.forEach((c, i) => { c.r = c.g - med(all.slice(Math.max(0, i - half), Math.min(all.length, i + half + 1))); });
const pat = Array.from({ length: P }, (_, j) => mean(cyc.filter((c) => ((c.k % P) + P) % P === j).map((c) => c.r)));
const res = new Map(cyc.map((c) => [c.k, c.r - pat[((c.k % P) + P) % P]]));
const v0 = mean([...res.values()].map((v) => v * v));
const ac = (lag) => { let s = 0; let n = 0; for (const [k, v] of res) { const w = res.get(k + lag); if (w !== undefined) { s += v * w; n++; } } return n > 50 ? s / n / v0 : NaN; };
console.log(`${file.replace(/.*\//, '')}: left over after the ${P}-cycle pattern, scatter ${Math.sqrt(v0).toFixed(3)} ms; chance alone about ±${(2 / Math.sqrt(res.size)).toFixed(2)}`);
const lags = [1, 2, 3, 4, 5, 6, 8, 10, 15, 30, 50, 100, 140, 160, 180, 200, 210, 220, 230, 236, 238, 239, 240, 241, 242, 244, 250, 260, 280, 300, 360, 400, 480];
console.log('  cycles apart: ' + lags.map((l) => String(l).padStart(6)).join(''));
console.log('  shared:       ' + lags.map((l) => ac(l).toFixed(2).padStart(6)).join(''));
// The largest shared share at any lag from 30 to 600 cycles.
const best = [];
for (let l = 30; l <= 600; l++) best.push({ l, a: ac(l) });
best.sort((x, y) => y.a - x.a);
console.log('  largest from 30 to 600 cycles apart: ' + best.slice(0, 8).map((x) => `${x.l} (${(x.l / perSec).toFixed(1)} s): ${x.a.toFixed(2)}`).join('; '));
// The ticks and the tocks each against a straight line over one turn either side: does each turn with the wheel?
