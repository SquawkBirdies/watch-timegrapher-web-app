// Scratch: the long-memory prototype against the app's own screen on the same audio, both scored against the
// app's screen on the clean recording at the same second.
//   node longscore.mjs <clean app log.json> <noisy app log.json> <longmem out.json>...
import { readFileSync } from 'node:fs';
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -  ' : v.toFixed(d));
const rms = (x) => (x.length ? Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length) : NaN);
const mean = (x) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
const sd = (x) => { const m = mean(x); return x.length ? Math.sqrt(mean(x.map((v) => (v - m) ** 2))) : NaN; };
const FROM = 70;
const [cleanFile, noisyFile, ...files] = process.argv.slice(2);
const screen = (file) => { const log = JSON.parse(readFileSync(file, 'utf8')); const by = new Map(); for (const r of log.readings) if (!r.final) by.set(Math.round(r.t), r); return by; };
const clean = screen(cleanFile);
const noisy = screen(noisyFile);
const line = (name, e, of) => `    ${name.padEnd(52)} a value at ${String(e.length).padStart(2)} of ${of}; off ${f(rms(e))} ms rms, lean ${f(mean(e)).padStart(6)}, spread ${f(sd(e))}, worst ${f(e.length ? Math.max(...e.map(Math.abs)) : NaN)}, step to step ${f(e.length > 1 ? rms(e.slice(1).map((v, i) => v - e[i])) / Math.SQRT2 : NaN)}`;
let first = true;
for (const file of files) {
  const p = JSON.parse(readFileSync(file, 'utf8'));
  const ts = p.rows.map((r) => r.t).filter((t) => t >= FROM && clean.get(t) && clean.get(t).be !== null);
  if (first) {
    const e = ts.filter((t) => noisy.get(t) && noisy.get(t).be !== null).map((t) => Math.abs(noisy.get(t).be) - Math.abs(clean.get(t).be));
    console.log(`${noisyFile.replace(/.*\//, '')} against ${cleanFile.replace(/.*\//, '')}, at the ${ts.length} readings from ${FROM} s on:`);
    console.log(line("the app's own screen", e, ts.length));
    first = false;
  }
  const rowAt = new Map(p.rows.map((r) => [r.t, r]));
  const eb = ts.filter((t) => rowAt.get(t).be !== null).map((t) => Math.abs(rowAt.get(t).be) - Math.abs(clean.get(t).be));
  const ep = ts.filter((t) => rowAt.get(t).plain !== null).map((t) => Math.abs(rowAt.get(t).plain) - Math.abs(clean.get(t).be));
  const both = ts.filter((t) => rowAt.get(t).be !== null && noisy.get(t) && noisy.get(t).be !== null);
  console.log(line(`memory ${p.memory} s, shown over ${p.shown * 10} s: lined up`, eb, ts.length) + (both.length ? ` | where the app also shows one (${both.length}): prototype ${f(rms(both.map((t) => Math.abs(rowAt.get(t).be) - Math.abs(clean.get(t).be))))}, app ${f(rms(both.map((t) => Math.abs(noisy.get(t).be) - Math.abs(clean.get(t).be))))}` : ''));
  console.log(line(`memory ${p.memory} s: plain, nothing lined up`, ep, ts.length));
}
