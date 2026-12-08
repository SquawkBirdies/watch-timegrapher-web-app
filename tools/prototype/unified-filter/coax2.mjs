// Scratch, for the co-axial's state model (8 December 2026): a first filter fed directly with what
// the state is made of. Not part of the app.
//
//   state        t  the mean time from unlock to lock (the amplitude)      e  the gap between the unlocks (the beat error)
//   fed by       every BLOCK seconds, the newest beats' averaged tick and tock matched against the
//                averaged beat of the last minute (the reference, made again every 10 s, as a reading is):
//                  t = mean over both beats of (lock's place less unlock's place)
//                  e = the gap between the timestamps + the tock's unlock place less the tick's
//   may move     t by DRIFT_DEG a second, e by DRIFT_BE_MS a second
//
// The beats are those the app's real-time pipeline timed (a log of run.mjs, sudden-change rule off).
// Averaging and matching are the app's own functions. A recording is read from its file; a simulated
// watch is made again from the log's scenario and seed, sample for sample as run.mjs made it.
//
//   node coax2.mjs <repo> <log.json> <recording.wav | sim> <out.json> [block seconds] [shift at:ms]

import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [repo, logPath, source, outPath, blockArg, shiftArg] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { FilterBank } = await mod('js/dsp/filterbank.js');
const S = await mod('js/dsp/sounds.js');
const A = await mod('js/dsp/amplitude.js');
const { readWav } = await mod('tests/helpers/wav.js');
const { BalanceStream } = await mod('js/audio/balance.js');

export const C2 = { DRIFT_DEG: 0.5, DRIFT_BE_MS: 0.01, GATE: 3, RUN: 2, JUMP_BE_MS: 1.0, JUMP_DEG: 30, MIN_SD_MS: 0.03, SCATTER: 16, START_SD_MS: 0.1, REF_SECONDS: 60, REF_EVERY: 10, FIRST_REF: 15,
  // The joint filter: how far the timestamps' gap moves for each millisecond of lift time. On the Omega's
  // two long recordings it moved 0.22 and 0.33; the filter starts from between them and learns its own.
  S_PRIOR: 0.28, S_PRIOR_SD: 0.15, DRIFT_S: 0.002, LOCK_BIAS_MS: 0.05 };
const BLOCK = Number(blockArg) || 2;
const log = JSON.parse(readFileSync(logPath, 'utf8'));
// The beat rate: the log's, or failing that the standard rate nearest the beats' own spacing.
const spacing = (() => { const ts = log.beats.filter((x) => x[3]).map((x) => x[1]); const ns = log.beats.filter((x) => x[3]).map((x) => x[0]); return (ts[ts.length - 1] - ts[0]) / (ns[ns.length - 1] - ns[0]); })();
const bph = log.bph || log.status.find((s) => s.bph)?.bph || [18000, 19800, 21600, 25200, 28800, 36000].reduce((best, r) => (Math.abs(3600 / r - spacing) < Math.abs(3600 / best - spacing) ? r : best));
const liftAngle = log.liftAngle;
const shift = shiftArg ? { at: Number(shiftArg.split(':')[0]), ms: Number(shiftArg.split(':')[1]) } : null;

// The simulated co-axials of run.mjs.
const SIM = {
  'coax-steady': { seconds: 180 },
  'coax-be-step': { seconds: 180, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'coax-amp-step': { seconds: 180, changes: [{ at: 60, set: { amplitude: 215 } }] },
  'coax-amp-swing': { seconds: 180, swing: { deg: 15, period: 60 } },
  'coax-amp-swing10': { seconds: 180, swing: { deg: 10, period: 60 } },
  'coax-amp-fall': { seconds: 180, ramp: { from: 60, to: 90, a: 270, b: 215 } },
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
    if (sc.ramp) stream.amplitude = sc.ramp.a + (sc.ramp.b - sc.ramp.a) * Math.min(1, Math.max(0, (t - sc.ramp.from) / (sc.ramp.to - sc.ramp.from)));
    audio.set(stream.next(Math.min(1920, total - i))[0], i);
  }
} else {
  const wav = readWav(source);
  audio = Float32Array.from(wav.channels[0]);
  sampleRate = wav.sampleRate;
}
for (let i = 0; i < audio.length; i++) if (audio[i] - audio[i] !== 0) audio[i] = 0;
const seconds = audio.length / sampleRate;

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
const quiet = S.samplesBefore(ms, A.noReading(bph, liftAngle, [0, 0], null).quietUntilMs);
const columns = stacks.map((stack) => ({ bands: stack.bands, count: stack.count, length: stack.length, order: stack.bands.map((_, b) => S.rankBand(stack, b)) }));
const members = (j, from, to) => { const out = []; for (let i = 0; i < times[j].length; i++) if (times[j][i] >= from && times[j][i] < to) out.push(i); return Int32Array.from(out); };

// The gap between the two types' timestamps, cycle by cycle, with a known change added if asked for.
const byN = new Map();
for (const [num, time, type, ok, cycles] of log.beats) if (ok && cycles === 1) byN.set(num, { t: time, type });
const cyclesList = [];
for (const [num, b] of byN) { if (b.type !== 1) continue; const a = byN.get(num - 1); const c = byN.get(num + 1); if (a && c) cyclesList.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) + (shift && b.t >= shift.at ? shift.ms : 0) }); }
cyclesList.sort((x, y) => x.t - y.t);
const med = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };
const gapIn = (from, to) => med(cyclesList.filter((c) => c.t >= from && c.t < to).map((c) => c.g));
const amplitudeOf = (lift) => liftAngle / (2 * Math.sin(Math.PI * (bph / 7200) * lift * 1e-3));

// The app's own readings of the sounds, in the order they were made: each gives the level (its gap
// between the unlocks against the gap between its timestamps, and its mean time from unlock to lock),
// and the stretch of beats it was made on, which the reference here is made on too.
const readings = log.stage.filter((x) => x.why === null && x.scatter && x.failing !== null && x.failing <= 0.05 && x.liftMs).map((x) => ({ at: x.t, window: x.window, offset: x.unlockGapMs - x.timestampGapMs, offsetSd: x.scatter.unlockGapMs, placedSd: Math.hypot(x.scatter.liftMs[0], x.scatter.liftMs[1]), lift: 0.5 * (x.liftMs[0] + x.liftMs[1]), liftSd: 0.5 * Math.hypot(x.scatter.liftMs[0], x.scatter.liftMs[1]), shown: (x.beHeld ?? null) === null }));

/** The averaged beat of a stretch and where its unlocks and locks lie. */
function reference(now, since, window = null) {
  const from = window ? window[0] : Math.max(since, now - C2.REF_SECONDS);
  const own = [0, 1].map((j) => members(j, from, window ? window[1] + 1e-6 : now));
  if (Math.min(own[0].length, own[1].length) < A.MIN_BEATS) return { why: 'few-beats' };
  const means = own.map((m, j) => S.bandMeans(columns[j], quiet, m));
  const weights = S.energyWeights(means[0].levels, means[1].levels);
  const curves = means.map((m) => S.mixBands(m.excess, weights));
  const found = curves.map((c) => S.findSounds(c, ms, quiet));
  const pb = A.pairBeats(found[0].sounds, found[1].sounds, bph, liftAngle, {});
  if (!pb.pair) return { why: pb.why };
  // The impulse: each beat's loudest sound between its unlock and its lock, as the app takes it.
  const impulse = [0, 1].map((j) => { let best = null; for (const e of found[j].sounds) if (e.onsetMs > pb.pair.unlock[j].onsetMs && e.onsetMs < pb.pair.lock[j].onsetMs && (!best || e.level > best.level)) best = e; return best; });
  const win = (e) => (e ? [e.onsetMs - 0.5, e.peakMs + 0.5] : null);
  return {
    why: null, made: now, from, weights,
    templates: curves.map((c) => S.smoothForMatching(c, ms)),
    at: [0, 1].map((j) => [pb.pair.unlock[j].onsetMs, pb.pair.lock[j].onsetMs]),
    // unlock, lock, impulse
    windows: [0, 1].map((j) => [win(pb.pair.unlock[j]), win(pb.pair.lock[j]), win(impulse[j])]),
    unlockDb: Math.min(pb.pair.unlock[0].levelDb, pb.pair.unlock[1].levelDb),
    gap: gapIn(from, now),
  };
}

/** One number followed by a filter: gate, scatter from its own misses, and a restart on RUN agreeing misses. */
class Follow {
  constructor(drift, jump) { this.x = null; this.P = 0; this.time = 0; this.drift = drift; this.jump = jump; this.recent = []; this.refused = []; this.restarts = 0; }
  noise() { return this.recent.length >= 6 ? Math.max(C2.MIN_SD_MS, mad(this.recent)) : C2.START_SD_MS; }
  advance(to) { if (this.x !== null) this.P += this.drift() ** 2 * Math.max(0, to - this.time); this.time = to; }
  take(z, time, given = null) {
    if (this.x === null) { this.x = z; this.P = C2.START_SD_MS ** 2; this.time = time; return; }
    this.advance(time);
    const sd = given ?? this.noise();
    const y = z - this.x;
    this.recent.push(y);
    if (this.recent.length > C2.SCATTER) this.recent.shift();
    if (Math.abs(y) > C2.GATE * Math.sqrt(this.P + sd * sd)) {
      this.refused.push(z);
      const last = this.refused.slice(-C2.RUN);
      if (last.length === C2.RUN && Math.max(...last) - Math.min(...last) <= C2.GATE * Math.SQRT2 * sd) {
        // A sudden change, seen RUN times running: start again from those blocks.
        this.x = last.reduce((s, v) => s + v, 0) / last.length;
        this.P = (sd * sd) / last.length;
        this.restarts++;
        this.lastRestart = time;
        this.refused = [];
        this.recent = [];
      }
      return;
    }
    this.refused = [];
    const K = this.P / (this.P + sd * sd);
    this.x += K * y;
    this.P *= 1 - K;
  }
}

/**
 * The joint filter: the lift time t, the gap between the unlocks e, and how far the gap between the
 * timestamps moves for each millisecond of lift time (s, learned on the watch).
 *   each block gives   the lift time itself:                       t
 *                      the timestamps' gap, set on the reading:   e + s (t - the reading's lift time)
 *                      the unlocks' own gap:                      e
 *                      the gap with the locks standing in:        e
 * The timestamps' gap is the tight one and says that something moved; the lift time says whether it was
 * the amplitude. A miss of the timestamps' gap seen RUN blocks running opens both t and e again.
 */
class Joint {
  constructor() { this.x = null; this.P = null; this.time = 0; this.miss = {}; this.refused = []; this.restarts = 0; }
  sd(ch) { const l = this.miss[ch] || []; return l.length >= 6 ? Math.max(C2.MIN_SD_MS, mad(l)) : C2.START_SD_MS; }
  note(ch, y) { const l = (this.miss[ch] = this.miss[ch] || []); l.push(y); if (l.length > C2.SCATTER) l.shift(); }
  advance(to) {
    if (this.x) {
      const dt = Math.max(0, to - this.time);
      this.P[0] += ((C2.DRIFT_DEG * this.x[0]) / amplitudeOf(this.x[0])) ** 2 * dt;
      this.P[4] += C2.DRIFT_BE_MS ** 2 * dt;
      this.P[8] += C2.DRIFT_S ** 2 * dt;
    }
    this.time = to;
  }
  update(H, y, R) {
    const P = this.P;
    const PH = [0, 1, 2].map((i) => P[3 * i] * H[0] + P[3 * i + 1] * H[1] + P[3 * i + 2] * H[2]);
    const Sv = H[0] * PH[0] + H[1] * PH[1] + H[2] * PH[2] + R;
    for (let i = 0; i < 3; i++) this.x[i] += (PH[i] / Sv) * y;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) P[3 * i + j] -= (PH[i] / Sv) * PH[j];
  }
  /** One block. `m`: tMeas, stamps, direct, lock (any of them null), `tRef` the reading's lift time, `sign` +1 when type 0 has the longer lift. */
  take(m, tRef, sign, time) {
    if (!this.x) {
      if (m.tMeas === null || m.stamps === null) return;
      this.x = [m.tMeas, m.stamps, C2.S_PRIOR * sign];
      this.P = [C2.START_SD_MS ** 2, 0, 0, 0, C2.START_SD_MS ** 2, 0, 0, 0, C2.S_PRIOR_SD ** 2];
      this.time = time;
      return;
    }
    this.advance(time);
    const [t, e, s] = this.x;
    // The tight one first: does the timestamps' gap sit where the state says?
    if (m.stamps !== null) {
      const H = [s, 1, t - tRef];
      const h = e + s * (t - tRef);
      const sd = this.sd('stamps');
      const P = this.P;
      const Sv = H[0] * (P[0] * H[0] + P[1] * H[1] + P[2] * H[2]) + H[1] * (P[3] * H[0] + P[4] * H[1] + P[5] * H[2]) + H[2] * (P[6] * H[0] + P[7] * H[1] + P[8] * H[2]) + sd * sd;
      const y = m.stamps - h;
      this.note('stamps', y);
      if (Math.abs(y) > C2.GATE * Math.sqrt(Sv)) {
        this.refused.push(y);
        const last = this.refused.slice(-C2.RUN);
        if (last.length === C2.RUN && Math.max(...last) - Math.min(...last) <= C2.GATE * Math.SQRT2 * sd) {
          // Something moved, and stayed moved: the beat error or the amplitude. Both are opened again.
          this.P[4] += C2.JUMP_BE_MS ** 2;
          this.P[0] += ((C2.JUMP_DEG * t) / amplitudeOf(t)) ** 2;
          this.restarts++;
          this.lastRestart = time;
          this.refused = [];
          this.miss = { stamps: [] };
          this.open = 3; // blocks in which the other measurements are taken without a gate
        }
      } else this.refused = [];
    }
    const open = this.open > 0;
    if (this.open > 0) this.open--;
    const gate = (y, v) => open || Math.abs(y) <= C2.GATE * Math.sqrt(v);
    // The lift time itself.
    if (m.tMeas !== null) { const sd = this.sd('t'); const y = m.tMeas - this.x[0]; if (!open) this.note('t', y); if (gate(y, this.P[0] + sd * sd)) this.update([1, 0, 0], y, sd * sd); }
    // The timestamps' gap, if it was not refused.
    if (m.stamps !== null && (open || this.refused.length === 0)) { const sd = this.sd('stamps'); const H = [this.x[2], 1, this.x[0] - tRef]; this.update(H, m.stamps - (this.x[1] + this.x[2] * (this.x[0] - tRef)), sd * sd); }
    // The unlocks' own gap, and the locks standing in for them.
    for (const ch of ['direct', 'lock']) {
      if (m[ch] === null) continue;
      const sd = Math.hypot(this.sd(ch), ch === 'lock' ? C2.LOCK_BIAS_MS : 0);
      const y = m[ch] - this.x[1];
      if (!open) this.note(ch, y);
      if (gate(y, this.P[4] + sd * sd)) this.update([0, 1, 0], y, sd * sd);
    }
  }
}
const joint = new Joint();

const firstBeat = Math.min(times[0][0], times[1][0]);
const lastBeat = Math.max(times[0][times[0].length - 1], times[1][times[1].length - 1]);
let ref = null;
let nextRef = firstBeat + C2.FIRST_REF;
const fT = new Follow(() => (fT.x === null ? 0 : (C2.DRIFT_DEG * fT.x) / amplitudeOf(fT.x)), C2.JUMP_DEG);
const fE = new Follow(() => C2.DRIFT_BE_MS, C2.JUMP_BE_MS);
// The beat error followed from different sets of channels, side by side.
const filters = {};
for (const [name, channels] of Object.entries({ direct: ['direct'], lock: ['lock'], impulse: ['impulse'], stamps: ['stamps'], both: ['direct', 'lock'], three: ['direct', 'lock', 'impulse'] })) filters[name] = { channels, miss: {}, follow: new Follow(() => C2.DRIFT_BE_MS, C2.JUMP_BE_MS) };
const rowsOut = [];
let reading = null;
let ri = 0;
for (let now = firstBeat + BLOCK; now <= lastBeat + 0.01; now += BLOCK) {
  // A new reading of the app's: the reference is made again on its beats, and the level is its own.
  while (ri < readings.length && readings[ri].at <= now) {
    const made = reference(now, firstBeat, readings[ri].window);
    if (made.why === null) { ref = made; reading = readings[ri]; }
    ri++;
  }
  const row = { at: +now.toFixed(3), ref: ref ? +ref.made.toFixed(2) : null, tMeas: null, eMeas: null, placed: null, t: null, tSd: null, amp: null, ampSd: null, e: null, eSd: null };
  if (ref && reading) {
    row.reading = { at: reading.at, offsetSd: reading.offsetSd, placedSd: reading.placedSd, liftSd: reading.liftSd, shown: reading.shown };
    const own = [0, 1].map((j) => members(j, now - BLOCK, now));
    const gap = gapIn(now - BLOCK, now);
    if (Math.min(own[0].length, own[1].length) >= 1 && gap !== null) {
      const sh = [0, 1].map((j) => { const c = S.smoothForMatching(S.mixBands(S.bandMeans(columns[j], quiet, own[j]).excess, ref.weights), ms); return ref.windows[j].map((w) => (w ? S.shiftOf(ref.templates[j], c, ms, w[0], w[1]) : null)); });
      row.placed = sh.map((x) => x.map((v) => (v === null ? 0 : 1)));
      // The reading's own mean time from unlock to lock, moved by how far this block's locks and unlocks have moved.
      const moved = [0, 1].map((j) => (sh[j][0] === null || sh[j][1] === null ? null : sh[j][1] - sh[j][0]));
      if (moved[0] !== null && moved[1] !== null) row.tMeas = reading.lift + 0.5 * (moved[0] + moved[1]);
      // The gap between the unlocks, four ways. `direct`: the unlocks placed in this block. The other
      // three keep the unlocks where the reference has them against a sound that is easier to place,
      // and move them with that sound: the locks, the impulses, or the timestamps alone.
      const refGap = reading.offset;
      const both = (k) => (sh[0][k] === null || sh[1][k] === null ? null : sh[1][k] - sh[0][k]);
      row.eCh = { direct: both(0) === null ? null : gap + refGap + both(0), lock: both(1) === null ? null : gap + refGap + both(1), impulse: both(2) === null ? null : gap + refGap + both(2), stamps: gap + refGap };
      row.eMeas = row.eCh.direct;
      row.unlockDb = ref.unlockDb;
    }
    if (row.tMeas !== null) fT.take(row.tMeas, now); else fT.advance(now);
    for (const [name, f] of Object.entries(filters)) {
      // Each channel in play keeps its own scatter, from its own misses against the filter; the block's
      // value is their mean weighted by it.
      let sw = 0;
      let swz = 0;
      for (const ch of f.channels) {
        const z = row.eCh ? row.eCh[ch] : null;
        if (z === null) continue;
        const list = (f.miss[ch] = f.miss[ch] || []);
        const sdc = list.length >= 6 ? Math.max(C2.MIN_SD_MS, mad(list)) : C2.START_SD_MS;
        if (f.follow.x !== null) { list.push(z - f.follow.x); if (list.length > C2.SCATTER) list.shift(); }
        sw += 1 / (sdc * sdc);
        swz += z / (sdc * sdc);
      }
      if (sw > 0) f.follow.take(swz / sw, now, Math.max(C2.MIN_SD_MS, Math.sqrt(1 / sw))); else f.follow.advance(now);
      row[name] = f.follow.x === null ? null : { e: f.follow.x, sd: Math.sqrt(f.follow.P), restarts: f.follow.restarts };
    }
    if (row.eMeas !== null) fE.take(row.eMeas, now); else fE.advance(now);
    // The joint filter. Which type has the longer lift gives the sign of the gap's slope on the lift time.
    {
      const sign = (ref.at[0][1] - ref.at[0][0]) >= (ref.at[1][1] - ref.at[1][0]) ? 1 : -1;
      const c = row.eCh || { stamps: null, direct: null, lock: null };
      joint.take({ tMeas: row.tMeas, stamps: c.stamps ?? null, direct: c.direct ?? null, lock: c.lock ?? null }, reading.lift, sign, now);
      if (joint.x) row.joint = { e: joint.x[1], sd: Math.sqrt(Math.max(joint.P[4], 0)), t: joint.x[0], tSd: Math.sqrt(Math.max(joint.P[0], 0)), amp: amplitudeOf(joint.x[0]), ampSd: (amplitudeOf(joint.x[0]) * Math.sqrt(Math.max(joint.P[0], 0))) / joint.x[0], s: joint.x[2], sSd: Math.sqrt(Math.max(joint.P[8], 0)), restarts: joint.restarts };
    }
  }
  if (fT.x !== null) { row.t = fT.x; row.tSd = Math.sqrt(fT.P); row.amp = amplitudeOf(fT.x); row.ampSd = (row.amp * row.tSd) / fT.x; }
  if (fE.x !== null) { row.e = fE.x; row.eSd = Math.sqrt(fE.P); }
  row.restarts = [fT.restarts, fE.restarts];
  rowsOut.push(row);
}

writeFileSync(outPath, JSON.stringify({ source: source === 'sim' ? `${log.scenario} seed ${log.seed}` : path.basename(source), seconds, bph, liftAngle, block: BLOCK, shift, truth: log.truth, rows: rowsOut }));
const meas = rowsOut.filter((r) => r.ref !== null);
console.log(`${source === 'sim' ? `${log.scenario} seed ${log.seed}` : path.basename(source)}: ${seconds.toFixed(0)} s, blocks of ${BLOCK} s: ${meas.length} with a reference, lift read in ${meas.filter((r) => r.tMeas !== null).length}, unlock gap in ${meas.filter((r) => r.eMeas !== null).length}; restarts ${fT.restarts} (lift) ${fE.restarts} (gap)`);
