// The rate's stretch of beats starts again after a jump in the timestamps, and at a new lock whose
// first timestamps disagree with it (js/dsp/jumps.js, issue 40 of the investigation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineJump, lineDisagreement, JUMP_MS, JUMP_Z, JUMP_MIN, SETTLE_MS } from '../js/dsp/jumps.js';
import { synthesizeWatch, seededRandom, gaussianFrom } from '../js/audio/simulator.js';
import { stream } from './helpers/stream.js';

/** Beat period of a 21,600 vph watch, in milliseconds. */
const PERIOD_MS = 3600000 / 21600;

/**
 * Timestamps in milliseconds of `count` beats of a 21,600 vph watch, scattered by `sdMs`, with
 * `shape(i)` added to beat i.
 * @param {number} count
 * @param {number} sdMs
 * @param {(i: number) => number} shape
 * @param {number} seed
 */
function timestamps(count, sdMs, shape, seed) {
  const noise = gaussianFrom(seededRandom(seed));
  const x = Array.from({ length: count }, (_, i) => i);
  const y = x.map((i) => i * PERIOD_MS + sdMs * noise() + shape(i));
  return { x, y };
}

test('a jump in the timestamps is found where it is and as large as it is', () => {
  const { x, y } = timestamps(60, 0.05, (i) => (i >= 35 ? 2.5 : 0), 1);
  const found = lineJump(x, y);
  assert.ok(found);
  assert.equal(found.at, 35);
  assert.ok(Math.abs(found.jump - 2.5) < 0.1, `${found.jump.toFixed(3)} ms`);
  assert.ok(found.z >= JUMP_Z, `z ${found.z.toFixed(1)}`);
});

test('a change of rate with no jump in the timing is not taken for a jump', () => {
  // The rate falls by 30 s/day at beat 30, as a watch whose rate swings does: after 30 beats the
  // timestamps lie 1.7 ms from the line before. A line through the stretch with only a step
  // allowed would read that bend as a jump; one whose slope may change at the split does not.
  const bend = (30 / 86400) * PERIOD_MS;
  const { x, y } = timestamps(60, 0.05, (i) => (i > 30 ? (i - 30) * bend : 0), 2);
  const found = lineJump(x, y);
  assert.ok(found);
  assert.ok(Math.abs(found.jump) < 0.25 * JUMP_MS, `${found.jump.toFixed(3)} ms`);
});

test('timestamps taken now and then on another sound of the beat are not a jump', () => {
  // One timestamp in ten lies 3 ms out, as when a beat's other sound is taken for it.
  const stray = seededRandom(3);
  const { x, y } = timestamps(60, 0.05, () => (stray() < 0.1 ? 3 : 0), 4);
  const found = lineJump(x, y);
  assert.ok(found);
  assert.ok(Math.abs(found.jump) < JUMP_MS || found.z < JUMP_Z, `${found.jump.toFixed(3)} ms at z ${found.z.toFixed(1)}`);
});

test('a split that leaves one side of it resting on a single timestamp is not judged, so stray timestamps are not given a jump of seconds', () => {
  // One timestamp in ten 3 ms out again, and no jump. At some splits the first fit, pulled by
  // the strays, leaves the reweighting a single timestamp on one side, which no line goes
  // through. Until 2 December 2026 the fit went on from there with numbers that meant nothing,
  // and this stretch read a jump of 16,859 ms at a significance of 2e150.
  const stray = seededRandom(10010);
  const { x, y } = timestamps(60, 0.05, () => (stray() < 0.1 ? 3 : 0), 10);
  const found = lineJump(x, y);
  assert.ok(found);
  assert.ok(Math.abs(found.jump) < 0.25 * JUMP_MS && found.z < JUMP_Z, `${found.jump.toFixed(3)} ms at z ${found.z.toFixed(1)}`);
});

test('too few timestamps on either side of every split give no verdict on a jump', () => {
  const { x, y } = timestamps(2 * JUMP_MIN - 1, 0.05, () => 0, 5);
  assert.equal(lineJump(x, y), null);
});

test('timestamps after a new lock disagree with its line only when they lie off it by a millisecond or more, beyond its uncertainty', () => {
  // A line through 20 beats scattered by 0.05 ms; the timestamps after it at beats 21 to 24.
  const line = (/** @type {number} */ sd, /** @type {number} */ predictedSd) => ({ at: (/** @type {number} */ n) => n * PERIOD_MS, varAt: () => predictedSd * predictedSd, sd });
  const ns = [21, 22, 23, 24];
  const off = (/** @type {number} */ ms) => ns.map((n) => n * PERIOD_MS + ms);
  const sure = line(0.05, 0.03);
  assert.equal(lineDisagreement(sure, ns, off(3), SETTLE_MS).disagrees, true, '3 ms off a well-known line');
  assert.equal(lineDisagreement(sure, ns, off(0.5), SETTLE_MS).disagrees, false, '0.5 ms off it: within the limit');
  // The faint Omega's Voice Memos recording: one beat type's line scattered by 1.1 ms and known
  // to 1.9 ms where the next beats lie, which then wandered 1.7 to 4.9 ms off it. Without the
  // standard errors that restarted its stretch and showed −56.5 ± 43.2 s/day.
  const unsure = line(1.11, 1.87);
  const verdict = lineDisagreement(unsure, ns, [-1.65, -1.86, -3.68, -4.89].map((v, i) => ns[i] * PERIOD_MS + v), SETTLE_MS);
  assert.equal(verdict.disagrees, false, `z ${verdict.z.toFixed(2)}`);
});

/**
 * A clear 21,600 vph watch, gaining 8 s/day, streamed with the stretch starting again and as it
 * was before 1 December 2026, each once.
 * @param {(k: number, t: number) => number} displacement
 * @param {number} seconds
 * @param {import('../js/dsp/pipeline.js').PipelineOptions} [options] for the run with the stretch
 *   starting again
 */
function both(displacement, seconds, options = {}) {
  const w = synthesizeWatch({ bph: 21600, rate: 8, beatOffsetMs: 0.4, gain: 3, seconds, seed: 7, displacement });
  const now = stream(w.channels, w.sampleRate, { chunk: 1024, options });
  const before = stream(w.channels, w.sampleRate, { chunk: 1024, options: { followJumps: false } });
  /** @param {typeof now} r */
  const worst = (r) => Math.max(...r.readings.filter((e) => e.rate !== null).map((e) => Math.abs(/** @type {number} */ (e.rate) - 8)));
  return { now, before, worst };
}

/** @type {ReturnType<typeof both>|null} */
let jumpRun = null;
/**
 * The watch whose every beat from 40 s on is heard 2.5 ms later, as when the timestamps move
 * from one of the beat's sounds to another while the watch runs on: streamed once, with the
 * sounds inside its beats read at 36 degrees of lift. Its beats take 7 ms from unlock to lock,
 * which is 273 degrees there.
 */
const jumped = () => (jumpRun ??= both((k, t) => (t >= 40 ? 2.5e-3 : 0), 70, { liftAngle: 36, sounds: { share: Infinity } }));

test('when the timestamps jump by 2.5 ms, the rate starts again from the beats after the jump, with a dash meanwhile', () => {
  const { now, before, worst } = jumped();
  assert.equal(now.pipeline.jumpsFound, 1);
  const dashes = now.readings.filter((e) => e.rate === null && e.window !== null).map((e) => e.t);
  assert.ok(dashes.length > 0 && dashes.every((t) => t > 40 && t < 47), `dashes at ${dashes.map((t) => t.toFixed(1)).join(', ')}`);
  assert.ok(worst(now) < 1, `every rate within ${worst(now).toFixed(2)} s/day of the true 8`);
  // Before, the stretch took the jump for a change of rate.
  assert.equal(before.pipeline.jumpsFound, 0);
  assert.ok(worst(before) > 10, `as before, up to ${worst(before).toFixed(1)} s/day out`);
});

test('the sounds inside the beats are read again from the beats after the jump too: a dash and why for 15 s of them, then the watch\'s amplitude and beat error', () => {
  const { now } = jumped();
  const sounds = now.readings.flatMap((e) => (e.sounds ? [{ t: e.t, s: e.sounds }] : []));
  const shownBefore = sounds.filter((x) => x.t < 40 && x.s.amplitude !== null).pop();
  assert.ok(shownBefore && shownBefore.s.amplitude !== null && Math.abs(shownBefore.s.amplitude - 273) < 2.5, 'the amplitude before the jump');
  // Beats timed on either side of a jump do not average into one beat. Until 2 December 2026
  // the stage read on through it: here, where every sound of the beat moves with its
  // timestamp, the beat error was held back or up to 0.06 ms out for the next 25 s, and where
  // only the timestamps move, every reading was held back with a wrong amplitude underneath.
  const dropped = sounds.filter((x) => x.s.amplitudeWhy === 'changed');
  assert.ok(dropped.length > 0, 'the stretch started again');
  for (const { t, s } of dropped) {
    assert.ok(t > 40 && t < 58, `starting again at ${t.toFixed(1)} s`);
    assert.deepEqual([s.window, s.amplitude, s.beatErrorMs, s.track.amplitude, s.beatErrorWhy, s.track.why], [null, null, null, null, 'changed', 'changed']);
  }
  // The marks on the averaged beat go when the reading they belonged to does.
  const drawn = now.waveforms.find((w) => w.t >= dropped[0].t - 1e-9);
  assert.ok(drawn && drawn.marks === null, 'no marks once the stretch has started again');
  const after = sounds.filter((x) => x.t > dropped[0].t && x.s.window !== null);
  assert.ok(after.length > 0 && after.every((x) => /** @type {[number, number]} */ (x.s.window)[0] >= 40), `readings from ${after.map((x) => /** @type {[number, number]} */ (x.s.window)[0].toFixed(1)).join(', ')} s on`);
  const last = sounds[sounds.length - 1].s;
  assert.ok(last.amplitude !== null && Math.abs(last.amplitude - 273) < 2.5, `amplitude ${last.amplitude}`);
  assert.ok(last.beatErrorMs !== null && Math.abs(last.beatErrorMs - 0.4) < 0.03, `beat error ${last.beatErrorMs}`);
});

test('a new lock whose first timestamps lie off the line through its own beats starts its rate again from them', () => {
  // The beats the lock is found on, up to 8.1 s, are heard 2.5 ms later than the rest, as when
  // the watch settles after being set down and its beat's first sound comes back.
  const { now, before, worst } = both((k, t) => (t < 8.1 ? 2.5e-3 : 0), 40);
  assert.equal(now.pipeline.settleRestarts, 1);
  assert.equal(now.pipeline.jumpsFound, 0);
  assert.ok(worst(now) < 1.5, `every rate within ${worst(now).toFixed(2)} s/day of the true 8`);
  assert.equal(before.pipeline.settleRestarts, 0);
  assert.ok(worst(before) > 15, `as before, up to ${worst(before).toFixed(1)} s/day out`);
});
