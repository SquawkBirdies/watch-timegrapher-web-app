// Scratch: the long-memory prototype and the app's own screen against the truth of a simulated co-axial.
//   node longsim.mjs <app log.json> <longmem out.json>...
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const rms = (x) => (x.length ? Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) : NaN);
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const [logFile, ...files] = process.argv.slice(2);
const log = JSON.parse(readFileSync(logFile, 'utf8'));
const truthAt = (t) => { let c = log.truth[0]; for (const x of log.truth) { if (x.t <= t) c = x; else break; } return c; };
const change = log.truth.length > 1 && log.truth.length < 10 ? log.truth[1].t : null;
const screen = new Map(); for (const r of log.readings) if (!r.final) screen.set(Math.round(r.t), r);
const stage = log.stage.filter((s) => s.why === null && typeof s.unlockDb === 'number').map((s) => s.unlockDb).sort((a, b) => a - b);
console.log(`${log.scenario} seed ${log.seed}: ${log.seconds} s${change !== null ? `, changes at ${change} s to ${JSON.stringify(log.truth[1]).replace(/"/g, '')}` : ''}; the app hears the unlock at ${f(stage[0], 1)} to ${f(stage[stage.length - 1], 1)} dB (median ${f(stage[stage.length >> 1], 1)})`);
function score(name, valueAt, ts) {
  const span = (from, to) => { const e = []; let shown = 0, all = 0; for (const t of ts) { if (t < from || t >= to) continue; all++; const v = valueAt(t); if (v === null || v === undefined) continue; shown++; e.push(Math.abs(v) - Math.abs(truthAt(t - 5).beatOffsetMs)); } return `${String(shown).padStart(2)} of ${String(all).padStart(2)} shown, off ${f(rms(e))} rms (lean ${f(mean(e)).padStart(6)}, worst ${f(e.length ? Math.max(...e.map(Math.abs)) : NaN)})`; };
  let line = `    ${name.padEnd(34)}`;
  if (change === null) line += ` from 70 s: ${span(70, 1e9)}`;
  else {
    line += ` before the change (70 s on): ${span(70, change + 1)} | first 60 s after: ${span(change + 1, change + 61)} | from 60 s after: ${span(change + 61, 1e9)}`;
    // How long until the value is within 0.1 ms of the new truth and stays there.
    const after = ts.filter((t) => t > change);
    let since = null; for (const t of after) { const v = valueAt(t); const okNow = v !== null && v !== undefined && Math.abs(Math.abs(v) - Math.abs(truthAt(t).beatOffsetMs)) <= 0.1; if (okNow && since === null) since = t; if (!okNow) since = null; }
    line += ` | within 0.1 ms for good from ${since === null ? 'never' : `${since - change} s after`}`;
  }
  console.log(line);
}
let first = true;
for (const file of files) {
  const p = JSON.parse(readFileSync(file, 'utf8'));
  const ts = p.rows.map((r) => r.t);
  const rowAt = new Map(p.rows.map((r) => [r.t, r]));
  if (first) { score("the app's own screen", (t) => (screen.get(t) ? screen.get(t).be : null), ts); first = false; }
  score(`memory ${p.memory} s, lined up`, (t) => rowAt.get(t).be, ts);
}
