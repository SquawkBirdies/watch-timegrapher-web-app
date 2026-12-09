// Scratch: on a lever recording's log, which of the two gaps moves, and does either follow the lift time?
//   node offsetlook.mjs <log.json>...
// Each reading of the sounds gives, for each beat type, where its unlock and its lock lie from its timestamp.
// unlocks' gap = timestamps' gap + (unlock place of type 1 less type 0), so whatever moves the one and not the
// other is in that difference of places.
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '-' : v.toFixed(d));
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x) => { const m = mean(x); return Math.sqrt(mean(x.map((v) => (v - m) ** 2))); };
const fit = (x, y) => { const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } const b = sxy / sxx; return { b, r: sxy / Math.sqrt(sxx * syy), resSd: sd(y.map((v, i) => v - my - b * (x[i] - mx))) }; };
for (const file of process.argv.slice(2)) {
  const log = JSON.parse(readFileSync(file, 'utf8'));
  const rows = log.stage.filter((s) => s.why === null && s.places && s.liftMs && s.unlockGapMs !== null && s.timestampGapMs !== null);
  const shown = rows.filter((s) => s.beHeld === null);
  console.log(`${file.replace(/.*\//, '')}: ${log.stage.length} readings of the sounds, ${rows.length} with every place, ${shown.length} of them fit to show`);
  for (const [name, set] of [['every reading with its places', rows], ['fit to show', shown]]) {
    if (set.length < 8 || (name === 'fit to show' && set.length === rows.length)) continue;
    const t = set.map((s) => (s.liftMs[0] + s.liftMs[1]) / 2);
    const q = {
      "unlocks' gap (today's beat error)": set.map((s) => s.unlockGapMs),
      "timestamps' gap": set.map((s) => s.timestampGapMs),
      "locks' gap": set.map((s) => s.lockGapMs),
      'unlock place, type 1 less type 0': set.map((s) => s.places[1][0] - s.places[0][0]),
      'lock place, type 1 less type 0': set.map((s) => s.places[1][1] - s.places[0][1]),
      'lift time, type 0 less type 1': set.map((s) => s.liftMs[0] - s.liftMs[1]),
      'unlock place, type 0': set.map((s) => s.places[0][0]),
      'unlock place, type 1': set.map((s) => s.places[1][0]),
    };
    console.log(`  ${name} (${set.length}): mean lift time ${f(Math.min(...t))} to ${f(Math.max(...t))} ms (sd ${f(sd(t))}); amplitude ${f(Math.min(...set.map((s) => s.amplitude)), 1)} to ${f(Math.max(...set.map((s) => s.amplitude)), 1)} deg`);
    for (const [k, v] of Object.entries(q)) { const a = fit(t, v); console.log(`    ${k.padEnd(36)} ${f(Math.min(...v)).padStart(7)} to ${f(Math.max(...v)).padStart(7)}, sd ${f(sd(v))}; on the lift time: slope ${f(a.b, 2).padStart(6)} ms per ms, r ${f(a.r, 2).padStart(5)}, left over sd ${f(a.resSd)}`); }
    const u = q["unlocks' gap (today's beat error)"]; const d = u.slice(1).map((v, i) => v - u[i]); const g = q["timestamps' gap"]; const dg = g.slice(1).map((v, i) => v - g[i]);
    console.log(`    from one reading to the next: unlocks' gap moves by ${f(sd(d))} rms, timestamps' gap by ${f(sd(dg))}; stated scatter of the unlocks' gap ${f(mean(set.map((s) => s.scatter ? s.scatter.unlockGapMs : NaN).filter((x) => !Number.isNaN(x))))}`);
  }
  const step = Math.max(1, Math.floor(rows.length / 14));
  console.log('    over time:   t s | shown | lift 0 | lift 1 | unlocks gap | timestamps gap | locks gap | unlock dB | amplitude');
  for (let i = 0; i < rows.length; i += step) { const s = rows[i]; console.log(`      ${f(s.t, 0).padStart(4)} | ${s.beHeld === null ? 'yes' : String(s.beHeld).slice(0, 9).padEnd(3)} | ${f(s.liftMs[0])} | ${f(s.liftMs[1])} | ${f(s.unlockGapMs).padStart(7)} | ${f(s.timestampGapMs).padStart(7)} | ${f(s.lockGapMs).padStart(7)} | ${f(s.unlockDb, 1)} | ${f(s.amplitude, 1)}`); }
}
