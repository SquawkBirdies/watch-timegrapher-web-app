// Milestone 8 step 5: the amplitude followed over time by a slow filter
// (js/dsp/amplitude-tracker.js), fed with the 10 s blocks each reading of the sounds measures
// (js/dsp/soundstage.js). The filter's own rules are tested on made-up blocks; in the pipeline, the app's simulated lever and
// co-axial have their amplitude changed while they run, as the Simulator's slider does.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AmplitudeTracker, DRIFT_DEG, GATE, DASH_DEG, STALE_SECONDS } from '../js/dsp/amplitude-tracker.js';
import { amplitudeOf, BLOCK_SECONDS, noReading } from '../js/dsp/amplitude.js';
import { Pipeline } from '../js/dsp/pipeline.js';
import { WatchStream, liftSeconds, SIMULATED_LIFT_ANGLE } from '../js/audio/simulator.js';
import { BalanceStream, COAXIAL_LIFT_ANGLE } from '../js/audio/balance.js';

/**
 * @typedef {import('../js/dsp/amplitude.js').LiftBlock} LiftBlock
 * @typedef {import('../js/dsp/pipeline.js').ReadingsEvent} ReadingsEvent
 */

// ---- The filter on its own ---------------------------------------------------------------------

const BPH = 28800;
const LIFT = 52;

/**
 * A block as a reading measures it: the time from unlock to lock that goes with an amplitude,
 * and a scatter that goes with one in degrees.
 * @param {number} k the block's number, 10 s apart
 * @param {number|null} degrees null for a block with no measurement
 * @param {number} [sdDegrees]
 * @returns {LiftBlock}
 */
function block(k, degrees, sdDegrees = 0.8) {
  if (degrees === null) return { start: k * BLOCK_SECONDS, beats: [40, 40], ms: null, sd: null };
  const ms = liftSeconds(degrees, BPH, LIFT) * 1e3;
  return { start: k * BLOCK_SECONDS, beats: [40, 40], ms, sd: (ms * sdDegrees) / degrees };
}

/**
 * Feed the blocks one at a time and say what the filter shows after each, as soon as its block
 * has ended.
 * @param {AmplitudeTracker} track
 * @param {LiftBlock[]} blocks
 */
function after(track, blocks) {
  return blocks.map((b) => {
    track.feed([b], LIFT, BPH);
    return track.value(b.start + BLOCK_SECONDS + 0.5, LIFT, BPH);
  });
}

test('the filter\'s settings are the ones decided: 2 degrees a second, a gate of 3 standard deviations, a dash over 5 degrees, and after 20 s without a block', () => {
  assert.deepEqual([DRIFT_DEG, GATE, DASH_DEG, STALE_SECONDS], [2, 3, 5, 20]);
  assert.ok(Math.abs(amplitudeOf(LIFT, BPH, block(0, 270).ms ?? 0) - 270) < 1e-9);
});

test('steady blocks are followed with an uncertainty a little under each block\'s own: at 2 degrees a second the newest block has most of the weight', () => {
  const track = new AmplitudeTracker();
  assert.deepEqual(track.value(0, LIFT, BPH), { amplitude: null, amplitudeSd: null, why: 'none', until: null });
  const seen = after(track, [270.4, 269.2, 270.9, 269.6, 270.3, 269.8].map((a, k) => block(k, a)));
  for (const v of seen) {
    assert.ok(v.amplitude !== null && v.amplitudeSd !== null && v.why === null);
    assert.ok(Math.abs(v.amplitude - 270) < 1, `${v.amplitude.toFixed(2)} degrees`);
    assert.ok(v.amplitudeSd <= 0.8 + 1e-9 && v.amplitudeSd > 0.7, `±${v.amplitudeSd.toFixed(3)} against ±0.8 a block`);
  }
  // The last value lies far nearer the last block than the mean of all six.
  const last = /** @type {number} */ (seen[seen.length - 1].amplitude);
  assert.ok(Math.abs(last - 269.8) < 0.1, `${last.toFixed(2)}`);
  assert.equal(seen[seen.length - 1].until, 60);
  assert.deepEqual([track.restarts, track.gated], [0, 0]);
});

test('a sudden change is believed once it is seen twice: the first block far off is left out with a dash, and the second, agreeing with it, starts the filter from both', () => {
  const track = new AmplitudeTracker();
  const seen = after(track, [270, 270, 270, 270, 215, 215.6, 215.2].map((a, k) => block(k, a)));
  assert.ok(seen.slice(0, 4).every((v) => v.amplitude !== null && Math.abs(v.amplitude - 270) < 0.5));
  assert.deepEqual([seen[4].amplitude, seen[4].why], [null, 'unsure'], 'the old value is not shown on');
  assert.ok(seen[5].amplitude !== null && Math.abs(seen[5].amplitude - 215.3) < 0.1 && seen[5].why === null, `${seen[5].amplitude}`);
  assert.ok(seen[6].amplitude !== null && Math.abs(seen[6].amplitude - 215.2) < 0.3);
  assert.deepEqual([track.restarts, track.gated], [1, 1]);
});

test('one odd block is left out and the value comes back with the next block that agrees with it; two odd blocks that disagree start nothing', () => {
  const track = new AmplitudeTracker();
  const seen = after(track, [270, 270, 270, 240, 270.5].map((a, k) => block(k, a)));
  assert.deepEqual([seen[3].amplitude, seen[3].why], [null, 'unsure']);
  assert.ok(seen[4].amplitude !== null && Math.abs(seen[4].amplitude - 270.4) < 0.3, `${seen[4].amplitude}`);
  assert.deepEqual([track.restarts, track.gated], [0, 1]);
  const twice = new AmplitudeTracker();
  after(twice, [270, 270, 270, 240, 300].map((a, k) => block(k, a)));
  assert.deepEqual([twice.restarts, twice.gated], [0, 2]);
});

test('of the blocks left out, only the latest is kept, since the next is compared with it alone: an older one that a new block agrees with starts nothing', () => {
  const track = new AmplitudeTracker();
  const blocks = [270, 270, 270, 210, 330, 212, 212.5].map((a, k) => block(k, a));
  const seen = after(track, blocks.slice(0, 6));
  // 212 agrees with 210, two blocks back, but not with 330 before it, so it is left out too.
  assert.ok(seen.slice(3).every((v) => v.amplitude === null && v.why === 'unsure'));
  assert.deepEqual([track.restarts, track.gated], [0, 3]);
  assert.equal(track.leftOut, blocks[5], 'the latest block left out, and none older');
  const [next] = after(track, blocks.slice(6));
  assert.ok(next.amplitude !== null && Math.abs(next.amplitude - 212.25) < 0.1, `${next.amplitude}`);
  assert.deepEqual([track.restarts, track.gated, track.leftOut], [1, 3, null]);
});

test('a block with no measurement leaves a dash until one is measured, and so does a value no block has come for in 20 s', () => {
  const track = new AmplitudeTracker();
  const seen = after(track, [270, 270, null, 270].map((a, k) => block(k, a)));
  assert.deepEqual([seen[2].amplitude, seen[2].why], [null, 'unsure']);
  assert.ok(seen[3].amplitude !== null && seen[3].why === null);
  // The newest block ended at 40 s.
  assert.ok(track.value(40 + STALE_SECONDS - 0.1, LIFT, BPH).amplitude !== null);
  assert.deepEqual([track.value(40 + STALE_SECONDS + 0.1, LIFT, BPH).amplitude, track.value(40 + STALE_SECONDS + 0.1, LIFT, BPH).why], [null, 'stale']);
  // A block of its own too scattered to show is carried with those before it.
  const faint = new AmplitudeTracker();
  const blurred = after(faint, [block(0, 285, 3), block(1, 287, 6.5)]);
  assert.ok(blurred[1].amplitude !== null && /** @type {number} */ (blurred[1].amplitudeSd) < 5, `±${blurred[1].amplitudeSd} from a block of ±6.5`);
  // Cleared, it starts again from nothing.
  track.clear();
  assert.deepEqual(track.value(41, LIFT, BPH), { amplitude: null, amplitudeSd: null, why: 'none', until: null });
});

// ---- In the pipeline ---------------------------------------------------------------------------

/**
 * Stream the app's simulated watch through the pipeline as the app runs it, its amplitude set
 * before each 1024-sample chunk, and keep every readings event. The stage finishes each reading
 * in the block it starts in, so that the result does not depend on the computer.
 * @param {'lever'|'coaxial'} kind
 * @param {number} seconds
 * @param {(t: number) => number} amplitude the amplitude set at each time, in degrees
 */
function simulate(kind, seconds, amplitude) {
  const liftAngle = kind === 'coaxial' ? COAXIAL_LIFT_ANGLE : SIMULATED_LIFT_ANGLE;
  const watch = { bph: kind === 'coaxial' ? 21600 : 28800, rate: 8, beatOffsetMs: 0.4, gain: 3, jitterMs: 0, amplitude: amplitude(0), liftAngle, seed: 1 };
  const sim = kind === 'coaxial' ? new BalanceStream(watch) : new WatchStream(watch);
  const pipeline = new Pipeline(48000, 1, { humHz: 60, escapement: kind, averagingSeconds: 20, liftAngle, sounds: { share: Infinity } });
  /** @type {ReadingsEvent[]} */
  const readings = [];
  for (let i = 0; i < seconds * 48000; i += 1024) {
    sim.amplitude = amplitude(i / 48000);
    for (const e of pipeline.push(sim.next(1024))) if (e.type === 'readings' && e.sounds) readings.push(e);
  }
  return { readings, pipeline };
}

/**
 * When each of the two amplitudes, the filter's on the screen and the minute's, is first within
 * 5 degrees of the new truth after a change, and how long a value more than 5 degrees from the
 * truth stays on the screen after it.
 * @param {ReadingsEvent[]} readings
 * @param {number} at the change
 * @param {number} to the new amplitude
 */
function afterChange(readings, at, to) {
  const later = readings.filter((e) => e.t >= at);
  const filter = later.find((e) => e.sounds && e.sounds.track.amplitude !== null && Math.abs(e.sounds.track.amplitude - to) <= 5);
  const minute = later.find((e) => e.sounds && e.sounds.amplitude !== null && Math.abs(e.sounds.amplitude - to) <= 5);
  const wrong = later.filter((e) => e.sounds && e.sounds.track.amplitude !== null && Math.abs(e.sounds.track.amplitude - to) > 5);
  return { filter: filter ? filter.t - at : Infinity, minute: minute ? minute.t - at : Infinity, wrongUntil: wrong.length ? wrong[wrong.length - 1].t - at : 0 };
}

test('the simulated lever moved from 270 to 215 degrees at 60 s, as on the Simulator\'s slider: the old value goes within 10 s, and the new one is on the screen within 30 s, no later than the minute\'s', () => {
  const { readings, pipeline } = simulate('lever', 120, (t) => (t < 60 ? 270 : 215));
  const lock = readings[0].t;
  const shown = readings.filter((e) => e.sounds && e.sounds.track.amplitude !== null);
  // The first value with the first reading, 15 s after the lock, from one 10 s block.
  assert.ok(shown[0].t < lock + 16.5, `first value ${(shown[0].t - lock).toFixed(1)} s after the lock`);
  for (const e of shown.filter((x) => x.t < 60)) {
    const v = /** @type {number} */ (e.sounds?.track.amplitude);
    assert.ok(Math.abs(v - 270) <= 2, `${v.toFixed(1)} degrees at ${e.t.toFixed(1)} s`);
  }
  const change = afterChange(readings, 60, 215);
  assert.ok(change.wrongUntil <= 10, `a wrong value until ${change.wrongUntil.toFixed(1)} s after the change`);
  assert.ok(change.filter <= 30 && change.filter <= change.minute, `new value ${change.filter.toFixed(1)} s after, the minute's ${change.minute.toFixed(1)} s`);
  for (const e of shown.filter((x) => x.t >= 60 + change.filter)) assert.ok(Math.abs(/** @type {number} */ (e.sounds?.track.amplitude) - 215) <= 2);
  const stage = /** @type {NonNullable<Pipeline['sounds']>} */ (pipeline.sounds);
  assert.equal(stage.track.restarts, 1, 'the filter started again from the two blocks after the change');
});

test('the simulated co-axial moved from 270 to 215 degrees at 60 s: rule B starts the stretch again, the filter with it, and the new value is on the screen within 20 s, where the minute\'s takes over 30 s', () => {
  const { readings, pipeline } = simulate('coaxial', 120, (t) => (t < 60 ? 270 : 215));
  const lock = readings[0].t;
  const shown = readings.filter((e) => e.sounds && e.sounds.track.amplitude !== null);
  assert.ok(shown[0].t < lock + 22, `first value ${(shown[0].t - lock).toFixed(1)} s after the lock`);
  for (const e of shown.filter((x) => x.t < 60)) {
    const v = /** @type {number} */ (e.sounds?.track.amplitude);
    assert.ok(Math.abs(v - 270) <= 5, `${v.toFixed(1)} degrees at ${e.t.toFixed(1)} s`);
  }
  assert.ok(readings.some((e) => e.t > 60 && e.t < 70 && e.sounds && e.sounds.track.why === 'changed'), 'a dash while the stretch starts again');
  const change = afterChange(readings, 60, 215);
  assert.ok(change.wrongUntil <= 10, `a wrong value until ${change.wrongUntil.toFixed(1)} s after the change`);
  assert.ok(change.filter <= 20 && change.minute > 30, `new value ${change.filter.toFixed(1)} s after, the minute's ${change.minute.toFixed(1)} s`);
  const stage = /** @type {NonNullable<Pipeline['sounds']>} */ (pipeline.sounds);
  assert.equal(stage.track.restarts, 0, 'no restart of its own: it started afresh with the stretch');
});

test('a simulated lever whose amplitude swings by 15 degrees either way once a minute: the filter keeps more than half the swing, about 12 s behind, where the minute keeps under a fifth', () => {
  const swing = (/** @type {number} */ t) => 285 + 15 * Math.sin((2 * Math.PI * t) / 60);
  const { readings, pipeline } = simulate('lever', 150, swing);
  /**
   * The share of the swing a series of values keeps, and how far behind it is, from a sine of
   * the known period fitted by least squares.
   * @param {[number, number][]} points time and value, once a second
   */
  const fit = (points) => {
    const w = (2 * Math.PI) / 60;
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const b = [0, 0, 0];
    for (const [t, v] of points) {
      const x = [1, Math.sin(w * t), Math.cos(w * t)];
      for (let i = 0; i < 3; i++) {
        b[i] += x[i] * v;
        for (let j = 0; j < 3; j++) S[i][j] += x[i] * x[j];
      }
    }
    const M = S.map((r, i) => [...r, b[i]]);
    for (let i = 0; i < 3; i++) {
      const p = M[i][i];
      for (let j = i; j < 4; j++) M[i][j] /= p;
      for (let k = 0; k < 3; k++) {
        if (k === i) continue;
        const q = M[k][i];
        for (let j = i; j < 4; j++) M[k][j] -= q * M[i][j];
      }
    }
    return { kept: Math.hypot(M[1][3], M[2][3]) / 15, behind: -Math.atan2(M[2][3], M[1][3]) / w };
  };
  /** @param {(e: ReadingsEvent) => number|null} value */
  const once = (value) => {
    /** @type {[number, number][]} */
    const points = [];
    let i = 0;
    for (let t = 30; t <= 150; t++) {
      while (i + 1 < readings.length && readings[i + 1].t <= t) i++;
      const v = value(readings[i]);
      if (v !== null) points.push([t, v]);
    }
    return points;
  };
  const filter = fit(once((e) => (e.sounds ? e.sounds.track.amplitude : null)));
  const minute = fit(once((e) => (e.sounds ? e.sounds.amplitude : null)));
  assert.ok(filter.kept > 0.5 && filter.kept < 1.1 && filter.behind > 5 && filter.behind < 20, `filter keeps ${filter.kept.toFixed(2)}, ${filter.behind.toFixed(1)} s behind`);
  assert.ok(minute.kept < 0.2, `the minute keeps ${minute.kept.toFixed(2)}`);
  const stage = /** @type {NonNullable<Pipeline['sounds']>} */ (pipeline.sounds);
  assert.deepEqual([stage.track.restarts, stage.track.gated], [0, 0], 'a swing is followed, not taken for a change');
});

test('readings spread over the audio as slowly as on a phone leave no dash while they keep coming, though a block can be 30 s old when its reading reports; once readings stop being made, the value goes after 20 s, with their reason', () => {
  // The Simulator's lever with every sound lined up, as each reading of Lawrence's ETA was on
  // 2 December, spread by a clock the test keeps on which every step of a reading takes 4 ms:
  // each reading then takes about 9 s of audio, as about 8 s on his iPhone. Until the fix the
  // dash after 20 s without a block came again and again, 26 times in these 93 reports, and
  // gave "readings too scattered".
  const sim = new WatchStream({ bph: 28800, rate: 8, beatOffsetMs: 0.4, gain: 3, amplitude: 270, liftAngle: SIMULATED_LIFT_ANGLE, seed: 1 });
  let ms = 0;
  const pipeline = new Pipeline(48000, 1, { liftAngle: SIMULATED_LIFT_ANGLE, sounds: { share: 0.5, clock: () => (ms += 4), reading: { lineUp: 'always' } } });
  /** @type {ReadingsEvent[]} */
  const readings = [];
  for (let i = 0; i < 120 * 48000; i += 1024) {
    ms += (1024 / 48000) * 1e3;
    for (const e of pipeline.push(sim.next(1024))) if (e.type === 'readings' && e.sounds) readings.push(e);
  }
  const stage = /** @type {NonNullable<Pipeline['sounds']>} */ (pipeline.sounds);
  const load = stage.load();
  assert.ok(load.lastAudioSeconds !== null && load.lastAudioSeconds > 8, `a reading spread over ${load.lastAudioSeconds} s`);
  const followed = readings.filter((e) => e.sounds && e.sounds.track.until !== null);
  const ages = followed.map((e) => e.t - /** @type {number} */ (e.sounds?.track.until));
  assert.ok(Math.max(...ages) > STALE_SECONDS + 5, `blocks up to ${Math.max(...ages).toFixed(1)} s old`);
  for (const e of followed) {
    const t = /** @type {NonNullable<ReadingsEvent['sounds']>} */ (e.sounds).track;
    // Each within 3 times its own uncertainty of the truth: 267.8 to 269.5 at about ±0.8.
    assert.ok(t.amplitude !== null && t.amplitudeSd !== null && Math.abs(t.amplitude - 270) <= 3 * t.amplitudeSd, `at ${e.t.toFixed(1)} s: ${t.amplitude} ±${t.amplitudeSd} (${t.why})`);
  }
  // Readings then stop being made: a reading that finds no unlock is reported, and 25 s later
  // the value has gone, with that reason.
  const window = /** @type {[number, number]} */ (/** @type {NonNullable<ReadingsEvent['sounds']>} */ (readings[readings.length - 1].sounds).window);
  stage.publish(noReading(28800, SIMULATED_LIFT_ANGLE, [40, 40], 'lost-unlock'), window, 0, 0);
  const until = /** @type {number} */ (stage.track.value(0, SIMULATED_LIFT_ANGLE, 28800).until);
  stage.now = Math.ceil((until + STALE_SECONDS - 1) * stage.fe);
  assert.ok(stage.report(false, false).track.amplitude !== null, 'still shown within 20 s of the newest block');
  stage.now = Math.ceil((until + STALE_SECONDS + 5) * stage.fe);
  const gone = stage.report(false, false).track;
  assert.deepEqual([gone.amplitude, gone.why], [null, 'lost-unlock']);
});
