// The escapement setting. A co-axial escapement's tick and tock are different sounds, so the
// gap between them is not the beat error. The simulated watch below copies the pattern found in
// the Omega 3861: one beat opens with a loud click that the other lacks, and a sound both beats
// share comes 3.7 ms after it. The watch is exactly in beat. How Swiss-lever mode misreads the
// real Omega is checked on its Safari capture in recordings.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fileURLToPath } from 'node:url';

import { synthesizeWatch, WatchStream } from '../js/audio/simulator.js';
import { BalanceStream, COAXIAL_LIFT_ANGLE } from '../js/audio/balance.js';
import { readWav } from './helpers/wav.js';
import { leverWatch, synthesizeBalanceWatch } from './helpers/balance.js';
import { analyze } from '../js/dsp/offline.js';
import { stream } from './helpers/stream.js';
import { impulseRatio, escapementOf, noReading, COAXIAL_RATIO, LEVER_RATIO, MAX_COAXIAL_LIFT_SPREAD, KIND_LIFT_ANGLE } from '../js/dsp/amplitude.js';
import { SoundStage, AGREEING_CALLS } from '../js/dsp/soundstage.js';

const coaxial = {
  bph: 21600,
  rate: 3,
  beatOffsetMs: 0,
  gain: 1.4,
  seconds: 40,
  seed: 41,
  tickSounds: [
    { dt: -0.0037, amp: 1.0, decayMs: 0.5 },
    { dt: 0, amp: 0.5, decayMs: 0.5 },
  ],
  tockSounds: [
    { dt: -0.0024, amp: 0.45, decayMs: 0.4 },
    { dt: 0, amp: 0.55, decayMs: 0.5 },
  ],
};

test('co-axial mode measures the rate from both beats and shows no beat error', () => {
  // In real time only: each of the pipeline's analyses is a whole-recording analysis of its
  // window, and the next test checks the setting reaches a whole-recording analysis.
  const w = synthesizeWatch(coaxial);
  const live = stream(w.channels, w.sampleRate, { chunk: 1024, options: { escapement: 'coaxial' } });
  assert.equal(live.status[0].bph, 21600);
  assert.ok(live.readings.length > 0 && live.readings.every((x) => x.beatErrorMs === null && x.beatOffsetMs === null), 'no beat error at any time');
  assert.ok(live.last && live.last.fits.every((f) => f !== null), 'ticks and tocks both timed');
  assert.ok(live.last.rate !== null && Math.abs(live.last.rate - 3) < 0.2, `live rate ${live.last.rate}`);
});

test('co-axial mode on a Swiss-lever watch still gives the right rate', () => {
  const w = synthesizeWatch({ bph: 28800, rate: -6, beatOffsetMs: 0.4, gain: 1.4, seconds: 30, seed: 43 });
  const r = analyze(w.channels, w.sampleRate, { escapement: 'coaxial' });
  assert.equal(r.beatErrorMs, null);
  assert.ok(r.rate !== null && Math.abs(r.rate + 6) < 0.2, `rate ${r.rate}`);
});

// ---- Telling the escapement from the sound (milestone 8 step 6) ----------------------------
//
// Decided on 2 December 2026: each beat's impulse is its loudest sound between its unlock and
// its lock, and the longer of the two beats' times from impulse to lock over the shorter calls
// a co-axial at 1.4 or more and a Swiss lever at 1.2 or less. A call is made only from a
// reading whose beat error from the unlocks may be shown, on a watch the pipeline does not find
// irregular; a reading refused for its lift time is read again at the other escapement's lift
// angle; two calls in a row that agree, against the escapement set, bring a prompt, and the
// pipeline never switches by itself.

/**
 * A sound in an averaged beat, as js/dsp/sounds.js finds it.
 * @param {number} onsetMs
 * @param {number} level
 * @returns {import('../js/dsp/sounds.js').Sound}
 */
const sound = (onsetMs, level) => ({ index: 0, peakMs: onsetMs + 0.2, onsetMs, level, levelDb: 20 * Math.log10(level) });

/**
 * Two averaged beats and their pair, from each beat's sounds: the first is the unlock and the
 * one at `lockAt` the lock.
 * @param {[import('../js/dsp/sounds.js').Sound[], import('../js/dsp/sounds.js').Sound[]]} beats
 * @param {[number, number]} lockAt index of each beat's lock
 */
function built(beats, lockAt) {
  const averaged = /** @type {[import('../js/dsp/amplitude.js').AveragedBeat, import('../js/dsp/amplitude.js').AveragedBeat]} */ (beats.map((sounds) => ({ curve: new Float64Array(0), sounds, noise: 1 })));
  /** @type {import('../js/dsp/amplitude.js').Pair} */
  const pair = {
    unlock: [beats[0][0], beats[1][0]],
    lock: [beats[0][lockAt[0]], beats[1][lockAt[1]]],
    liftMs: [beats[0][lockAt[0]].onsetMs - beats[0][0].onsetMs, beats[1][lockAt[1]].onsetMs - beats[1][0].onsetMs],
  };
  return { averaged, pair };
}

test('the ratio of the two beats\' times from impulse to lock: 1.04 for a lever\'s beats, which share their impulse; 1.875 for beats impulsed at different places; the loudest sound between unlock and lock is the impulse, and sounds outside them count for nothing', () => {
  // A lever: unlock, impulse 2.4 ms later, lock 7.0 and 7.2 ms after the unlock, and a louder
  // rebound after one lock.
  const lever = built([[sound(-7, 2), sound(-4.6, 5), sound(0, 20), sound(2.5, 30)], [sound(-7.2, 2), sound(-4.8, 5), sound(0, 18)]], [2, 2]);
  assert.equal(impulseRatio(lever.averaged, lever.pair), 4.8 / 4.6);
  // A co-axial's pattern: one beat impulsed 3.0 ms after its unlock and 4.5 ms before its lock;
  // the other has a faint sound 2 ms in and its impulse 4.8 ms in, 2.4 ms before its lock.
  const coaxial = built([[sound(-7.5, 2), sound(-4.5, 30), sound(0, 10)], [sound(-7.2, 2), sound(-5.2, 3), sound(-2.4, 12), sound(0, 10)]], [2, 3]);
  assert.equal(impulseRatio(coaxial.averaged, coaxial.pair), 4.5 / 2.4);
  // Taking the faint sound 5.2 ms before the lock as the impulse would have read 1.16.
  // A beat with nothing between its unlock and its lock gives no ratio.
  const bare = built([[sound(-7, 2), sound(0, 20)], [sound(-7, 2), sound(-4.6, 5), sound(0, 20)]], [1, 2]);
  assert.equal(impulseRatio(bare.averaged, bare.pair), null);
  // The lines: 1.4 and more a co-axial, 1.2 and less a lever, nothing between.
  /** @type {[number, number]} the Omega's lifts, 8% apart */
  const omega = [6.96, 6.46];
  assert.deepEqual([1.94, COAXIAL_RATIO, 1.39, 1.21, LEVER_RATIO, 1].map((r) => escapementOf(r, omega)), ['coaxial', 'coaxial', null, null, 'lever', 'lever']);
  assert.deepEqual([COAXIAL_RATIO, LEVER_RATIO, MAX_COAXIAL_LIFT_SPREAD, KIND_LIFT_ANGLE, AGREEING_CALLS], [1.4, 1.2, 0.2, { lever: 52, coaxial: 36 }, 2]);
});

test('no co-axial is called when one beat lifts more than 20% further than the other, as an unequal lever\'s impulse then lies that much further from its lock; a Swiss lever is called whatever its lifts', () => {
  assert.equal(escapementOf(1.6, [7.7, 6.5]), 'coaxial', '18% apart');
  assert.equal(escapementOf(1.6, [6.5, 7.9]), null, '22% apart, the longer lift in either beat');
  assert.equal(escapementOf(1.44, [8.0, 6.3]), null, 'a lever 27% unequal');
  assert.equal(escapementOf(1.05, [8.0, 6.3]), 'lever');
  assert.equal(escapementOf(1.3, [7.0, 6.9]), null, 'between the lines');
});

/** A filter bank's shape, for a stage that is only asked to judge readings. */
const bank = /** @type {any} */ ({ envelopeRate: 12000, sampleRate: 48000, decimation: 4, rows: [{ channel: 0, band: 0 }], bands: [[5000, 7000]] });

/**
 * A reading made, with the ratio given and a beat error fit to show unless said, its two lifts
 * the Omega's, 8% apart, unless given.
 * @param {number|null} ratio
 * @param {{why?: import('../js/dsp/amplitude.js').NoReading|null, failing?: number, liftMs?: [number, number]}} [how]
 * @returns {import('../js/dsp/amplitude.js').SoundsReading}
 */
function made(ratio, how = {}) {
  const r = noReading(21600, 52, [100, 100], how.why ?? null);
  if (r.why !== null) return r;
  const liftMs = how.liftMs ?? [6.96, 6.46];
  const pair = /** @type {import('../js/dsp/amplitude.js').Pair} */ ({ unlock: [sound(-liftMs[0], 2), sound(-liftMs[1], 2)], lock: [sound(0, 20), sound(0, 20)], liftMs });
  return { ...r, amplitude: 280, failing: how.failing ?? 0, scatter: { unlockGapMs: 0.02, lockGapMs: 0.02, liftMs: [0.01, 0.01], amplitude: 1 }, pair, liftMs, impulseRatio: ratio };
}

/**
 * Judge readings one after another, as the pipeline does when each is done.
 * @param {SoundStage} stage
 * @param {(import('../js/dsp/amplitude.js').SoundsReading | [import('../js/dsp/amplitude.js').SoundsReading, boolean])[]} readings
 *   each with whether the watch is irregular, false unless given
 */
function judgeAll(stage, readings) {
  return readings.map((r) => {
    const [reading, irregular] = Array.isArray(r) ? r : [r, false];
    stage.toJudge = { reading, liftAngle: stage.liftAngle };
    stage.judge(irregular, false);
    return stage.escapementReport();
  });
}

test('two calls in a row against the setting bring the prompt; readings that make no call are passed over, a call the other way starts the count again, and calls that agree with the setting bring none', () => {
  const stage = new SoundStage(bank, 0, 52, { escapement: 'lever' });
  const out = judgeAll(stage, [
    made(1.7),
    made(null, { why: 'lift-range' }),
    made(1.3), // between the lines: no call
    made(1.6, { failing: 0.2 }), // its beat error is held back
    [made(1.8), true], // an irregular watch
    made(1.5, { liftMs: [8.0, 6.3] }), // lifts 27% apart: no co-axial call
    made(1.05), // a call the other way
    made(1.65),
    made(1.75),
  ]);
  assert.deepEqual(out.map((e) => e.call), ['coaxial', null, null, null, null, null, 'lever', 'coaxial', 'coaxial']);
  assert.deepEqual(out.map((e) => e.agreeing), [1, 1, 1, 1, 1, 1, 1, 1, 2]);
  assert.deepEqual(out.map((e) => e.prompt), [null, null, null, null, null, null, null, null, 'coaxial']);
  assert.deepEqual(out.map((e) => e.judged), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(out[2].ratio, 1.3, 'the ratio is reported whether or not it makes a call');
  // The prompt stays while the lock lasts, and while the stretch of beats starts again after an
  // adjustment, which changes the watch's rate, not its escapement.
  assert.equal(judgeAll(stage, [made(1.1)])[0].prompt, 'coaxial');
  stage.restart(1000);
  assert.equal(stage.escapementReport().prompt, 'coaxial');
  // Another escapement set, or a new lock, starts the calls afresh.
  stage.setEscapement('coaxial');
  assert.deepEqual(stage.escapementReport(), { prompt: null, call: null, agreeing: 0, ratio: null, liftAngle: null, judged: 0 });
  assert.deepEqual(judgeAll(stage, [made(1.7), made(1.7)]).map((e) => e.prompt), [null, null], 'co-axial calls on a co-axial setting');
  assert.deepEqual(judgeAll(stage, [made(1.0), made(1.1)]).map((e) => e.prompt), [null, 'lever']);
  stage.reset(2000);
  assert.deepEqual(stage.escapementReport(), { prompt: null, call: null, agreeing: 0, ratio: null, liftAngle: null, judged: 0 });
});

/**
 * A Safari capture as the app hears it: the first of its two channels, the second being silent.
 * @param {string} name
 */
function safariCapture(name) {
  const wav = readWav(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
  return { sampleRate: wav.sampleRate, channels: [wav.channels[0]] };
}

/** @type {Map<string, ReturnType<typeof stream>>} */
const told = new Map();
/**
 * A source streamed once through the pipeline in the app's 40 ms chunks, each reading of the
 * sounds finished in the block it starts in.
 * @param {string} key
 * @param {() => {channels: Float32Array[], sampleRate: number}} audio
 * @param {import('../js/dsp/pipeline.js').PipelineOptions} options
 * @param {(pipeline: import('../js/dsp/pipeline.js').Pipeline) => void} [each]
 */
function toldRun(key, audio, options, each) {
  let r = told.get(key);
  if (!r) {
    const a = audio();
    r = stream(a.channels, a.sampleRate, { chunk: 1920, options: { ...options, sounds: { share: Infinity, ...options.sounds } }, each });
    told.set(key, r);
  }
  return r;
}

/**
 * Each reading judged, as the readings events report it, and when the prompt first came.
 * @param {ReturnType<typeof stream>} r
 */
function calls(r) {
  /** @type {{t: number, call: string|null, ratio: number|null, liftAngle: number|null, prompt: string|null}[]} */
  const judged = [];
  let seen = 0;
  for (const e of r.readings) {
    const s = e.sounds && e.sounds.escapement;
    if (!s || s.judged === seen) continue;
    // The count starts again from nothing when another escapement is set.
    if (s.judged > 0) judged.push({ t: e.t, call: s.call, ratio: s.ratio, liftAngle: s.liftAngle, prompt: s.prompt });
    seen = s.judged;
  }
  const first = r.readings.find((e) => e.sounds && e.sounds.escapement.prompt !== null);
  return { judged, promptAt: first ? first.t : null, prompt: first && first.sounds ? first.sounds.escapement.prompt : null };
}

const etaAs = (/** @type {'lever'|'coaxial'} */ escapement, /** @type {number} */ liftAngle) => toldRun(`eta ${escapement} ${liftAngle}`, () => safariCapture('eta-2836-2-safari.wav'), { escapement, liftAngle });
const omegaAs = (/** @type {'lever'|'coaxial'} */ escapement, /** @type {number} */ liftAngle, readAgain = true) => toldRun(`omega ${escapement} ${liftAngle} ${readAgain}`, () => safariCapture('omega-3861-safari.wav'), { escapement, liftAngle, sounds: { readAgain } });

test('the ETA demo played as a co-axial brings the prompt to switch to Swiss lever at 29 s, from its two readings; played as the Swiss lever it is, the same two readings bring none', () => {
  // The demo is 30 s long and is first read 15 s after its lock, at 23 s; a third agreeing
  // reading could not come in time, which is why two are asked for.
  const wrong = calls(etaAs('coaxial', 36));
  assert.deepEqual(wrong.judged.map((j) => [j.call, j.liftAngle, j.prompt]), [['lever', 36, null], ['lever', 36, 'lever']]);
  assert.ok(wrong.promptAt !== null && wrong.promptAt > 28 && wrong.promptAt < 29.5, `prompt at ${wrong.promptAt} s`);
  // Its impulse falls 0.25 to 0.37 of the way from unlock to lock in both beats.
  assert.ok(wrong.judged.every((j) => j.ratio !== null && j.ratio < 1.06), `ratios ${wrong.judged.map((j) => j.ratio?.toFixed(3))}`);
  const right = calls(etaAs('lever', 50));
  assert.deepEqual(right.judged.map((j) => [j.call, j.liftAngle, j.prompt]), [['lever', 50, null], ['lever', 50, null]]);
  assert.equal(right.promptAt, null);
});

test('the Omega demo played as a Swiss lever at 52 degrees, where every reading is refused for its lift time, is read again at 36 degrees and brings the prompt to switch to co-axial at 44 s; without reading again, as before, it brought none', () => {
  const r = omegaAs('lever', 52);
  const wrong = calls(r);
  const stage = /** @type {NonNullable<typeof r.pipeline.sounds>} */ (r.pipeline.sounds);
  // Eight readings, each refused at 52 degrees and read again at 36; the first three are held
  // back for the unlocks they lose, as they are at the Omega's own setting.
  assert.deepEqual([stage.load().readings, stage.load().again], [8, 8]);
  assert.deepEqual(wrong.judged.map((j) => [j.call, j.liftAngle]), [[null, 36], [null, 36], [null, 36], ...Array(5).fill(['coaxial', 36])]);
  assert.ok(wrong.judged.every((j) => j.ratio !== null && j.ratio > 1.6 && j.ratio < 1.7), `ratios ${wrong.judged.map((j) => j.ratio?.toFixed(3))}`);
  assert.equal(wrong.prompt, 'coaxial');
  assert.ok(wrong.promptAt !== null && wrong.promptAt > 43 && wrong.promptAt < 45, `prompt at ${wrong.promptAt} s`);
  // The second readings are never shown: the screen keeps the refusal at the angle set.
  const made = r.readings.filter((e) => e.sounds && e.sounds.detail);
  assert.ok(made.length > 30 && made.every((e) => e.sounds && e.sounds.detail && e.sounds.detail.why === 'lift-range' && e.sounds.amplitude === null && e.sounds.beatErrorMs === null && e.sounds.track.amplitude === null), 'a dash for lift-range throughout');
  // As before 2 December 2026, with nothing read again: no reading to judge, so no prompt.
  const before = calls(omegaAs('lever', 52, false));
  assert.ok(before.judged.length === 8 && before.judged.every((j) => j.call === null && j.ratio === null && j.liftAngle === 52));
  assert.equal(before.promptAt, null);
});

test('the Simulator\'s co-axial measured as a Swiss lever at 52 degrees is read again at 36 and brings the prompt to switch to co-axial at 49 s', () => {
  const r = toldRun('sim coaxial as lever', () => {
    // The Simulator tab's co-axial as it starts.
    const sim = new BalanceStream({ bph: 21600, rate: 8, beatOffsetMs: 0.4, amplitude: 270, gain: 3, liftAngle: COAXIAL_LIFT_ANGLE, seed: 1 });
    return { channels: sim.next(60 * sim.sampleRate), sampleRate: sim.sampleRate };
  }, { escapement: 'lever', liftAngle: 52 });
  const told = calls(r);
  // Its faint unlock is found in time: the beat error is held back until 44 s.
  assert.ok(told.judged.length === 8 && told.judged.every((j) => j.liftAngle === 36 && j.ratio !== null && Math.abs(j.ratio - 1.65) < 0.02), `ratios ${told.judged.map((j) => j.ratio?.toFixed(3))}`);
  assert.deepEqual(told.judged.map((j) => j.call), [null, null, null, null, 'coaxial', 'coaxial', 'coaxial', 'coaxial']);
  assert.ok(told.prompt === 'coaxial' && told.promptAt !== null && told.promptAt > 48 && told.promptAt < 50, `prompt at ${told.promptAt} s`);
});

test('the Simulator\'s Swiss lever measured as a co-axial at 36 degrees brings the prompt to switch to Swiss lever at 29 s; switched, at 52 degrees, its readings agree with the setting and the prompt goes', () => {
  /** @type {number|null} */
  let switchAt = null;
  let switched = false;
  const r = toldRun('sim lever as coaxial', () => {
    // The Simulator tab's lever as it starts.
    const sim = new WatchStream({ bph: 28800, rate: 8, beatOffsetMs: 0.4, amplitude: 270, gain: 3, liftAngle: 52, seed: 1 });
    return { channels: sim.next(60 * sim.sampleRate), sampleRate: sim.sampleRate };
  }, { escapement: 'coaxial', liftAngle: 36 }, (p) => {
    // Switch, as the screen's button does, a second after the prompt comes.
    const now = p.toSeconds(p.count);
    if (switchAt === null && p.sounds && p.sounds.prompt !== null) switchAt = now + 1;
    if (!switched && switchAt !== null && now >= switchAt) {
      p.setOptions({ escapement: 'lever', liftAngle: 52 });
      switched = true;
    }
  });
  const told = calls(r);
  assert.ok(told.prompt === 'lever' && told.promptAt !== null && told.promptAt > 28 && told.promptAt < 29.5, `prompt at ${told.promptAt} s`);
  assert.ok(told.judged.every((j) => j.call === 'lever' && j.ratio !== null && j.ratio < 1.01), `ratios ${told.judged.map((j) => j.ratio?.toFixed(3))}`);
  const after = told.judged.filter((j) => j.t > /** @type {number} */ (switchAt));
  assert.ok(after.length >= 4 && after.every((j) => j.liftAngle === 52 && j.prompt === null), `${after.length} judged after the switch`);
  const last = /** @type {NonNullable<typeof r.last>} */ (r.last);
  assert.ok(last.sounds && last.sounds.escapement.prompt === null && last.sounds.escapement.agreeing >= 4);
  // Measured at the lever's 52 degrees, its amplitude is the 270 it was made with.
  assert.ok(last.sounds.track.amplitude !== null && Math.abs(last.sounds.track.amplitude - 270) < 3, `amplitude ${last.sounds.track.amplitude}`);
});

test('a simulated Swiss lever whose tick lifts 27% further than its tock, at 290 degrees, set as the Swiss lever it is, brings no prompt: its readings, beat error shown, read 1.4 and more, and the guard on the lifts keeps them from calling a co-axial', () => {
  // Its impulse comes a fixed 2.4 ms after the unlock in both beats, so the beat that lifts
  // further has its impulse that much further from its lock. Without the guard, decided on
  // 2 December 2026, its eight readings called a co-axial and the prompt came 28.6 s in.
  const ratio = 1.27;
  const [tick, tock] = [(100 * ratio) / (1 + ratio), 100 / (1 + ratio)];
  const r = toldRun('lever 27% unequal', () => {
    const made = synthesizeBalanceWatch(leverWatch({ amplitude: 290, seed: 2, seconds: 60, unlockDeg: [tick / 2, tock / 2], lockDeg: [tick / 2, tock / 2] }));
    return { channels: made.channels, sampleRate: made.sampleRate };
  }, { escapement: 'lever', liftAngle: 50 });
  const told = calls(r);
  const shownAt = (/** @type {number} */ t) => {
    const e = r.readings.find((x) => x.t === t);
    return !!(e && e.sounds && e.sounds.beatErrorMs !== null);
  };
  assert.ok(told.judged.length === 8 && told.judged.every((j) => shownAt(j.t) && j.ratio !== null && j.ratio >= COAXIAL_RATIO && j.ratio < 1.5 && j.call === null), JSON.stringify(told.judged));
  assert.equal(told.promptAt, null);
});
