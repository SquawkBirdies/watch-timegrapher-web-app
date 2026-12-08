// Scratch: what each measurement delivers, from the logs of run.mjs (steady runs and captures).
//   node budget.mjs <log.json>...
import { readFileSync } from 'node:fs';
import { cycleGaps, med, mad, amplitudeOf } from './joint.mjs';

const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const range = (xs, d = 3) => (xs.length ? `${f(Math.min(...xs), d)} to ${f(Math.max(...xs), d)} (median ${f(med(xs), d)})` : '-');

for (const p of process.argv.slice(2)) {
  const log = JSON.parse(readFileSync(p, 'utf8'));
  const bph = log.bph ?? (log.scenario === 'eta' ? 28800 : 21600);
  const lock = log.status.length ? log.status[0].t : 0;
  const gaps = cycleGaps(log.beats).filter((g) => g.t > lock + 2);
  const g = gaps.map((x) => x.g);
  const span = gaps.length ? gaps[gaps.length - 1].t - gaps[0].t : 0;
  console.log(`\n${log.scenario} seed ${log.seed}: ${log.escapement}, ${bph} vph, lock at ${f(lock, 1)} s`);
  console.log(`  cycle gaps: ${gaps.length} in ${f(span, 0)} s (${f(gaps.length / span, 2)} a second), level ${f(med(g))} ms, robust scatter ${f(mad(g))} ms a cycle`);
  const sc = [0, 1].map((j) => log.tracker.filter((k) => k.t > lock + 10).map((k) => k.scatterMs[j]));
  console.log(`  tracker's assumed timestamp scatter: type 0 ${range(sc[0])}, type 1 ${range(sc[1])} ms`);
  // 5 s and 10 s windows of the gap: how far their centres scatter, and what their own standard error says.
  for (const w of [2, 5, 10]) {
    const centres = [];
    const ses = [];
    for (let a = lock + 2; a + w <= log.seconds; a += w) {
      const xs = gaps.filter((x) => x.t >= a && x.t < a + w).map((x) => x.g);
      if (xs.length < 4) continue;
      centres.push(med(xs));
      ses.push((1.2533 * mad(xs)) / Math.sqrt(xs.length));
    }
    const m = centres.reduce((s, v) => s + v, 0) / centres.length;
    const sd = Math.sqrt(centres.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, centres.length - 1));
    console.log(`  gap over ${w} s: ${centres.length} windows, centres scatter by ${f(sd)} ms; each one's own standard error ${f(med(ses))} ms`);
  }
  // The blocks of the latest reading that found the sounds: each sound's shift and its scatter.
  const ok = log.stage.filter((s) => s.why === null && s.lining && s.lining.shifts[0].scatter);
  const names = ['tick unlock', 'tick lock', 'tock unlock', 'tock lock'];
  const all = [[], [], [], []];
  for (const s of ok) {
    // Only the newest block of each reading, so that no block is counted twice.
    s.lining.shifts.forEach((b, j) => {
      const i = b.mids.length - 1;
      for (const k of [0, 1]) if (b.scatter[k][i] !== null) all[2 * j + k].push(b.scatter[k][i]);
    });
  }
  names.forEach((n, i) => console.log(`  ${n}, place in a 10 s block: scatter ${range(all[i])} ms over ${all[i].length} blocks; ${all[i].filter((v) => v > 0.1).length} over 0.1 ms`));
  const blocks = log.stage.flatMap((s) => (s.why === null && s.blocks ? s.blocks : []));
  const sd = blocks.filter((b) => b.sd !== null).map((b) => b.sd);
  const ms = blocks.filter((b) => b.ms !== null).map((b) => b.ms);
  if (ms.length) {
    const t = med(ms);
    const perDeg = t / amplitudeOf(log.liftAngle, bph, t);
    console.log(`  10 s blocks' lift time: ${blocks.length} blocks, ${blocks.length - ms.length} with no measurement; level ${f(t)} ms; stated scatter ${range(sd)} ms = ${f(med(sd) / perDeg, 1)} deg at the median; the blocks themselves scatter by ${f(mad(ms))} ms = ${f(mad(ms) / perDeg, 1)} deg`);
  }
  const shown = log.stage.filter((s) => s.why === null && s.beHeld === null && s.scatter);
  console.log(`  the minute's readings: ${log.stage.length} made, ${shown.length} with the beat error fit to show; its stated scatter ${range(shown.map((s) => s.scatter.unlockGapMs))} ms; amplitude's ${range(shown.map((s) => s.scatter.amplitude), 1)} deg`);
  const full = shown.filter((s) => s.window[1] - s.window[0] > 50);
  if (full.length) console.log(`    with 50 s of beats or more (${full.length}): beat error ${range(full.map((s) => Math.abs(s.unlockGapMs)))} ms, stated ${range(full.map((s) => s.scatter.unlockGapMs))}; timestamp gap ${range(full.map((s) => s.timestampGapMs))}; lifts ${range(full.map((s) => 0.5 * (s.liftMs[0] + s.liftMs[1])))} ms`);
  // The shape numbers of the last shown reading.
  if (shown.length) {
    const s = shown[shown.length - 1];
    const t = 0.5 * (s.liftMs[0] + s.liftMs[1]);
    console.log(`    last: e ${f(s.unlockGapMs)} ms, gap ${f(s.timestampGapMs)} ms, lift ${f(s.liftMs[0], 2)} and ${f(s.liftMs[1], 2)} ms -> eps ${f(s.unlockGapMs / t, 4)}, g ${f((s.timestampGapMs - s.unlockGapMs) / t, 4)}`);
  }
  // Block by block: the gap against the lift time (do they move together?).
  const seen = new Map();
  for (const s of log.stage) for (const b of s.why === null && s.blocks ? s.blocks : []) if (b.ms !== null) seen.set(b.start, b);
  const pairs = [];
  for (const b of seen.values()) {
    const xs = gaps.filter((x) => x.t >= b.start && x.t < b.start + 10).map((x) => x.g);
    if (xs.length >= 8) pairs.push({ start: b.start, gap: med(xs), se: (1.2533 * mad(xs)) / Math.sqrt(xs.length), lift: b.ms, sd: b.sd });
  }
  if (pairs.length >= 4) {
    const mx = pairs.reduce((s, q) => s + q.lift, 0) / pairs.length;
    const my = pairs.reduce((s, q) => s + q.gap, 0) / pairs.length;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const q of pairs) { sxx += (q.lift - mx) ** 2; sxy += (q.lift - mx) * (q.gap - my); syy += (q.gap - my) ** 2; }
    console.log(`  gap against lift time over ${pairs.length} blocks: correlation ${f(sxy / Math.sqrt(sxx * syy), 2)}, slope ${f(sxy / sxx, 2)} ms of gap per ms of lift (their ratio ${f(my / mx, 2)}); lift spans ${f(Math.min(...pairs.map((q) => q.lift)), 2)} to ${f(Math.max(...pairs.map((q) => q.lift)), 2)} ms`);
    if (pairs.length <= 8) console.log('    ' + pairs.map((q) => `${f(q.start, 0)}s: gap ${f(q.gap)}±${f(q.se)} lift ${f(q.lift, 2)}±${f(q.sd, 2)}`).join(' | '));
  }
}
