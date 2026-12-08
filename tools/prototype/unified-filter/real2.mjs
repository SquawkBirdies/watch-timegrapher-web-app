// Scratch: the second round's beat error on a real recording, where nobody knows the truth.
//   node real2.mjs <log.f0.json> [log.f1.json] [--steps] [--rows]
// Steadiness is judged against the gaps' own mean over eight whole turns of the escape wheel, centred on
// each second: it uses gaps from before and after, so no estimator on screen could have it.
// Steps are tried by adding a known change to every tock's time from a chosen second on.
import { readFileSync } from 'node:fs';
import { R2, runLever2, runTurnMean, numberedGaps, med, mad } from './lever2.mjs';
import { runJoint } from './joint.mjs';

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith('--'));
const wantSteps = args.includes('--steps');
const wantRows = args.includes('--rows');
const log = JSON.parse(readFileSync(files[0], 'utf8'));
const today = files[1] ? JSON.parse(readFileSync(files[1], 'utf8')) : log;
if (log.bph === null) log.bph = log.status.find((s) => s.bph)?.bph;
const perSec = log.bph / 7200;
const TEETH = 20;
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const rms = (xs) => Math.sqrt(mean(xs.map((v) => v * v)));
const sdOf = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((v) => (v - m) ** 2))); };

const gaps = numberedGaps(log.beats);
/** The reference: the mean of the gaps over two whole turns centred on `at`, or null near the ends. */
const TURNS = Number((args.find((a) => a.startsWith('--turns=')) || '--turns=8').slice(8));
const refCache = new Map();
const reference = (at, shift = null) => {
  if (!refCache.has(at)) {
    let i = gaps.findIndex((g) => g.t > at);
    if (i < 0) i = gaps.length;
    const lo = i - (TURNS / 2) * TEETH;
    const hi = i + (TURNS / 2) * TEETH;
    let v = null;
    if (lo >= 0 && hi <= gaps.length) {
      const xs = gaps.slice(lo, hi);
      // Whole turns, with at most two cycles missing.
      if (xs[xs.length - 1].k - xs[0].k <= TURNS * TEETH + 1) v = mean(xs.map((g) => g.g));
    }
    refCache.set(at, v);
  }
  const v = refCache.get(at);
  // A known change is added to the reference at its own second, not smeared over the window.
  return v === null ? null : v + (shift ? shift(at) : 0);
};

const variants = [
  ['second round', {}],
  ['first round (design 2)', null],
  ['  without the teeth', { TEETH: 0 }],
  ['  without widening', { COLOUR: false }],
  ['  wrong teeth (15)', { TEETH: 15 }],
  ['  wrong teeth (21)', { TEETH: 21 }],
];

console.log(`${files[0].replace(/.*\//, '')}: ${log.bph} vph, ${log.seconds.toFixed(0)} s, ${gaps.length} cycles`);
const todayShown = today.readings.filter((r) => !r.final && r.be !== null && r.beWhy === null);
const todayAll = today.readings.filter((r) => !r.final);
console.log(`  today (${files[1] ? 'sudden-change rule on' : 'this run'}): beat error shown in ${todayShown.length} of ${todayAll.length} updates, ${f(Math.min(...todayShown.map((r) => r.be)))} to ${f(Math.max(...todayShown.map((r) => r.be)))} ms, stated ±${f(med(todayShown.map((r) => r.beSd)))}; amplitude ${f(Math.min(...todayAll.filter((r) => r.amp !== null).map((r) => r.amp)), 1)} to ${f(Math.max(...todayAll.filter((r) => r.amp !== null).map((r) => r.amp)), 1)} deg; rate ${f(Math.min(...todayAll.filter((r) => r.rate !== null && r.t > 30).map((r) => r.rate)), 2)} to ${f(Math.max(...todayAll.filter((r) => r.rate !== null && r.t > 30).map((r) => r.rate)), 2)} s/day; held reasons ${JSON.stringify(todayAll.reduce((m, r) => { const k = r.beWhy ?? (r.be === null ? 'none' : 'shown'); m[k] = (m[k] || 0) + 1; return m; }, {}))}`);

const runs = new Map();
for (const [name, over] of variants) {
  let rows;
  let extra = '';
  if (over === null) {
    const j = runJoint(log, { couple: false });
    // The first round's filter holds the gap as (eps + g) t: its own level.
    rows = j.map((r) => ({ at: r.at, be: r.be, sd: r.beSd, why: r.be === null ? 'none' : r.beSd > 0.1 ? 'uncertain' : null, level: r.be === null || r.g === null ? null : r.be + r.g * r.lift, levelSd: null, restarts: r.restarts }));
  } else {
    const r = runLever2(log, over);
    rows = r.rows;
    extra = `; gaps left out ${r.gated} of ${r.gaps}`;
    if (name === 'second round') runs.teeth = r.teeth;
  }
  runs.set(name, rows);
  // Against the reference, in the beat error's own terms: the offset is common to both.
  const errs = [];
  let within = 0;
  let shown = 0;
  const sds = [];
  const lsds = [];
  for (const r of rows) {
    if (r.at < 30) continue;
    const ref = reference(r.at);
    if (ref === null || r.be === null) continue;
    if (r.why !== null) continue;
    shown++;
    // The first round's filter has no level of its own: compare its beat error with the reference less the same offset the second round uses.
    const second = runs.get('second round') || rows;
    const off = (second.find((x) => x.at === r.at) || {}).offset ?? null;
    const lvl = r.level !== null ? r.level : off !== null ? r.be + off : null;
    if (lvl === null) continue;
    const e = lvl - ref;
    errs.push(e);
    const lsd = r.levelSd !== null ? r.levelSd : r.sd;
    lsds.push(lsd);
    sds.push(r.sd);
    if (Math.abs(e) <= 2 * lsd) within++;
  }
  const seconds = rows.filter((r) => r.at >= 30 && reference(r.at) !== null).length;
  console.log(`  ${name.padEnd(24)} shown ${shown} of ${seconds} s; against the reference: rms ${f(rms(errs))} ms, worst ${f(Math.max(...errs.map(Math.abs)))}; gap part stated ±${f(med(lsds))}, within twice that ${within} of ${errs.length} (${f((100 * within) / errs.length, 0)}%); whole stated ±${f(med(sds))}; sudden-change restarts ${rows[rows.length - 1].restarts}${extra}`);
}
// The plain whole-turn mean.
{
  const rows = runTurnMean(log, TEETH);
  const errs = [];
  for (const r of rows) { if (r.at < 30 || r.be === null) continue; const ref = reference(r.at); if (ref !== null) errs.push(r.level - ref); }
  console.log(`  ${'mean of the last turn'.padEnd(24)} shown ${errs.length} s; against the reference: rms ${f(rms(errs))} ms, worst ${f(Math.max(...errs.map(Math.abs)))}`);
}
if (runs.teeth) console.log(`  the teeth as the filter has them at the end: ${runs.teeth.map((v) => f(v, 3)).join(' ')}`);

// The second round against today's readings where both are shown.
{
  const rows = runs.get('second round');
  const d = [];
  const inside = [];
  const inside2 = [];
  for (const r of todayShown) {
    const p = rows.find((x) => x.at === Math.floor(r.t));
    if (!p || p.be === null || p.why !== null) continue;
    d.push(Math.abs(p.be) - r.be);
    inside.push(Math.abs(Math.abs(p.be) - r.be) <= r.beSd ? 1 : 0);
    // The two share the offset, so what separates them is the gap part of each: the fast level's and a minute's mean.
    inside2.push(Math.abs(Math.abs(p.be) - r.be) <= 2 * Math.hypot(p.levelSd, r.beSd) ? 1 : 0);
  }
  if (d.length) console.log(`  second round less today's reading, at ${d.length} updates of today's: mean ${f(mean(d))} ms, sd ${f(sdOf(d))}, largest ${f(Math.max(...d.map(Math.abs)))}; within today's stated scatter in ${inside.reduce((s, v) => s + v, 0)} of ${inside.length}; within twice the two stated together in ${inside2.reduce((s, v) => s + v, 0)}`);
  const whys = rows.reduce((m, r) => { const k = r.why ?? 'shown'; m[k] = (m[k] || 0) + 1; return m; }, {});
  console.log(`  second round, seconds by state: ${JSON.stringify(whys)}; first shown at ${rows.find((r) => r.why === null)?.at ?? '-'} s; today's first at ${f(todayShown[0]?.t, 0)} s`);
}
if (wantRows) {
  const rows = runs.get('second round');
  const first = runs.get('first round (design 2)');
  console.log('    at   ref-level  second (level, ±gap part, be, ±)   first-round be   today be ±');
  for (const r of rows) {
    if (r.at % 5) continue;
    let t = null;
    for (const x of today.readings) { if (x.t <= r.at && !x.final) t = x; }
    const ref = reference(r.at);
    console.log(`   ${String(r.at).padStart(4)}  ${f(ref)}   ${f(r.level)} ${f(r.levelSd)} ${f(r.be === null ? null : Math.abs(r.be))} ${f(r.sd)} ${r.why ?? ''}   ${f(first[r.at - 1].be === null ? null : Math.abs(first[r.at - 1].be))}   ${f(t ? t.be : null)} ${f(t ? t.beSd : null)} ${t && t.beWhy ? t.beWhy : ''}`);
  }
}

// Known changes added to the recording's own gaps.
if (wantSteps) {
  console.log('  a known change added to every tock from a chosen second (seconds until the value is within 0.05 ms and stays so for 10 s; worst after that; restarts):');
  const cases = [];
  for (const size of [0.6, -0.6, 0.1, -0.1]) for (let T = 40.37; T < log.seconds - 30; T += 11.71) cases.push({ size, T });
  const names = [['first round (design 2)', null], ['second round', {}], ['  without the teeth', { TEETH: 0 }], ['mean of the last turn', 'turn']];
  for (const size of [0.6, -0.6, 0.1, -0.1]) {
    for (const [name, over] of names) {
      const times = [];
      const worsts = [];
      const late = [];
      let restarts = 0;
      let never = 0;
      let dash = 0;
      let notShowing = 0;
      for (const c of cases.filter((x) => x.size === size)) {
        const shift = (t) => (t >= c.T ? c.size : 0);
        let rows;
        if (over === null) {
          const copy = { ...log, beats: log.beats.map((b) => (b[2] === 1 && b[1] >= c.T ? [b[0], b[1] + c.size * 1e-3, b[2], b[3], b[4]] : b)) };
          rows = runJoint(copy, { couple: false }).map((r) => ({ at: r.at, level: r.be === null || r.g === null ? null : r.be + r.g * r.lift, be: r.be, why: r.be === null || r.beSd > 0.1 ? 'x' : null, restarts: r.restarts }));
        } else if (over === 'turn') rows = runTurnMean(log, TEETH, { shift }).map((r) => ({ ...r, why: r.be === null ? 'x' : null, restarts: 0 }));
        else rows = runLever2(log, over, { shift }).rows;
        const base = over === null ? runs.get('first round (design 2)') : null;
        const second = runs.get('second round');
        // Error against the reference with the same change added.
        const err = (r) => {
          const ref = reference(r.at, shift);
          if (ref === null || r.be === null || r.why !== null) return null;
          const off = second[r.at - 1].offset;
          const lvl = r.level !== null && r.level !== undefined ? r.level : r.be + off;
          return lvl - ref;
        };
        const before = rows.filter((r) => r.at <= c.T && r.at > c.T - 5);
        if (!before.length || before.some((r) => r.why !== null)) { notShowing++; continue; }
        const after = rows.filter((r) => r.at > c.T && r.at <= c.T + 60);
        let right = null;
        for (let i = 0; i < after.length; i++) {
          const win = after.slice(i, i + 10);
          if (win.length < 10) break;
          if (win.every((r) => { const e = err(r); return e !== null && Math.abs(e) <= 0.05; })) { right = after[i].at - c.T; break; }
        }
        if (right === null) never++; else times.push(right);
        dash += after.filter((r) => r.why !== null).length;
        if (right !== null) {
          const later = after.filter((r) => r.at - c.T >= right).map(err).filter((e) => e !== null).map(Math.abs);
          worsts.push(Math.max(...later));
          late.push(later.filter((e) => e > 0.05).length);
        }
        restarts += rows[rows.length - 1].restarts - (over === null ? base[base.length - 1].restarts : over === 'turn' ? 0 : second[second.length - 1].restarts);
      }
      const n = cases.filter((x) => x.size === size).length;
      times.sort((a, b) => a - b);
      console.log(`    ${(size > 0 ? '+' : '') + size.toFixed(1)} ms, ${name.padEnd(24)} ${n - notShowing} steps (${notShowing} more fell where nothing was showing): right after ${f(times[0], 1)} to ${f(times[times.length - 1], 1)} s (median ${f(med(times), 1)}), never in ${never}; later seconds off by more than 0.05: ${late.reduce((s, v) => s + v, 0)}; worst later ${f(Math.max(...worsts))}; dash ${dash} s in all; restarts ${restarts}`);
    }
  }
}
