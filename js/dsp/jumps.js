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
// After either, the rate waits for `RESTART_HOLD_SECONDS` of beats, as a new lock does.
//
// The limits were set on Lawrence's recordings and captures and on simulated watches, on
// 1 December 2026 (the investigation's issue 40). The jump search finds 2.3 to 3.0 ms on that
// capture, and at most 1.45 ms on the five-minute capture of a Mitoma whose rate swings by tens
// of seconds a day within seconds; at 1 ms it restarted falsely on the Mitoma five times. Without
// the standard errors, the check after a new lock restarted on the Omega's faint Voice Memos
// recording, whose timestamps scatter by about 1 ms.

import { median, robustSd } from './mathutil.js';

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
 * The likeliest place where a line of timestamps jumps: at every split leaving `minEach` points
 * on each side, a line whose slope may change at the split and which may jump there is fitted,
 * with Tukey's biweight against stray timestamps, and the split whose jump is the most
 * significant is returned. A split where the weighting keeps fewer than `MIN_KEPT` timestamps on
 * either side is not judged.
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
  let x0 = 0;
  for (let i = 0; i < n; i++) x0 += x[i];
  x0 /= n;
  const w = new Float64Array(n).fill(1);
  const r = new Float64Array(n);
  /** @type {{at: number, jump: number, z: number}|null} */
  let best = null;
  for (let s = minEach; s <= n - minEach; s++) {
    w.fill(1);
    const xs = (x[s - 1] + x[s]) / 2 - x0;
    let jump = 0;
    let z = 0;
    for (let it = 0; it < ITERATIONS; it++) {
      // Normal equations for the columns 1, x, the change of slope and the jump.
      const m = [0, 1, 2, 3].map(() => new Float64Array(5));
      for (let i = 0; i < n; i++) {
        const wi = w[i] * w[i];
        const xi = x[i] - x0;
        const after = i >= s ? 1 : 0;
        const f = [1, xi, after * (xi - xs), after];
        for (let p = 0; p < 4; p++) {
          for (let q = 0; q < 4; q++) m[p][q] += wi * f[p] * f[q];
          m[p][4] += wi * f[p] * y[i];
        }
      }
      const fit = solve4(m);
      if (!fit) break;
      for (let i = 0; i < n; i++) {
        const xi = x[i] - x0;
        const after = i >= s ? 1 : 0;
        r[i] = y[i] - (fit.c[0] + fit.c[1] * xi + fit.c[2] * after * (xi - xs) + fit.c[3] * after);
      }
      const sd = robustSd(r) + 1e-12;
      for (let i = 0; i < n; i++) {
        const u = r[i] / (4.685 * sd);
        w[i] = Math.abs(u) < 1 ? (1 - u * u) * (1 - u * u) : 0;
      }
      jump = fit.c[3];
      z = Math.abs(jump) / (sd * Math.sqrt(Math.max(fit.jumpVar, 1e-300)));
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

/**
 * Solve four normal equations given as rows [a0, a1, a2, a3, b], by Gauss-Jordan elimination
 * with partial pivoting, and give the variance factor of the last unknown: element (3, 3) of the
 * inverse of the matrix.
 * @param {Float64Array[]} m four rows, changed in place
 * @returns {{c: number[], jumpVar: number}|null} null when the equations are singular
 */
function solve4(m) {
  // The inverse's last column, solved alongside, gives its element (3, 3).
  const e = [0, 0, 0, 1];
  const a = m.map((row, i) => [row[0], row[1], row[2], row[3], row[4], e[i]]);
  for (let c = 0; c < 4; c++) {
    let pivot = c;
    for (let k = c + 1; k < 4; k++) if (Math.abs(a[k][c]) > Math.abs(a[pivot][c])) pivot = k;
    if (!(Math.abs(a[pivot][c]) > 1e-300)) return null;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const v = a[c][c];
    for (let k = 0; k < 6; k++) a[c][k] /= v;
    for (let k = 0; k < 4; k++) {
      if (k === c) continue;
      const f = a[k][c];
      if (f !== 0) for (let q = 0; q < 6; q++) a[k][q] -= f * a[c][q];
    }
  }
  return { c: a.map((row) => row[4]), jumpVar: a[3][5] };
}
