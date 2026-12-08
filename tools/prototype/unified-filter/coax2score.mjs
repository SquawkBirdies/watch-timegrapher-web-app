// Scratch: score the co-axial's first filters (coax2.mjs) against the truth of a simulated watch, or on a
// recording against a known change and against the app's own readings.
//   node coax2score.mjs <coax2 out.json> <log.json> [--rows from to]
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const [outPath, logPath] = args;
const rowsAt = args.includes('--rows') ? [Number(args[args.indexOf('--rows') + 1]), Number(args[args.indexOf('--rows') + 2])] : null;
const d = JSON.parse(readFileSync(outPath, 'utf8'));
const log = JSON.parse(readFileSync(logPath, 'utf8'));
const f = (v, n = 3) => (v === null || v === undefined || Number.isNaN(v) ? '  -  ' : v.toFixed(n));
const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const rms = (xs) => Math.sqrt(mean(xs.map((v) => v * v)));
const med = (xs) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };
const sim = Array.isArray(d.truth) && d.truth.length > 0;
const truthAt = (t) => { let c = d.truth[0]; for (const x of d.truth) { if (x.t <= t) c = x; else break; } return c; };
const todayAt = (t) => { let c = null; for (const r of log.readings) { if (r.final) continue; if (r.t <= t) c = r; else break; } return c; };
const names = ['direct', 'lock', 'impulse', 'stamps', 'both', 'three', 'joint'];
const rows = d.rows.filter((r) => r.ref !== null);
const shift = d.shift;
// The beat error's sign is the recording's own; the screen shows its size.
const sign = Math.sign(med(rows.filter((r) => r.direct).map((r) => r.direct.e)) || 1);
console.log(`${d.source}: blocks of ${d.block} s${shift ? `, ${shift.ms} ms added at ${shift.at} s` : ''}; unlock ${f(med(rows.filter((r) => r.unlockDb).map((r) => r.unlockDb)), 1)} dB over the quiet stretch in the reference`);

// What each channel measures, block by block.
if (sim) {
  const eT = (r) => sign * truthAt(r.at - d.block / 2).beatOffsetMs;
  console.log('  each block against the truth (median error | scatter), ms: ' + ['direct', 'lock', 'impulse', 'stamps'].map((k) => { const xs = rows.filter((r) => r.eCh && r.eCh[k] !== null && r.at > 20).map((r) => r.eCh[k] - eT(r)); return `${k} ${f(med(xs))} | ${f(mad(xs))} (${xs.length})`; }).join('; '));
  const A = (t) => d.liftAngle / (2 * Math.sin(Math.PI * (d.bph / 7200) * t * 1e-3));
  const xs = rows.filter((r) => r.tMeas !== null && r.at > 20).map((r) => A(r.tMeas) - truthAt(r.at - d.block / 2).amplitude);
  console.log(`  each block's amplitude against the truth: median ${f(med(xs), 1)} deg, scatter ${f(mad(xs), 1)} (${xs.length} of ${rows.filter((r) => r.at > 20).length} blocks read)`);
} else {
  // No truth: the scatter of each channel's first differences, which a slow change hardly touches.
  const diff = (k) => { const xs = []; for (let i = 1; i < rows.length; i++) { const a = rows[i - 1].eCh ? rows[i - 1].eCh[k] : null; const b = rows[i].eCh ? rows[i].eCh[k] : null; if (a !== null && b !== null && rows[i].ref === rows[i - 1].ref && !(shift && rows[i - 1].at < shift.at && rows[i].at >= shift.at)) xs.push((b - a) / Math.SQRT2); } return xs; };
  console.log('  each block, scatter from block to block, ms: ' + ['direct', 'lock', 'impulse', 'stamps'].map((k) => `${k} ${f(mad(diff(k)))}`).join('; '));
  const xs = []; for (let i = 1; i < rows.length; i++) if (rows[i].tMeas !== null && rows[i - 1].tMeas !== null && rows[i].ref === rows[i - 1].ref) xs.push((rows[i].tMeas - rows[i - 1].tMeas) / Math.SQRT2);
  const tm = med(rows.filter((r) => r.tMeas !== null).map((r) => r.tMeas));
  const A = (t) => d.liftAngle / (2 * Math.sin(Math.PI * (d.bph / 7200) * t * 1e-3));
  console.log(`  each block's lift time: scatter from block to block ${f(mad(xs))} ms = ${f((A(tm) * mad(xs)) / tm, 1)} deg; read in ${rows.filter((r) => r.tMeas !== null).length} of ${rows.length} blocks`);
}

// The filters.
const tol = [0.05, 0.1];
for (const name of names) {
  const got = rows.filter((r) => r[name]);
  if (!got.length) continue;
  let line = `  ${name.padEnd(8)}`;
  if (sim) {
    const change = d.truth.length > 1 && d.truth.length < 10 ? d.truth[1].t : null;
    const steady = got.filter((r) => r.at >= 45 && (change === null || r.at < change || r.at > change + 45));
    const err = (r) => sign * r[name].e - truthAt(r.at).beatOffsetMs;
    const es = steady.map(err);
    line += ` steady: rms ${f(rms(es))}, bias ${f(mean(es))}, stated ±${f(med(steady.map((r) => r[name].sd)))}, within twice ${steady.filter((r) => Math.abs(err(r)) <= 2 * r[name].sd).length}/${steady.length}`;
    if (change !== null) {
      const after = got.filter((r) => r.at > change && r.at <= change + 60);
      for (const tl of tol) { let right = null; for (let i = 0; i < after.length; i++) { const win = after.filter((r) => r.at >= after[i].at && r.at < after[i].at + 10); if (win.length && win.every((r) => Math.abs(err(r)) <= tl)) { right = after[i].at - change; break; } } line += `; within ${tl} from ${right === null ? 'never' : f(right, 0) + ' s'}`; }
      line += `; worst in the minute after ${f(Math.max(...after.map((r) => Math.abs(err(r)))))}; restarts ${got[got.length - 1][name].restarts}`;
    } else line += `; worst ${f(Math.max(...es.map(Math.abs)))}; restarts ${got[got.length - 1][name].restarts}`;
  } else if (shift) {
    // Against the same run's own level before the change, plus the change.
    const before = got.filter((r) => r.at > shift.at - 30 && r.at <= shift.at).map((r) => r[name].e);
    const base = mean(before);
    const after = got.filter((r) => r.at > shift.at && r.at <= shift.at + 60);
    const err = (r) => r[name].e - (base + shift.ms);
    for (const tl of tol) { let right = null; for (let i = 0; i < after.length; i++) { const win = after.filter((r) => r.at >= after[i].at && r.at < after[i].at + 10); if (win.length && win.every((r) => Math.abs(err(r)) <= tl)) { right = after[i].at - shift.at; break; } } line += ` within ${tl} from ${right === null ? 'never' : f(right, 0) + ' s'};`; }
    line += ` restarts ${got[got.length - 1][name].restarts}`;
  } else {
    // Steadiness: against its own centred mean over 40 s, and against the app's reading.
    const es = [];
    for (const r of got) { if (r.at < 40) continue; const near = got.filter((x) => Math.abs(x.at - r.at) <= 20).map((x) => x[name].e); if (near.length >= 10) es.push(r[name].e - mean(near)); }
    const vs = got.map((r) => { const t = todayAt(r.at); return t && t.be !== null && t.beWhy === null ? Math.abs(r[name].e) - t.be : null; }).filter((v) => v !== null);
    line += ` about its own 40 s mean: rms ${f(rms(es))}; stated ±${f(med(got.map((r) => r[name].sd)))}; less the app's reading: mean ${f(mean(vs))}, sd ${f(Math.sqrt(mean(vs.map((v) => (v - mean(vs)) ** 2))))} (${vs.length}); restarts ${got[got.length - 1][name].restarts}`;
  }
  console.log(line);
}
// The amplitude.
{
  const got = rows.filter((r) => r.amp !== null);
  if (sim) {
    const change = d.truth.length > 1 && d.truth.length < 10 ? d.truth[1].t : null;
    const err = (r) => r.amp - truthAt(r.at).amplitude;
    const all = got.filter((r) => r.at >= 45);
    const es = all.map(err);
    let line = `  amplitude: rms ${f(rms(es), 1)} deg, bias ${f(mean(es), 1)}, stated ±${f(med(all.map((r) => r.ampSd)), 1)}, worst ${f(Math.max(...es.map(Math.abs)), 1)}; restarts ${got.length ? got[got.length - 1].restarts[0] : '-'}`;
    const te = log.readings.filter((r) => !r.final && r.amp !== null && r.t >= 45).map((r) => r.amp - truthAt(r.t).amplitude);
    line += `; the app's own in the same run: rms ${f(rms(te), 1)}, worst ${f(Math.max(...te.map(Math.abs)), 1)}, shown in ${te.length} of ${log.readings.filter((r) => !r.final && r.t >= 45).length} updates`;
    console.log(line);
  } else {
    const vs = got.map((r) => { const t = todayAt(r.at); return t && t.amp !== null ? r.amp - t.amp : null; }).filter((v) => v !== null);
    console.log(`  amplitude less the app's: mean ${f(mean(vs), 1)} deg, sd ${f(Math.sqrt(mean(vs.map((v) => (v - mean(vs)) ** 2))), 1)} (${vs.length}); stated ±${f(med(got.map((r) => r.ampSd)), 1)}; restarts ${got.length ? got[got.length - 1].restarts[0] : '-'}`);
  }
}
{
  const got = rows.filter((r) => r.joint);
  if (got.length) {
    if (sim) {
      const all = got.filter((r) => r.at >= 45);
      const es = all.map((r) => r.joint.amp - truthAt(r.at).amplitude);
      const change = d.truth.length > 1 && d.truth.length < 10 ? d.truth[1].t : null;
      let extra = '';
      if (change !== null) { const after = got.filter((r) => r.at > change && r.at <= change + 60); let right = null; for (let i = 0; i < after.length; i++) { const win = after.filter((r) => r.at >= after[i].at && r.at < after[i].at + 10); if (win.length && win.every((r) => Math.abs(r.joint.amp - truthAt(r.at).amplitude) <= 5)) { right = after[i].at - change; break; } } extra = `; within 5 deg from ${right === null ? 'never' : f(right, 0) + ' s'} after the change`; }
      console.log(`  joint amplitude: rms ${f(rms(es), 1)} deg, bias ${f(mean(es), 1)}, stated ±${f(med(all.map((r) => r.joint.ampSd)), 1)}, worst ${f(Math.max(...es.map(Math.abs)), 1)}${extra}; slope learned ${f(got[got.length - 1].joint.s, 2)} ±${f(got[got.length - 1].joint.sSd, 2)}`);
    } else {
      const vs = got.map((r) => { const t = todayAt(r.at); return t && t.amp !== null ? r.joint.amp - t.amp : null; }).filter((v) => v !== null);
      console.log(`  joint amplitude less the app's: mean ${f(mean(vs), 1)} deg, sd ${f(Math.sqrt(mean(vs.map((v) => (v - mean(vs)) ** 2))), 1)}; stated ±${f(med(got.map((r) => r.joint.ampSd)), 1)}; slope learned ${f(got[got.length - 1].joint.s, 2)} ±${f(got[got.length - 1].joint.sSd, 2)}`);
    }
  }
}
if (rowsAt) {
  console.log('     at | lift  direct  lock  impulse stamps | direct  lock   both  three ±  | amp ± | app be, amp | truth');
  for (const r of rows) {
    if (r.at < rowsAt[0] || r.at > rowsAt[1]) continue;
    const t = todayAt(r.at);
    const tr = sim ? truthAt(r.at) : null;
    const c = r.eCh || {};
    console.log(`   ${f(r.at, 0).padStart(4)} | ${f(r.tMeas, 2)} ${f(c.direct === null || c.direct === undefined ? null : sign * c.direct)} ${f(c.lock === null || c.lock === undefined ? null : sign * c.lock)} ${f(c.impulse === null || c.impulse === undefined ? null : sign * c.impulse)} ${f(c.stamps === undefined ? null : sign * c.stamps)} | ${['direct', 'lock', 'both', 'three', 'joint'].map((n) => f(r[n] ? sign * r[n].e : null)).join(' ')} ${f(r.joint ? r.joint.sd : null)} | joint ${f(r.joint ? r.joint.amp : null, 1)} ${f(r.joint ? r.joint.ampSd : null, 1)} s ${f(r.joint ? r.joint.s : null, 2)} | ${f(r.amp, 1)} ${f(r.ampSd, 1)} | ${f(t ? t.be : null)} ${f(t ? t.amp : null, 1)} | ${tr ? `${f(tr.beatOffsetMs, 2)} ${f(tr.amplitude, 0)}` : ''}`);
  }
}
