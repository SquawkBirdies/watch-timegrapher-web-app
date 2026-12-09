// Scratch: a longer memory for a faint unlock's place, looking only backwards.
//   node longmem.mjs <repo> <recording.wav | sim> <log.json> <out.json> [memory seconds, default 180] [blocks shown over, default 6] [liftAngle] [bph]
// Today the app finds each unlock afresh in the averaged beat of its last minute. Here, every 10 s:
//   1. the beats of the last <memory> seconds are averaged, the app's way, and the unlocks found in that;
//   2. each 10 s block of that memory is matched against it over the unlock's stretch (the app's matched filter),
//      which says how much later the block's unlock comes;
//   3. the beats are averaged again, each read later by its block's shift, and the unlocks' starts are taken in
//      that lined-up average, half way up the rising edge as the app takes them;
//   4. a block's unlock lies at the lined-up start plus the block's shift, and the beat error is the mean, over
//      the last <blocks> blocks, of the block's timestamps' gap plus the difference of its two unlocks' places.
// Nothing later than the reading's own time is used. The log is the app's own for this audio (run.mjs), so the
// beats are those the app timed on it. Also given: the plain reading of the same memory with nothing lined up.
import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [repo, source, logPath, outPath, memArg, shownArg, liftArg, bphArg] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { FilterBank } = await mod('js/dsp/filterbank.js');
const S = await mod('js/dsp/sounds.js');
const A = await mod('js/dsp/amplitude.js');
const { readWav } = await mod('tests/helpers/wav.js');
const { BalanceStream } = await mod('js/audio/balance.js');
const log = JSON.parse(readFileSync(logPath, 'utf8'));
const MEMORY = Number(memArg) || 180;
const SHOWN = Number(shownArg) || 6;
const BLOCK = 10;
const spacing = (() => { const ts = log.beats.filter((x) => x[3]).map((x) => x[1]); const ns = log.beats.filter((x) => x[3]).map((x) => x[0]); return (ts[ts.length - 1] - ts[0]) / (ns[ns.length - 1] - ns[0]); })();
const bph = Number(bphArg) || log.bph || log.status.find((s) => s.bph)?.bph || [18000, 19800, 21600, 25200, 28800, 36000].reduce((best, r) => (Math.abs(3600 / r - spacing) < Math.abs(3600 / best - spacing) ? r : best));
const liftAngle = Number(liftArg) || log.liftAngle || 36;
// The simulated co-axials of run.mjs, and longer ones for this test.
const SIM = {
  'coax-steady': { seconds: 180 },
  'coax-be-step': { seconds: 180, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'coax-amp-step': { seconds: 180, changes: [{ at: 60, set: { amplitude: 215 } }] },
  'coax-amp-swing': { seconds: 180, swing: { deg: 15, period: 60 } },
  'coax-long-steady': { seconds: 480 },
  'coax-long-be-step': { seconds: 480, changes: [{ at: 300, set: { beatOffsetMs: 1.0 } }] },
  'coax-long-amp-step': { seconds: 480, changes: [{ at: 300, set: { amplitude: 215 } }] },
  'coax-long-amp-swing': { seconds: 480, swing: { deg: 15, period: 60 } },
};
let audio;
let sampleRate;
if (source === 'sim') {
  const sc = SIM[log.scenario];
  if (!sc) throw new Error(`no simulated scenario ${log.scenario}`);
  sampleRate = 48000;
  const base = { rate: 8, beatOffsetMs: 0.4, amplitude: 270, gain: 3 };
  const stream = new BalanceStream({ bph: 21600, ...base, liftAngle: 36, sampleRate, seed: log.seed, record: true });
  const total = Math.floor(sc.seconds * sampleRate);
  audio = new Float32Array(total);
  const done = new Set();
  for (let i = 0; i < total; i += 1920) {
    const t = i / sampleRate;
    for (const c of sc.changes || []) if (t >= c.at && !done.has(c)) { Object.assign(stream, c.set); done.add(c); }
    if (sc.swing) stream.amplitude = base.amplitude + sc.swing.deg * Math.sin((2 * Math.PI * t) / sc.swing.period);
    audio.set(stream.next(Math.min(1920, total - i))[0], i);
  }
} else {
  const wav = readWav(source);
  audio = Float32Array.from(wav.channels[0]);
  sampleRate = wav.sampleRate;
}
for (let i = 0; i < audio.length; i++) if (audio[i] - audio[i] !== 0) audio[i] = 0;
const bank = new FilterBank(sampleRate, 1);
const rows = S.soundRows(bank, bank.process([audio]));
const fe = bank.envelopeRate;
const dec = bank.decimation;
const toRaw = (t) => (t * sampleRate - (dec - 1) / 2) / dec;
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
const members = (j, from, to) => { const out = []; for (let i = 0; i < times[j].length; i++) if (times[j][i] >= from && times[j][i] < to) out.push(i); return Int32Array.from(out); };
// Each cycle's gap between its timed beats, as the block script takes it.
const byN = new Map();
for (const [num, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(num, { t: time, type });
const cyc = [];
for (const [num, b] of byN) { if (b.type !== 1) continue; const a = byN.get(num - 1); const c = byN.get(num + 1); if (a && c) cyc.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) }); }
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m])) : NaN; };
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const seconds = audio.length / sampleRate;
const nBlocks = Math.floor(seconds / BLOCK);
const blocks = [];
for (let k = 0; k < nBlocks; k++) {
  const own = [0, 1].map((j) => members(j, k * BLOCK, (k + 1) * BLOCK));
  const enough = Math.min(own[0].length, own[1].length) >= 0.5 * BLOCK * bph / 7200;
  blocks.push({ k, own, enough, gap: med(cyc.filter((c) => c.t >= k * BLOCK && c.t < (k + 1) * BLOCK).map((c) => c.g)), means: enough ? own.map((o, j) => S.bandMeans(columns[j], quiet, o)) : null });
}
function read(curves) {
  const found = curves.map((c) => S.findSounds(c, ms, quiet));
  const pb = A.pairBeats(found[0].sounds, found[1].sounds, bph, liftAngle, {});
  return pb.pair ? { why: null, unlock: pb.pair.unlock, lock: pb.pair.lock } : { why: pb.why };
}
const out = [];
for (let k = 2; k < nBlocks; k++) {
  const T = (k + 1) * BLOCK;
  const mem = blocks.filter((b) => b.enough && b.k <= k && b.k * BLOCK >= T - MEMORY - 1e-9);
  const row = { t: T, blocks: mem.length, why: null, be: null, plain: null };
  out.push(row);
  if (mem.length < 3) { row.why = 'few-blocks'; continue; }
  const draw = [0, 1].map((j) => { const all = []; for (const b of mem) for (const i of b.own[j]) all.push(i); return Int32Array.from(all); });
  const flat = draw.map((d, j) => S.bandMeans(columns[j], quiet, d));
  const weights = S.energyWeights(flat[0].levels, flat[1].levels);
  let curves = flat.map((f) => S.mixBands(f.excess, weights));
  let r = read(curves);
  if (r.why !== null) { row.why = r.why; continue; }
  const shown = mem.filter((b) => b.k > k - SHOWN);
  row.plain = mean(shown.map((b) => b.gap)) + r.unlock[1].onsetMs - r.unlock[0].onsetMs;
  row.plainDb = [r.unlock[0].levelDb, r.unlock[1].levelDb];
  const blockCurves = mem.map((b) => b.means.map((m) => S.smoothForMatching(S.mixBands(m.excess, weights), ms)));
  let shifts = mem.map(() => [0, 0]);
  let lined = r;
  for (let pass = 0; pass < 2 && lined.why === null; pass++) {
    const templates = curves.map((c) => S.smoothForMatching(c, ms));
    const windows = [0, 1].map((j) => [lined.unlock[j].onsetMs - 0.5, lined.unlock[j].peakMs + 0.5]);
    // Each block's lateness is measured against the lined-up average, which was read later by the shifts so far.
    shifts = mem.map((b, i) => [0, 1].map((j) => { const v = S.shiftOf(templates[j], blockCurves[i][j], ms, windows[j][0], windows[j][1]); return v === null ? NaN : v + (pass === 0 ? 0 : 0); }));
    if (pass === 1) break;
    const perBeat = [0, 1].map((j) => { const all = []; mem.forEach((b, i) => { const s = Number.isNaN(shifts[i][j]) ? 0 : shifts[i][j]; for (let q = 0; q < b.own[j].length; q++) all.push(s); }); return Float64Array.from(all); });
    curves = [0, 1].map((j) => S.mixBands(S.shiftedBandMeans(stacks[j], draw[j], perBeat[j], fe, quiet).excess, weights));
    const again = read(curves);
    if (again.why !== null) { row.why = `lined-${again.why}`; lined = again; break; }
    row.first = shifts;
    lined = again;
  }
  if (lined.why !== null) continue;
  // After the first pass the average is lined up: a block's unlock lies at the lined-up start plus its first-pass
  // shift. The second pass measured each block against that lined-up average directly, without the shift taken
  // out of the block, so it is the block's whole lateness against the lined-up average.
  const place = (i, j) => lined.unlock[j].onsetMs + shifts[i][j];
  const vals = [];
  mem.forEach((b, i) => { if (b.k > k - SHOWN && !Number.isNaN(shifts[i][0]) && !Number.isNaN(shifts[i][1])) vals.push(b.gap + place(i, 1) - place(i, 0)); });
  row.used = vals.length;
  row.start = [lined.unlock[0].onsetMs, lined.unlock[1].onsetMs];
  row.db = [lined.unlock[0].levelDb, lined.unlock[1].levelDb];
  delete row.first;
  if (vals.length < Math.ceil(SHOWN / 2)) { row.why = 'few-shifts'; continue; }
  row.be = mean(vals);
}
writeFileSync(outPath, JSON.stringify({ source: source === 'sim' ? `${log.scenario} seed ${log.seed}` : path.basename(source), seconds, bph, liftAngle, memory: MEMORY, shown: SHOWN, truth: log.truth || null, rows: out }));
const got = out.filter((r) => r.be !== null);
const why = {}; for (const r of out) if (r.be === null) why[r.why] = (why[r.why] || 0) + 1;
console.log(`${source === 'sim' ? `${log.scenario} seed ${log.seed}` : path.basename(source)}: memory ${MEMORY} s, shown over ${SHOWN} blocks: a value at ${got.length} of ${out.length} readings${got.length ? `, ${Math.min(...got.map((r) => Math.abs(r.be))).toFixed(3)} to ${Math.max(...got.map((r) => Math.abs(r.be))).toFixed(3)} ms` : ''}; none: ${JSON.stringify(why)}`);
