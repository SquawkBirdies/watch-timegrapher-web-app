// Scratch runner for the unified-filter study (8 December 2026). Nothing here is part of the app.
// Runs the app's real-time pipeline, unchanged, over a simulated watch or a recording, and logs
// what a joint filter would be fed: every beat's timestamp, every reading of the sounds with its
// block shifts, the beat tracker's state once a second, and the truth.
//
//   node run.mjs <repo> <out.json> <scenario> [seed] [followSteps: 1|0]

import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const [repo, outPath, scenario, seedArg, followArg, filePath, fileEscapement, fileLift] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { Pipeline } = await mod('js/dsp/pipeline.js');
const { WatchStream, liftSeconds } = await mod('js/audio/simulator.js');
const { BalanceStream } = await mod('js/audio/balance.js');
const { readWav } = await mod('tests/helpers/wav.js');
const { synthesizeWatch } = await mod('js/audio/simulator.js');
const { basketCase } = await mod('tests/helpers/irregular.js');

const seed = Number(seedArg || 1);
const followSteps = followArg !== '0';
const FS = 48000;
const CHUNK = 1920; // 40 ms, as the app feeds its pipeline

/** @type {Record<string, any>} */
const SCENARIOS = {
  // Swiss lever of the app's simulator: 28,800 vph, 52 degrees of lift.
  'lever-steady': { kind: 'lever', seconds: 180 },
  'lever-be-step': { kind: 'lever', seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'lever-be-small': { kind: 'lever', seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 0.5 } }] },
  'lever-amp-step': { kind: 'lever', seconds: 150, changes: [{ at: 60, set: { amplitude: 215 } }] },
  'lever-amp-swing': { kind: 'lever', seconds: 180, swing: { deg: 15, period: 60 } },
  // Co-axial of the app's simulator: 21,600 vph, 36 degrees of lift, the Omega 3861's pattern.
  'coax-steady': { kind: 'coax', seconds: 180 },
  'coax-be-step': { kind: 'coax', seconds: 180, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'coax-amp-step': { kind: 'coax', seconds: 180, changes: [{ at: 60, set: { amplitude: 215 } }] },
  'coax-amp-swing': { kind: 'coax', seconds: 180, swing: { deg: 15, period: 60 } },
  'coax-amp-swing10': { kind: 'coax', seconds: 180, swing: { deg: 10, period: 60 } },
  // Long-memory test (8 December): eight minutes, with the change after five of them.
  'coax-long-steady': { kind: 'coax', seconds: 480 },
  'coax-long-be-step': { kind: 'coax', seconds: 480, changes: [{ at: 300, set: { beatOffsetMs: 1.0 } }] },
  'coax-long-amp-step': { kind: 'coax', seconds: 480, changes: [{ at: 300, set: { amplitude: 215 } }] },
  'coax-long-amp-swing': { kind: 'coax', seconds: 480, swing: { deg: 15, period: 60 } },
  // Second round (8 December): the lever's steps the other way and as a slow change, at other beat
  // rates, heard faintly, and with scattered beats.
  'lever-be-down': { kind: 'lever', seconds: 150, base: { beatOffsetMs: 1.0 }, changes: [{ at: 60, set: { beatOffsetMs: 0.4 } }] },
  'lever-be-ramp': { kind: 'lever', seconds: 180, ramp: { key: 'beatOffsetMs', from: 60, to: 120, a: 0.4, b: 0.7 } },
  'lever216-steady': { kind: 'lever', bph: 21600, seconds: 180 },
  'lever216-be-step': { kind: 'lever', bph: 21600, seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'lever216-be-small': { kind: 'lever', bph: 21600, seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 0.5 } }] },
  'lever180-steady': { kind: 'lever', bph: 18000, seconds: 180 },
  'lever180-be-step': { kind: 'lever', bph: 18000, seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'lever180-be-small': { kind: 'lever', bph: 18000, seconds: 150, changes: [{ at: 60, set: { beatOffsetMs: 0.5 } }] },
  'lever-faint-steady': { kind: 'lever', seconds: 180, base: { gain: 1 } },
  'lever-faint-be-step': { kind: 'lever', seconds: 150, base: { gain: 1 }, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'lever-faint-be-small': { kind: 'lever', seconds: 150, base: { gain: 1 }, changes: [{ at: 60, set: { beatOffsetMs: 0.5 } }] },
  // Beats that scatter from the start of the run, by a little and by a lot, and from 60 s on.
  'lever-jitter01': { kind: 'lever', seconds: 150, base: { jitterMs: 0.1 } },
  'lever-jitter02': { kind: 'lever', seconds: 150, base: { jitterMs: 0.2 } },
  'lever-jitter-onset': { kind: 'lever', seconds: 150, changes: [{ at: 60, set: { jitterMs: 1 } }] },
  'lever-jitter-onset05': { kind: 'lever', seconds: 150, changes: [{ at: 60, set: { jitterMs: 0.5 } }] },
  // The tests' irregular watches, louder, as the co-axial prototype's checks make them.
  basket: { kind: 'synth', make: 'basket', seconds: 90, beatOffsetMs: 2 },
  jitter05: { kind: 'synth', jitterMs: 0.5, seconds: 90, beatOffsetMs: 0.2 },
  jitter1: { kind: 'synth', jitterMs: 1, seconds: 90, beatOffsetMs: 0.2 },
  jitter2: { kind: 'synth', jitterMs: 2, seconds: 90, beatOffsetMs: 0.2 },
  jitter5: { kind: 'synth', jitterMs: 5, seconds: 90, beatOffsetMs: 0.2 },
  // The two published Safari captures.
  omega: { kind: 'wav', file: 'tests/fixtures/omega-3861-safari.wav', escapement: 'coaxial', liftAngle: 36 },
  eta: { kind: 'wav', file: 'tests/fixtures/eta-2836-2-safari.wav', escapement: 'lever', liftAngle: 50 },
};

// Any recording: node run.mjs <repo> <out.json> file <seed> <followSteps> <path> <lever|coaxial> <liftAngle>
const sc = scenario === 'file' ? { kind: 'wav', path: filePath, escapement: fileEscapement, liftAngle: Number(fileLift) } : SCENARIOS[scenario];
if (!sc) throw new Error(`no scenario ${scenario}`);

const base = { rate: 8, beatOffsetMs: 0.4, amplitude: 270, gain: 3 };
let stream = null;
let wav = null;
let bph;
let liftAngle;
let escapement;
let seconds;
if (sc.base) Object.assign(base, sc.base);
if (sc.kind === 'lever') {
  bph = sc.bph || 28800;
  liftAngle = 52;
  escapement = 'lever';
  seconds = sc.seconds;
  stream = new WatchStream({ bph, ...base, liftAngle, sampleRate: FS, seed });
} else if (sc.kind === 'coax') {
  bph = 21600;
  liftAngle = 36;
  escapement = 'coaxial';
  seconds = sc.seconds;
  stream = new BalanceStream({ bph, ...base, liftAngle, sampleRate: FS, seed, record: true });
} else if (sc.kind === 'synth') {
  // Heard on one channel, with the beat rate left for the app to find, as on the phone.
  const w = sc.make === 'basket' ? basketCase(seed, { seconds: sc.seconds, gain: 3 }) : synthesizeWatch({ bph: 28800, rate: 4, beatOffsetMs: sc.beatOffsetMs, gain: 3, seconds: sc.seconds, seed, jitterMs: sc.jitterMs });
  wav = { channels: [w.channels[0]], sampleRate: w.sampleRate };
  liftAngle = 52;
  escapement = 'lever';
  seconds = sc.seconds;
} else {
  wav = readWav(sc.path || path.join(repo, sc.file));
  liftAngle = sc.liftAngle;
  escapement = sc.escapement;
  seconds = wav.channels[0].length / wav.sampleRate;
}
if (process.env.SECONDS_CAP) seconds = Math.min(seconds, Number(process.env.SECONDS_CAP));
const sampleRate = wav ? wav.sampleRate : FS;

const options = { escapement, liftAngle, averagingSeconds: 20, sensitivity: 'medium', sounds: { share: Infinity } };
if (bph) options.bph = bph;
if (!followSteps) options.followSteps = false;
const pipeline = new Pipeline(sampleRate, 1, options);

const log = {
  scenario, seed, followSteps, bph: bph ?? null, liftAngle, escapement, seconds, sampleRate,
  /** what the simulated watch was set to, each time it changed */
  truth: [],
  status: [],
  beats: [],
  readings: [],
  stage: [],
  tracker: [],
  events: null,
};
if (sc.kind === 'synth') log.truth.push({ t: 0, beatOffsetMs: sc.beatOffsetMs, amplitude: null, jitterMs: sc.jitterMs ?? 2, irregular: true });
const arr = (a) => (a ? Array.from(a, (v) => (Number.isFinite(v) ? +v.toFixed(5) : null)) : null);
let beats = [];
const live = [];
let stageSeen = 0;
let lastTruth = '';
const t0 = performance.now();
const total = Math.floor(seconds * sampleRate);
for (let i = 0; i < total; i += CHUNK) {
  const t = i / sampleRate;
  let chunk;
  if (stream) {
    for (const c of sc.changes || []) if (t >= c.at && !c.done) { Object.assign(stream, c.set); c.done = true; }
    if (sc.swing) stream.amplitude = base.amplitude + sc.swing.deg * Math.sin((2 * Math.PI * t) / sc.swing.period);
    if (sc.ramp) stream[sc.ramp.key] = +(sc.ramp.a + (sc.ramp.b - sc.ramp.a) * Math.min(1, Math.max(0, (t - sc.ramp.from) / (sc.ramp.to - sc.ramp.from)))).toFixed(4);
    const now = JSON.stringify({ beatOffsetMs: stream.beatOffsetMs, amplitude: +stream.amplitude.toFixed(3), jitterMs: stream.jitterMs ?? 0 });
    if (now !== lastTruth) { lastTruth = now; log.truth.push({ t, ...JSON.parse(now) }); }
    chunk = stream.next(Math.min(CHUNK, total - i));
  } else {
    chunk = [wav.channels[0].subarray(i, Math.min(total, i + CHUNK))];
  }
  const events = pipeline.push(chunk);
  for (const e of events) {
    if (e.type === 'status') log.status.push({ t: e.t, state: e.state, reason: e.reason, cycles: e.cyclesAveraged, bph: e.bph });
    else if (e.type === 'beats') {
      if (e.replaceFrom !== null) beats = beats.filter((b) => b.t < e.replaceFrom);
      // The beats as they were first reported, in real time: what a filter running in the app would be fed.
      else for (const b of e.beats) live.push([b.n, +b.t.toFixed(7), b.type, b.ok ? 1 : 0, b.cycles, +t.toFixed(3)]);
      beats.push(...e.beats);
    } else if (e.type === 'readings') {
      const s = e.sounds;
      log.readings.push({
        t: +e.t.toFixed(3), rate: e.rate, rateSd: e.rateSd, jitterMs: e.jitterMs, timedGapMs: e.beatOffsetMs, timedGapDetail: e.beatErrorDetail ? { offsetMs: e.beatErrorDetail.offsetMs, sd: e.beatErrorDetail.offsetSdMs } : null,
        irregular: e.irregular, tick: e.tick,
        be: s ? s.beatErrorMs : null, beOffset: s ? s.beatOffsetMs : null, beSd: s ? s.beatErrorSd : null, beWhy: s ? s.beatErrorWhy : null,
        ampMinute: s ? s.amplitude : null, ampMinuteWhy: s ? s.amplitudeWhy : null,
        amp: s ? s.track.amplitude : null, ampSd: s ? s.track.amplitudeSd : null, ampWhy: s ? s.track.why : null, ampUntil: s ? s.track.until : null,
        window: s ? s.window : null,
      });
    }
  }
  const stage = pipeline.sounds;
  if (stage && stage.finished !== stageSeen) {
    stageSeen = stage.finished;
    const r = stage.reading;
    const made = stage.made;
    if (r && made) {
      const lin = r.lining;
      log.stage.push({
        t: +pipeline.toSeconds(pipeline.count).toFixed(3), window: made.window, why: r.why, counts: r.counts,
        timestampGapMs: r.timestampGapMs, unlockGapMs: r.unlockGapMs, lockGapMs: r.lockGapMs, liftMs: r.liftMs, places: r.places, amplitude: r.amplitude,
        // Every sound found in the plain average of each beat type: when it starts and when it is loudest, from the timestamp, and its level.
        sounds: r.beats ? r.beats.map((b) => b.sounds.map((e) => [+e.onsetMs.toFixed(4), +e.peakMs.toFixed(4), +e.levelDb.toFixed(2)])) : null,
        pair: r.pair ? { unlock: r.pair.unlock.map((e) => [+e.onsetMs.toFixed(4), +e.peakMs.toFixed(4), +e.levelDb.toFixed(2)]), lock: r.pair.lock.map((e) => [+e.onsetMs.toFixed(4), +e.peakMs.toFixed(4), +e.levelDb.toFixed(2)]) } : null,
        scatter: r.scatter, failing: r.failing, beHeld: r.beatErrorHeld ?? null, ampHeld: r.amplitudeHeld ?? null, unlockDb: r.unlockDb, impulseRatio: r.impulseRatio,
        lining: lin ? {
          state: lin.state, blocks: lin.blocks,
          moved: lin.moved ? lin.moved.map((ty) => ty.map((m) => m.moved)) : null,
          shifts: lin.shifts.map((b) => ({ mids: arr(b.mids), counts: b.counts, shifts: [arr(b.shifts[0]), arr(b.shifts[1])], scatter: b.scatter ? [arr(b.scatter[0]), arr(b.scatter[1])] : null })),
        } : null,
        blocks: r.blocks ? r.blocks.map((b) => ({ start: +b.start.toFixed(3), beats: b.beats, ms: b.ms, sd: b.sd })) : null,
        compute: made.computeSeconds,
      });
    }
  }
  // The beat tracker's state once a second.
  if (pipeline.tracker && (log.tracker.length === 0 || t - log.tracker[log.tracker.length - 1].t >= 1)) {
    const k = pipeline.tracker;
    const fe = pipeline.fe;
    const ms = (v) => (1e3 * v) / fe;
    log.tracker.push({ t, n: k.n, periodMs: ms(k.period), offsetMs: ms(k.offset), offsetSdMs: ms(Math.sqrt(Math.max(k.P[5], 0))), scatterMs: [ms(k.scatter(0)), ms(k.scatter(1))], resyncs: pipeline.resyncs });
  }
}
for (const e of pipeline.finish()) if (e.type === 'readings') log.readings.push({ t: +e.t.toFixed(3), final: true, be: e.sounds ? e.sounds.beatErrorMs : null, amp: e.sounds ? e.sounds.track.amplitude : null });
log.beats = beats.map((b) => [b.n, +b.t.toFixed(7), b.type, b.ok ? 1 : 0, b.cycles]);
log.liveBeats = live;
if (stream && stream.events) log.events = { unlock: stream.events.unlock.map((v) => +v.toFixed(7)), lock: stream.events.lock.map((v) => +v.toFixed(7)) };
log.elapsed = (performance.now() - t0) / 1e3;
log.stageSeconds = pipeline.sounds ? pipeline.sounds.load().seconds : null;
log.steps = pipeline.steps ? { from: pipeline.steps.from } : null;
writeFileSync(outPath, JSON.stringify(log));
console.log(`${scenario} seed ${seed} followSteps ${followSteps}: ${seconds.toFixed(0)} s of audio in ${log.elapsed.toFixed(0)} s; ${log.beats.length} beats, ${log.stage.length} readings of the sounds, ${log.readings.length} readings`);
