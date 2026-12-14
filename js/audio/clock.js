// How fast the audio really comes, by the phone's own clock. The app times a watch by counting
// samples at the rate the audio says it has, so an input whose clock runs fast or slow makes
// every rate read low or high by the same amount. On 13 December a RØDE USB-C microphone read
// Lawrence's Omega 7.4 s/day slower than the iPhone's own microphone did minutes later: its
// samples came about 86 parts per million faster than the 48,000 a second they claimed.
//
// The page notes when each chunk of audio arrives. Chunks arrive late by an amount that varies,
// and only ever late, so each stretch of audio is judged by its earliest chunk, and a straight
// line through those earliest arrivals gives the audio's speed against the phone's clock.

/** Seconds of audio in each stretch whose earliest chunk is kept. */
export const STRETCH_SECONDS = 2;

/** Stretches needed before there is an estimate. */
export const MIN_STRETCHES = 5;

/**
 * A change in a stretch's earliest lateness bigger than this, in seconds, means the two clocks
 * were parted, as when the audio stops while the phone's time goes on: the line starts again
 * from there, keeping its slope.
 */
export const BREAK_SECONDS = 0.5;

/** Seconds per day of rate per part per million of the audio's speed. */
export const SECONDS_PER_DAY_PER_PPM = 86400e-6;

/**
 * @typedef {Object} ClockEstimate
 * @property {number} ppm parts per million more samples a second than stated, by the phone's
 *   clock: positive when the input's clock runs fast, which makes a watch read slow
 * @property {number} ppmSd standard error of `ppm`
 * @property {number} samplesPerSecond what the audio really brings in a second of the phone's
 * @property {number} rateEffect seconds a day that a watch's rate reads high, or low when
 *   negative, because of it
 * @property {number} rateEffectSd standard error of `rateEffect`
 * @property {number} seconds seconds of audio the stretches used span, added over the parts
 *   between breaks
 * @property {number} stretches stretches used
 * @property {number} lateStretches stretches left out because even their earliest chunk came late
 * @property {number} breaks times the line started again
 */

/**
 * @typedef {Object} Stretch
 * @property {number} t seconds of audio at the end of the stretch's earliest chunk
 * @property {number} late that chunk's lateness: phone seconds less audio seconds
 */

/** Measures the audio's speed against the phone's clock from when its chunks arrive. */
export class ClockCheck {
  /**
   * @param {number} sampleRate the rate the audio says it has, in hertz
   * @param {{stretchSeconds?: number}} [options]
   */
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.stretchSeconds = options.stretchSeconds ?? STRETCH_SECONDS;
    /** @type {Stretch[][]} the earliest chunk of each finished stretch, in parts between breaks */
    this.parts = [[]];
    /** @type {{index: number, best: Stretch}|null} the stretch being filled */
    this.current = null;
    /**
     * A finished stretch far off the line, held until the next shows whether the line moved or
     * the page was merely busy all through it.
     * @type {Stretch|null}
     */
    this.pending = null;
    /** @type {number|null} lateness of the last stretch taken as on the line */
    this.ref = null;
    this.breaks = 0;
  }

  /**
   * Note a chunk as it arrives.
   * @param {number} endFrame the audio's own count of frames up to the end of the chunk
   * @param {number} phoneMs the phone's clock, in milliseconds, when it arrived
   */
  add(endFrame, phoneMs) {
    if (!Number.isFinite(endFrame) || !Number.isFinite(phoneMs)) return;
    const t = endFrame / this.sampleRate;
    const late = phoneMs / 1000 - t;
    const index = Math.floor(t / this.stretchSeconds);
    if (this.current && index !== this.current.index) this.finish();
    if (!this.current) this.current = { index, best: { t, late } };
    else if (late < this.current.best.late) this.current.best = { t, late };
  }

  /**
   * Start the line again, keeping its slope: call when the audio was interrupted, since the
   * audio's count and the phone's clock may then part.
   */
  break() {
    this.current = null;
    this.pending = null;
    this.ref = null;
    if (this.parts[this.parts.length - 1].length) {
      this.parts.push([]);
      this.breaks++;
    }
  }

  /** Close the stretch being filled. */
  finish() {
    if (!this.current) return;
    const best = this.current.best;
    this.current = null;
    if (this.pending) {
      const held = this.pending;
      this.pending = null;
      if (Math.abs(best.late - held.late) <= BREAK_SECONDS) {
        // Two stretches running agree off the old line: the clocks were parted there.
        this.parts.push([held, best]);
        this.breaks++;
        this.ref = best.late;
        return;
      }
      // Back on the line, or elsewhere again: the held stretch was late, and the fit leaves it out.
      this.parts[this.parts.length - 1].push(held);
    }
    if (this.ref !== null && Math.abs(best.late - this.ref) > BREAK_SECONDS) {
      this.pending = best;
      return;
    }
    this.parts[this.parts.length - 1].push(best);
    this.ref = best.late;
  }

  /**
   * The audio's speed from the stretches finished so far, or null until there are enough. One
   * slope is fitted through every part, each part with its own offset. Stretches whose earliest
   * chunk still came well above the line, because the page was busy throughout, are left out.
   * @returns {ClockEstimate|null}
   */
  estimate() {
    const parts = this.parts.filter((p) => p.length >= 2);
    let kept = parts.map((p) => p.map(() => true));
    let fit = slopeThrough(parts, kept);
    for (let round = 0; round < 3 && fit; round++) {
      const f = fit;
      const residuals = parts.flatMap((p, k) => p.filter((_, i) => kept[k][i]).map((s) => s.late - f.offsets[k] - f.slope * s.t));
      const spread = Math.max(robustSpread(residuals), 0.0005);
      const centre = middle(residuals);
      const next = parts.map((p, k) => p.map((s) => s.late - f.offsets[k] - f.slope * s.t <= centre + 4 * spread));
      if (next.every((row, k) => row.every((v, i) => v === kept[k][i]))) break;
      kept = next;
      fit = slopeThrough(parts, kept);
    }
    if (!fit || fit.n < MIN_STRETCHES) return null;
    // The phone's clock runs (1 + slope) seconds for each second of audio counted.
    const ratio = 1 / (1 + fit.slope);
    const ppm = (ratio - 1) * 1e6;
    const ppmSd = (fit.slopeSd / (1 + fit.slope) ** 2) * 1e6;
    const total = parts.reduce((a, p) => a + p.length, 0);
    return {
      ppm,
      ppmSd,
      samplesPerSecond: this.sampleRate * ratio,
      rateEffect: -ppm * SECONDS_PER_DAY_PER_PPM,
      rateEffectSd: ppmSd * SECONDS_PER_DAY_PER_PPM,
      seconds: fit.span,
      stretches: fit.n,
      lateStretches: total - fit.n,
      breaks: this.breaks,
    };
  }
}

/**
 * One least-squares slope of lateness against audio time through every part, each with its own
 * offset.
 * @param {Stretch[][]} parts
 * @param {boolean[][]} kept
 * @returns {{slope: number, slopeSd: number, offsets: number[], n: number, span: number}|null}
 */
function slopeThrough(parts, kept) {
  let sxx = 0;
  let sxy = 0;
  let n = 0;
  let used = 0;
  let span = 0;
  /** @type {{mt: number, ml: number}[]} */
  const means = [];
  parts.forEach((p, k) => {
    const s = p.filter((_, i) => kept[k][i]);
    if (s.length < 2) {
      means.push({ mt: 0, ml: s.length ? s[0].late : 0 });
      return;
    }
    const mt = s.reduce((a, x) => a + x.t, 0) / s.length;
    const ml = s.reduce((a, x) => a + x.late, 0) / s.length;
    for (const x of s) {
      sxx += (x.t - mt) ** 2;
      sxy += (x.t - mt) * (x.late - ml);
    }
    means.push({ mt, ml });
    n += s.length;
    used++;
    span += s[s.length - 1].t - s[0].t;
  });
  if (used === 0 || sxx <= 0 || n - used - 1 < 1) return null;
  const slope = sxy / sxx;
  const offsets = means.map((m) => m.ml - slope * m.mt);
  let sse = 0;
  parts.forEach((p, k) => p.forEach((x, i) => {
    if (kept[k][i] && p.filter((_, j) => kept[k][j]).length >= 2) sse += (x.late - offsets[k] - slope * x.t) ** 2;
  }));
  const slopeSd = Math.sqrt(sse / (n - used - 1) / sxx);
  return { slope, slopeSd, offsets, n, span };
}

/**
 * @param {number[]} values
 * @returns {number} the median
 */
function middle(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * @param {number[]} values
 * @returns {number} the median absolute deviation scaled to a standard deviation
 */
function robustSpread(values) {
  const c = middle(values);
  return 1.4826 * middle(values.map((v) => Math.abs(v - c)));
}
