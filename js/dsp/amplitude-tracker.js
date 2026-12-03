// Milestone 8 step 5: the amplitude followed over time with a slow Kalman filter, a port of
// `run_filter` in tools/prototype/coaxial/track.py, settings decided on 18 November 2026 and
// how it is fed on 1 December (the co-axial investigation's log 200 and its decisions table).
//
// The unlock is too faint to time in a single beat, so nothing corrects the amplitude beat by
// beat. One level up, each reading of the sounds (js/dsp/soundstage.js) measures the 10 s blocks
// of beats completed since the last against its own averaged beat: each block's mean time from
// unlock to lock, with a scatter from drawing the block's beats again (`liftBlocks` in
// js/dsp/amplitude.js). The filter follows that time from block to block:
//
//   state        t, the mean time from unlock to lock over the two beats, in milliseconds
//   model        t moves by w between blocks, w ~ N(0, q * seconds between them),
//                q = (DRIFT_DEG * milliseconds per degree)^2
//   measurement  a block's time z = t + v, v ~ N(0, its own scatter^2)
//
// and the amplitude is the usual formula applied to t. A block further than GATE standard
// deviations from the filter is left out, but when two measured blocks running are left out and
// agree with each other, the filter starts again from them: a sudden change is believed once it
// has been seen twice. A dash stands in for the value while the filter's own uncertainty is over
// DASH_DEG, as after a block with no measurement, and when no block has come for STALE_SECONDS.
//
// At 2 degrees a second the filter gives the newest block most of the weight. Compared on 1
// December with each block shown alone, it shows a faint co-axial's value 81% of the time against
// 66%, by carrying a block whose own scatter is over DASH_DEG with those before it, at the cost of
// believing some sudden changes one block later.

import { BLOCK_SECONDS, amplitudeOf } from './amplitude.js';

/**
 * @typedef {import('./amplitude.js').LiftBlock} LiftBlock
 */

/**
 * How far the amplitude may wander in a second, in degrees: the filter's q. At 1 it kept a third
 * of a co-axial's ±15° swing once a minute and held a wrong value for 29 s after a step; at 4 it
 * followed as at 2 with more dashes. The same at every sensitivity setting (decided on 1
 * December 2026).
 */
export const DRIFT_DEG = 2;
/** A block further than this many standard deviations from the filter is left out. */
export const GATE = 3;
/** A dash rather than the value while the filter's own uncertainty is over this, in degrees. */
export const DASH_DEG = 5;
/**
 * A dash when the newest block measured ended this long ago, in seconds, and readings have
 * stopped being made (js/dsp/soundstage.js decides that): no block has come to say whether the
 * value still holds. In track.py a block with no measurement raises the uncertainty over
 * DASH_DEG at once; here a block that a reading could not measure is tried again by the next, so
 * the time stands in for it. While readings are made, a block can be older than this when its
 * reading reports, as on a phone: since 2 December 2026 that leaves no dash.
 */
export const STALE_SECONDS = 20;

/**
 * What the filter has to show.
 * @typedef {Object} TrackValue
 * @property {number|null} amplitude in degrees; null for a dash
 * @property {number|null} amplitudeSd the filter's own uncertainty, in degrees; null with it
 * @property {'none'|'unsure'|'stale'|null} why `none` before any block was measured, `unsure`
 *   while the uncertainty is over DASH_DEG, `stale` when no block has come for STALE_SECONDS;
 *   null with a value
 * @property {number|null} until the end of the newest block measured, in seconds from the start
 *   of the audio
 */

/**
 * The slow filter that follows the time from unlock to lock from one 10 s block to the next,
 * and gives the amplitude that goes with it. The top of this file gives its model.
 */
export class AmplitudeTracker {
  constructor() {
    /** @type {number|null} the time from unlock to lock, in milliseconds */
    this.state = null;
    /** @type {number} its variance */
    this.variance = 0;
    /** @type {number|null} middle of the latest block taken, in seconds */
    this.lastMid = null;
    /**
     * The latest measured block the gate left out, since the last one used: the next block is
     * compared with it alone, so no older one is kept.
     * @type {LiftBlock|null}
     */
    this.leftOut = null;
    /** Times the filter started again from two blocks left out, for the tests and the diagnostics. */
    this.restarts = 0;
    /** Measured blocks left out by the gate. */
    this.gated = 0;
  }

  /** Forget everything: a new lock, a restart of the stretch, or another lift angle. */
  clear() {
    this.state = null;
    this.variance = 0;
    this.lastMid = null;
    this.leftOut = null;
  }

  /**
   * Take the blocks a reading measured, in order of time.
   * @param {LiftBlock[]} blocks
   * @param {number} liftAngle in degrees
   * @param {number} bph
   */
  feed(blocks, liftAngle, bph) {
    for (const b of blocks) {
      const mid = b.start + 0.5 * BLOCK_SECONDS;
      if (this.state !== null) {
        // One degree of amplitude in milliseconds of unlock-to-lock time, near the state: the
        // time is close to inversely proportional to the amplitude.
        const msPerDeg = this.state / amplitudeOf(liftAngle, bph, this.state);
        this.variance += (DRIFT_DEG * msPerDeg) ** 2 * (this.lastMid === null ? BLOCK_SECONDS : Math.max(0, mid - this.lastMid));
      }
      this.lastMid = mid;
      if (b.ms === null || b.sd === null) continue;
      const r = b.sd ** 2;
      if (this.state === null) {
        this.state = b.ms;
        this.variance = r;
      } else if (Math.abs(b.ms - this.state) <= GATE * Math.sqrt(this.variance + r)) {
        const gain = this.variance / (this.variance + r);
        this.state += gain * (b.ms - this.state);
        this.variance *= 1 - gain;
        this.leftOut = null;
      } else {
        // Two blocks running that the gate leaves out and that agree start the filter again
        // from them: a sudden change is believed once it is seen twice.
        const x = this.leftOut;
        if (x && x.ms !== null && x.sd !== null && Math.abs(x.ms - b.ms) <= GATE * Math.hypot(x.sd, b.sd)) {
          const w = [1 / x.sd ** 2, 1 / b.sd ** 2];
          this.state = (w[0] * x.ms + w[1] * b.ms) / (w[0] + w[1]);
          this.variance = 1 / (w[0] + w[1]);
          this.leftOut = null;
          this.restarts++;
        } else {
          this.leftOut = b;
          this.gated++;
        }
      }
    }
  }

  /**
   * The value to show.
   * @param {number} now seconds from the start of the audio
   * @param {number} liftAngle in degrees
   * @param {number} bph
   * @returns {TrackValue}
   */
  value(now, liftAngle, bph) {
    const until = this.lastMid === null ? null : this.lastMid + 0.5 * BLOCK_SECONDS;
    if (this.state === null) return { amplitude: null, amplitudeSd: null, why: 'none', until };
    const amplitude = amplitudeOf(liftAngle, bph, this.state);
    // The uncertainty in degrees that goes with the time's, by the same proportion.
    const sd = (amplitude * Math.sqrt(this.variance)) / this.state;
    if (sd > DASH_DEG) return { amplitude: null, amplitudeSd: null, why: 'unsure', until };
    if (until !== null && now - until > STALE_SECONDS) return { amplitude: null, amplitudeSd: null, why: 'stale', until };
    return { amplitude, amplitudeSd: sd, why: null, until };
  }
}
