// Scratch: today's screen against the prototype joint filter, on the logs of run.mjs.
//   node evaluate.mjs <outDir> <scenario> [seed] [json-out]
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runJoint, runTwoSpeed, cycleGaps, amplitudeOf, med, mad } from './joint.mjs';

const [dir, scenario, seedArg, jsonOut] = process.argv.slice(2);
const seed = seedArg || '1';
const eTol = Number(process.argv[6] || 0.05);
const load = (f) => {
  const p = path.join(dir, `${scenario}.s${seed}.f${f}.json`);
  if (!existsSync(p)) return null;
  const log = JSON.parse(readFileSync(p, 'utf8'));
  if (log.bph === null) log.bph = scenario === 'eta' ? 28800 : 21600;
  return log;
};
const today0 = load(1);
const raw = load(0) || today0; // rule B off: what a joint filter would be fed
const today = today0 || raw;
if (!today0) console.log("(no run with rule B on yet: the today columns are the run with it off)");
const f = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? '  -  ' : v.toFixed(d));

const truthAt = (log, t) => {
  let cur = null;
  for (const x of log.truth) { if (x.t <= t) cur = x; else break; }
  return cur;
};
const change = raw.truth.length > 1 && raw.truth.length < 10 ? raw.truth[1].t : null;

const joint = runJoint(raw);
const loose = runJoint(raw, { couple: false });
const two = runTwoSpeed(raw);
const screenAt = (t) => {
  let cur = null;
  for (const r of today.readings) { if (r.t <= t) cur = r; else break; }
  return cur;
};

const rows = [];
for (let t = 1; t <= raw.seconds; t++) {
  const tr = truthAt(raw, t);
  const s = screenAt(t);
  const j = joint[t - 1];
  const l = loose[t - 1];
  const w = two[t - 1];
  const show = (v, sd, limit) => (v !== null && v !== undefined && sd !== null && sd !== undefined && sd <= limit ? v : null);
  rows.push({
    t,
    eTrue: tr ? tr.beatOffsetMs : null,
    aTrue: tr ? tr.amplitude : null,
    eToday: s && s.be !== null ? Math.abs(s.be) : null, eTodaySd: s ? s.beSd : null, eTodayWhy: s ? s.beWhy : null,
    aToday: s ? s.amp : null, aTodaySd: s ? s.ampSd : null,
    eJoint: show(j.be === null ? null : Math.abs(j.be), j.beSd, 0.1), eJointSd: j.beSd, eJointRaw: j.be === null ? null : Math.abs(j.be),
    // Live while the gaps hold the lift time to 5 degrees; otherwise as it stood at the newest block, as today.
    aJoint: show(j.amp, j.ampSd, 5) ?? show(j.blockAmp, j.blockAmpSd, 5), aJointSd: j.ampSd !== null && j.ampSd <= 5 ? j.ampSd : j.blockAmpSd, aJointRaw: j.amp, aJointLive: j.ampSd !== null && j.ampSd <= 5,
    eLoose: show(l.be === null ? null : Math.abs(l.be), l.beSd, 0.1), eLooseSd: l.beSd,
    aLoose: show(l.blockAmp, l.blockAmpSd, 5), aLooseSd: l.blockAmpSd,
    eTwo: w.be === null ? null : Math.abs(w.be),
    g: j.g ?? null,
  });
}

console.log(`${scenario} seed ${seed}: ${raw.escapement}, ${raw.bph} vph; change at ${change === null ? 'none' : change.toFixed(1) + ' s'}; joint restarts ${joint[joint.length - 1].restarts}`);
const from = change === null ? 20 : Math.max(1, Math.floor(change) - 6);
const to = change === null ? Math.min(raw.seconds, 70) : Math.min(raw.seconds, Math.floor(change) + 75);
console.log('    t | truth      | today e ±      A ±     | joint e ±      A ±     | uncoupled e    A   | two-speed e');
for (const r of rows) {
  if (r.t < from || r.t > to) continue;
  if (change !== null && r.t > change + 30 && r.t % 5 !== 0) continue;
  if (change === null && r.t % 5 !== 0) continue;
  console.log(`  ${String(r.t).padStart(3)} | ${f(r.eTrue)} ${f(r.aTrue, 0)} | ${f(r.eToday)} ${f(r.eTodaySd, 3)} ${f(r.aToday, 1)} ${f(r.aTodaySd, 1)} | ${f(r.eJoint)} ${f(r.eJointSd, 3)} ${f(r.aJoint, 1)} ${f(r.aJointSd, 1)} | ${f(r.eLoose)} ${f(r.aLoose, 1)} | ${f(r.eTwo)}  ${r.eJoint === null && r.eJointRaw !== null ? `(held: ${f(r.eJointRaw)})` : ''}${r.aJoint === null && r.aJointRaw !== null ? ` (A held: ${f(r.aJointRaw, 1)})` : ''}`);
}

// Scores. Steady stretches: every second from 45 s on (or from 45 s after the change).
const score = (key, sdKey, truthKey, tol, lo, hi) => {
  const span = rows.filter((r) => r.t >= lo && r.t <= hi && r[truthKey] !== null);
  const shown = span.filter((r) => r[key] !== null);
  const err = shown.map((r) => r[key] - r[truthKey]);
  const rms = Math.sqrt(err.reduce((s, v) => s + v * v, 0) / Math.max(1, err.length));
  const sds = shown.map((r) => r[sdKey]).filter((v) => v !== null && v !== undefined);
  const within = sdKey ? shown.filter((r) => r[sdKey] && Math.abs(r[key] - r[truthKey]) <= 2 * r[sdKey]).length : 0;
  return { shown: shown.length, of: span.length, rms, bias: err.reduce((s, v) => s + v, 0) / Math.max(1, err.length), sd: sds.length ? med(sds) : null, within2: within, wrong: shown.filter((r) => Math.abs(r[key] - r[truthKey]) > tol).length };
};
const after = (key, truthKey, tol) => {
  if (change === null) return null;
  const span = rows.filter((r) => r.t > change);
  // Seconds a value more than `tol` off the truth is shown, seconds of dash, and when it is right for good.
  let wrong = 0;
  let dash = 0;
  let rightFrom = null;
  for (const r of span) {
    const ok = r[key] !== null && Math.abs(r[key] - r[truthKey]) <= tol;
    if (r[key] === null) dash++;
    else if (!ok) wrong++;
    if (ok && rightFrom === null) rightFrom = r.t;
    if (!ok) rightFrom = null;
  }
  // Only count dash and wrong until it is right for good.
  let w2 = 0;
  let d2 = 0;
  for (const r of span) {
    if (rightFrom !== null && r.t >= rightFrom) break;
    if (r[key] === null) d2++; else if (Math.abs(r[key] - r[truthKey]) > tol) w2++;
  }
  // When a value within the tolerance is first shown, the dash before it, and every second a wrong value is shown.
  let first = null;
  let d3 = 0;
  let worst = 0;
  for (const r of span) {
    if (r[key] !== null && Math.abs(r[key] - r[truthKey]) <= tol) { first = r.t; break; }
    if (r[key] === null) d3++;
  }
  for (const r of span) if (r[key] !== null) worst = Math.max(worst, Math.abs(r[key] - r[truthKey]));
  return { rightAfter: rightFrom === null ? null : rightFrom - change, wrongBefore: w2, dashBefore: d2, wrongTotal: wrong, dashTotal: dash, firstRight: first === null ? null : first - change, dashBeforeFirst: d3, worst };
};
const lo = change === null ? 45 : change + 45;
const hi = raw.seconds;
const summary = { scenario, seed, change, steady: {}, step: {} };
for (const [name, eKey, eSd, aKey, aSd] of [['today', 'eToday', 'eTodaySd', 'aToday', 'aTodaySd'], ['joint', 'eJoint', 'eJointSd', 'aJoint', 'aJointSd'], ['uncoupled', 'eLoose', 'eLooseSd', 'aLoose', 'aLooseSd'], ['two-speed', 'eTwo', null, null, null]]) {
  const e = score(eKey, eSd, 'eTrue', eTol, lo, hi);
  const a = aKey ? score(aKey, aSd, 'aTrue', 5, lo, hi) : null;
  summary.steady[name] = { e, a };
  const es = after(eKey, 'eTrue', eTol);
  const as = aKey ? after(aKey, 'aTrue', 5) : null;
  summary.step[name] = { e: es, a: as };
  console.log(`  ${name.padEnd(9)} steady ${lo.toFixed(0)}-${hi} s: e shown ${e.shown}/${e.of}, rms ${f(e.rms, 3)} bias ${f(e.bias, 3)} stated ±${f(e.sd, 3)}, within 2sd ${e.within2}, >${eTol} off ${e.wrong}` + (a ? `; A shown ${a.shown}/${a.of}, rms ${f(a.rms, 1)} bias ${f(a.bias, 1)} stated ±${f(a.sd, 1)}, within 2sd ${a.within2}, >5 off ${a.wrong}` : ''));
  const say = (x) => `first right ${x.firstRight === null ? 'never' : f(x.firstRight, 0) + ' s after'} (${x.dashBeforeFirst} s of dash before), wrong shown ${x.wrongTotal} s in all, worst ${f(x.worst, 2)} off, dash ${x.dashTotal} s in all`;
  if (es) console.log(`  ${''.padEnd(9)} after the change: e ${say(es)}` + (as ? `\n  ${''.padEnd(9)}                   A ${say(as)}` : ''));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary, rows }));
