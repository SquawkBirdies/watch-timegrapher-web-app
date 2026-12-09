// Scratch: with a faint unlock, can the loud sounds carry the beat error between readings of the unlock?
//   node standin.mjs <clean s6.json> <noisy s6.json>...
// Both from sounds6.mjs with the same log. Every 10 s block of the noisy copy gives its gaps by the matched
// filter (unlocks, impulses, locks) and the timestamps' gap. Each way of reading the beat error uses only that
// block and earlier ones, and is scored against the clean recording's own unlocks' gap, centred over 3 blocks.
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const rms = (x) => (x.length ? Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) : NaN);
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const ok = (v) => typeof v === 'number' && !Number.isNaN(v);
function rowsOf(file) {
  const s = JSON.parse(readFileSync(file, 'utf8'));
  return s.ref.blocks['10'].map((r) => {
    const at = (ty, k) => (r.shifts && r.shifts[ty] && r.shifts[ty][k] !== null && r.shifts[ty][k] !== undefined ? s.ref.at[ty][k] + r.shifts[ty][k] : NaN);
    const gap = (k) => r.gap.median + at(1, k) - at(0, k);
    return { start: r.start, G: r.gap.median, U: gap(0), I: gap(1), K: gap(2), P: 0.5 * (at(0, 2) - at(0, 1) + at(1, 2) - at(1, 1)), L: 0.5 * (at(0, 2) - at(0, 0) + at(1, 2) - at(1, 0)) };
  });
}
const [cleanFile, ...files] = process.argv.slice(2);
const clean = rowsOf(cleanFile);
const ref = clean.map((_, k) => mean([k - 1, k, k + 1].filter((i) => i >= 0 && i < clean.length).map((i) => clean[i].U).filter(ok)));
const FROM = 6; // the first minute is left for the offsets to form
/** Least squares of y on x over the pairs given: y = a + s (x - mean x). */
function line(xs, ys) { const mx = mean(xs), my = mean(ys); let sxy = 0, sxx = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } return { mx, my, s: sxx > 0 ? sxy / sxx : 0 }; }
const WAYS = {
  'the unlock, this block alone (10 s)': (n, k) => n[k].U,
  'the unlock over the last 6 blocks (60 s, as today)': (n, k) => mean(n.slice(Math.max(0, k - 5), k + 1).map((r) => r.U).filter(ok)),
  'the unlock over the last 18 blocks (3 min)': (n, k) => mean(n.slice(Math.max(0, k - 17), k + 1).map((r) => r.U).filter(ok)),
};
for (const [name, key] of [['impulses', 'I'], ['locks', 'K'], ['timestamps', 'G']]) {
  WAYS[`${name}' gap of this block, less its offset to the unlocks over all blocks so far`] = (n, k) => { const past = n.slice(0, k + 1).filter((r) => ok(r.U) && ok(r[key])); return n[k][key] - mean(past.map((r) => r[key] - r.U)); };
  WAYS[`  the same, the offset following impulse-to-lock time`] = null;
  WAYS[`${name}: offset with a slope on the impulse-to-lock time`] = (n, k) => { const past = n.slice(0, k + 1).filter((r) => ok(r.U) && ok(r[key]) && ok(r.P)); if (past.length < 6 || !ok(n[k].P)) return NaN; const ln = line(past.map((r) => r.P), past.map((r) => r[key] - r.U)); const s = Math.max(-1, Math.min(1, ln.s)); return n[k][key] - (ln.my + s * (n[k].P - ln.mx)); };
}
delete WAYS['  the same, the offset following impulse-to-lock time'];
for (const file of [cleanFile, ...files]) {
  const n = rowsOf(file);
  console.log(`${file.replace(/.*\//, '')}: ${n.length} blocks; scored from block ${FROM + 1} on against the clean unlocks' gap (${f(Math.min(...ref.filter(ok)))} to ${f(Math.max(...ref.filter(ok)))} ms)`);
  for (const [name, way] of Object.entries(WAYS)) {
    const err = [];
    for (let k = FROM; k < n.length; k++) { const v = way(n, k); if (ok(v) && ok(ref[k])) err.push(v - ref[k]); }
    const d = err.slice(1).map((v, i) => v - err[i]);
    console.log(`    ${name.padEnd(78)} error rms ${f(rms(err))}, mean ${f(mean(err)).padStart(6)}, worst ${f(Math.max(...err.map(Math.abs)))}, block to block ${f(rms(d) / Math.SQRT2)} (${err.length} blocks)`);
  }
}
