// Scratch: what a recording of a co-axial says about the model, from a log of run.mjs.
//   node omega.mjs <log.json>... [--rows]
// The two beats are named by their lift: L takes the longer time from unlock to lock, S the shorter
// (the app's rule for a co-axial's tick). Everything is given as S against L.
import { readFileSync } from 'node:fs';
import { cycleGaps, med, mad, amplitudeOf } from './joint.mjs';

const args = process.argv.slice(2);
const showRows = args.includes('--rows');
const files = args.filter((a) => !a.startsWith('--'));
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, xs.length - 1)); };

/** Ordinary least squares y on x, with the correlation. */
function ols(x, y) {
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  return { slope: sxy / sxx, intercept: my - (sxy / sxx) * mx, r: sxy / Math.sqrt(sxx * syy), mx, my, sxx, sxy, syy };
}
/** Deming regression: `ratio` is the variance of y's error over the variance of x's. */
function deming(x, y, ratio) {
  const { sxx, sxy, syy, mx, my } = ols(x, y);
  const slope = (syy - ratio * sxx + Math.sqrt((syy - ratio * sxx) ** 2 + 4 * ratio * sxy * sxy)) / (2 * sxy);
  return { slope, intercept: my - slope * mx };
}
/** A seeded generator, so that the intervals are the same on every run. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
function bootstrap(n, fn, draws = 2000, seed = 7) {
  const r = rng(seed);
  const out = [];
  for (let d = 0; d < draws; d++) {
    const idx = Array.from({ length: n }, () => Math.floor(r() * n));
    const v = fn(idx);
    if (Number.isFinite(v)) out.push(v);
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * out.length)], out[Math.floor(0.975 * out.length)]];
}

const all = [];
for (const p of files) {
  const log = JSON.parse(readFileSync(p, 'utf8'));
  const bph = log.status.find((s) => s.bph)?.bph ?? 21600;
  const name = p.replace(/.*\//, '').replace(/\.f\d\.json$/, '');
  const lock = log.status.length ? log.status[0].t : null;
  const lost = log.status.filter((s) => s.state === 'listening').length;
  const made = log.stage.filter((s) => s.why === null && s.liftMs);
  // Which type takes the longer lift: by the whole capture, so that one noisy reading does not swap them.
  const longer = med(made.map((s) => s.liftMs[0] - s.liftMs[1])) >= 0 ? 0 : 1;
  const L = longer;
  const S = 1 - longer;
  const sign = L === 0 ? 1 : -1;
  const rows = made.map((s) => {
    const tL = s.liftMs[L];
    const tS = s.liftMs[S];
    const t = 0.5 * (tL + tS);
    // The loudest sound strictly between the unlock and the lock of each beat, in the plain average.
    const impulse = (j) => {
      if (!s.sounds || !s.pair) return null;
      const u = s.pair.unlock[j][0];
      const l = s.pair.lock[j][0];
      const between = s.sounds[j].filter((e) => e[0] > u + 0.3 && e[0] < l - 0.3);
      if (!between.length) return null;
      const top = between.reduce((a, b) => (b[2] > a[2] ? b : a));
      return { ms: top[0] - u, frac: (top[0] - u) / (l - u), db: top[2], count: between.length, peakMs: top[1] - u };
    };
    return {
      at: s.t, span: s.window[1] - s.window[0], amp: s.amplitude, tL, tS, t, ratio: tL / tS,
      e: sign * s.unlockGapMs, eSd: s.scatter ? s.scatter.unlockGapMs : null, gap: sign * s.timestampGapMs, lockGap: sign * s.lockGapMs,
      // How long after its unlock each beat is timed: the timestamp is 0 in `places`.
      dL: -s.places[L][0], dS: -s.places[S][0], failing: s.failing, beHeld: s.beHeld, ampHeld: s.ampHeld,
      impL: impulse(L), impS: impulse(S), unlockDb: s.unlockDb, lining: s.lining ? s.lining.state : null,
      levels: s.pair ? { uL: s.pair.unlock[L][2], uS: s.pair.unlock[S][2], lL: s.pair.lock[L][2], lS: s.pair.lock[S][2] } : null,
    };
  });
  const good = rows.filter((r) => r.failing !== null && r.failing <= 0.05);
  const full = good.filter((r) => r.span > 50);
  const use = full.length ? full : good;
  const rate = log.readings.filter((r) => r.rate !== null);
  console.log(`\n${name}: ${log.seconds.toFixed(0)} s, ${bph} vph, locked at ${f(lock, 1)} s, lock lost ${lost} times; last rate ${rate.length ? f(rate[rate.length - 1].rate, 2) : '-'} s/day; readings made ${log.stage.length}, sounds found in ${made.length}, at most 5% of draws failing in ${good.length}, of them ${full.length} over 50 s of beats; type ${L} is the longer lift`);
  if (!use.length) continue;
  const col = (k) => use.map((r) => r[k]);
  const span = (k, d = 3) => `${f(med(col(k)), d)} (${f(Math.min(...col(k)), d)} to ${f(Math.max(...col(k)), d)})`;
  console.log(`  over ${use.length} readings: amplitude ${span('amp', 1)} deg; lift L ${span('tL')} ms, S ${span('tS')} ms, L/S ${span('ratio')}; beat error ${span('e')} ms (stated ${f(med(col('eSd').filter((v) => v !== null)))}); timed gap ${span('gap')} ms; lock gap ${span('lockGap')} ms`);
  console.log(`  timed after its unlock: L ${span('dL')} ms = ${f(med(use.map((r) => r.dL / r.tL)), 3)} of its lift; S ${span('dS')} ms = ${f(med(use.map((r) => r.dS / r.tS)), 3)} of its lift; shape eps ${f(med(use.map((r) => r.e / r.t)), 4)}, g ${f(med(use.map((r) => (r.gap - r.e) / r.t)), 4)}`);
  const imp = (k) => use.map((r) => r[k]).filter(Boolean);
  for (const [k, label] of [['impL', 'L'], ['impS', 'S']]) {
    const xs = imp(k);
    if (xs.length) console.log(`  loudest sound between unlock and lock, ${label}: ${f(med(xs.map((x) => x.ms)))} ms after the unlock (${f(Math.min(...xs.map((x) => x.ms)))} to ${f(Math.max(...xs.map((x) => x.ms)))}) = ${f(med(xs.map((x) => x.frac)), 3)} of the lift; ${f(med(xs.map((x) => x.db)), 1)} dB; ${f(med(xs.map((x) => x.count)), 0)} sounds between; in ${xs.length} of ${use.length} readings`);
  }
  if (use[0].levels) console.log(`  levels over the quiet stretch, dB: unlock L ${f(med(use.map((r) => r.levels.uL)), 1)}, S ${f(med(use.map((r) => r.levels.uS)), 1)}; lock L ${f(med(use.map((r) => r.levels.lL)), 1)}, S ${f(med(use.map((r) => r.levels.lS)), 1)}`);
  if (showRows) {
    console.log('     at  span   amp     tL     tS   L/S      e    ±sd    gap    dL  dL/tL    dS  dS/tS  impL(ms,frac)  impS(ms,frac) fail held');
    for (const r of rows) console.log(`  ${f(r.at, 0).padStart(5)} ${f(r.span, 0).padStart(4)} ${f(r.amp, 1).padStart(6)} ${f(r.tL, 2).padStart(6)} ${f(r.tS, 2).padStart(6)} ${f(r.ratio, 3)} ${f(r.e, 3).padStart(6)} ${f(r.eSd, 3)} ${f(r.gap, 3).padStart(6)} ${f(r.dL, 2)} ${f(r.dL / r.tL, 3)} ${f(r.dS, 2)} ${f(r.dS / r.tS, 3)} ${r.impL ? `${f(r.impL.ms, 2)},${f(r.impL.frac, 2)}` : '   -   '} ${r.impS ? `${f(r.impS.ms, 2)},${f(r.impS.frac, 2)}` : '   -   '} ${f(r.failing, 2)} ${r.beHeld ?? ''}/${r.ampHeld ?? ''} ${r.lining ?? ''}`);
  }
  // Within the capture, reading by reading (the readings overlap, so these are slopes, not tests).
  if (use.length >= 8) {
    const t = col('t');
    const within = (label, y, model) => {
      const o = ols(t, y);
      console.log(`  within the capture, ${label} against the mean lift time: slope ${f(o.slope, 3)} per ms, r ${f(o.r, 2)}; the model's proportion would be ${f(model, 3)}`);
    };
    within('beat error', col('e'), med(use.map((r) => r.e / r.t)));
    within('timed gap', col('gap'), med(use.map((r) => r.gap / r.t)));
    within('L lift', col('tL'), med(use.map((r) => r.tL / r.t)));
    within('S lift', col('tS'), med(use.map((r) => r.tS / r.t)));
    within('L timed point', col('dL'), med(use.map((r) => r.dL / r.t)));
    within('S timed point', col('dS'), med(use.map((r) => r.dS / r.t)));
    const iL = use.filter((r) => r.impL);
    if (iL.length >= 8) { const o = ols(iL.map((r) => r.t), iL.map((r) => r.impL.ms)); console.log(`  within the capture, L's loudest middle sound against the mean lift time: slope ${f(o.slope, 3)} per ms, r ${f(o.r, 2)}; in proportion it would be ${f(med(iL.map((r) => r.impL.ms / r.t)), 3)}`); }
    const iS = use.filter((r) => r.impS);
    if (iS.length >= 8) { const o = ols(iS.map((r) => r.t), iS.map((r) => r.impS.ms)); console.log(`  within the capture, S's loudest middle sound against the mean lift time: slope ${f(o.slope, 3)} per ms, r ${f(o.r, 2)}; in proportion it would be ${f(med(iS.map((r) => r.impS.ms / r.t)), 3)}`); }
  }
  // Block by block: each 10 s block's lift time against the gap of its cycles. The blocks do not overlap.
  const gaps = cycleGaps(log.beats).map((g) => ({ t: g.t, g: sign * g.g }));
  const seen = new Map();
  for (const s of log.stage) for (const b of s.why === null && s.blocks ? s.blocks : []) if (b.ms !== null) seen.set(b.start, b);
  const pairs = [];
  for (const b of seen.values()) {
    const xs = gaps.filter((x) => x.t >= b.start && x.t < b.start + 10).map((x) => x.g);
    if (xs.length >= 8) pairs.push({ start: b.start, gap: med(xs), se: (1.2533 * mad(xs)) / Math.sqrt(xs.length), lift: b.ms, sd: b.sd, amp: amplitudeOf(log.liftAngle, bph, b.ms) });
  }
  if (pairs.length >= 5) {
    const x = pairs.map((q) => q.lift);
    const y = pairs.map((q) => q.gap);
    const o = ols(x, y);
    const ratio = (med(pairs.map((q) => q.se)) / med(pairs.map((q) => q.sd))) ** 2;
    const d = deming(x, y, ratio);
    const ci = bootstrap(pairs.length, (idx) => deming(idx.map((i) => x[i]), idx.map((i) => y[i]), ratio).slope);
    const rci = bootstrap(pairs.length, (idx) => ols(idx.map((i) => x[i]), idx.map((i) => y[i])).r);
    console.log(`  block by block (${pairs.length} blocks of 10 s): lift ${f(Math.min(...x), 2)} to ${f(Math.max(...x), 2)} ms (sd ${f(sd(x), 3)}, each stated ±${f(med(pairs.map((q) => q.sd)), 3)}), amplitude ${f(Math.min(...pairs.map((q) => q.amp)), 0)} to ${f(Math.max(...pairs.map((q) => q.amp)), 0)} deg; gap ${f(Math.min(...y))} to ${f(Math.max(...y))} ms (sd ${f(sd(y), 3)}, each ±${f(med(pairs.map((q) => q.se)), 3)})`);
    console.log(`    gap against lift: r ${f(o.r, 2)} (95% ${f(rci[0], 2)} to ${f(rci[1], 2)}); slope ${f(o.slope, 2)} plain, ${f(d.slope, 2)} allowing for the lift's own noise (95% ${f(ci[0], 2)} to ${f(ci[1], 2)}); the model's proportion gap/lift is ${f(mean(y) / mean(x), 2)}`);
    // How well the gap alone would give the block's lift time, once the line is known.
    const res = pairs.map((q) => q.lift - (mean(x) + (q.gap - mean(y)) / d.slope));
    console.log(`    lift told from the gap by that line: residual sd ${f(sd(res), 3)} ms = ${f((sd(res) / mean(x)) * mean(pairs.map((q) => q.amp)), 1)} deg, against the blocks' own stated ±${f(med(pairs.map((q) => q.sd)), 3)} ms`);
  }
  all.push({ name, use, rows, pairs, bph });
}

// Across the captures: do the two lifts, the beat error and the timed points keep their proportions?
if (all.length > 1) {
  console.log('\nacross the captures (medians of the readings used):');
  console.log('  capture     amp     tL     tS    L/S      e   e/t    gap  gap/t  dL/tL  dS/tS  impL frac  impS frac');
  for (const c of all) {
    const m = (fn) => med(c.use.map(fn).filter((v) => v !== null && Number.isFinite(v)));
    console.log(`  ${c.name.padEnd(9)} ${f(m((r) => r.amp), 1).padStart(6)} ${f(m((r) => r.tL), 2).padStart(6)} ${f(m((r) => r.tS), 2).padStart(6)} ${f(m((r) => r.ratio), 3).padStart(6)} ${f(m((r) => r.e), 3).padStart(6)} ${f(m((r) => r.e / r.t), 4)} ${f(m((r) => r.gap), 3).padStart(6)} ${f(m((r) => r.gap / r.t), 3)} ${f(m((r) => r.dL / r.tL), 3)} ${f(m((r) => r.dS / r.tS), 3)} ${f(m((r) => (r.impL ? r.impL.frac : null)), 3)}(${f(m((r) => (r.impL ? r.impL.ms : null)), 2)}) ${f(m((r) => (r.impS ? r.impS.frac : null)), 3)}(${f(m((r) => (r.impS ? r.impS.ms : null)), 2)})`);
  }
  const pool = all.flatMap((c) => c.use);
  const o1 = ols(pool.map((r) => r.tS), pool.map((r) => r.tL));
  console.log(`  pooled, L lift against S lift over ${pool.length} readings: tL = ${f(o1.intercept, 2)} + ${f(o1.slope, 3)} tS, r ${f(o1.r, 3)} (in proportion the intercept would be 0)`);
  const o2 = ols(pool.map((r) => r.t), pool.map((r) => r.e));
  console.log(`  pooled, beat error against mean lift: e = ${f(o2.intercept, 3)} + ${f(o2.slope, 3)} t, r ${f(o2.r, 2)} (in proportion the intercept would be 0)`);
}
