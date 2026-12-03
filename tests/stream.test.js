// The real-time pipeline, fed in small chunks as the microphone will feed it. The synthetic
// cases and their pass criteria are the prototype's, which the offline analysis was first held
// to; the pipeline runs the same stages, so they are checked here only.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeWatch } from '../js/audio/simulator.js';
import { Pipeline } from '../js/dsp/pipeline.js';
import { readiness, takeReading, describeReading } from '../js/ui/positions.js';
import { stream, join, againstTruth, tickParity } from './helpers/stream.js';

/**
 * @param {number|null} actual @param {number} expected @param {number} tolerance @param {string} what
 */
function near(actual, expected, tolerance, what) {
  assert.ok(actual !== null && Math.abs(actual - expected) <= tolerance, `${what}: got ${actual === null ? 'nothing' : actual.toFixed(3)}, expected ${expected} within ${tolerance}`);
}

/**
 * At the default 20 s averaging window, every reading once the window has filled spans about
 * 20 s and lies within three times its stated uncertainty of the true rate.
 * @param {ReturnType<typeof stream>} r
 * @param {number} rate the true rate
 */
function readingsWithinStatedUncertainty(r, rate) {
  const late = r.readings.filter((x) => x.rate !== null && x.t > 30);
  assert.ok(late.length > 10, 'readings after the window filled');
  for (const x of late) {
    const span = /** @type {[number, number]} */ (x.window)[1] - /** @type {[number, number]} */ (x.window)[0];
    assert.ok(span > 18 && span <= 20.5, `window ${span.toFixed(1)} s`);
    const sd = /** @type {number} */ (x.rateSd);
    assert.ok(Math.abs(/** @type {number} */ (x.rate) - rate) <= 3 * sd + 0.05, `${x.rate} ± ${sd} against ${rate}`);
  }
}

/** The clear 28,800 vph watch, streamed once for the tests that use it. */
let clearRun = /** @type {(ReturnType<typeof stream> & {watch: ReturnType<typeof synthesizeWatch>})|null} */ (null);
const clear = () => {
  if (!clearRun) {
    const w = synthesizeWatch({ bph: 28800, rate: 12, beatOffsetMs: 0.3, gain: 1.6, seconds: 50, seed: 1 });
    clearRun = { ...stream(w.channels, w.sampleRate), watch: w };
  }
  return clearRun;
};

/**
 * A Swiss lever's tick is the beat followed by the longer gap. The simulator's odd beats fall
 * late by its beat offset, so with a positive offset the longer gap follows its even beats, and
 * with a negative one its odd beats. The name is given with the first reading of the lock and
 * never changes, and the signed offset, counted from the tick, stays positive: before 26 November
 * 2026 a new lock named whichever beat it began on, and the sign could flip within a run.
 * @param {ReturnType<typeof stream>} r
 * @param {Float64Array} beatTimes
 * @param {0|1} parity which of the simulator's beats must be the tick
 * @param {string} what
 */
function tickNamedAtTheLock(r, beatTimes, parity, what) {
  const locked = r.readings.filter((x) => x.window !== null);
  assert.ok(locked.length > 10 && locked[0].tick !== null, `${what}: named with the first reading`);
  assert.ok(locked.every((x) => x.tick === locked[0].tick), `${what}: one name throughout`);
  assert.equal(tickParity(r, beatTimes), parity, `${what}: the tick is the simulator's ${parity ? 'odd' : 'even'} beats`);
  const signed = locked.filter((x) => x.beatOffsetMs !== null).map((x) => (x.tick === 0 ? 1 : -1) * /** @type {number} */ (x.beatOffsetMs));
  assert.ok(signed.length > 10 && signed.every((v) => v > 0), `${what}: the tock falls late of midway in every reading`);
}

test('clear ticks at 28,800 vph: +12 s/day, 0.30 ms beat error, locked within 10 s', () => {
  const r = clear();
  assert.equal(r.status[0].state, 'tracking');
  assert.equal(r.status[0].bph, 28800);
  assert.ok(r.status[0].t < 10, `locked at ${r.status[0].t.toFixed(1)} s`);
  assert.ok(r.status.every((s) => s.state === 'tracking'), 'lock never lost');
  assert.ok(r.last);
  near(r.last.rate, 12, 0.2, 'rate');
  near(r.last.beatErrorMs, 0.3, 0.05, 'beat error');
  assert.ok(r.beats.every((b) => b.cycles <= 2), 'timed beat by beat');
  readingsWithinStatedUncertainty(r, 12);
});

test('the tick is the beat followed by the longer gap, named with the first reading of the lock and kept', () => {
  const r = clear();
  tickNamedAtTheLock(r, r.watch.beatTimes, 0, 'a tock 0.3 ms late');
});

test('21,600 vph with a mains buzz almost in step with the watch: -8 s/day, 0.80 ms', () => {
  const w = synthesizeWatch({ bph: 21600, rate: -8, beatOffsetMs: -0.8, gain: 1.2, seconds: 50, seed: 2 });
  const r = stream(w.channels, w.sampleRate);
  assert.equal(r.status[0].bph, 21600);
  assert.ok(r.last);
  near(r.last.rate, -8, 0.2, 'rate');
  near(r.last.beatErrorMs, 0.8, 0.05, 'beat error');
  readingsWithinStatedUncertainty(r, -8);
  // Its odd beats fall 0.8 ms early, so the longer gap follows them: they are the ticks.
  tickNamedAtTheLock(r, w.beatTimes, 1, 'a tock 0.8 ms early');
});

test('faint ticks at 18,000 vph: +45 s/day, found by averaging beats over a longer history, with the readings window lengthened to match', () => {
  const w = synthesizeWatch({ bph: 18000, rate: 45, beatOffsetMs: 0, gain: 0.45, seconds: 100, seed: 3 });
  // The averaging window is left at its 20 s default: it must lengthen by itself. A lift angle
  // is given, so the stage that reads the sounds inside each beat is there.
  const r = stream(w.channels, w.sampleRate, { chunk: 1024, options: { historySeconds: 80, liftAngle: 52, sounds: { share: Infinity } } });
  assert.ok(r.status.length > 0 && r.status.every((s) => s.state === 'tracking'), 'locked and stayed locked');
  assert.equal(r.status[0].bph, 18000, 'not mistaken for 36,000 vph');
  const last = r.last;
  assert.ok(last && last.signal && last.rate !== null);
  near(last.rate, 45, 0.3, 'rate');
  assert.ok(Math.max(...r.beats.map((b) => b.cycles)) >= 4, 'weak-signal averaging was needed');
  if (last.beatErrorMs !== null) near(last.beatErrorMs, 0, 0.1, 'beat error');
  // Twelve independent timestamps of K cycles of 0.4 s each, or as many as the lock has had
  // time for: the window never reaches back before the lock began.
  const K = Math.max(...last.signal.cycles.map((c) => c || 1));
  assert.ok(K >= 4, `averaging ${K} cycles`);
  const [from, to] = /** @type {[number, number]} */ (last.window);
  const span = to - from;
  const lockStart = r.pipeline.toSeconds(r.pipeline.lockedFrom);
  const wanted = Math.min(12 * K * 0.4, to - lockStart);
  assert.ok(span >= wanted - 2 * K * 0.4, `window ${span.toFixed(1)} s for ${K}-cycle averages, wanted ${wanted.toFixed(1)} s`);
  assert.ok(from >= lockStart - 0.5, 'not before the lock began');
  assert.ok(span > 20, 'longer than the 20 s setting');
  // The readings say how long the lengthened window is, and where it starts, so the six-position
  // log waits for the lock to last that long before a reading can be saved: here it has not.
  near(last.windowSeconds, Math.max(20, (12 * K * 2 * 0.2) / (1 + 45 / 86400)), 0.01, 'full window');
  near(last.windowStart, lockStart, 0.01, 'window start');
  const lockSince = r.status[0].t;
  const ready = readiness(true, last, 20, lockSince);
  assert.ok(last.t - lockSince < /** @type {number} */ (last.windowSeconds) && !ready.ready, 'not full: the lock is younger than the window');
  near(ready.covered, last.t - lockSince, 0.01, 'covered');
  // Saved in the six-position log, the reading counts timestamps of several cycles, not beats.
  const saved = takeReading(last, { bph: 18000, escapement: 'lever', source: 'Simulator', now: new Date() });
  assert.ok(saved && saved.cycles && Math.max(...saved.cycles.map((k) => k || 1)) === K, `cycles ${saved?.cycles}`);
  assert.match(describeReading(saved).detail, /\d+ timestamps of (up to )?\d+ cycles/);
  // And it has no beat error or amplitude, for the pipeline's own reason.
  assert.deepEqual([saved.beatErrorMs, saved.beatErrorGap, saved.amplitude, saved.amplitudeGap, saved.liftAngle], [null, 'averaged', null, 'averaged', 52]);
  assert.match(describeReading(saved).detail, / · no beat error or amplitude: beats too faint$/);
  // No single beat's place is known, so the sounds inside the beats are not read: a dash for
  // the amplitude and for the beat error from the unlocks, and why, for as long as that lasts.
  const stage = /** @type {NonNullable<typeof r.pipeline.sounds>} */ (r.pipeline.sounds);
  assert.equal(stage.load().readings, 0);
  const averagedReadings = r.readings.filter((x) => x.signal && x.signal.cycles.some((c) => (c || 1) > 1));
  assert.ok(averagedReadings.length > 30 && averagedReadings.every((x) => x.sounds && x.sounds.amplitude === null && x.sounds.beatErrorMs === null && x.sounds.amplitudeWhy === 'averaged' && x.sounds.beatErrorWhy === 'averaged'), 'a dash, and why');
  assert.ok(Math.abs(last.rate - 45) <= 3 * /** @type {number} */ (last.rateSd) + 0.1, `rate ${last.rate} ± ${last.rateSd}`);
  // A watch in perfect beat has no longer gap to name its tick by: its beats stay without names.
  assert.ok(r.readings.every((x) => x.tick === null), 'no tick named');
});

test('noise and mains buzz alone never give a lock', () => {
  const w = synthesizeWatch({ bph: 21600, gain: 0, seconds: 120, seed: 4 });
  const r = stream(w.channels, w.sampleRate, { chunk: 1024 });
  assert.equal(r.status.length, 0);
  assert.equal(r.readings.length, 0);
  assert.equal(r.beats.length, 0);
});

test('a sample that is not a number, or is infinite, is taken as silence, and the watch is found and read all the same', () => {
  // A clear watch for 20 s with two samples spoiled before the lock. The band filters carry
  // their memory from one sample to the next: until 2 December 2026 a single such sample left
  // every envelope without a number for the rest of the session, and the watch was never found.
  const w = synthesizeWatch({ bph: 28800, rate: 12, beatOffsetMs: 0.3, gain: 1.6, seconds: 20, seed: 1 });
  const spoiled = Float32Array.from(w.channels[0]);
  spoiled[Math.round(2.5 * w.sampleRate)] = NaN;
  spoiled[Math.round(4 * w.sampleRate)] = Infinity;
  const r = stream([spoiled], w.sampleRate, { chunk: 1024 });
  assert.equal(r.pipeline.badSamples, 2);
  assert.ok(r.status.length > 0 && r.status[0].state === 'tracking' && r.status[0].t < 10, 'locked within 10 s');
  assert.ok(r.status.every((x) => x.state === 'tracking'), 'lock never lost');
  assert.ok(r.last && r.last.rate !== null && r.last.rateSd !== null);
  assert.ok(Math.abs(r.last.rate - 12) <= 3 * r.last.rateSd + 0.05 && r.last.rateSd < 1, `rate ${r.last.rate.toFixed(2)} ± ${r.last.rateSd.toFixed(2)}`);
  near(r.last.beatErrorMs, 0.3, 0.05, 'beat error');
});

test('a lock that the beats after it do not confirm leaves nothing behind for the next lock\'s beats to be judged by', () => {
  // The watch stops 0.6 s into the 2 s of audio that the first attempt holds back, so the lock
  // found in the 6 s before it is not confirmed. A few of its beats were heard and trusted;
  // until 2 December 2026 how closely they matched the averaged beat stayed in the pipeline,
  // four of each beat type here, and the next lock's first beats were held against them.
  const w = synthesizeWatch({ bph: 28800, rate: 5, beatOffsetMs: 0.3, gain: 3, seconds: 9, seed: 3, loudness: (k, t) => (t < 6.6 ? 1 : 0) });
  const pipeline = new Pipeline(w.sampleRate, 1);
  /** @type {{blocks: number, trusted: number}[]} */
  const judged = [];
  const confirm = pipeline.confirm.bind(pipeline);
  pipeline.confirm = () => {
    if (pipeline.lock && pipeline.lock.blocks >= 3) judged.push({ blocks: pipeline.lock.blocks, trusted: pipeline.lock.blocksOk });
    confirm();
  };
  let tracking = false;
  for (let i = 0; i < w.channels[0].length; i += 1024) {
    for (const e of pipeline.push([w.channels[0].subarray(i, i + 1024)])) if (e.type === 'status' && e.state === 'tracking') tracking = true;
  }
  assert.equal(judged.length, 1, 'one lock was put to the beats after it');
  assert.ok(judged[0].trusted >= 2 && judged[0].trusted < 0.5 * judged[0].blocks, `${judged[0].trusted} of its ${judged[0].blocks} timestamps trusted`);
  assert.ok(!tracking && pipeline.lock === null && pipeline.state === 'listening', 'not confirmed');
  assert.deepEqual(pipeline.shapes, [[], []]);
});

for (const [bph, rate] of /** @type {[number, number][]} */ ([[18000, -10], [19800, 20], [21600, -20], [25200, -30], [28800, 30], [36000, 10]])) {
  test(`beat rate ${bph} vph is recognised: ${rate} s/day, 0.50 ms beat error`, () => {
    const w = synthesizeWatch({ bph, rate, beatOffsetMs: 0.5, gain: 1.4, seconds: 40, seed: bph });
    // The tolerances suit a 40 s window; the default 20 s window is tested above.
    const r = stream(w.channels, w.sampleRate, { chunk: 512, options: { averagingSeconds: 40 } });
    assert.equal(r.status[0].bph, bph);
    assert.ok(r.last);
    near(r.last.rate, rate, 0.2, 'rate');
    near(r.last.beatErrorMs, 0.5, 0.05, 'beat error');
    tickNamedAtTheLock(r, w.beatTimes, 0, `${bph} vph`);
  });
}

test('when the ticking stops the readings are blanked, and the lock returns with the watch', () => {
  const watch = { bph: 28800, rate: 5, beatOffsetMs: 0.2, gain: 1.6 };
  const audio = join([
    synthesizeWatch({ ...watch, seconds: 20, seed: 5 }),
    synthesizeWatch({ ...watch, gain: 0, seconds: 20, seed: 6 }),
    synthesizeWatch({ ...watch, seconds: 25, seed: 7 }),
  ]);
  const r = stream(audio, 48000, { chunk: 256, options: { liftAngle: 52, sounds: { share: Infinity } } });
  const lost = r.status.find((s) => s.state === 'listening');
  assert.ok(lost, 'the lock was dropped');
  assert.ok(lost.t > 20 && lost.t < 30, `dropped at ${lost.t.toFixed(1)} s, within 10 s of the watch stopping`);
  const blank = r.readings.find((x) => x.t >= lost.t);
  assert.ok(blank && blank.rate === null && blank.beatErrorMs === null && blank.tick === null, 'readings blanked');
  // With a lift angle given, the stage that reads the sounds inside the beats goes blank with
  // them. The first lock ends before the 15 s it waits for; the second starts again from
  // nothing, and reads only its own beats.
  assert.equal(blank.sounds, null);
  assert.ok(r.readings.filter((x) => x.window !== null && x.t < lost.t).every((x) => x.sounds && x.sounds.amplitudeWhy === 'waiting' && x.sounds.detail === null), 'waiting, under the first lock');
  assert.ok(!r.status.some((s) => s.state === 'tracking' && s.t > lost.t && s.t < 40), 'no lock on the silence');
  assert.ok(!r.beats.some((b) => b.t > lost.t && b.t < 40), 'no beats reported once the lock was dropped');
  const back = r.status.find((s) => s.state === 'tracking' && s.t > 40);
  assert.ok(back, 'locked again');
  assert.ok(back.t < 52, `locked again at ${back.t.toFixed(1)} s`);
  const again = r.readings.filter((x) => x.sounds && x.sounds.window);
  assert.ok(again.every((x) => /** @type {[number, number]} */ (x.sounds?.window)[0] >= back.t), 'the second lock reads only beats heard since it appeared');
  assert.ok(r.last);
  near(r.last.rate, 5, 0.5, 'rate after the watch returned');
});

/**
 * An 18,000 vph watch whose rate swings as a sine, by 40 s/day either way every 70 s: at its
 * fastest the rate changes by 3.6 s/day each second, as an old watch recorded through Safari on
 * 22 November 2026 did at its fastest (25 s/day in about 7 s). Its beats fall behind a watch kept
 * at the mean rate by the integral of the difference.
 * @param {number} seed
 */
function swingingWatch(seed) {
  const swing = 40;
  const w = (2 * Math.PI) / 70;
  const behind = (/** @type {number} */ t) => ((swing / w) * (Math.cos(w * t) - 1)) / 86400;
  return synthesizeWatch({ bph: 18000, rate: 0, beatOffsetMs: 1.5, gain: 1.6, seconds: 90, seed, displacement: (k, t) => behind(t) });
}

/**
 * Two of the swinging watches, each synthesized once and streamed once with the tracker
 * following the rate and once as it was before. Seed 2 is one on which the tracker as it was
 * lost its lock; seed 6, one on which it kept it but its prediction fell behind.
 * @type {Map<number, {watch: ReturnType<typeof swingingWatch>, follow: ReturnType<typeof stream>, before: ReturnType<typeof stream>}>}
 */
const swingRuns = new Map();
const swinging = (/** @type {number} */ seed) => {
  let run = swingRuns.get(seed);
  if (!run) {
    const watch = swingingWatch(seed);
    run = {
      watch,
      follow: stream(watch.channels, watch.sampleRate),
      before: stream(watch.channels, watch.sampleRate, { options: { followRate: false, resumeLock: false, matchShape: false, clockFromBeats: false } }),
    };
    swingRuns.set(seed, run);
  }
  return run;
};

test('a watch whose rate swings by 40 s/day either way every 70 s keeps its lock, and its timestamps follow every beat', () => {
  for (const seed of [2, 6]) {
    const { watch, follow } = swinging(seed);
    assert.ok(follow.status.length > 0 && follow.status.every((s) => s.state === 'tracking'), `seed ${seed}: locked and never lost`);
    assert.ok(follow.pipeline.resyncs > 0, `seed ${seed}: the tracker was started again from the beats`);
    for (const type of /** @type {(0|1)[]} */ ([0, 1])) {
      const truth = againstTruth(follow.beats, watch.beatTimes, watch.truePeriod, type);
      assert.ok(truth.count > 200, `seed ${seed}, type ${type}: ${truth.count} beats timed`);
      assert.ok(truth.errorMs < 0.15, `seed ${seed}, type ${type}: ${truth.errorMs.toFixed(3)} ms rms from the true beat times`);
      assert.ok(truth.wrong <= 2, `seed ${seed}, type ${type}: ${truth.wrong} timestamps more than 0.5 ms off`);
    }
    assert.ok(follow.last && follow.last.rate !== null, `seed ${seed}: still reading at the end`);
  }
});

test('the tracker as it was lost the lock on one of those watches and swapped tick and tock, and timed the other\'s beats milliseconds out', () => {
  // Before 22 November 2026 the tracker kept its prediction, and a lock found after a lost one
  // numbered its beats afresh.
  const lost = swinging(2);
  assert.ok(lost.before.status.some((s) => s.state === 'listening'), 'seed 2: the lock was lost');
  const lagged = swinging(6);
  for (const [run, seed] of /** @type {[typeof lost, number][]} */ ([[lost, 2], [lagged, 6]])) {
    for (const type of /** @type {(0|1)[]} */ ([0, 1])) {
      const truth = againstTruth(run.before.beats, run.watch.beatTimes, run.watch.truePeriod, type);
      assert.ok(truth.wrong > 10, `seed ${seed}, type ${type}: ${truth.wrong} timestamps more than 0.5 ms off`);
    }
  }
});

test('a lock found again soon after the ticking pauses carries on the beat numbers, so ticks stay ticks and the trace carries on', () => {
  // The ticking pauses for 6.8 s. The lock is dropped and found again 11 s after the last beat
  // heard; the new lock's first beat is a tock, which a lock that numbered its beats afresh would
  // take for a tick.
  const w = synthesizeWatch({ bph: 18000, rate: 20, beatOffsetMs: 1.5, gain: 1.6, seconds: 60, seed: 1, loudness: (k, t) => (t >= 30.2 && t < 37 ? 0 : 1) });
  const carried = stream(w.channels, w.sampleRate);
  const afresh = stream(w.channels, w.sampleRate, { options: { resumeLock: false } });
  for (const r of [carried, afresh]) {
    const lost = r.status.find((s) => s.state === 'listening');
    assert.ok(lost && lost.t > 30 && lost.t < 37, 'the lock was dropped during the pause');
    assert.ok(r.status.some((s) => s.state === 'tracking' && s.t > lost.t), 'and found again');
  }
  const back = carried.status.find((s) => s.state === 'tracking' && s.t > 37);
  assert.ok(back && back.continues === true, 'the new lock says it carries on the old one');
  const before = carried.beats.filter((b) => b.t < 30.2);
  const after = carried.beats.filter((b) => b.t >= 37);
  assert.ok(Math.min(...after.map((b) => b.n)) > Math.max(...before.map((b) => b.n)), 'the beat numbers carry on');
  for (const type of /** @type {(0|1)[]} */ ([0, 1])) {
    // One line through the true beats of one parity fits all the timestamps of this type, before
    // and after the pause.
    const truth = againstTruth(carried.beats, w.beatTimes, w.truePeriod, type);
    assert.ok(truth.count > 100, `type ${type}: ${truth.count} beats timed`);
    // The beat at 41.1 s, 4 s after the pause, is timed only by the analyses of the new lock,
    // and has two sounds they can take: one 0.4 ms from the truth, the other 2.8 ms. Since
    // 29 November 2026 four weak beats of the 200 streamed, whose sound is not shaped like the
    // watch's, are left out; the analyses then start from a period 0.06 ppm different and take
    // the other sound. Every other timestamp keeps to the line.
    assert.ok(truth.rightMs < 0.15 && truth.wrong <= 1, `type ${type}: ${truth.rightMs.toFixed(3)} ms rms within 0.5 ms, ${truth.wrong} more than 0.5 ms off`);
    // Numbered afresh, the beats after the pause were the other type's.
    const swapped = againstTruth(afresh.beats, w.beatTimes, w.truePeriod, type);
    assert.ok(swapped.wrong > 20, `numbered afresh, type ${type}: ${swapped.wrong} more than 0.5 ms off`);
  }
  // The names go with the beat numbers. The lock that carries on keeps the tick it had, the
  // simulator's even beats, which the longer gap follows.
  tickNamedAtTheLock(carried, w.beatTimes, 0, 'carried on');
  // Numbered afresh, the new lock names its beats again by the same rule, and so calls the
  // other type the tick: the type changed, the beat it names did not.
  const names = (/** @type {typeof afresh} */ r, /** @type {boolean} */ late) => [...new Set(r.readings.filter((x) => x.window !== null && x.t > 40 === late).map((x) => x.tick))];
  assert.deepEqual(names(afresh, false), [0]);
  assert.deepEqual(names(afresh, true), [1]);
});

test('a beat rate given by the user is used without searching the others', () => {
  // A quiet, evenly spaced 18,000 vph watch: the case most easily mistaken for 36,000 vph.
  const w = synthesizeWatch({ bph: 18000, rate: 5, beatOffsetMs: 0, gain: 0.7, seconds: 40, seed: 77 });
  const auto = stream(w.channels, w.sampleRate, { chunk: 1024 });
  const told = stream(w.channels, w.sampleRate, { chunk: 1024, options: { bph: 18000 } });
  for (const r of [auto, told]) {
    assert.ok(r.status.length > 0 && r.status.every((s) => s.state === 'tracking'), 'locked and stayed locked');
    assert.equal(r.status[0].bph, 18000);
    assert.ok(r.last);
    near(r.last.rate, 5, 0.3, 'rate');
  }
  assert.ok(told.status[0].t <= auto.status[0].t, 'the lock is not found later');
});

test('a wrong beat rate from the user never gives a wrong rate or beat error', () => {
  // An unrelated rate finds nothing to lock on.
  for (const told of [28800, 19800]) {
    for (const rate of [-10, 10]) {
      const w = synthesizeWatch({ bph: 21600, rate, beatOffsetMs: 0.5, gain: 1.4, seconds: 40, seed: 21600 });
      const r = stream(w.channels, w.sampleRate, { chunk: 1024, options: { bph: told } });
      assert.equal(r.status.length, 0, `21,600 vph watch, told ${told}`);
      assert.equal(r.readings.length, 0);
    }
  }
  // 18,000 and 36,000 vph are exact multiples, so a mix-up can still lock. The rate in seconds
  // per day is then still right, and no beat error is shown. Told 18,000 vph, a 36,000 vph watch
  // has its every other beat taken, so the tick and the tock found are both its ticks, and its
  // tocks fall halfway between them. It is run for 60 s: in 40 s it gives no reading at all, and
  // in 60 s, before the halfway beat was looked for, every reading showed about 0.005 ms.
  for (const [actual, told, seconds] of /** @type {[number, number, number][]} */ ([[18000, 36000, 40], [36000, 18000, 60]])) {
    for (const rate of [-10, 10]) {
      const w = synthesizeWatch({ bph: actual, rate, beatOffsetMs: 0.5, gain: 1.4, seconds, seed: actual });
      const r = stream(w.channels, w.sampleRate, { chunk: 1024, options: { bph: told } });
      const read = r.readings.filter((x) => x.rate !== null);
      if (actual === 36000) {
        assert.ok(read.length >= 10, `${actual} vph watch, told ${told}: ${read.length} readings`);
        assert.ok(read.some((x) => x.beatErrorDetail && x.beatErrorDetail.halfway), 'the beat halfway between was found');
        // Both beats found are the watch's ticks, so there is no tick to name among them.
        assert.ok(read.every((x) => x.tick === null), 'no tick named');
      }
      for (const x of read) {
        near(x.rate, rate, 1, `${actual} vph watch, told ${told}: rate at ${x.t.toFixed(1)} s`);
        assert.equal(x.beatErrorMs, null, `${actual} vph watch, told ${told}: beat error at ${x.t.toFixed(1)} s`);
      }
    }
  }
});

test('the result does not depend on how the audio is cut into chunks', () => {
  const w = synthesizeWatch({ bph: 21600, rate: 3, beatOffsetMs: 0.4, gain: 1.4, seconds: 30, seed: 8 });
  const results = [128, 1000, 4096, 48000].map((chunk) => stream(w.channels, w.sampleRate, { chunk }));
  // The last 0 to 2047 samples wait for a full block, so compare everything reported.
  const first = results[0];
  for (const r of results.slice(1)) {
    assert.equal(r.beats.length, first.beats.length);
    assert.deepEqual(r.beats.map((b) => b.t), first.beats.map((b) => b.t));
    assert.deepEqual(r.last, first.last);
  }
});

test('the pipeline runs several times faster than real time', () => {
  // Timed on the run of the clear watch above.
  const r = clear();
  const speed = r.audioSeconds / r.elapsedSeconds;
  assert.ok(speed >= 3, `${speed.toFixed(1)} times real time`);
});
