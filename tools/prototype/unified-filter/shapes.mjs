// Scratch: the averaged beat of each type over stretches of a recording that share no beats, so that the
// unlock's shape can be compared from one stretch to the next. The app's own filter bank, stacking, trimmed
// averaging and band weights; nothing is lined up, since each stretch is short and read on its own.
//   node shapes.mjs <repo> <recording.wav> <log.json> <out.json> [stretch seconds, default 60] [liftAngle] [bph]
// For each stretch and type: the mixture's curve, each band's curve, the sounds the app's rule finds, and where
// the unlock's and the lock's rising edges pass 10, 25, 50 (the app's start), 75 and 90 % of their rise.
import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [repo, source, logPath, outPath, lenArg, liftArg, bphArg] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { FilterBank } = await mod('js/dsp/filterbank.js');
const S = await mod('js/dsp/sounds.js');
const A = await mod('js/dsp/amplitude.js');
const { readWav } = await mod('tests/helpers/wav.js');
const log = JSON.parse(readFileSync(logPath, 'utf8'));
const LEN = Number(lenArg) || 60;
const spacing = (() => { const ts = log.beats.filter((x) => x[3]).map((x) => x[1]); const ns = log.beats.filter((x) => x[3]).map((x) => x[0]); return (ts[ts.length - 1] - ts[0]) / (ns[ns.length - 1] - ns[0]); })();
const bph = Number(bphArg) || log.bph || log.status.find((s) => s.bph)?.bph || [18000, 19800, 21600, 25200, 28800, 36000].reduce((best, r) => (Math.abs(3600 / r - spacing) < Math.abs(3600 / best - spacing) ? r : best));
const liftAngle = Number(liftArg) || log.liftAngle || 36;
const wav = readWav(source);
const audio = Float32Array.from(wav.channels[0]);
for (let i = 0; i < audio.length; i++) if (audio[i] - audio[i] !== 0) audio[i] = 0;
const bank = new FilterBank(wav.sampleRate, 1);
const rows = S.soundRows(bank, bank.process([audio]));
const fe = bank.envelopeRate;
const dec = bank.decimation;
const toRaw = (t) => (t * wav.sampleRate - (dec - 1) / 2) / dec;
const t = [[], []];
for (const [, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) t[type].push(time);
const before = Math.floor(S.STRETCH_BEFORE_S * fe);
const after = Math.floor(S.STRETCH_AFTER_S * fe);
const stacks = [0, 1].map((j) => S.stackBeats(rows, t[j].map(toRaw), before, after));
const times = [0, 1].map((j) => Float64Array.from(stacks[j].kept, (i) => t[j][i]));
const ms = S.stretchMs(before, stacks[0].length, fe);
const blank = A.noReading(bph, liftAngle, [stacks[0].count, stacks[1].count], null);
const quiet = S.samplesBefore(ms, blank.quietUntilMs);
const columns = stacks.map((stack) => ({ bands: stack.bands, count: stack.count, length: stack.length, order: stack.bands.map((_, b) => S.rankBand(stack, b)) }));
const allMeans = [S.bandMeans(columns[0], quiet), S.bandMeans(columns[1], quiet)];
const weights = S.energyWeights(allMeans[0].levels, allMeans[1].levels);
const members = (j, from, to) => { const out = []; for (let i = 0; i < times[j].length; i++) if (times[j][i] >= from && times[j][i] < to) out.push(i); return Int32Array.from(out); };
const dt = ms[1] - ms[0];
/** Where the rising edge before peak p passes each share of the rise from `from` to the peak, in ms. */
function crossings(s, p, valley, from, shares) {
  return shares.map((share) => { const level = from + share * (s[p] - from); let i = p; while (i > valley && s[i] > level) i--; return ms[i] + ((level - s[i]) / (s[i + 1] - s[i] + 1e-30)) * dt; });
}
const SHARES = [0.1, 0.25, 0.5, 0.75, 0.9];
function read(curve) {
  const f = S.findSounds(curve, ms, quiet);
  const s = S.smooth(curve, Math.max(1, Math.round(S.SMOOTH_MS / dt)));
  return { sounds: f.sounds, noise: f.noise, smooth: s };
}
function edges(r, sound, prev) {
  let valley = prev ? prev.index : quiet;
  for (let k = valley + 1; k <= sound.index; k++) if (r.smooth[k] < r.smooth[valley]) valley = k;
  const from = prev ? Math.max(r.smooth[valley], 0) : 0;
  // Centre of the sound's energy between its valley and the next valley after its peak (or 0.6 ms after the peak).
  let end = Math.min(r.smooth.length - 1, sound.index + Math.round(0.6 / dt));
  let num = 0, den = 0;
  for (let k = valley; k <= end; k++) { const v = Math.max(r.smooth[k], 0); num += v * ms[k]; den += v; }
  return { at: crossings(r.smooth, sound.index, valley, from, SHARES), peak: sound.peakMs, centre: num / den, db: sound.levelDb, valleyMs: ms[valley], valleyShare: from / sound.level };
}
const first = Math.min(times[0][0], times[1][0]);
const last = Math.max(times[0][times[0].length - 1], times[1][times[1].length - 1]);
// The first 20 s wait for the app's own first reading; stretches run from there.
const out = { source: path.basename(source), bph, liftAngle, envelopeRate: fe, ms: Array.from(ms, (v) => +v.toFixed(4)), quietUntilMs: blank.quietUntilMs, weights: Array.from(weights), shares: SHARES, stretches: [] };
const byN = new Map();
for (const [num, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(num, { t: time, type });
const cyc = [];
for (const [num, b] of byN) { if (b.type !== 1) continue; const a = byN.get(num - 1); const c = byN.get(num + 1); if (a && c) cyc.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) }); }
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
for (let from = first; from + LEN <= last + 0.5; from += LEN) {
  const row = { from: +from.toFixed(2), to: +(from + LEN).toFixed(2), counts: [], gap: med(cyc.filter((c) => c.t >= from && c.t < from + LEN).map((c) => c.g)), types: [] };
  const reads = [];
  for (let j = 0; j < 2; j++) {
    const beats = members(j, from, from + LEN);
    row.counts.push(beats.length);
    const bm = S.bandMeans(columns[j], quiet, beats);
    const curve = S.mixBands(bm.excess, weights);
    reads.push({ r: read(curve), curve, bands: bm.excess, levels: bm.levels });
  }
  const pb = A.pairBeats(reads[0].r.sounds, reads[1].r.sounds, bph, liftAngle, {});
  row.why = pb.pair ? null : pb.why;
  for (let j = 0; j < 2; j++) {
    const { r, curve, bands } = reads[j];
    const ty = { curve: Array.from(r.smooth, (v) => +v.toPrecision(5)), noise: r.noise, sounds: r.sounds.map((e) => [+e.onsetMs.toFixed(4), +e.peakMs.toFixed(4), +e.levelDb.toFixed(2)]), bands: [] };
    if (pb.pair) {
      const u = pb.pair.unlock[j]; const l = pb.pair.lock[j];
      const iu = r.sounds.indexOf(u); const il = r.sounds.indexOf(l);
      ty.unlock = edges(r, u, iu > 0 ? r.sounds[iu - 1] : null);
      ty.lock = edges(r, l, il > 0 ? r.sounds[il - 1] : null);
      // Each band read on its own by the same rule, near the mixture's unlock and lock.
      for (let b = 0; b < bands.length; b++) {
        const rb = read(bands[b]);
        const near = (target) => { let best = null; for (const e of rb.sounds) if (Math.abs(e.onsetMs - target) < 0.6 && (!best || Math.abs(e.onsetMs - target) < Math.abs(best.onsetMs - target))) best = e; return best; };
        const bu = near(u.onsetMs); const bl = near(l.onsetMs);
        ty.bands.push({ weight: weights[b], unlock: bu ? [+bu.onsetMs.toFixed(4), +bu.levelDb.toFixed(1)] : null, lock: bl ? [+bl.onsetMs.toFixed(4), +bl.levelDb.toFixed(1)] : null, curve: Array.from(rb.smooth, (v) => +v.toPrecision(4)) });
      }
    }
    row.types.push(ty);
  }
  out.stretches.push(row);
}
writeFileSync(outPath, JSON.stringify(out));
const f = (v, d = 3) => (typeof v !== 'number' || Number.isNaN(v) ? '  -   ' : v.toFixed(d));
console.log(`${out.source}: ${bph} vph, ${out.stretches.length} stretches of ${LEN} s; envelope every ${f(dt, 4)} ms; band weights ${out.weights.map((w) => f(w, 2)).join(' ')}`);
console.log(`  unlocks' gap of each stretch, with the unlock's edge taken at each share of its rise (the app takes ${S.RISE}); then by its peak and by the centre of its energy`);
console.log('    from s | gap of timestamps | at 10% | 25% | 50% | 75% | 90% | peak | centre || unlock to lock (50%) type 0 | type 1 || unlock dB 0 | 1');
for (const row of out.stretches) {
  if (row.why !== null) { console.log(`    ${f(row.from, 0).padStart(5)} | not paired: ${row.why}`); continue; }
  const [a, b] = row.types;
  const g = (k) => row.gap + b.unlock.at[k] - a.unlock.at[k];
  console.log(`    ${f(row.from, 0).padStart(5)} | ${f(row.gap).padStart(7)} | ${SHARES.map((_, k) => f(g(k)).padStart(6)).join(' | ')} | ${f(row.gap + b.unlock.peak - a.unlock.peak).padStart(6)} | ${f(row.gap + b.unlock.centre - a.unlock.centre).padStart(6)} || ${f(a.lock.at[2] - a.unlock.at[2])} | ${f(b.lock.at[2] - b.unlock.at[2])} || ${f(a.unlock.db, 1)} | ${f(b.unlock.db, 1)}`);
}
console.log("  each type's unlock: how long its edge takes from 10% to 90%, and from 25% to 75%; the valley before it as a share of its peak");
for (const row of out.stretches) { if (row.why !== null) continue; console.log(`    ${f(row.from, 0).padStart(5)} | ` + row.types.map((ty, j) => `type ${j}: 10-90 ${f(ty.unlock.at[4] - ty.unlock.at[0])}, 25-75 ${f(ty.unlock.at[3] - ty.unlock.at[1])}, start ${f(ty.unlock.at[2])}, peak ${f(ty.unlock.peak)}`).join(' | ')); }
console.log("  band by band, the unlocks' gap by the app's rule (weights in brackets); '-' where a band shows no unlock of its own");
for (const row of out.stretches) { if (row.why !== null) continue; const [a, b] = row.types; console.log(`    ${f(row.from, 0).padStart(5)} | ` + a.bands.map((ba, k) => (ba.unlock && b.bands[k].unlock ? f(row.gap + b.bands[k].unlock[0] - ba.unlock[0]) : '  -   ')).join(' | ') + ' || locks: ' + a.bands.map((ba, k) => (ba.lock && b.bands[k].lock ? f(row.gap + b.bands[k].lock[0] - ba.lock[0]) : '  -   ')).join(' | ')); }
