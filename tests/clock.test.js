// The audio's speed against the phone's clock, as the audio diagnostic measures it: made-up chunk
// arrivals from an input whose clock is known, late by varying amounts as a busy page delivers
// them.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ClockCheck, DAY_STEP_MS, DaySteps, MIN_STRETCHES, STRETCH_SECONDS } from '../js/audio/clock.js';
import { seededRandom } from '../js/dsp/mathutil.js';

const RATE = 48000;
const CHUNK = 4096;

/**
 * Feed a clock check the arrivals of chunks from an input that brings `ppm` more samples a
 * second than it says. Each chunk arrives once the input buffer holding its last frame is in
 * (`io` frames a buffer), a few milliseconds late at random, sometimes far later while the page
 * draws, and the phone's clock is read to the millisecond.
 * @param {{ppm: number, seconds: number, seed?: number, io?: number, busy?: [number, number][],
 *   pause?: {at: number, seconds: number}}} o busy: stretches of phone time, in seconds, during which
 *   nothing arrives until their end; pause: the audio stops while the phone's clock runs on
 */
function arrivals(o) {
  const random = seededRandom(o.seed ?? 1);
  const io = o.io ?? 480;
  const rate = RATE * (1 + o.ppm * 1e-6);
  const check = new ClockCheck(RATE);
  /** @type {(import('../js/audio/clock.js').ClockEstimate|null)[]} */
  const at = [];
  for (let frames = CHUNK; frames <= o.seconds * RATE; frames += CHUNK) {
    let t = (Math.ceil(frames / io) * io) / rate + 0.003 - 0.002 * Math.log(1 - random());
    if (random() < 0.05) t += 0.03 + 0.17 * random();
    if (o.pause && frames / RATE > o.pause.at) t += o.pause.seconds;
    for (const [from, to] of o.busy ?? []) if (t > from && t < to) t = to + 0.001 * random();
    check.add(frames, 5000 + Math.floor(t * 1000));
    if (frames % (10 * RATE) < CHUNK) at.push(check.estimate());
  }
  return { check, final: check.estimate(), at };
}

test('an input clock 86 ppm fast is measured within its stated uncertainty from a minute of chunks, and makes rates read 7.4 s/day low', () => {
  const z = [];
  for (let seed = 1; seed <= 24; seed++) {
    const { final } = arrivals({ ppm: 86, seconds: 60, seed });
    assert.ok(final);
    z.push((final.ppm - 86) / final.ppmSd);
    assert.ok(Math.abs(z[z.length - 1]) < 3.5, `seed ${seed}: ${final.ppm.toFixed(1)} ± ${final.ppmSd.toFixed(1)} ppm`);
    assert.ok(final.ppmSd < 15, `seed ${seed}: ± ${final.ppmSd.toFixed(1)} ppm`);
    assert.ok(Math.abs(final.rateEffect + final.ppm * 0.0864) < 1e-9);
    assert.ok(Math.abs(final.samplesPerSecond - RATE * (1 + final.ppm * 1e-6)) < 1e-6);
  }
  const rms = Math.sqrt(z.reduce((a, v) => a + v * v, 0) / z.length);
  assert.ok(rms > 0.5 && rms < 1.6, `error over stated uncertainty ${rms.toFixed(2)} rms`);
  const { final } = arrivals({ ppm: 86, seconds: 300 });
  assert.ok(final && Math.abs(final.ppm - 86) < 3 && final.ppmSd < 2, `${final?.ppm} ± ${final?.ppmSd}`);
  assert.ok(final && Math.abs(final.rateEffect + 7.43) < 0.3, `${final?.rateEffect}`);
});

test('a slow input clock reads below zero, and one that keeps time reads zero within its uncertainty', () => {
  const slow = arrivals({ ppm: -50, seconds: 60, io: 1024 }).final;
  assert.ok(slow && slow.ppm < 0 && Math.abs(slow.ppm + 50) < 3 * slow.ppmSd, `${slow?.ppm} ± ${slow?.ppmSd}`);
  assert.ok(slow && slow.rateEffect > 0);
  for (let seed = 1; seed <= 6; seed++) {
    const exact = arrivals({ ppm: 0, seconds: 60, seed }).final;
    assert.ok(exact && Math.abs(exact.ppm) < 3 * exact.ppmSd, `seed ${seed}: ${exact?.ppm} ± ${exact?.ppmSd}`);
  }
});

test('nothing is estimated before five stretches of audio, and the uncertainty narrows as they come', () => {
  const { at } = arrivals({ ppm: 86, seconds: 60 });
  const check = new ClockCheck(RATE);
  for (let frames = CHUNK; frames < (MIN_STRETCHES * STRETCH_SECONDS - 0.5) * RATE; frames += CHUNK) check.add(frames, (1000 * frames) / RATE);
  assert.equal(check.estimate(), null);
  const sds = at.filter((e) => e !== null).map((e) => /** @type {NonNullable<typeof e>} */ (e).ppmSd);
  assert.ok(sds.length >= 5);
  assert.ok(sds[sds.length - 1] < sds[0] / 5, sds.map((v) => v.toFixed(1)).join(' '));
});

test('stretches the page was busy through, its earliest chunk late too, are left out rather than bending the line', () => {
  // The first and last cover a whole stretch of audio; the middle one leaves each stretch a
  // chunk or two on time, which is all the stretch needs.
  const busy = [[12, 15.5], [31, 33.8], [47, 50.2]];
  const z = [];
  for (let seed = 1; seed <= 8; seed++) {
    const { final } = arrivals({ ppm: 86, seconds: 60, seed, busy: /** @type {[number, number][]} */ (busy) });
    assert.ok(final && final.lateStretches >= 2 && final.breaks === 0, `seed ${seed}: ${final?.lateStretches} left out, ${final?.breaks} breaks`);
    z.push(Math.abs((final.ppm - 86) / final.ppmSd));
  }
  assert.ok(Math.max(...z) < 3.5, z.map((v) => v.toFixed(1)).join(' '));
});

test('a pause in the audio while the phone keeps time starts the line again with the same slope, as does a break the page asks for', () => {
  const { final } = arrivals({ ppm: 86, seconds: 120, pause: { at: 50, seconds: 10 } });
  assert.ok(final && final.breaks === 1, `${final?.breaks} breaks`);
  assert.ok(Math.abs(final.ppm - 86) < 3 * final.ppmSd && final.ppmSd < 10, `${final.ppm} ± ${final.ppmSd}`);
  const check = new ClockCheck(RATE);
  check.break();
  assert.equal(check.breaks, 0, 'a break before any audio starts nothing');
  for (let frames = CHUNK; frames <= 20 * RATE; frames += CHUNK) check.add(frames, (1000 * frames) / RATE);
  check.break();
  for (let frames = 20 * RATE + CHUNK; frames <= 40 * RATE; frames += CHUNK) check.add(frames, 60000 + (1000 * frames) / RATE);
  const e = check.estimate();
  assert.ok(e && e.breaks === 1 && Math.abs(e.ppm) < 0.1, `${e?.ppm} with ${e?.breaks} breaks`);
});

test('the time of day set during a run, by 40 ms or by 3, is seen as a step, while two clocks 100 ppm apart and read to the millisecond are not', () => {
  const steps = new DaySteps();
  const random = seededRandom(3);
  /** @type {number[]} */
  const set = [];
  let shift = 0;
  for (let k = 0; k < 2000; k++) {
    const page = 1000 + k * 85.333 + 2 * random();
    if (k === 700) shift += 40;
    if (k === 1500) shift -= 3;
    const day = 1.7e12 + Math.floor(page * (1 + 100e-6) + shift + random());
    if (steps.note(Math.floor(page * 1000) / 1000, day)) set.push(k);
  }
  assert.deepEqual(set, [700, 1500]);
  assert.equal(steps.steps, 2);
  assert.ok(steps.largest > 39 && steps.largest < 41, `${steps.largest}`);
  assert.ok(DAY_STEP_MS < 3);
});

test('the page\'s clock read against the time of day as if it were audio gives how far the two run apart', () => {
  // The page's clock 15 ppm slow against the time of day, both read to the millisecond, once
  // for each chunk as it arrives.
  const check = new ClockCheck(RATE);
  const random = seededRandom(4);
  for (let k = 1; k <= 700; k++) {
    const day = k * 85.333 + 40 * random() * (random() < 0.05 ? 1 : 0.05);
    const page = Math.floor(day * (1 - 15e-6) * 1000) / 1000;
    check.add((page / 1000) * RATE, 1.7e12 + Math.floor(day));
  }
  const e = check.estimate();
  assert.ok(e && Math.abs(e.ppm + 15) < 3 * e.ppmSd && e.ppmSd < 3, `${e?.ppm} ± ${e?.ppmSd}`);
});
