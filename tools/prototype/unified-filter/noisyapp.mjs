// Scratch: what the app's own screen shows on a noisy copy of a recording, against the clean recording's screen
// at the same second. Both are logs of run.mjs (sudden-change rule off).
//   node noisyapp.mjs <clean log.json> <noisy log.json>...
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const rms = (x) => (x.length ? Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) : NaN);
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const sd = (x) => { const m = mean(x); return Math.sqrt(mean(x.map((v) => (v - m) ** 2))); };
const med = (x) => { const s = [...x].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m])) : NaN; };
const [cleanFile, ...files] = process.argv.slice(2);
const load = (file) => { const log = JSON.parse(readFileSync(file, 'utf8')); const by = new Map(); for (const r of log.readings) if (!r.final) by.set(Math.round(r.t), r); return { log, by }; };
const clean = load(cleanFile);
const describe = (name, L) => {
  const rs = [...L.by.values()];
  const shown = rs.filter((r) => r.be !== null);
  const why = {}; for (const r of rs) if (r.be === null) why[r.beWhy] = (why[r.beWhy] || 0) + 1;
  const stage = L.log.stage.filter((s) => s.why === null && typeof s.unlockDb === 'number');
  console.log(`${name}: beat error shown in ${shown.length} of ${rs.length} updates, ${f(Math.min(...shown.map((r) => Math.abs(r.be))))} to ${f(Math.max(...shown.map((r) => Math.abs(r.be))))} ms, stated ±${f(med(shown.map((r) => r.beSd)))} (median); unlock ${f(Math.min(...stage.map((s) => s.unlockDb)), 1)} to ${f(Math.max(...stage.map((s) => s.unlockDb)), 1)} dB over the quiet stretch (median ${f(med(stage.map((s) => s.unlockDb)), 1)}); held: ${JSON.stringify(why)}`);
  const amp = rs.filter((r) => r.amp !== null);
  console.log(`    amplitude shown in ${amp.length}, ${f(Math.min(...amp.map((r) => r.amp)), 1)} to ${f(Math.max(...amp.map((r) => r.amp)), 1)} deg, stated ±${f(med(amp.map((r) => r.ampSd)), 1)}; rate ${f(Math.min(...rs.filter((r) => r.rate !== null).map((r) => r.rate)), 2)} to ${f(Math.max(...rs.filter((r) => r.rate !== null).map((r) => r.rate)), 2)} s/day; beats timed ${L.log.beats.filter((b) => b[3]).length}`);
};
describe(cleanFile.replace(/.*\//, ''), clean);
for (const file of files) {
  const n = load(file);
  describe(file.replace(/.*\//, ''), n);
  const e = [], es = [], ea = [], er = [], ratio = [];
  for (const [t, r] of n.by) {
    const c = clean.by.get(t); if (!c) continue;
    if (r.be !== null && c.be !== null) { e.push(Math.abs(r.be) - Math.abs(c.be)); ratio.push((Math.abs(r.be) - Math.abs(c.be)) / r.beSd); }
    if (r.amp !== null && c.amp !== null) ea.push(r.amp - c.amp);
    if (r.rate !== null && c.rate !== null) er.push(r.rate - c.rate);
  }
  console.log(`    against the clean recording's screen at the same second: beat error off by ${f(rms(e))} ms rms (mean ${f(mean(e))}, its own spread ${f(sd(e))}, worst ${f(Math.max(...e.map(Math.abs)))}) over ${e.length} updates; ${ratio.filter((v) => Math.abs(v) <= 2).length} of ${ratio.length} within twice the stated ±; amplitude off by ${f(rms(ea), 1)} deg rms (mean ${f(mean(ea), 1)}) over ${ea.length}; rate off by ${f(rms(er), 2)} s/day rms`);
}
