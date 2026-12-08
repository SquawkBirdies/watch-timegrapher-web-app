// Scratch: print what one run's log holds, for the noise budget.
//   node look.mjs <log.json>
import { readFileSync } from 'node:fs';

const log = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };

console.log(`${log.scenario} seed ${log.seed}, follow ${log.followSteps}: ${log.escapement} at ${log.liftAngle} deg, ${log.bph ?? 'auto'} vph, ${log.seconds} s; computed in ${log.elapsed.toFixed(0)} s, ${f(log.stageSeconds, 1)} s in the stage`);
for (const s of log.status) console.log(`  ${f(s.t, 1)} s ${s.state} (${s.reason})`);

// Per-cycle gaps: the tock less the midpoint of the ticks either side, beats timed alone and confident.
const byN = new Map();
for (const [n, t, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(n, { t, type });
const gaps = [];
for (const [n, b] of byN) {
  if (b.type !== 1) continue;
  const a = byN.get(n - 1);
  const c = byN.get(n + 1);
  if (!a || !c) continue;
  gaps.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) });
}
gaps.sort((x, y) => x.t - y.t);
const g = gaps.map((x) => x.g);
console.log(`  ${gaps.length} cycle gaps: median ${f(med(g))} ms, robust scatter ${f(mad(g))} ms a cycle`);
for (let a = 10; a < log.seconds; a += 10) {
  const w = gaps.filter((x) => x.t >= a && x.t < a + 10).map((x) => x.g);
  if (w.length > 5) process.stdout.write(`${a}:${f(med(w))}±${f(mad(w) / Math.sqrt(w.length))} `);
}
console.log();
console.log('  tracker: ' + log.tracker.filter((_, i) => i % 15 === 0).map((k) => `${f(k.t, 0)}s δ${f(k.offsetMs)}±${f(k.offsetSdMs)} sc ${f(k.scatterMs[0])}/${f(k.scatterMs[1])}`).join(' | '));
console.log('  readings of the sounds:');
for (const s of log.stage) {
  const lin = s.lining;
  let last = '';
  if (lin && lin.shifts[0].mids.length) {
    const i = lin.shifts[0].mids.length - 1;
    const sh = lin.shifts.map((b) => `u ${f(b.shifts[0][i])}±${f(b.scatter ? b.scatter[0][i] : null)} l ${f(b.shifts[1][i])}±${f(b.scatter ? b.scatter[1][i] : null)}`);
    last = ` last block@${f(lin.shifts[0].mids[i], 1)}: tick ${sh[0]} | tock ${sh[1]}`;
  }
  console.log(`   ${f(s.t, 1)} s [${f(s.window[0], 1)}-${f(s.window[1], 1)}] ${s.why ?? ''} gap ${f(s.timestampGapMs)} e ${f(s.unlockGapMs)}±${f(s.scatter ? s.scatter.unlockGapMs : null)} (${s.beHeld ?? 'shown'}) lift ${s.liftMs ? s.liftMs.map((v) => f(v, 2)).join('/') : '-'} A ${f(s.amplitude, 1)}±${f(s.scatter ? s.scatter.amplitude : null, 1)} (${s.ampHeld ?? 'shown'}) fail ${f(s.failing, 2)} ${lin ? lin.state : ''}${last} blocks ${s.blocks ? s.blocks.map((b) => `${f(b.ms, 2)}±${f(b.sd, 2)}`).join(',') : '-'}`);
}
const shown = log.readings.filter((r) => r.be !== null);
console.log(`  beat error shown in ${shown.length} of ${log.readings.length} readings; amplitude in ${log.readings.filter((r) => r.amp !== null).length}`);
console.log('  screen: ' + log.readings.filter((_, i) => i % 5 === 0).map((r) => `${f(r.t, 0)}:${r.be === null ? `-(${r.beWhy})` : f(r.be, 2)}/${r.amp === null ? `-(${r.ampWhy})` : f(r.amp, 0)}`).join(' '));
console.log('  truth: ' + log.truth.slice(0, 6).map((x) => `${f(x.t, 1)}s e ${x.beatOffsetMs} A ${x.amplitude}`).join(' | ') + (log.truth.length > 6 ? ` ... (${log.truth.length})` : ''));
