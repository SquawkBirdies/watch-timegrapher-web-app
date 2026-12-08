// Scratch, for the co-axial's state model (8 December 2026). Not part of the app.
// Where each sound of each beat lies, block by block, over a whole recording: the unlock, the
// impulse (the loudest sound between unlock and lock, as the app names it) and the lock of both
// beats. The beats are those the app's real-time pipeline timed (a log of run.mjs); the envelopes
// and every step of the averaging and matching are the app's own functions (js/dsp/sounds.js).
//
//   node sounds6.mjs <repo> <recording.wav | sim:<raw float32 file from dumpsim.mjs>> <log.json> <out.json> [liftAngle] [bph]
//
// Each 10 s block's averaged beat is read for its sounds directly. Inside it, blocks of 5, 2 and 1 s
// are matched against that 10 s average around each sound, as the app matches its 10 s blocks
// against a minute's average.

import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [repo, source, logPath, outPath, liftArg, bphArg] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { FilterBank } = await mod('js/dsp/filterbank.js');
const S = await mod('js/dsp/sounds.js');
const A = await mod('js/dsp/amplitude.js');
const { readWav } = await mod('tests/helpers/wav.js');

const log = JSON.parse(readFileSync(logPath, 'utf8'));
const bph = Number(bphArg) || log.bph || log.status.find((s) => s.bph)?.bph;
const liftAngle = Number(liftArg) || log.liftAngle || 36;
const SHORT = [5, 2, 1];
// Every block of every length is also matched against one reference: the plain average of the
// whole recording (`ref`), so that all its places are on one footing.
const LENGTHS = [10, 5, 2, 1];

let audio;
let sampleRate;
if (source.startsWith('sim:')) {
  // The same simulated watch as run.mjs made, from the audio it saved beside its log.
  const raw = readFileSync(source.slice(4));
  audio = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  sampleRate = log.sampleRate;
} else {
  const wav = readWav(source);
  audio = Float32Array.from(wav.channels[0]);
  sampleRate = wav.sampleRate;
}
for (let i = 0; i < audio.length; i++) if (audio[i] - audio[i] !== 0) audio[i] = 0;

const bank = new FilterBank(sampleRate, 1);
const rawRows = bank.process([audio]);
const rows = S.soundRows(bank, rawRows);
const fe = bank.envelopeRate;
const dec = bank.decimation;
const toRaw = (t) => (t * sampleRate - (dec - 1) / 2) / dec;

// The beats the pipeline timed alone and confidently, by type.
const t = [[], []];
const n = [[], []];
for (const [num, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) { t[type].push(time); n[type].push(num); }
const before = Math.floor(S.STRETCH_BEFORE_S * fe);
const after = Math.floor(S.STRETCH_AFTER_S * fe);
const stacks = [0, 1].map((j) => S.stackBeats(rows, t[j].map(toRaw), before, after));
const times = [0, 1].map((j) => Float64Array.from(stacks[j].kept, (i) => t[j][i]));
const ms = S.stretchMs(before, stacks[0].length, fe);
const blank = A.noReading(bph, liftAngle, [stacks[0].count, stacks[1].count], null);
const quiet = S.samplesBefore(ms, blank.quietUntilMs);
const columns = stacks.map((stack) => ({ bands: stack.bands, count: stack.count, length: stack.length, order: stack.bands.map((_, b) => S.rankBand(stack, b)) }));

// The plain average of everything gives the mixture of bands, as a reading's plain average does.
const allMeans = [S.bandMeans(columns[0], quiet), S.bandMeans(columns[1], quiet)];
const weights = S.energyWeights(allMeans[0].levels, allMeans[1].levels);
const curveOf = (j, beats) => S.mixBands(S.bandMeans(columns[j], quiet, beats).excess, weights);
const soundList = (curve) => { const f = S.findSounds(curve, ms, quiet); return { sounds: f.sounds.map((e) => ({ on: +e.onsetMs.toFixed(4), pk: +e.peakMs.toFixed(4), db: +e.levelDb.toFixed(2), level: e.level })), raw: f.sounds, noise: f.noise }; };

/** The unlock, the impulse and the lock of both beats in a pair of averaged beats, or why not. */
function threeSounds(curves) {
  const found = curves.map(soundList);
  const pb = A.pairBeats(found[0].raw, found[1].raw, bph, liftAngle, {});
  if (!pb.pair) return { why: pb.why, found };
  const out = [0, 1].map((j) => {
    const u = pb.pair.unlock[j];
    const l = pb.pair.lock[j];
    let imp = null;
    for (const s of found[j].raw) if (s.onsetMs > u.onsetMs && s.onsetMs < l.onsetMs && (!imp || s.level > imp.level)) imp = s;
    const pick = (e) => (e ? { on: e.onsetMs, pk: e.peakMs, db: e.levelDb } : null);
    return { unlock: pick(u), impulse: pick(imp), lock: pick(l) };
  });
  return { why: null, at: out, found };
}

// The gap between the two types' timestamps, cycle by cycle (type 1 less the midpoint of its type 0 neighbours).
const byN = new Map();
for (const [num, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(num, { t: time, type });
const cycles = [];
for (const [num, b] of byN) { if (b.type !== 1) continue; const a = byN.get(num - 1); const c = byN.get(num + 1); if (a && c) cycles.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) }); }
cycles.sort((x, y) => x.t - y.t);
const med = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
const gapIn = (from, to) => { const xs = cycles.filter((c) => c.t >= from && c.t < to).map((c) => c.g); return { n: xs.length, median: med(xs), mean: mean(xs) }; };

// The app's own blocks, where it measured them: their starts, and each block's time from unlock to lock.
const appBlocks = new Map();
for (const s of log.stage) for (const b of s.why === null && s.blocks ? s.blocks : []) if (b.ms !== null) appBlocks.set(+b.start.toFixed(3), b);
const starts = [...appBlocks.keys()].sort((a, b) => a - b);
// Where the app measured none (the first seconds, or a recording it could not read), blocks every 10 s from the first beat.
const firstBeat = Math.min(times[0][0], times[1][0]);
const lastBeat = Math.max(times[0][times[0].length - 1], times[1][times[1].length - 1]);
const grid = [];
if (starts.length) {
  // Carry the app's grid back to the first beat and on to the last.
  for (let a = starts[0] - 10; a >= firstBeat - 0.01; a -= 10) grid.unshift(a);
  for (let i = 0; i < starts.length; i++) { grid.push(starts[i]); const next = starts[i + 1]; if (next !== undefined) for (let a = starts[i] + 10; a < next - 5; a += 10) grid.push(a); }
  for (let a = starts[starts.length - 1] + 10; a + 10 <= lastBeat + 0.5; a += 10) grid.push(a);
} else for (let a = firstBeat; a + 10 <= lastBeat + 0.5; a += 10) grid.push(a);

const members = (j, from, to) => { const out = []; for (let i = 0; i < times[j].length; i++) if (times[j][i] >= from && times[j][i] < to) out.push(i); return Int32Array.from(out); };
const whole = threeSounds([0, 1].map((j) => S.mixBands(allMeans[j].excess, weights)));

const blocks = [];
for (const start of grid) {
  const inBlock = [0, 1].map((j) => members(j, start, start + 10));
  const row = { start: +start.toFixed(3), counts: inBlock.map((x) => x.length), gap: gapIn(start, start + 10), app: appBlocks.get(+start.toFixed(3)) ? { ms: appBlocks.get(+start.toFixed(3)).ms, sd: appBlocks.get(+start.toFixed(3)).sd } : null, why: null, at: null, sounds: null, short: {} };
  blocks.push(row);
  if (Math.min(row.counts[0], row.counts[1]) < 10) { row.why = 'few-beats'; continue; }
  const curves = [0, 1].map((j) => curveOf(j, inBlock[j]));
  const three = threeSounds(curves);
  row.sounds = three.found.map((f) => f.sounds.map((e) => [e.on, e.pk, e.db]));
  row.why = three.why;
  if (three.why !== null) continue;
  row.at = three.at.map((x) => ({ unlock: x.unlock, impulse: x.impulse, lock: x.lock }));
  if (!three.at[0].impulse || !three.at[1].impulse) continue;
  // Shorter blocks inside this one, each matched against this block's own averaged beat.
  const templates = curves.map((c) => S.smoothForMatching(c, ms));
  const windows = three.at.map((x) => ['unlock', 'impulse', 'lock'].map((k) => [x[k].on - 0.5, x[k].pk + 0.5]));
  for (const len of SHORT) {
    const list = [];
    for (let a = start; a + len <= start + 10 + 1e-9; a += len) {
      const own = [0, 1].map((j) => members(j, a, a + len));
      const item = { start: +a.toFixed(3), counts: own.map((x) => x.length), gap: gapIn(a, a + len), shifts: null };
      list.push(item);
      if (Math.min(item.counts[0], item.counts[1]) < 1) continue;
      item.shifts = [0, 1].map((j) => { const c = S.smoothForMatching(curveOf(j, own[j]), ms); return windows[j].map((w) => { const v = S.shiftOf(templates[j], c, ms, w[0], w[1]); return v === null ? null : +v.toFixed(4); }); });
    }
    row.short[len] = list;
  }
}

// Against the whole recording's averaged beat: every block of 10, 5, 2 and 1 s on the same grid.
const ref = { why: whole.why, windows: null, at: null, blocks: {} };
if (whole.why === null && whole.at[0].impulse && whole.at[1].impulse) {
  const templates = [0, 1].map((j) => S.smoothForMatching(S.mixBands(allMeans[j].excess, weights), ms));
  const windows = whole.at.map((x) => ['unlock', 'impulse', 'lock'].map((k) => [x[k].on - 0.5, x[k].pk + 0.5]));
  ref.windows = windows;
  ref.at = whole.at.map((x) => ['unlock', 'impulse', 'lock'].map((k) => +x[k].on.toFixed(4)));
  const g0 = grid.length ? grid[0] : firstBeat;
  for (const len of LENGTHS) {
    const list = [];
    for (let a = g0; a + len <= lastBeat + 0.5; a += len) {
      const own = [0, 1].map((j) => members(j, a, a + len));
      const item = { start: +a.toFixed(3), counts: own.map((x) => x.length), gap: gapIn(a, a + len), shifts: null };
      list.push(item);
      if (Math.min(item.counts[0], item.counts[1]) < 1) continue;
      item.shifts = [0, 1].map((j) => { const c = S.smoothForMatching(curveOf(j, own[j]), ms); return windows[j].map((w) => { const v = S.shiftOf(templates[j], c, ms, w[0], w[1]); return v === null ? null : +v.toFixed(4); }); });
    }
    ref.blocks[len] = list;
  }
}

// The beats sorted by the tooth of the escape wheel they fall on: cycle number modulo the count of
// teeth, for the whole recording and for each half, each class's averaged beat matched against the
// reference. Counts of teeth that the wheel does not have are there to show what chance gives.
const numbers = [0, 1].map((j) => Int32Array.from(stacks[j].kept, (i) => n[j][i]));
const teeth = {};
if (ref.windows) {
  const templates = [0, 1].map((j) => S.smoothForMatching(S.mixBands(allMeans[j].excess, weights), ms));
  const midTime = 0.5 * (firstBeat + lastBeat);
  for (const count of [8, 7, 9, 16]) {
    const fold = (keep) => Array.from({ length: count }, (_, k) => [0, 1].map((j) => {
      const own = [];
      for (let i = 0; i < numbers[j].length; i++) if (((Math.floor(numbers[j][i] / 2) % count) + count) % count === k && keep(times[j][i])) own.push(i);
      if (own.length < 3) return { n: own.length, shifts: null };
      const c = S.smoothForMatching(curveOf(j, Int32Array.from(own)), ms);
      return { n: own.length, shifts: ref.windows[j].map((w) => { const v = S.shiftOf(templates[j], c, ms, w[0], w[1]); return v === null ? null : +v.toFixed(4); }) };
    }));
    teeth[count] = { whole: fold(() => true), first: fold((x) => x < midTime), second: fold((x) => x >= midTime) };
  }
}

const out = {
  ref, teeth,
  source: path.basename(source), seconds: audio.length / sampleRate, bph, liftAngle, envelopeRate: fe, beats: [stacks[0].count, stacks[1].count], quietUntilMs: blank.quietUntilMs,
  whole: whole.why === null ? whole.at : { why: whole.why }, wholeSounds: whole.found.map((f) => f.sounds.map((e) => [e.on, e.pk, e.db])),
  blocks,
};
writeFileSync(outPath, JSON.stringify(out));
const ok = blocks.filter((b) => b.at && b.at[0].impulse && b.at[1].impulse).length;
console.log(`${out.source}: ${out.seconds.toFixed(0)} s, ${bph} vph, ${stacks[0].count} + ${stacks[1].count} beats stacked; ${blocks.length} blocks of 10 s, all three sounds found in both beats in ${ok}; ${blocks.filter((b) => b.app).length} measured by the app; reasons ${JSON.stringify(blocks.reduce((m, b) => { const k = b.why ?? (b.at && b.at[0].impulse && b.at[1].impulse ? 'read' : 'no-impulse'); m[k] = (m[k] || 0) + 1; return m; }, {}))}`);
