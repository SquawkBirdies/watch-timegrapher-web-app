// The sounds inside each beat, read from simulated watches that go through the whole pipeline:
// audio built from the motion of a balance (tests/helpers/balance.js), whose unlocks, locks and
// amplitude are known, timed by the app's own analysis and then read by milestone 8's stage
// (js/dsp/sounds.js and js/dsp/amplitude.js). The stage on its own, without the pipeline, is
// tested in sounds.test.js, and the real recordings in recordings.test.js.
//
// Each watch is analysed once, and this file takes about five minutes: 64 watches of 20 to 60 s.
// The beat rate is given: the stage reads the beats the pipeline timed, however their rate was
// found, and a detected rate gives the same timestamps in about twice the time.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { synthesizeBalanceWatch, coaxialWatch, leverWatch } from './helpers/balance.js';
import { analyze } from '../js/dsp/offline.js';
import { tickByLift } from '../js/dsp/names.js';
import { escapementOf, MAX_COAXIAL_LIFT_SPREAD } from '../js/dsp/amplitude.js';

/**
 * @typedef {import('./helpers/balance.js').BalanceWatchOptions} BalanceWatchOptions
 * @typedef {import('./helpers/balance.js').BeatSound} BeatSound
 * @typedef {{name: string, group: string, liftAngle: number, make: () => BalanceWatchOptions, reading?: import('../js/dsp/amplitude.js').ReadOptions}} Watch
 */

/**
 * @typedef {Object} Simulated
 * @property {Watch} watch
 * @property {import('../js/dsp/amplitude.js').SoundsReading} sounds what the stage read
 * @property {boolean} irregular whether the pipeline found the watch irregular
 * @property {number} meanAmplitude the true amplitude, averaged over the beats
 * @property {number} unlockGapMs the true gap between the unlocks, in the pipeline's naming of the beats
 * @property {number} lockGapMs the true gap between the locks, which a lever's timestamps follow, in that naming
 * @property {[number, number]} liftMs the true times from unlock to lock, in that naming
 * @property {0|1|null} tick the beat series the analysis names the tick as a Swiss lever's,
 *   by the gap between its timed beats
 */

/** @type {Map<string, Simulated>} */
const runs = new Map();

/**
 * A simulated watch and what the stage read from it, made once.
 * @param {Watch} watch
 * @returns {Simulated}
 */
function simulated(watch) {
  let run = runs.get(watch.name);
  if (!run) {
    const options = watch.make();
    const made = synthesizeBalanceWatch(options);
    const analysis = analyze(made.channels, made.sampleRate, { bph: options.bph, liftAngle: watch.liftAngle, sounds: watch.reading });
    assert.ok(analysis.sounds);
    // The pipeline calls whichever beat comes first in its first cycle the tick. The truth
    // counts beats from the first one made, so its even beats may be either.
    const first = analysis.beats[0].t[analysis.beats[0].ok.indexOf(1)];
    let nearest = 0;
    made.truth.lock.forEach((t, k) => {
      if (Math.abs(t - first) < Math.abs(made.truth.lock[nearest] - first)) nearest = k;
    });
    const even = nearest % 2 === 0;
    const [a, b] = made.truth.liftMs;
    run = {
      watch,
      sounds: analysis.sounds,
      irregular: analysis.irregular,
      meanAmplitude: made.truth.meanAmplitude,
      unlockGapMs: even ? made.truth.unlockGapMs : -made.truth.unlockGapMs,
      lockGapMs: even ? made.truth.lockGapMs : -made.truth.lockGapMs,
      liftMs: even ? [a, b] : [b, a],
      tick: analysis.tick,
    };
    runs.set(watch.name, run);
  }
  return run;
}

/**
 * Hold a reading to the truth.
 * @param {Simulated} run
 * @param {{ms: number, degrees: number}} within how far the beat error and each time from unlock
 *   to lock may be from the truth, and how far the amplitude
 */
function assertReadsTruth(run, within) {
  const s = run.sounds;
  assert.equal(s.why, null);
  assert.ok(s.unlockGapMs !== null && s.beatErrorMs !== null && s.liftMs && s.amplitude !== null);
  assert.ok(Math.abs(s.unlockGapMs - run.unlockGapMs) <= within.ms, `the tock's unlock ${s.unlockGapMs.toFixed(3)} ms from midway, truly ${run.unlockGapMs.toFixed(3)}`);
  assert.equal(s.beatErrorMs, Math.abs(s.unlockGapMs));
  for (const j of [0, 1]) assert.ok(Math.abs(s.liftMs[j] - run.liftMs[j]) <= within.ms, `unlock to lock ${s.liftMs[j].toFixed(3)} ms, truly ${run.liftMs[j].toFixed(3)}`);
  assert.ok(Math.abs(s.amplitude - run.meanAmplitude) <= within.degrees, `amplitude ${s.amplitude.toFixed(2)}, truly ${run.meanAmplitude.toFixed(2)}`);
}

/**
 * The simulated lever's three sounds with the impulse and the unlock at other levels, and
 * optionally a fourth sound after the drop, as a rebound might make.
 * @param {{impulseDb?: number, unlockDb?: number, afterDrop?: {delayMs: number, db: number}}} [levels]
 * @returns {[BeatSound[], BeatSound[]]}
 */
function leverSounds({ impulseDb = 18, unlockDb = 12, afterDrop } = {}) {
  /** @type {BeatSound[]} */
  const beat = [
    { after: 'unlock', db: unlockDb, riseMs: 0.12, decayMs: 0.5, band: [7000, 22000] },
    { after: 'unlock', delayMs: 2.4, delayJitterMs: 0.08, db: impulseDb, riseMs: 0.1, decayMs: 0.5, band: [5000, 22000] },
    { after: 'lock', db: 25, riseMs: 0.08, decayMs: 0.7, band: [5000, 22000] },
  ];
  if (afterDrop) beat.push({ after: 'lock', delayMs: afterDrop.delayMs, delayJitterMs: 0.1, db: afterDrop.db, riseMs: 0.12, decayMs: 0.5, band: [5000, 22000] });
  return [beat, beat];
}

// The 46 watches the prototype was judged on (`checks.py sims` in tools/prototype/coaxial/), with
// the same settings and seeds: co-axials on the Omega 3861's pattern, their unlock 5 dB over the
// background unless said, 60 s long unless said, read at 36 degrees of lift; and four levers of
// 40 s, read at 50.
/** @type {Watch[]} */
const FORTY_SIX = [];
/** @param {string} group @param {number} seed @param {Parameters<typeof coaxialWatch>[0]} overrides */
const coaxial = (group, seed, overrides) => FORTY_SIX.push({ name: `${group}, seed ${seed}`, group, liftAngle: 36, make: () => coaxialWatch({ ...overrides, seed }) });
for (let seed = 1; seed <= 8; seed++) coaxial('co-axial in beat', seed, {});
for (const [restOffsetDeg, label] of /** @type {[number, string][]} */ ([[1.35, '0.5 ms'], [2.7, '1.0 ms'], [-2.7, '1.0 ms the other way'], [5.4, '2.0 ms']])) {
  for (const seed of [11, 12]) coaxial(`co-axial beat error ${label}`, seed, { restOffsetDeg });
}
for (const amplitude of [200, 240, 310]) for (const seed of [21, 22]) coaxial(`co-axial amplitude ${amplitude}`, seed, { amplitude });
for (const seed of [31, 32]) coaxial('co-axial amplitude wandering', seed, { amplitude: (t) => 285 + 10 * Math.sin((2 * Math.PI * t) / 23) });
for (const unlockDb of [4, 3, 2, 0]) for (const seed of [41, 42, 43]) coaxial(`co-axial unlock ${unlockDb} dB`, seed, { unlockDb });
for (const seconds of [30, 20]) for (const seed of [51, 52, 53]) coaxial(`co-axial ${seconds} s`, seed, { seconds });
for (const [restOffsetDeg, label] of /** @type {[number, string][]} */ ([[0, '0'], [1.7, '0.5']])) {
  for (const seed of [61, 62]) {
    const group = `lever beat error ${label} ms`;
    FORTY_SIX.push({ name: `${group}, seed ${seed}`, group, liftAngle: 50, make: () => leverWatch({ restOffsetDeg, seed }) });
  }
}

/** @param {string} name */
const ofTheFortySix = (name) => {
  const watch = FORTY_SIX.find((w) => w.name === name);
  assert.ok(watch, name);
  return simulated(watch);
};

/** All 46, read. */
const fortySix = () => FORTY_SIX.map(simulated);

/**
 * A lever outside the 46.
 * @param {string} name
 * @param {() => BalanceWatchOptions} make
 */
const lever = (name, make) => simulated({ name, group: name, liftAngle: 50, make });

// What a single watch's reading is held to. A lever's unlock stands 22 dB over the noise of the
// average, and these read within 0.02 ms and 0.3 degrees. A co-axial's stands 11 dB over it, as
// the Omega's does, and the prototype's shown readings of such watches were within 0.08 ms and
// 2 degrees.
const LEVER = { ms: 0.03, degrees: 0.5 };
const COAXIAL = { ms: 0.08, degrees: 2 };

test('a simulated Swiss lever 0.5 ms out of beat reads its beat error from the unlocks, with its sign, and its amplitude, and both may be shown', () => {
  const run = ofTheFortySix('lever beat error 0.5 ms, seed 61');
  assert.ok(Math.abs(Math.abs(run.unlockGapMs) - 0.5) < 0.01 && run.meanAmplitude === 270);
  assertReadsTruth(run, LEVER);
  const s = run.sounds;
  assert.ok(s.beats && s.beats.every((b) => b.sounds.length === 3), 'unlock, impulse and drop in each beat');
  // 40 s at 28,800 vph is 160 beats of each type; the first and last have no whole stretch.
  assert.ok(s.counts.every((c) => c >= 155 && c <= 160), `beats averaged ${s.counts}`);
  // A lever's two beats sound alike, so its timestamps are as far apart as its unlocks.
  assert.ok(s.timestampGapMs !== null && s.unlockGapMs !== null && Math.abs(s.timestampGapMs - s.unlockGapMs) < 0.02);
  assert.ok(s.unlockDb !== null && s.unlockDb > 18, `unlock ${s.unlockDb} dB over the noise of the average`);
  // Drawn again 200 times, its beats give the same reading within a hundredth of a millisecond.
  assert.ok(s.scatter && s.scatter.unlockGapMs > 0.003 && s.scatter.unlockGapMs < 0.02 && s.scatter.amplitude < 0.5, `scatter ${s.scatter?.unlockGapMs} ms and ${s.scatter?.amplitude} degrees`);
  assert.deepEqual([s.showBeatError, s.showAmplitude, s.failing], [true, true, 0]);
  assert.ok(s.lining && s.lining.state === 'steady', 'nothing moves, so the plain average stands');
});

test('a simulated Swiss lever in beat at 220 degrees reads no beat error and that amplitude', () => {
  const run = lever('lever in beat at 220', () => leverWatch({ amplitude: 220, seed: 62 }));
  assert.ok(Math.abs(run.unlockGapMs) < 1e-9);
  assertReadsTruth(run, LEVER);
  assert.ok(run.sounds.showBeatError && run.sounds.showAmplitude);
});

test('a simulated co-axial 0.5 ms out of beat reads 0.5 ms from its unlocks, where its timestamps are 3.6 ms apart', () => {
  const run = ofTheFortySix('co-axial beat error 0.5 ms, seed 11');
  assert.ok(Math.abs(Math.abs(run.unlockGapMs) - 0.5) < 0.01);
  assertReadsTruth(run, COAXIAL);
  const s = run.sounds;
  // The timestamps follow each beat's loudest sound, the impulse in one beat and the lock in
  // the other: Swiss-lever mode's beat error, which does not describe the watch.
  assert.ok(s.timestampGapMs !== null && Math.abs(s.timestampGapMs) > 3, `timestamps ${s.timestampGapMs} ms apart`);
  // The two beats cross different arcs, 37.45 and 34.55 degrees, so their times differ by 8%.
  assert.ok(s.liftMs && Math.abs(Math.max(...s.liftMs) / Math.min(...s.liftMs) - 1.083) < 0.02, `unlock to lock ${s.liftMs}`);
  assert.ok(s.amplitudes && Math.abs(s.amplitudes[0] - s.amplitudes[1]) > 15, 'one beat alone would read the amplitude 20 degrees off the other');
  // Its unlock is faint, so its scatter is three times a lever's.
  assert.ok(s.scatter && s.scatter.unlockGapMs > 0.015 && s.scatter.unlockGapMs < 0.06, `scatter ${s.scatter?.unlockGapMs} ms`);
  assert.ok(s.showBeatError && s.showAmplitude);
});

test('the same co-axial 1.0 ms out of beat the other way reads the opposite sign', () => {
  const one = ofTheFortySix('co-axial beat error 0.5 ms, seed 11');
  const other = ofTheFortySix('co-axial beat error 1.0 ms the other way, seed 11');
  assert.ok(Math.abs(Math.abs(other.unlockGapMs) - 1.0) < 0.01 && Math.sign(other.unlockGapMs) === -Math.sign(one.unlockGapMs));
  assertReadsTruth(other, COAXIAL);
  assert.ok(one.sounds.unlockGapMs !== null && other.sounds.unlockGapMs !== null);
  assert.equal(Math.sign(other.sounds.unlockGapMs), -Math.sign(one.sounds.unlockGapMs));
});

test('a simulated lever whose impulse is 9 dB louder than its drop is still read from its unlock to its drop', () => {
  // Issue 24 of the investigation: paired on its loudest later sounds alone, this watch gave no
  // reading, its impulses coming 2.4 ms after the unlock.
  const run = lever('lever impulse 9 dB over the drop', () => leverWatch({ sounds: leverSounds({ impulseDb: 34 }), seconds: 60, restOffsetDeg: 1.7, seed: 1 }));
  assertReadsTruth(run, LEVER);
  const s = run.sounds;
  assert.ok(s.pair && s.beats && s.showBeatError && s.showAmplitude);
  for (const j of [0, 1]) {
    const loudest = s.beats[j].sounds.reduce((a, b) => (b.level > a.level ? b : a));
    assert.ok(loudest !== s.pair.lock[j] && loudest.onsetMs < s.pair.lock[j].onsetMs, 'the loudest sound is the impulse, before the lock');
  }
});

test('a simulated lever whose unlock is too faint to find gives no reading, rather than one timed from its impulse', () => {
  // Issue 25: at 220 degrees the time from the impulse to the drop is itself believable, and
  // read as the lift it gave an amplitude 79 degrees high.
  const lost = lever('lever unlock lost at 220', () => leverWatch({ sounds: leverSounds({ unlockDb: -10 }), amplitude: 220, restOffsetDeg: 1.7, seed: 1 }));
  assert.equal(lost.sounds.why, 'no-middle-sound');
  assert.ok(lost.sounds.beats && lost.sounds.beats.every((b) => b.sounds.length === 2), 'impulse and drop are all that is heard');
  assert.ok(lost.sounds.amplitude === null && lost.sounds.beatErrorMs === null && !lost.sounds.showAmplitude && !lost.sounds.showBeatError);
  // Issue 24: with a sound 4 ms after the drop, quieter than the impulse, the drop comes too
  // soon after the first sound and the later sound is not taken for the lock.
  const rebound = lever('lever unlock lost, sound after the drop', () => leverWatch({ sounds: leverSounds({ unlockDb: -10, afterDrop: { delayMs: 4, db: 15 } }), restOffsetDeg: 1.7, seed: 1 }));
  assert.equal(rebound.sounds.why, 'lift-range');
  assert.ok(rebound.sounds.refusedLiftMs && rebound.sounds.refusedLiftMs.every((t) => Math.abs(t - 5) < 0.1), `refused ${rebound.sounds.refusedLiftMs}`);
});

test('a simulated lever whose impulse cannot be heard gives no reading either: the cost of refusing a beat with nothing between', () => {
  const run = lever('lever impulse missing', () => leverWatch({ sounds: leverSounds({ impulseDb: -10 }), restOffsetDeg: 1.7, seed: 1 }));
  assert.equal(run.sounds.why, 'no-middle-sound');
});

// Issue 41 of the investigation: levers whose two beats have unequal lift, as Lawrence's ETA had
// on 30 November 2026, and one that has lost one beat's unlock. Each is also read as the stage
// paired before 1 December (`unequalLift: false`), to show why the pairing changed.

/**
 * A lever whose tick lifts `ratio` times as far as its tock, 50 degrees on average, split
 * evenly between unlocking and locking.
 * @param {number} ratio
 * @returns {{unlockDeg: [number, number], lockDeg: [number, number]}}
 */
function unequalLift(ratio) {
  const [tick, tock] = [(100 * ratio) / (1 + ratio), 100 / (1 + ratio)];
  return { unlockDeg: [tick / 2, tock / 2], lockDeg: [tick / 2, tock / 2] };
}

/**
 * A lever outside the 46, read as the stage paired before 1 December 2026.
 * @param {string} name
 * @param {() => BalanceWatchOptions} make
 */
const leverAsBefore = (name, make) => simulated({ name: `${name}, as before`, group: name, liftAngle: 50, make, reading: { unequalLift: false } });

test('a simulated lever whose tick takes 25% longer from unlock to drop than its tock, with a sound 3 ms after each drop, is read from its drops; as before, the tock was timed to the sound after its drop and shown 42 degrees low', () => {
  const make = () => leverWatch({ amplitude: 260, seed: 1, ...unequalLift(1.25), sounds: leverSounds({ afterDrop: { delayMs: 3, db: 18 } }) });
  const run = lever('lever 25% unequal', make);
  assertReadsTruth(run, LEVER);
  assert.ok(run.sounds.showBeatError && run.sounds.showAmplitude);
  // The drops lie 1.25 apart, beyond 1.18. The tick's drop and the tock's sound after its drop
  // lie within it and were taken; the beat error, from the unlocks, was right all the same.
  const before = leverAsBefore('lever 25% unequal', make);
  const s = before.sounds;
  assert.ok(s.liftMs && s.amplitude !== null && s.unlockGapMs !== null);
  assert.ok(Math.abs(s.liftMs[0] - run.liftMs[0]) < 0.05 && Math.abs(s.liftMs[1] - run.liftMs[1] - 3) < 0.1, `unlock to lock ${s.liftMs}, truly ${run.liftMs}`);
  assert.ok(Math.abs(s.amplitude - run.meanAmplitude + 42) < 2, `amplitude ${s.amplitude.toFixed(1)}, truly ${run.meanAmplitude.toFixed(1)}`);
  assert.ok(Math.abs(s.unlockGapMs - run.unlockGapMs) < 0.03);
  // The placement check pairs the beats placed on their trend by the same rules, so it took the
  // same sounds and could not see the fault. Until 3 December 2026 it paired them by the new
  // rules, read 260 degrees there and held the amplitude back, which the code before 1 December
  // never did.
  assert.ok(s.placement && s.placement.amplitude !== null && Math.abs(s.placement.amplitude - s.amplitude) < 0.5, `the second reading ${s.placement?.amplitude}`);
  assert.deepEqual([s.showBeatError, s.showAmplitude], [true, true]);
});

test('a simulated lever 35% unequal, beyond what its drops may differ by, gives no reading rather than one timed to the sound after a drop', () => {
  const make = () => leverWatch({ amplitude: 260, seed: 1, ...unequalLift(1.35), sounds: leverSounds({ afterDrop: { delayMs: 3, db: 18 } }) });
  const run = lever('lever 35% unequal', make);
  assert.equal(run.sounds.why, 'unsure-pair');
  assert.ok(run.sounds.amplitude === null && run.sounds.beatErrorMs === null);
  const s = leverAsBefore('lever 35% unequal', make).sounds;
  assert.ok(s.amplitude !== null && Math.abs(s.amplitude - run.meanAmplitude + 42) < 2, `as before, amplitude ${s.amplitude}`);
});

test('a simulated lever at 18,000 vph and 200 degrees whose tock\'s unlock is lost gives no reading; as before, the tock was timed from its impulse and shown 16 degrees high and 2.4 ms out of beat', () => {
  // A fourth sound 4.5 ms after the unlock lies between the impulse and the drop, so the check
  // for nothing between does not see the loss. Timed from the impulse, the tock lies 1.18 from
  // the tick, just within the ratio.
  const middle = /** @type {BeatSound} */ ({ after: 'unlock', delayMs: 4.5, delayJitterMs: 0.1, db: 15, riseMs: 0.12, decayMs: 0.5, band: [5000, 22000] });
  const [tick] = leverSounds();
  const make = () => leverWatch({ bph: 18000, amplitude: 200, seed: 1, sounds: [[...tick, middle], [{ ...tick[0], db: -20 }, tick[1], tick[2], middle]] });
  const run = lever('lever at 18,000 vph, tock unlock lost', make);
  assert.equal(run.sounds.why, 'lost-unlock');
  assert.ok(run.sounds.amplitude === null && run.sounds.beatErrorMs === null);
  const s = leverAsBefore('lever at 18,000 vph, tock unlock lost', make).sounds;
  assert.ok(s.amplitude !== null && s.beatErrorMs !== null);
  assert.ok(Math.abs(s.amplitude - run.meanAmplitude - 16) < 2, `as before, amplitude ${s.amplitude.toFixed(1)}, truly ${run.meanAmplitude.toFixed(1)}`);
  assert.ok(Math.abs(s.beatErrorMs - 2.4) < 0.1, `as before, beat error ${s.beatErrorMs.toFixed(3)}`);
  // The placement check, pairing by the same rules, agrees; until 3 December 2026 its rules
  // refused the pair and held both readings back.
  assert.deepEqual([s.showBeatError, s.showAmplitude], [true, true]);
});

test('the cost: a simulated lever 25% unequal at 200 degrees, whose tock\'s unlock lies where its tick\'s impulse does, gives no reading, where before it gave a wrong one or none', () => {
  // The two beats' times from unlock to drop, 11.1 and 8.9 ms, differ by about the 2.4 ms from
  // unlock to impulse, so the tock's unlock lies within 0.3 ms of the tick's impulse, timed back
  // from their drops: just where a lost unlock would leave the tock's first sound.
  const make = () => leverWatch({ amplitude: 200, seed: 1, ...unequalLift(1.25) });
  const run = lever('lever 25% unequal at 200', make);
  assert.equal(run.sounds.why, 'lost-unlock');
  assert.ok(run.sounds.beats && run.sounds.beats.every((b) => b.sounds.length === 3), 'unlock, impulse and drop are heard in both beats');
  // Its drops lie 1.25 apart, beyond 1.18, so as before no pair was believable here. With a sound
  // 3 ms after each drop, as the ETA had, the tick's drop and the sound after the tock's were
  // paired instead, 26 degrees low (issue 41's measurements, in real time).
  assert.equal(leverAsBefore('lever 25% unequal at 200', make).sounds.why, 'lift-range');
});

// The four checks Lawrence set on 25 November for the 46 simulated watches. A fixed limit of
// 0.1 ms on every shown reading would fail: the gates limit a reading's scatter, not its error,
// and a co-axial in beat (seed 3) is shown 0.14 ms off at a stated +-0.07 ms.

/**
 * The beat errors the gates let through, each with its error and its stated scatter.
 * @returns {{name: string, error: number, scatter: number}[]}
 */
function shownBeatErrors() {
  return fortySix().filter((run) => run.sounds.showBeatError).map((run) => {
    const s = run.sounds;
    assert.ok(s.unlockGapMs !== null && s.scatter);
    return { name: run.watch.name, error: s.unlockGapMs - run.unlockGapMs, scatter: s.scatter.unlockGapMs };
  });
}

test('every beat error shown for the 46 simulated watches lies within three times its own stated scatter of the truth, and within 0.15 ms', () => {
  const shown = shownBeatErrors();
  for (const r of shown) {
    // The worst of them: 2.2 times (a co-axial 2.0 ms out, seed 12). Before the placement
    // check added to the stated scatter it was 2.4 times, for that one and a co-axial in beat
    // (seed 5), which is now 1.1 times its stated scatter off.
    assert.ok(Math.abs(r.error) <= 3 * r.scatter, `${r.name}: ${r.error.toFixed(3)} ms off at a stated +-${r.scatter.toFixed(3)}`);
    // An outer bound against a gross fault. The worst: 0.137 ms (a co-axial in beat, seed 3).
    assert.ok(Math.abs(r.error) <= 0.15, `${r.name}: ${r.error.toFixed(3)} ms off`);
  }
  // Every sign is right: no reading out of beat lies on the wrong side of zero.
  for (const run of fortySix()) {
    const s = run.sounds;
    if (s.showBeatError && s.unlockGapMs !== null && Math.abs(run.unlockGapMs) > 0.2) assert.equal(Math.sign(s.unlockGapMs), Math.sign(run.unlockGapMs), run.watch.name);
  }
});

test('over the 46 the beat errors shown are off by about as much as their stated scatter says', () => {
  const shown = shownBeatErrors();
  const rms = Math.sqrt(shown.reduce((sum, r) => sum + (r.error / r.scatter) ** 2, 0) / shown.length);
  // 1 would be a scatter stated exactly; this stage gives 0.89, and 1.06 from the resamples
  // alone, before the placement check's difference is added. Thirty-one readings give the
  // figure to about 13%, so a scatter stated a third too narrow or too wide would fall outside.
  assert.ok(rms >= 0.7 && rms <= 1.5, `errors ${rms.toFixed(2)} times the stated scatter, rms`);
});

test('31 of the 46 beat errors are shown, as the prototype shows on the same envelopes: none with the unlock 2 dB over the background or fainter, none from 20 s', () => {
  const all = fortySix();
  const shown = all.filter((run) => run.sounds.showBeatError);
  assert.ok(shown.length >= 29 && shown.length <= 33, `${shown.length} shown`);
  // The 24 co-axials of 60 s with the unlock at its 5 dB, and the 4 levers.
  const clear = all.filter((run) => !/unlock \d dB|\d0 s/.test(run.watch.group));
  assert.equal(clear.length, 28);
  for (const run of clear) assert.ok(run.sounds.showBeatError && run.sounds.showAmplitude, `${run.watch.name}: held back for ${run.sounds.beatErrorHeld ?? run.sounds.why}`);
  // Too faint, or too short: nothing may be shown, whatever was read.
  const hard = all.filter((run) => /unlock [20] dB|20 s/.test(run.watch.group));
  assert.equal(hard.length, 9);
  for (const run of hard) {
    const s = run.sounds;
    assert.ok(!s.showBeatError && !s.showAmplitude, `${run.watch.name} shown`);
    assert.ok(s.why !== null || s.beatErrorHeld === 'failing', `${run.watch.name}: ${s.why ?? s.beatErrorHeld}`);
  }
  // One of them took another sound for an unlock and read 3 ms: 95% of its draws disagree.
  const wrong = ofTheFortySix('co-axial unlock 0 dB, seed 42').sounds;
  assert.ok(wrong.unlockGapMs !== null && Math.abs(wrong.unlockGapMs) > 2.5 && wrong.failing !== null && wrong.failing > 0.9 && !wrong.showBeatError);
});

test('the placement check is made for every one of the 46 that has a scatter, and holds none of their beat errors or amplitudes back: on watches like the Omega and on levers the two readings agree', () => {
  for (const run of fortySix()) {
    const s = run.sounds;
    if (!s.scatter) continue;
    assert.ok(s.placement, `${run.watch.name}: not checked`);
    assert.ok(s.beatErrorHeld !== 'placement' && s.beatErrorHeld !== 'unplaced', `${run.watch.name}: held back for ${s.beatErrorHeld}`);
    assert.ok(s.amplitudeHeld !== 'placement' && s.amplitudeHeld !== 'unplaced', `${run.watch.name}: amplitude held back for ${s.amplitudeHeld}`);
    assert.ok(s.scatter.unlockGapMs >= s.placement.resampledScatterMs && s.scatter.amplitude >= s.placement.resampledAmplitudeScatter);
    // The amplitudes shown: a co-axial's two readings differ by up to 1.3 degrees, the one on
    // the trend mostly the higher; a lever's by 0.1 degrees.
    if (s.showAmplitude) assert.ok(s.placement.amplitudeDifference !== null && Math.abs(s.placement.amplitudeDifference) < (run.watch.liftAngle === 50 ? 0.5 : 1.6), `${run.watch.name}: amplitudes ${s.placement.amplitudeDifference} degrees apart`);
    if (!s.showBeatError) continue;
    // The largest difference among those shown: 0.062 ms (a co-axial in beat, seed 3, which is
    // 0.137 ms off at +-0.067 from its resamples and +-0.091 with the difference).
    assert.ok(s.placement.differenceMs !== null && Math.abs(s.placement.differenceMs) < 0.07, `${run.watch.name}: the two readings differ by ${s.placement.differenceMs} ms`);
    // A lever's timestamps follow its drop to 0.04 ms, and its two readings agree to 0.003 ms.
    if (run.watch.liftAngle === 50) assert.ok(Math.abs(s.placement.differenceMs) < 0.005, `${run.watch.name}: ${s.placement.differenceMs} ms`);
  }
});

// Issue 33 of the investigation: the watches the placement check is for. A co-axial whose unlock
// is as loud as its lock, 20 dB over the background where the Omega's is 5, with every sound
// then made 5 dB quieter, so that its timestamps scatter by 0.1 ms. The unlock helps the
// pipeline time such a beat, so stacking the beats on their timestamps lines the unlock's noise
// up, and the beat error moves one way by more than its resamples can see.
/** @type {Watch[]} */
const LOUD_UNLOCKS = [];
for (const [restOffsetDeg, label] of /** @type {[number, string][]} */ ([[0, 'in beat'], [1.35, '0.5 ms out of beat']])) {
  for (const seed of [1, 2, 3]) {
    const name = `faint co-axial with a loud unlock, ${label}, seed ${seed}`;
    LOUD_UNLOCKS.push({
      name,
      group: 'faint co-axial with a loud unlock',
      liftAngle: 36,
      make: () => {
        const watch = coaxialWatch({ unlockDb: 20, restOffsetDeg, seed });
        return { ...watch, sounds: /** @type {[BeatSound[], BeatSound[]]} */ (watch.sounds.map((beat) => beat.map((sound) => ({ ...sound, db: sound.db - 5 })))) };
      },
    });
  }
}

test('six faint co-axials whose unlock is as loud as their lock read their beat error up to 0.08 ms off, three times what their resamples say; with the placement check\'s difference the stated scatter covers it, and all six are still shown', () => {
  const runs = LOUD_UNLOCKS.map(simulated);
  /** @type {{name: string, error: number, resampled: number, stated: number}[]} */
  const read = [];
  for (const run of runs) {
    const s = run.sounds;
    assert.ok(s.unlockGapMs !== null && s.amplitude !== null && s.scatter && s.placement && s.placement.differenceMs !== null, `${run.watch.name}: ${s.why}`);
    assert.ok(s.showBeatError && s.showAmplitude, `${run.watch.name}: held back for ${s.beatErrorHeld ?? s.amplitudeHeld}`);
    const error = s.unlockGapMs - run.unlockGapMs;
    read.push({ name: run.watch.name, error, resampled: s.placement.resampledScatterMs, stated: s.scatter.unlockGapMs });
    // Off by 0.017 to 0.075 ms, and the second reading lies on the truth's side of the first,
    // 0.011 to 0.043 ms from it.
    assert.ok(Math.abs(error) > 0.01 && Math.abs(error) < 0.09, `${run.watch.name}: ${error.toFixed(3)} ms off`);
    assert.equal(Math.sign(s.placement.differenceMs), Math.sign(error), `${run.watch.name}: the two readings differ by ${s.placement.differenceMs.toFixed(3)} ms, the error is ${error.toFixed(3)}`);
    // The worst is 1.8 times its stated scatter off; from its resamples alone it was 5.3 times.
    assert.ok(Math.abs(error) <= 2.5 * s.scatter.unlockGapMs, `${run.watch.name}: ${error.toFixed(3)} ms off at a stated +-${s.scatter.unlockGapMs.toFixed(3)}`);
    // The amplitude is not checked this way and does not need it here: the worst is 0.7 degrees off.
    assert.ok(Math.abs(s.amplitude - run.meanAmplitude) <= 2, `${run.watch.name}: ${s.amplitude.toFixed(1)}, truly ${run.meanAmplitude.toFixed(1)}`);
  }
  /** @param {'resampled'|'stated'} scatter */
  const rms = (scatter) => Math.sqrt(read.reduce((sum, r) => sum + (r.error / r[scatter]) ** 2, 0) / read.length);
  // 3.3 times the resamples' scatter, rms, and 1.3 times the stated one. On the prototype's 16
  // such watches the same two figures were 4.0 and 1.4.
  assert.ok(rms('resampled') > 2.5, `errors ${rms('resampled').toFixed(2)} times the resamples' scatter, rms`);
  assert.ok(rms('stated') >= 0.7 && rms('stated') <= 1.7, `errors ${rms('stated').toFixed(2)} times the stated scatter, rms`);
});

test('the tick, by the truth: every co-axial of the 46 whose amplitude is shown is named, by its longer time from unlock to lock, and none wrongly; a lever out of beat is named by the longer gap after its tick, and a lever in beat is not named', () => {
  let shown = 0;
  let named = 0;
  for (const run of fortySix()) {
    const s = run.sounds;
    if (run.watch.liftAngle !== 36 || !(s.showAmplitude && s.liftMs && s.scatter)) continue;
    shown++;
    // These co-axials were analysed as the app's default escapement, so the rule is applied
    // here, as the pipeline applies it to a watch set as co-axial.
    const tick = tickByLift(s.liftMs, s.scatter.liftMs);
    if (tick === null) continue;
    named++;
    // The simulated beats cross 37.45 and 34.55 degrees, so one takes 8% longer than the other.
    assert.equal(tick, run.liftMs[0] > run.liftMs[1] ? 0 : 1, `${run.watch.name}: ${s.liftMs.map((v) => v.toFixed(2))} +- ${s.scatter.liftMs.map((v) => v.toFixed(2))} ms`);
  }
  assert.deepEqual([shown, named], [27, 27], `${named} of ${shown} co-axials with an amplitude named`);
  // The levers: 0.5 ms out of beat, the tick is the series the longer gap follows, in both
  // seeds; in beat, the gap is within three times its uncertainty of nothing, and names none.
  for (const seed of [61, 62]) {
    const out = ofTheFortySix(`lever beat error 0.5 ms, seed ${seed}`);
    assert.ok(Math.abs(Math.abs(out.lockGapMs) - 0.5) < 0.01);
    assert.equal(out.tick, out.lockGapMs > 0 ? 0 : 1, `seed ${seed}`);
    assert.equal(ofTheFortySix(`lever beat error 0 ms, seed ${seed}`).tick, null, `in beat, seed ${seed}`);
  }
});

test('every amplitude shown for the 46 lies within 2 degrees of the truth, and the two whose amplitude wanders are lined up again', () => {
  const shown = fortySix().filter((run) => run.sounds.showAmplitude);
  assert.ok(shown.length >= 29 && shown.length <= 33, `${shown.length} shown`);
  for (const run of shown) {
    const s = run.sounds;
    assert.ok(s.amplitude !== null && s.scatter);
    // The worst: 1.6 degrees (a co-axial in beat, seed 3).
    assert.ok(Math.abs(s.amplitude - run.meanAmplitude) <= 2, `${run.watch.name}: ${s.amplitude.toFixed(1)}, truly ${run.meanAmplitude.toFixed(1)}`);
    // The largest stated scatter: 1.9 degrees (a co-axial 2.0 ms out, seed 11), 1.4 from its
    // draws alone. The errors are 0.68 times the stated scatter, rms, and 0.89 times the draws'.
    assert.ok(s.scatter.amplitude < 2, `${run.watch.name}: +-${s.scatter.amplitude.toFixed(1)}`);
  }
  // A swing of 10 degrees either way every 23 s moves the unlock against the timestamps.
  for (const seed of [31, 32]) {
    const s = ofTheFortySix(`co-axial amplitude wandering, seed ${seed}`).sounds;
    assert.ok(s.lining && s.lining.state === 'lined' && s.lining.moved && s.lining.moved.some((type) => type.some((m) => m.moved)), `seed ${seed}: ${s.lining?.state}`);
  }
});

test('a simulated lever the pipeline finds irregular keeps its amplitude, stated at +-0.8 degrees, and its beat error is held back though its draws agree', () => {
  // Each beat 0.5 ms off the regular grid (standard deviation): issue 11 of the investigation.
  const run = lever('lever with 0.5 ms of beat jitter', () => leverWatch({ restOffsetDeg: 1.7, beatJitterMs: 0.5, seed: 72 }));
  const s = run.sounds;
  assert.equal(run.irregular, true);
  assert.ok(s.amplitude !== null && s.scatter && s.unlockGapMs !== null);
  assert.deepEqual([s.showBeatError, s.beatErrorHeld, s.showAmplitude, s.amplitudeHeld], [false, 'irregular', true, null]);
  // The gap between unlocks was read, and its scatter alone would have passed the gate.
  assert.ok(s.scatter.unlockGapMs < 0.1, `scatter ${s.scatter.unlockGapMs} ms`);
  // Its amplitude is right, and its draws agree to 0.2 degrees. On the trend the beats of a
  // watch like this are smeared and its amplitude reads 0.8 degrees lower. The placement check
  // cannot tell beats that scatter from timestamps that do, so the amplitude is stated at
  // +-0.8 degrees: right, shown, and less precise than its draws alone would have it.
  assert.ok(s.placement && s.placement.amplitudeDifference !== null);
  assert.ok(Math.abs(s.amplitude - 270) <= 0.5 && s.placement.resampledAmplitudeScatter < 0.5, `amplitude ${s.amplitude} +- ${s.placement.resampledAmplitudeScatter}`);
  assert.ok(Math.abs(s.placement.amplitudeDifference) < 1.5 && s.scatter.amplitude < 1.5, `on the trend ${s.placement.amplitude}, stated +- ${s.scatter.amplitude}`);
});

test('a simulated lever whose amplitude falls from 290 to 250 degrees in 40 s is lined up again and read right', () => {
  const run = lever('lever falling from 290 to 250 degrees', () => leverWatch({ restOffsetDeg: 1.7, amplitude: (t) => 290 - Math.min(t, 40), seed: 81 }));
  const s = run.sounds;
  assert.ok(s.lining && s.lining.moved);
  assert.equal(s.lining.state, 'lined');
  // The timestamps follow the drop, so it is the unlocks that move against them.
  assert.ok(s.lining.moved.every((type) => type[0].moved), 'both unlocks move');
  // The plain average of this watch reads 264.6 degrees, 5.4 low, and shows it.
  assertReadsTruth(run, { ms: 0.03, degrees: 1 });
  assert.ok(s.showBeatError && s.showAmplitude);
});

test('a simulated lever swinging by 30 degrees either way every 40 s, too fast for 10 s blocks to follow, shows nothing', () => {
  const make = () => leverWatch({ restOffsetDeg: 1.7, seconds: 60, amplitude: (t) => 270 + 30 * Math.sin((2 * Math.PI * t) / 40), seed: 82 });
  const run = lever('lever swinging every 40 s', make);
  const s = run.sounds;
  // Its unlock is smeared within every block, so nothing is found to line up on, and the plain
  // average reads the amplitude 10 degrees high. A quarter of the draws find no reading: 44 of
  // 200 because a beat's first sound lies where the other beat's impulse does, as a lost unlock
  // leaves it, and 4 because they took another sound.
  assert.ok(s.amplitude !== null && s.failing !== null && s.otherSound !== null);
  assert.ok(s.amplitude - run.meanAmplitude > 5, `amplitude ${s.amplitude}, truly ${run.meanAmplitude}`);
  assert.ok(s.failing > 0.1 && s.otherSound < 0.05, `failing ${s.failing}, another sound in ${s.otherSound}`);
  assert.deepEqual([s.showBeatError, s.beatErrorHeld, s.showAmplitude, s.amplitudeHeld], [false, 'failing', false, 'failing']);
  // Paired as before 1 December 2026, as many draws failed, 34 of them by taking another sound.
  const before = leverAsBefore('lever swinging every 40 s', make).sounds;
  assert.ok(before.failing === s.failing && before.otherSound !== null && before.otherSound > 0.1, `as before, failing ${before.failing}, another sound in ${before.otherSound}`);
  assert.deepEqual([before.beatErrorHeld, before.amplitudeHeld], ['failing', 'failing']);
});

// Telling the escapement (milestone 8 step 6, decided on 2 December 2026): the ratio of the two
// beats' times from impulse to lock, from each reading whose beat error may be shown. Every
// watch above was read once, and these tests only look at what was read.

/**
 * A lever whose two beats are impulsed at different times after their unlocks, though a lever's
 * one pallet fork impulses both alike: a watch built unequal on purpose, to see how close to a
 * co-axial a lever can be made to look.
 * @param {number} tickMs the tick's impulse, in milliseconds after its unlock
 * @param {number} tockMs the tock's
 */
function impulsedApart(tickMs, tockMs) {
  const [beat] = leverWatch().sounds;
  const at = (/** @type {number} */ ms) => beat.map((s, i) => (i === 1 ? { ...s, delayMs: ms } : s));
  return () => leverWatch({ sounds: [at(tickMs), at(tockMs)], seconds: 60 });
}

test('every one of the 46 simulated watches whose beat error is shown is told right or not at all: 25 co-axials at 1.44 to 1.81, their lifts 7 to 11% apart, two at 200 degrees between the lines, the four levers at 1.00', () => {
  /** @param {Simulated} run */
  const call = (run) => (run.sounds.impulseRatio === null || !run.sounds.pair ? null : escapementOf(run.sounds.impulseRatio, run.sounds.pair.liftMs));
  const shown = fortySix().filter((run) => run.sounds.showBeatError && !run.irregular);
  const coaxials = shown.filter((run) => run.watch.liftAngle === 36);
  const levers = shown.filter((run) => run.watch.liftAngle === 50);
  assert.deepEqual([coaxials.length, levers.length], [27, 4]);
  assert.ok(levers.every((run) => call(run) === 'lever' && /** @type {number} */ (run.sounds.impulseRatio) < 1.01), 'levers');
  // These co-axials' sounds after the unlock keep their times at every amplitude, so the
  // impulses lie closer together, as fractions of a shorter lift, the faster the balance swings
  // through it, and further apart when it swings slower: 1.33 at 200 degrees, 1.44 at 240, 1.64
  // at 285 and 1.79 at 310. The Omega read 1.55 to 1.94 at 233 to 302 degrees, its impulses
  // moving with its lift, as the app's simulated co-axial's do.
  const between = coaxials.filter((run) => call(run) === null).map((run) => run.watch.group);
  assert.deepEqual(between, ['co-axial amplitude 200', 'co-axial amplitude 200']);
  const called = coaxials.filter((run) => call(run) === 'coaxial').map((run) => /** @type {number} */ (run.sounds.impulseRatio));
  assert.ok(called.length === 25 && Math.min(...called) > 1.43 && Math.max(...called) < 1.82, `${called.length} called, ${Math.min(...called).toFixed(3)} to ${Math.max(...called).toFixed(3)}`);
  // Their lifts lie 7.1 to 10.6% apart, well inside the guard's 20%; the co-axials' readings not
  // shown reach 17.5%.
  const spread = (/** @type {Simulated} */ run) => {
    const l = /** @type {NonNullable<typeof run.sounds.pair>} */ (run.sounds.pair).liftMs;
    return Math.max(l[0], l[1]) / Math.min(l[0], l[1]) - 1;
  };
  const spreads = coaxials.filter((run) => call(run) === 'coaxial').map(spread);
  assert.ok(Math.min(...spreads) > 0.07 && Math.max(...spreads) < 0.11, `${Math.min(...spreads).toFixed(3)} to ${Math.max(...spreads).toFixed(3)}`);
  const all = fortySix().filter((run) => run.watch.liftAngle === 36 && run.sounds.pair).map(spread);
  assert.ok(Math.max(...all) < 0.18, `every co-axial's lifts within ${Math.max(...all).toFixed(3)}`);
});

test('levers built unequal on purpose say nothing: impulsed 1.5 ms apart, lifting 54 and 46 degrees, or 25% unequal at 260 degrees; a lever found irregular makes no call though its ratio is 1.00', () => {
  /** @type {[string, () => BalanceWatchOptions, number, number][]} */
  const odd = [
    ['lever impulsed 1.8 and 3.3 ms after its unlocks', impulsedApart(1.8, 3.3), 1.33, 1.39],
    ['lever lifting 54 and 46 degrees', () => leverWatch({ unlockDeg: [29.3, 20.7], seconds: 60 }), 1.26, 1.32],
    ['lever 25% unequal', () => leverWatch({ amplitude: 260, seed: 1, ...unequalLift(1.25), sounds: leverSounds({ afterDrop: { delayMs: 3, db: 18 } }) }), 1.36, 1.4],
  ];
  for (const [name, make, lo, hi] of odd) {
    const s = lever(name, make).sounds;
    assert.ok(s.showBeatError && s.impulseRatio !== null && s.pair && s.impulseRatio > lo && s.impulseRatio < hi && escapementOf(s.impulseRatio, s.pair.liftMs) === null, `${name}: ${s.impulseRatio}`);
  }
  const jittered = lever('lever with 0.5 ms of beat jitter', () => leverWatch({ restOffsetDeg: 1.7, beatJitterMs: 0.5, seed: 72 }));
  assert.ok(jittered.irregular && !jittered.sounds.showBeatError && jittered.sounds.impulseRatio !== null && jittered.sounds.impulseRatio < 1.01);
});

test('a simulated lever 27% unequal at 290 degrees, its impulse a fixed 2.4 ms after its unlock, reads 1.44 with its beat error shown, above the co-axial line, and the guard on its lifts keeps it from being called a co-axial', () => {
  // Its impulse lies the same time after the unlock in both beats, so the beat that lifts
  // further has the longer time from impulse to lock. Between 25 and 28% unequal such levers
  // read 1.36 to 1.46, above 1.4 at the higher amplitudes; at 30% and 35% the reading is
  // refused. Until the guard, decided on 2 December 2026, this one was called a co-axial. A
  // real lever's impulse need not keep a fixed time after its unlock: Lawrence's ETA, its beats
  // 17 to 19% unequal on 30 November, read 1.00 to 1.10.
  const s = lever('lever 27% unequal at 290 degrees', () => leverWatch({ amplitude: 290, seed: 2, seconds: 60, ...unequalLift(1.27) })).sounds;
  assert.ok(s.showBeatError && s.liftMs && s.pair && s.impulseRatio !== null, `${s.why}`);
  assert.ok(Math.abs(s.liftMs[0] / s.liftMs[1] - 1.27) < 0.02 && Math.abs(s.impulseRatio - 1.44) < 0.02, `lifts ${s.liftMs}, ratio ${s.impulseRatio}`);
  assert.ok(s.pair.liftMs[0] / s.pair.liftMs[1] - 1 > MAX_COAXIAL_LIFT_SPREAD);
  assert.equal(escapementOf(s.impulseRatio, s.pair.liftMs), null);
});
