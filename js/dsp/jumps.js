// When the rate's stretch of beats starts again: issue 40 of the investigation.
//
// A beat's timestamp is the moment a reference point of its sound arrives. When the sound itself
// changes, the timestamps can move to another of the beat's sounds, milliseconds away, though the
// watch runs on as before. While Lawrence Fan's Omega 3861 settled after being set back down by
// the phone on 30 November 2026, the first sound of its beats all but vanished, so the lock found
// again timed them on a sound 2 to 3.5 ms later in the beat; when the first sound came back, the
// timestamps moved to it. The rate is a line through the stretch of beats since the lock, and it
// took the jump for a change of rate: −13.69 s/day, then +29.97 ± 2.36, for 14 s, against about
// +0.2 once settled.
//
// Two checks start the stretch again, as at a new lock, in the pipeline's readings:
//
//  - a jump: every timed beat type's confident timestamps jump the same way at one place in the
//    stretch, by at least `JUMP_MS` and `JUMP_Z` standard errors, the slope free to change there,
//    so that a watch whose rate changes, with no jump in its timing, is not taken for one;
//  - a new lock whose beats do not agree with it: once each beat type has `SETTLE_TIMESTAMPS`
//    confident timestamps after the lock, those of one type lie off the line through the lock's
//    own beats by at least `SETTLE_MS` and `SETTLE_Z` standard errors.
//
// After either, the rate waits for `RESTART_HOLD_SECONDS` of beats, as a new lock does. A jump
// also starts again the stretch that stage 10 reads the sounds inside the beats from
// (js/dsp/soundstage.js): each sound is read at its place from the beat's timestamp, and beats
// timed on two different sounds do not average into one. A new lock needs nothing more there,
// since its stage reads only beats heard after the lock was confirmed.
//
// The limits were set on Lawrence's recordings and captures and on simulated watches, on
// 1 December 2026 (the investigation's issue 40). The jump search finds 2.3 to 3.0 ms on that
// capture, and at most 1.45 ms on the five-minute capture of a Mitoma whose rate swings by tens
// of seconds a day within seconds; at 1 ms it restarted falsely on the Mitoma five times. Without
// the standard errors, the check after a new lock restarted on the Omega's faint Voice Memos
// recording, whose timestamps scatter by about 1 ms.

import { median, medianInPlace } from './mathutil.js';

/** Smallest jump that starts the stretch again, in milliseconds. */
export const JUMP_MS = 2;
/** Fewest standard errors of the jump for it to count. */
export const JUMP_Z = 6;
/** Fewest confident timestamps on each side of a jump. */
export const JUMP_MIN = 6;
/** Farthest apart the beat types' jumps may lie for them to count as one, in seconds. */
export const JUMP_SPREAD_SECONDS = 1;
/** Confident timestamps of each beat type after a new lock that are compared with its line. */
export const SETTLE_TIMESTAMPS = 4;
/** Smallest distance from the lock's line that counts as disagreeing, in milliseconds. */
export const SETTLE_MS = 1;
/** Fewest standard errors of that distance for it to count. */
export const SETTLE_Z = 3;
/** Audio the restarted stretch must hold before the rate is shown again, in seconds. */
export const RESTART_HOLD_SECONDS = 4;

/** Iterations of the reweighting that keeps a timestamp taken on a wrong sound from counting. */
const ITERATIONS = 4;
/**
 * Fewest timestamps on each side of a split that the reweighting must keep for the split to be
 * judged. Where stray timestamps leave fewer, the line after the split rests on one or two
 * points and its jump means nothing: with one timestamp in ten 3 ms out, such a split read a
 * jump of 144 ms.
 */
const MIN_KEPT = 4;

/**
 * A straight line through the points `from` to `to`, each weighted by the square of its weight:
 * its value at `x = at`, its slope, and the variance of that value in units of the points' own.
 * The values are taken from `base`, so that timestamps counted from the start of a long session
 * do not cost the fit its last digits.
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @param {Float64Array} w
 * @param {number} from first point
 * @param {number} to one past the last point
 * @param {number} at
 * @param {number} base
 * @returns {{value: number, slope: number, variance: number}|null} `value` above `base`; null
 *   when the weights leave the line undetermined: no two points with weight at different `x`
 */
function weightedLine(x, y, w, from, to, at, base) {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let sy = 0;
  let sxy = 0;
  for (let i = from; i < to; i++) {
    const wi = w[i] * w[i];
    const u = x[i] - at;
    s0 += wi;
    s1 += wi * u;
    s2 += wi * u * u;
    const v = y[i] - base;
    sy += wi * v;
    sxy += wi * u * v;
  }
  const det = s0 * s2 - s1 * s1;
  if (!(det > 1e-12 * s0 * s2)) return null;
  return { value: (s2 * sy - s1 * sxy) / det, slope: (s0 * sxy - s1 * sy) / det, variance: s2 / det };
}

/**
 * 1.4826 times the median distance of the values from their median, as `robustSd` gives it,
 * without making new arrays: the jump search asks for it at every split and iteration.
 * @param {Float64Array} values
 * @param {Float64Array} scratch as long as `values`
 * @returns {number}
 */
function scatterOf(values, scratch) {
  const n = values.length;
  scratch.set(values);
  const m = medianInPlace(scratch, n);
  for (let i = 0; i < n; i++) scratch[i] = Math.abs(values[i] - m);
  return 1.4826 * medianInPlace(scratch, n);
}

/**
 * The likeliest place where a line of timestamps jumps: at every split leaving `minEach` points
 * on each side, a line whose slope may change at the split and which may jump there is fitted,
 * with Tukey's biweight against stray timestamps, and the split whose jump is the most
 * significant is returned. A split where the weighting keeps fewer than `MIN_KEPT` timestamps on
 * either side is not judged.
 *
 * A line that may change its slope and jump at the split is two lines, one through the points
 * on each side, and the jump is how far apart they are at the split. Until 2 December 2026 the
 * two were solved as one set of four equations, with new arrays for every point: on a computer
 * the search took 19 ms for the 240 timestamps that a beat type has in 60 s at 28,800 vph, once
 * a second for each type. Fitted as two lines it gives the same jump in 7 ms. It still grows
 * with the square of the number of timestamps.
 *
 * Where the reweighting leaves one side resting on a single timestamp, that side has no line,
 * and the split is not judged. The four equations had no solution there either, but their
 * elimination did not notice and went on from numbers without meaning. Of 3,000 made-up
 * stretches of 60 timestamps with one in ten 3 ms out and no jump, it gave 12 a significance
 * over a million, with jumps of up to 16,859 ms, and found a jump in 19; as two lines, in 9.
 * @param {ArrayLike<number>} x beat numbers, in order
 * @param {ArrayLike<number>} y timestamps
 * @param {number} [minEach]
 * @returns {{at: number, jump: number, z: number}|null} `at`, the index of the first point after
 *   the jump; `jump`, its size in the units of `y`; `z`, its size in standard errors. null with
 *   too few points.
 */
export function lineJump(x, y, minEach = JUMP_MIN) {
  const n = x.length;
  if (n < 2 * minEach) return null;
  const w = new Float64Array(n);
  const r = new Float64Array(n);
  const scratch = new Float64Array(n);
  /** @type {{at: number, jump: number, z: number}|null} */
  let best = null;
  for (let s = minEach; s <= n - minEach; s++) {
    w.fill(1);
    const xs = (x[s - 1] + x[s]) / 2;
    const base = y[s - 1];
    let jump = 0;
    let z = 0;
    for (let it = 0; it < ITERATIONS; it++) {
      const before = weightedLine(x, y, w, 0, s, xs, base);
      const after = weightedLine(x, y, w, s, n, xs, base);
      if (!before || !after) break;
      for (let i = 0; i < s; i++) r[i] = y[i] - base - (before.value + before.slope * (x[i] - xs));
      for (let i = s; i < n; i++) r[i] = y[i] - base - (after.value + after.slope * (x[i] - xs));
      const sd = scatterOf(r, scratch) + 1e-12;
      for (let i = 0; i < n; i++) {
        const u = r[i] / (4.685 * sd);
        w[i] = Math.abs(u) < 1 ? (1 - u * u) * (1 - u * u) : 0;
      }
      jump = after.value - before.value;
      z = Math.abs(jump) / (sd * Math.sqrt(Math.max(before.variance + after.variance, 1e-300)));
    }
    let keptBefore = 0;
    let keptAfter = 0;
    for (let i = 0; i < n; i++) if (w[i] > 0) i < s ? keptBefore++ : keptAfter++;
    if (keptBefore < MIN_KEPT || keptAfter < MIN_KEPT) continue;
    if (!best || z > best.z) best = { at: s, jump, z };
  }
  return best;
}

/**
 * How far timestamps after a new lock lie from the line through the lock's own beats, and
 * whether that counts as disagreeing: by at least `limit` and `SETTLE_Z` standard errors, made of
 * the line's uncertainty where they lie and its scatter over their number.
 * @param {{at: (n: number) => number, varAt: (n: number) => number, sd: number}} line
 * @param {number[]} ns beat numbers of the timestamps
 * @param {number[]} ps the timestamps, in the line's units
 * @param {number} limit the smallest distance that counts, in the line's units
 * @returns {{offset: number, z: number, disagrees: boolean}}
 */
export function lineDisagreement(line, ns, ps, limit) {
  const offsets = ps.map((p, i) => p - line.at(ns[i]));
  const offset = median(offsets);
  const middle = ns[Math.floor(ns.length / 2)];
  const sd = Math.sqrt(line.varAt(middle) + (line.sd * line.sd) / ns.length) + 1e-12;
  const z = Math.abs(offset) / sd;
  return { offset, z, disagrees: Math.abs(offset) >= limit && z >= SETTLE_Z };
}
