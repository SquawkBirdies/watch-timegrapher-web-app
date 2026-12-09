// Scratch: how far the unlock and the lock stand over the quiet stretch in each output of shapes.mjs, and that
// stretch's scatter, to see whether the scatter falls as more beats are averaged.
//   node noiselevels.mjs <shapes out.json>...
import { readFileSync } from 'node:fs';
const med = (x) => { const s = [...x].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
for (const file of process.argv.slice(2)) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  const rows = d.stretches.filter((r) => r.why === null);
  const out = [0, 1].map((j) => ({ noise: med(rows.map((r) => r.types[j].noise)), db: med(rows.map((r) => r.types[j].unlock.db)), lockDb: med(rows.map((r) => r.types[j].lock.db)) }));
  console.log(file.replace(/.*\//, '').padEnd(26), `${rows.length} of ${d.stretches.length} stretches paired, ${rows[0] ? rows[0].counts[0] : '-'} beats each | quiet scatter type 0 ${out[0].noise.toExponential(2)}, type 1 ${out[1].noise.toExponential(2)} | unlock dB ${out[0].db.toFixed(1)}, ${out[1].db.toFixed(1)} | lock dB ${out[0].lockDb.toFixed(1)}, ${out[1].lockDb.toFixed(1)}`);
}
