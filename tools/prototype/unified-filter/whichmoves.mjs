// Scratch: in blocks of 10 s that share no beats, where does each sound of each beat lie, by two rules?
//   node whichmoves.mjs <s6.json> [log.json]
// "start": the app's rule, read on the block's own averaged beat (half way up the sound's rising edge).
// "match": the whole sound's stretch matched against the recording's averaged beat (the app's matched filter).
// A gap between the two beats is the timestamps' gap of the block plus the difference of the two places.
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '   -  ' : v.toFixed(d));
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x) => { const m = mean(x); return Math.sqrt(mean(x.map((v) => (v - m) ** 2))); };
const fit = (x, y) => { const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } const b = sxy / sxx; return { b, r: sxy / Math.sqrt(sxx * syy), res: sd(y.map((v, i) => v - my - b * (x[i] - mx))) }; };
const [file, logFile] = process.argv.slice(2);
const s = JSON.parse(readFileSync(file, 'utf8'));
const NAMES = ['unlock', 'impulse', 'lock'];
const ref10 = s.ref.blocks['10'];
const rows = [];
for (const b of s.blocks) {
  if (b.why !== null || !b.at) continue;
  const r = ref10 ? ref10.find((x) => Math.abs(x.start - b.start) < 1e-6) : null;
  const row = { start: b.start, gap: b.gap.median, on: [[], []], pk: [[], []], mf: [[], []], db: [[], []] };
  let ok = true;
  for (let ty = 0; ty < 2; ty++) for (let k = 0; k < 3; k++) {
    const a = b.at[ty] && b.at[ty][NAMES[k]];
    if (!a) { ok = false; continue; }
    row.on[ty][k] = a.on; row.pk[ty][k] = a.pk; row.db[ty][k] = a.db;
    row.mf[ty][k] = r && r.shifts && r.shifts[ty] && r.shifts[ty][k] !== null ? s.ref.at[ty][k] + r.shifts[ty][k] : NaN;
  }
  if (ok) rows.push(row);
}
console.log(`${file.replace(/.*\//, '')}: ${s.seconds} s, ${rows.length} blocks of 10 s with every sound found (of ${s.blocks.length})`);
const t = rows.map((r) => ((r.on[0][2] - r.on[0][0]) + (r.on[1][2] - r.on[1][0])) / 2);
console.log(`  mean lift time by the starts: ${f(Math.min(...t))} to ${f(Math.max(...t))} ms`);
const series = {};
for (const rule of ['on', 'mf', 'pk']) for (let k = 0; k < 3; k++) series[`${NAMES[k]}s' gap, ${rule === 'on' ? 'start' : rule === 'mf' ? 'match' : 'peak '}`] = rows.map((r) => r.gap + r[rule][1][k] - r[rule][0][k]);
series["timestamps' gap"] = rows.map((r) => r.gap);
for (let ty = 0; ty < 2; ty++) { series[`type ${ty}: unlock to lock, start`] = rows.map((r) => r.on[ty][2] - r.on[ty][0]); series[`type ${ty}: unlock to lock, match`] = rows.map((r) => r.mf[ty][2] - r.mf[ty][0]); series[`type ${ty}: unlock to impulse, start`] = rows.map((r) => r.on[ty][1] - r.on[ty][0]); series[`type ${ty}: unlock to impulse, match`] = rows.map((r) => r.mf[ty][1] - r.mf[ty][0]); series[`type ${ty}: impulse to lock, start`] = rows.map((r) => r.on[ty][2] - r.on[ty][1]); series[`type ${ty}: impulse to lock, match`] = rows.map((r) => r.mf[ty][2] - r.mf[ty][1]); series[`type ${ty}: unlock, start less match`] = rows.map((r) => r.on[ty][0] - r.mf[ty][0]); series[`type ${ty}: unlock level dB`] = rows.map((r) => r.db[ty][0]); }
for (const [k, v] of Object.entries(series)) { if (v.some((x) => Number.isNaN(x))) { console.log(`  ${k.padEnd(36)} (some blocks not matched)`); continue; } const a = fit(t, v); const d = v.slice(1).map((x, i) => x - v[i]); console.log(`  ${k.padEnd(36)} ${f(Math.min(...v)).padStart(7)} to ${f(Math.max(...v)).padStart(7)}  range ${f(Math.max(...v) - Math.min(...v))}  sd ${f(sd(v))}  block to block ${f(sd(d) / Math.SQRT2)}  | on lift time: slope ${f(a.b, 2).padStart(6)}, r ${f(a.r, 2).padStart(5)}, left over ${f(a.res)}`); }
const u1 = series["unlocks' gap, start"], u2 = series["unlocks' gap, match"];
if (!u2.some((x) => Number.isNaN(x))) { const a = fit(u1, u2); console.log(`  the two rules' unlocks' gaps against each other: r ${f(a.r, 2)}, slope ${f(a.b, 2)}; their difference sd ${f(sd(u1.map((x, i) => x - u2[i])))}`); }
console.log('  over time:  start s | lift | unlocks gap by start | by match | by peak | locks gap by start | by match | timestamps gap | unlock dB 0, 1');
for (const [i, r] of rows.entries()) console.log(`     ${f(r.start, 0).padStart(4)} | ${f(t[i])} | ${f(u1[i]).padStart(7)} | ${f(u2[i]).padStart(7)} | ${f(series["unlocks' gap, peak "][i]).padStart(7)} | ${f(series["locks' gap, start"][i]).padStart(7)} | ${f(series["locks' gap, match"][i]).padStart(7)} | ${f(r.gap).padStart(7)} | ${f(r.db[0][0], 1)} ${f(r.db[1][0], 1)}`);
