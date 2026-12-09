// Scratch: what added noise does to each gap of a 10 s block, block by block against the same block without it.
//   node noisepairs.mjs <clean s6.json> <noisy s6.json>...
// Both come from sounds6.mjs with the same log, so the blocks hold the same beats and only the audio differs.
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const NAMES = ['unlock', 'impulse', 'lock'];
const med = (x) => { const s = [...x].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const rms = (x) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
function gaps(file) {
  const s = JSON.parse(readFileSync(file, 'utf8'));
  const out = new Map();
  for (const b of s.blocks) {
    const r = s.ref.blocks['10'].find((x) => Math.abs(x.start - b.start) < 1e-6);
    const row = { db: [NaN, NaN], on: [NaN, NaN, NaN], mf: [NaN, NaN, NaN] };
    if (b.why === null && b.at && b.at[0].impulse && b.at[1].impulse) { for (let k = 0; k < 3; k++) row.on[k] = b.gap.median + b.at[1][NAMES[k]].on - b.at[0][NAMES[k]].on; row.db = [b.at[0].unlock.db, b.at[1].unlock.db]; }
    if (r && r.shifts) for (let k = 0; k < 3; k++) if (r.shifts[0][k] !== null && r.shifts[1][k] !== null) row.mf[k] = r.gap.median + s.ref.at[1][k] + r.shifts[1][k] - s.ref.at[0][k] - r.shifts[0][k];
    out.set(b.start, row);
  }
  return out;
}
const [cleanFile, ...noisy] = process.argv.slice(2);
const clean = gaps(cleanFile);
console.log('  file | blocks read (start rule) | unlock dB type 0, 1 (median) | error of a 10 s block against the clean one, rms: unlocks gap by start | by match | impulses by match | locks by match | mean shift of the unlocks gap by start, by match');
for (const file of noisy) {
  const g = gaps(file);
  const d = { on0: [], mf0: [], mf1: [], mf2: [] }; const db = [[], []]; let read = 0;
  for (const [start, c] of clean) {
    const n = g.get(start); if (!n) continue;
    if (!Number.isNaN(n.on[0])) { read++; db[0].push(n.db[0]); db[1].push(n.db[1]); if (!Number.isNaN(c.on[0])) d.on0.push(n.on[0] - c.on[0]); }
    for (let k = 0; k < 3; k++) if (!Number.isNaN(n.mf[k]) && !Number.isNaN(c.mf[k])) d[`mf${k}`].push(n.mf[k] - c.mf[k]);
  }
  const big = d.on0.filter((v) => Math.abs(v) > 0.5).length;
  const small = d.on0.filter((v) => Math.abs(v) <= 0.5);
  console.log(`  ${file.replace(/.*\//, '').padEnd(16)} | ${read} of ${clean.size} | ${f(med(db[0]), 1)}, ${f(med(db[1]), 1)} | ${f(rms(small))}${big ? ` (and ${big} blocks more than 0.5 ms off)` : ''} | ${f(rms(d.mf0))} (${d.mf0.length}) | ${f(rms(d.mf1))} | ${f(rms(d.mf2))} | ${f(mean(small))}, ${f(mean(d.mf0))}`);
}
