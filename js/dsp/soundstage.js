// Stage 10 of the pipeline in real time: the beat error from the unlocks and the amplitude,
// read from the sounds inside the beats while the pipeline keeps up with the audio.
//
// js/dsp/sounds.js and js/dsp/amplitude.js do the reading; this file gives them their beats and
// their time. Each reading made also measures the 10 s blocks of beats completed since the last,
// counted from the first beat of the stretch, and gives them to the slow filter of
// js/dsp/amplitude-tracker.js, whose amplitude is the one shown (milestone 8 step 5): the
// minute's own amplitude stays in the report for the diagnostics, and its beat error is the one
// shown. The stage keeps the last minute of the envelopes the sounds are read from, as the filter
// bank made them, before Cleanup. When a reading is due it cuts every confident beat's stretch
// out of them and starts the reading on that copy. A reading with its 200 draws takes from half
// a second to several seconds of computing, so it is taken a few steps at a time: at each audio
// block it may compute for a share of the time that has passed since the block before. The
// pipeline's own work comes first, the thread stays free to answer, and a pipeline that has
// fallen behind, whose blocks then come one straight after another, is left most of the time
// to catch up in.
//
// Each reading also tells the escapement from the sounds (milestone 8 step 6, decided on
// 2 December 2026): from a beat error fit to show, on a watch the pipeline does not find
// running irregularly, the ratio of the two beats' times from impulse to lock calls it a
// co-axial or a Swiss lever, or says nothing; no co-axial when the two lifts lie more than 20%
// apart. A reading refused because its time from unlock to
// lock is not believable at the lift angle set, as a co-axial's is at a Swiss lever's 52°, is
// read again at the other escapement's lift angle, only to be judged: that second reading is
// never shown and feeds no filter. When AGREEING_CALLS calls in a row agree, and differ from the
// escapement set, the report carries a prompt; the screen asks, and nothing is switched here.

import { STRETCH_BEFORE_S, soundRowIndices } from './sounds.js';
import { MIN_BEATS, BLOCK_SECONDS, KIND_LIFT_ANGLE, timedBeats, trendBeats, readBeatsSteps, noReading, heldBack, escapementOf } from './amplitude.js';
import { AmplitudeTracker } from './amplitude-tracker.js';

/**
 * @typedef {import('./amplitude.js').SoundsReading} SoundsReading
 * @typedef {import('./amplitude.js').NoReading} NoReading
 * @typedef {import('./amplitude.js').Held} Held
 * @typedef {import('./estimate.js').Escapement} Escapement
 */

/**
 * Calls in a row, the same and differing from the escapement set, before the report carries a
 * prompt (decided on 2 December 2026). Readings that make no call are passed over; a call the
 * other way starts the count again. With two, both demos played with the wrong escapement set
 * prompted, the ETA's 30 s at 29 s; with three the ETA's could not.
 */
export const AGREEING_CALLS = 2;

/**
 * How far back the beats of a reading reach, in seconds, unless the sensitivity setting
 * (js/dsp/steps.js) makes it shorter; the envelopes and beats are kept this long in any case,
 * so that the setting can be changed while measuring.
 */
export const STACK_SECONDS = 60;
/**
 * Each beat type must have beats over this long before a reading is tried, in seconds: after a
 * lock, and after the stretch starts again. It was 30 s until 27 November 2026, because at 20 s
 * the Omega 3861's reading was held back; an experiment on 26 recordings then found that 15 s
 * shows nothing worse: clear watches read 16 to 21 s after the lock instead of 31 s, and the
 * Omega's readings at 15 to 30 s of beats are held back for the unlocks they lose, so that its
 * first value comes at 31 s as before, the same value. Every sensitivity preset uses it.
 */
export const FIRST_READING_SECONDS = 15;
/**
 * Shortest time from the start of one reading to the start of the next, in seconds of audio,
 * once the beats reach back the whole STACK_SECONDS. A reading of a minute of beats changes
 * little in 10 s, and each costs about a second of computing when no sound moves, several when
 * the beats are lined up again.
 */
export const READING_EVERY_SECONDS = 10;
/**
 * The same while a lock is younger than that and each reading has more beats than the last:
 * a reading held back for want of beats is then tried again sooner.
 */
export const FILLING_EVERY_SECONDS = 5;
/**
 * Share of the time, by the clock, that a reading in progress may compute for. A reading that
 * costs 3 s of computing then takes 6 s to appear.
 */
export const STAGE_SHARE = 0.5;
/**
 * After a reading the stage rests for this share of the audio that went by while the reading
 * was worked out, so that readings that take long do not follow one another without a pause:
 * with STAGE_SHARE they then take a third of the time between them.
 */
export const REST_SHARE = 0.5;
/**
 * A filter's block is measured once the reading's last beat lies no more than this before the
 * block's end, in seconds: the last beat of a block comes up to a beat's period before its end.
 */
const BLOCK_END_SLACK_S = 0.2;
/** How often a stage without enough beats looks again, in seconds. */
const LOOK_EVERY_SECONDS = 0.25;
/**
 * A lock this much older than FIRST_READING_SECONDS that still has too few confident beats is
 * no longer waiting for them, in seconds.
 */
const GIVE_UP_SECONDS = 5;

/**
 * How the real-time stage runs.
 * @typedef {Object} StageOptions
 * @property {number} [windowSeconds] how far back a reading's beats reach; STACK_SECONDS when absent
 * @property {number} [reachSeconds] how long the envelopes are kept, the longest that
 *   `windowSeconds` can later be set to: STACK_SECONDS, or `windowSeconds` if that is longer
 * @property {number} [firstSeconds] FIRST_READING_SECONDS when absent
 * @property {number} [everySeconds] READING_EVERY_SECONDS when absent
 * @property {number} [fillingSeconds] FILLING_EVERY_SECONDS when absent, or `everySeconds` if
 *   that is shorter
 * @property {number} [share] STAGE_SHARE when absent; Infinity finishes every reading in the
 *   audio block it starts in, which the tests use so that their results do not depend on the
 *   computer's speed
 * @property {number} [rest] REST_SHARE when absent
 * @property {boolean} [sinceLock] false also reads the beats of the audio the lock was found
 *   in, heard before the lock appeared; true, the default, reads only beats heard since
 * @property {() => number} [clock] the time in milliseconds, for the share; `performance.now`
 *   when absent
 * @property {boolean} [follow] false measures no blocks for the slow filter, as before step 5,
 *   and the filter then shows nothing
 * @property {Escapement} [escapement] the escapement set, which the sounds' calls are compared
 *   with; 'lever' when absent
 * @property {boolean} [readAgain] false does not read a reading refused for its lift time again
 *   at the other escapement's lift angle, as before step 6
 * @property {import('./amplitude.js').ReadOptions} [reading] how the sounds are read
 */

/**
 * What the sounds say of the escapement.
 * @typedef {Object} EscapementReport
 * @property {Escapement|null} prompt the escapement to ask the user about: set once
 *   AGREEING_CALLS calls in a row have agreed on it against the escapement set, and kept until
 *   the lock changes or another escapement is set; null otherwise
 * @property {Escapement|null} call the latest judged reading's call; null when it made none
 * @property {number} agreeing how many calls in a row, the latest included, have been the same;
 *   0 before the first call
 * @property {number|null} ratio the latest judged reading's ratio of the two beats' times from
 *   impulse to lock, whether or not it was fit to call from; null without one
 * @property {number|null} liftAngle the lift angle that reading was made with; the other
 *   escapement's when the reading at the angle set was refused for its lift time
 * @property {number} judged readings judged since the lock
 */

/**
 * Why the stage shows no number: `waiting` while the lock is too young to have enough beats, or
 * while its first reading is being worked out; `changed` the same after the stretch of beats
 * has started again because the watch changed (js/dsp/steps.js) or its timestamps jumped
 * (js/dsp/jumps.js); otherwise why there is no reading, or why the reading is held back.
 * @typedef {'waiting'|'changed'|NoReading|Held} StageWhy
 */

/**
 * What the stage has to show. A number is null when it is not to be shown, with the reason
 * beside it; the screen shows a dash.
 * @typedef {Object} SoundsReport
 * @property {number} liftAngle lift angle the stage is set to, in degrees
 * @property {number|null} amplitude in degrees
 * @property {number|null} amplitudeSd its scatter over the resamples, with the difference the
 *   placement check found added to it
 * @property {StageWhy|null} amplitudeWhy why there is no amplitude; null when there is one
 * @property {number|null} beatErrorMs the beat error measured from the unlocks
 * @property {number|null} beatOffsetMs how much later than midway between the ticks' unlocks
 *   the tocks' unlocks fall; its size is the beat error
 * @property {number|null} beatErrorSd its scatter over the resamples, with the difference the
 *   placement check found added to it
 * @property {StageWhy|null} beatErrorWhy why there is no beat error; null when there is one
 * @property {[number, number]|null} liftMs with the amplitude: the time from unlock to lock in
 *   the tick and in the tock
 * @property {[number, number]|null} liftSd and their scatter
 * @property {[number, number]|null} window the times of the first and the last beat the latest
 *   reading rests on, in seconds from the start of the audio; null before the first reading
 * @property {SoundsDetail|null} detail the latest reading as it was made, shown or not
 * @property {TrackReport} track the amplitude followed over time, which the screen shows
 * @property {EscapementReport} escapement what the sounds say of the escapement
 */

/**
 * The amplitude as the slow filter follows it (js/dsp/amplitude-tracker.js), block by block.
 * @typedef {Object} TrackReport
 * @property {number|null} amplitude in degrees; null for a dash
 * @property {number|null} amplitudeSd the filter's own uncertainty, in degrees; null with it
 * @property {StageWhy|null} why why there is no value: the stage's own reason while the filter
 *   has none to give, `scatter` while the filter is unsure, `halfway` as for the reading; null
 *   with a value
 * @property {number|null} until the end of the newest block the filter took, in seconds from the
 *   start of the audio; null before the first
 */

/**
 * The latest reading as it was made, whether or not it may be shown: for the diagnostics.
 * @typedef {Object} SoundsDetail
 * @property {NoReading|null} why why no reading was made
 * @property {number|null} amplitude
 * @property {number|null} amplitudeSd its scatter over the resamples, with the placement
 *   check's difference added
 * @property {number|null} beatOffsetMs
 * @property {number|null} beatErrorSd its scatter over the resamples, with the placement
 *   check's difference added
 * @property {number|null} placementMs the beat error's reading less its second reading, made
 *   with every beat on the trend of its timestamps; null when that was not made or found no sounds
 * @property {number|null} amplitudePlacement the amplitude less its second reading, in degrees;
 *   null with it
 * @property {[number, number]|null} liftMs
 * @property {[number, number]} counts beats of each type
 * @property {number|null} failing share of the resamples that did not find the sounds
 * @property {'steady'|'few-blocks'|'lined'|null} lining whether the beats were lined up again
 * @property {number|null} unlockDb the weaker unlock over the quiet stretch's scatter, in decibels
 * @property {number} computeSeconds computing the reading took
 * @property {number} audioSeconds audio that went by while it was worked out
 */

/**
 * What the stage needs from the pipeline to start a reading.
 * @typedef {Object} StageInput
 * @property {{n: number, p: number, type: 0|1}[]} beats every confident beat that was timed
 *   alone, in order of time; `p` in cleaned-envelope samples from the start of the audio
 * @property {number} bph beat rate
 * @property {number} period one tick-tock cycle in envelope samples
 */

/**
 * The stage's computing, for the load figures.
 * @typedef {Object} StageLoad
 * @property {number} seconds computing spent on readings so far
 * @property {number} readings readings finished
 * @property {number} again readings refused for their lift time and read again at the other
 *   escapement's lift angle; their computing is in `seconds`
 * @property {number|null} lastSeconds computing the latest reading took
 * @property {number|null} lastAudioSeconds audio that went by while it was worked out
 * @property {number} longestStepSeconds longest single step of a reading
 */

/**
 * Stage 10 in real time for one pipeline: it keeps the envelopes, starts a reading of the sounds
 * inside the beats when one is due, takes it a few steps further at each audio block, and
 * reports what may be shown. The top of this file describes how it works.
 */
export class SoundStage {
  /**
   * @param {import('./filterbank.js').FilterBank} bank the pipeline's filter bank
   * @param {number} delay Cleanup's delay in envelope samples: a beat at cleaned position p lies
   *   at position p + delay of the envelopes
   * @param {number} liftAngle in degrees
   * @param {StageOptions} [options]
   */
  constructor(bank, delay, liftAngle, options = {}) {
    const { windowSeconds = STACK_SECONDS, firstSeconds = FIRST_READING_SECONDS, everySeconds = READING_EVERY_SECONDS, share = STAGE_SHARE, rest = REST_SHARE, sinceLock = true, clock = () => performance.now(), reading = {}, follow = true, escapement = 'lever', readAgain = true } = options;
    const { reachSeconds = Math.max(STACK_SECONDS, windowSeconds) } = options;
    const { fillingSeconds = Math.min(FILLING_EVERY_SECONDS, everySeconds) } = options;
    const fe = bank.envelopeRate;
    this.fe = fe;
    this.sampleRate = bank.sampleRate;
    this.dec = bank.decimation;
    this.delay = delay;
    this.liftAngle = liftAngle;
    this.share = share;
    this.rest = rest;
    this.sinceLock = sinceLock;
    this.clock = clock;
    this.readOptions = reading;
    /** Envelope samples kept, and the most a reading's beats can be set to reach back over. */
    this.reach = Math.round(Math.max(reachSeconds, windowSeconds) * fe);
    /** Envelope samples a reading's beats reach back over. */
    this.window = Math.round(windowSeconds * fe);
    this.first = Math.round(firstSeconds * fe);
    this.every = Math.round(everySeconds * fe);
    this.fillingEvery = Math.round(fillingSeconds * fe);
    /** The filter bank's rows that are kept. */
    this.pick = soundRowIndices(bank);
    /**
     * Envelope kept: the window, the stretch before its first beat, and Cleanup's delay, by
     * which the envelopes run ahead of the positions the pipeline counts in.
     */
    this.keep = this.reach + Math.ceil(STRETCH_BEFORE_S * fe) + delay + Math.round(0.1 * fe);
    this.capacity = this.keep + Math.round(4 * fe);
    /** The envelopes as the filter bank made them. Element 0 of each is envelope sample `base`. */
    this.rows = this.pick.map(() => new Float32Array(this.capacity));
    this.base = 0;
    /** Envelope samples received. */
    this.count = 0;

    /** Cleaned position at which the current lock appeared. */
    this.since = 0;
    /** @type {'waiting'|'changed'|'few-beats'|'averaged'} why there is no reading, while there is none */
    this.idle = 'waiting';
    /** The stretch started again because the watch changed, and nothing has been read since. */
    this.restarted = false;
    /**
     * The reading in progress. `again` marks the second reading of a refused reading's beats at
     * the other escapement's lift angle, which is only judged; `beats` keeps a first reading's
     * beats for it.
     * @type {null | {steps: Generator<void, SoundsReading, void>, startedAt: number, every: number, window: [number, number], computeMs: number, blockStarts: number[], bph: number, liftAngle: number, again: boolean, beats: null | {timed: Extract<import('./amplitude.js').StackedBeats, {why: null}>, onTrend: import('./amplitude.js').StackedBeats|null}}}
     */
    this.job = null;
    /** @type {SoundsReading|null} the latest reading */
    this.reading = null;
    /** @type {null | {window: [number, number], computeSeconds: number, audioSeconds: number}} */
    this.made = null;
    /** Counts every change to what the stage reports. */
    this.version = 0;
    /** No reading is started before this cleaned position. */
    this.nextAt = 0;
    /** Milliseconds of computing the reading in progress may still take; negative after a long step. */
    this.credit = 0;
    /** The clock when the reading in progress was last taken further. */
    this.workedAt = 0;
    this.computeMs = 0;
    this.finished = 0;
    this.againFinished = 0;
    this.longestStepMs = 0;
    this.follow = follow;
    /** The slow filter that follows the amplitude, fed with each reading's blocks. */
    this.track = new AmplitudeTracker();
    /** @type {number|null} where the next 10 s block for the filter begins, in seconds; null until the stretch's first reading */
    this.nextBlock = null;
    /** @type {number|null} the beat rate the filter's blocks were read at */
    this.trackBph = null;
    /** Cleaned samples received by the latest audio block, for the filter's staleness. */
    this.now = 0;
    /** @type {Escapement} the escapement set */
    this.escapement = escapement;
    this.readAgain = readAgain;
    /**
     * A reading finished and not yet judged, with the lift angle it was made at: judging needs
     * what the pipeline knows of the watch as it stands when the reading is done.
     * @type {{reading: SoundsReading, liftAngle: number} | null}
     */
    this.toJudge = null;
    /** @type {Escapement|null} the call the latest calls agree on */
    this.agreedOn = null;
    /** Calls in a row agreeing on it. */
    this.agreeing = 0;
    /** @type {Escapement|null} the escapement to ask the user about */
    this.prompt = null;
    /** @type {{call: Escapement|null, ratio: number|null, liftAngle: number} | null} the latest reading judged */
    this.lastJudged = null;
    /** Readings judged since the lock. */
    this.judged = 0;
  }

  /**
   * Forget the calls and the prompt: at a new lock, which may be another watch, and when
   * another escapement is set, which the calls were compared with.
   */
  clearCalls() {
    this.agreedOn = null;
    this.agreeing = 0;
    this.prompt = null;
    this.lastJudged = null;
    this.judged = 0;
    this.toJudge = null;
  }

  /**
   * Another escapement is set: the calls so far were compared with the old one, and a reading
   * being made again at the other escapement's lift angle was chosen by it.
   * @param {Escapement} escapement
   */
  setEscapement(escapement) {
    if (escapement === this.escapement) return;
    this.escapement = escapement;
    if (this.job && this.job.again) {
      this.job = null;
      this.credit = 0;
    }
    if (this.prompt !== null || this.judged > 0) this.version++;
    this.clearCalls();
  }

  /**
   * Keep the envelopes of the next audio block.
   * @param {Float32Array[]} raw the filter bank's output for the block, before Cleanup
   */
  append(raw) {
    const m = raw[0].length;
    if (m === 0) return;
    let filled = this.count - this.base;
    if (filled + m > this.capacity) {
      const drop = filled + m - this.keep;
      for (const row of this.rows) row.copyWithin(0, drop, filled);
      this.base += drop;
      filled -= drop;
    }
    for (let r = 0; r < this.rows.length; r++) this.rows[r].set(raw[this.pick[r]], filled);
    this.count += m;
  }

  /**
   * A lock has appeared or was lost: what was read belongs to another lock, which may have been
   * another watch or another position.
   * @param {number} since cleaned position at which the new lock appeared, or where the lock was lost
   */
  reset(since) {
    this.begin(since);
    if (this.prompt !== null || this.judged > 0) this.version++;
    this.clearCalls();
  }

  /**
   * Start the stretch of beats from a cleaned position, with nothing read from it yet.
   * @param {number} since
   */
  begin(since) {
    this.since = since;
    this.nextAt = since;
    this.idle = 'waiting';
    this.restarted = false;
    this.drop();
    this.forget();
  }

  /**
   * Start the slow filter again, and its blocks from the next reading's first beat: at a new
   * lock, when the stretch starts again (decided on 1 December 2026), and whenever the reading
   * is dropped for another lift angle or for averaged timestamps.
   */
  forget() {
    this.track.clear();
    this.nextBlock = null;
  }

  /**
   * The watch changed, or the timestamps of its beats jumped to another of the beat's sounds
   * (js/dsp/jumps.js): start the stretch of beats again from there, as at a new lock, so that
   * no reading mixes beats from before with beats from after. The calls on the escapement
   * stand: an adjustment changes the watch's rate or beat error, not its escapement, and a
   * jump changes nothing of the watch.
   * @param {number} since cleaned position of the first beat after the change
   */
  restart(since) {
    this.begin(since);
    this.idle = 'changed';
    this.restarted = true;
    // The reason shown changes even when there was nothing to drop.
    this.version++;
  }

  /**
   * The sensitivity setting changed while measuring. The reading shown stays, since its beats
   * have not changed; the next reading reaches back over the new stretch, which is never more
   * than the envelopes kept.
   * @param {number} windowSeconds
   * @param {number} firstSeconds
   */
  setLengths(windowSeconds, firstSeconds) {
    this.window = Math.min(this.reach, Math.round(windowSeconds * this.fe));
    this.first = Math.round(firstSeconds * this.fe);
  }

  /**
   * A beat type's timestamps each average several cycles, so no single beat's place is known:
   * nothing is read, and what was read before is not shown on.
   */
  averaged() {
    this.idle = 'averaged';
    this.nextAt = 0;
    this.drop();
    this.forget();
  }

  /**
   * The lift angle sets which times from unlock to lock are believable and where the quiet
   * stretch ends, as well as the amplitude, so a reading made with another angle is dropped and
   * the next is started at once.
   * @param {number} liftAngle in degrees
   */
  setLiftAngle(liftAngle) {
    if (liftAngle === this.liftAngle) return;
    this.liftAngle = liftAngle;
    this.nextAt = 0;
    this.drop();
    this.forget();
  }

  /** Forget the reading and the one in progress, and a reading not yet judged. */
  drop() {
    if (this.job || this.reading) this.version++;
    this.job = null;
    this.reading = null;
    this.made = null;
    this.credit = 0;
    this.toJudge = null;
  }

  /**
   * Seconds from the start of the audio at a cleaned position, as the pipeline's `toSeconds`.
   * @param {number} p
   * @returns {number}
   */
  toSeconds(p) {
    return ((p + this.delay) * this.dec + (this.dec - 1) / 2) / this.sampleRate;
  }

  /**
   * Do the stage's part for one audio block: start a reading when one is due, and take the
   * reading in progress a few steps on.
   * @param {number} now cleaned samples received so far
   * @param {number} seconds length of the audio block
   * @param {() => StageInput} gather the pipeline's beats, asked for only when a reading starts
   */
  step(now, seconds, gather) {
    this.now = now;
    if (this.idle === 'averaged') this.idle = this.restarted ? 'changed' : 'waiting';
    if (!this.job && now >= this.nextAt) this.start(now, gather());
    if (this.job) this.work(now, seconds);
  }

  /**
   * Start a reading of the beats timed so far, if there are enough.
   * @param {number} now
   * @param {StageInput} input
   */
  start(now, input) {
    const from = Math.max(this.sinceLock ? this.since : -Infinity, now - this.window);
    /** @type {[{n: number, p: number}[], {n: number, p: number}[]]} */
    const types = [[], []];
    for (const b of input.beats) if (b.p >= from) types[b.type].push(b);
    const span = Math.min(...types.map((list) => (list.length ? list[list.length - 1].p - list[0].p : 0)));
    if (Math.min(types[0].length, types[1].length) < MIN_BEATS || span < this.first - input.period) {
      // Too few beats, yet or any more: what was read from more of them is not shown on, the
      // filter's value included. A lock that has lasted long enough to have them is not waiting
      // for them.
      this.drop();
      this.track.clear();
      this.idle = now - this.since > this.first + Math.round(GIVE_UP_SECONDS * this.fe) ? 'few-beats' : this.restarted ? 'changed' : 'waiting';
      this.nextAt = now + Math.round(LOOK_EVERY_SECONDS * this.fe);
      return;
    }
    // The beats are there: from here until the reading is done the stage is waiting for it,
    // whatever it said while it had too few. Until 2 December 2026 a stage that had given up
    // went on saying `few-beats` through the seconds its first reading took.
    this.idle = this.restarted ? 'changed' : 'waiting';
    const series = types.map((list) => ({
      K: 1,
      t: Float64Array.from(list, (b) => this.toSeconds(b.p)),
      n: Float64Array.from(list, (b) => b.n),
      ok: new Uint8Array(list.length).fill(1),
    }));
    /** @type {[number, number]} */
    const window = [Math.min(series[0].t[0], series[1].t[0]), Math.max(series[0].t[series[0].t.length - 1], series[1].t[series[1].t.length - 1])];
    const filled = this.count - this.base;
    const rows = this.rows.map((row) => row.subarray(0, filled));
    // `toSeconds` undone, without Cleanup's delay: where each timestamp lies in the envelopes.
    const toPosition = (/** @type {number} */ t) => (t * this.sampleRate - (this.dec - 1) / 2) / this.dec - this.base;
    const timed = timedBeats(rows, this.fe, series, toPosition);
    // Until the beats reach back the whole window, the next reading will have more of them.
    const every = span < this.window - 2 * input.period ? this.fillingEvery : this.every;
    this.nextAt = now + every;
    if (timed.why !== null) {
      this.publish(noReading(input.bph, this.liftAngle, timed.counts, timed.why), window, 0, 0);
      return;
    }
    // The placement check's beats are cut out now as well: by the time the resamples are done
    // the oldest of them may have left the envelopes kept.
    const onTrend = this.readOptions.placementCheck === false ? null : trendBeats(rows, this.fe, series, toPosition);
    // What the pipeline knows of the watch is applied when the reading is reported, as it
    // stands then.
    // The filter's blocks: every 10 s from the stretch's first beat, each measured once, by the
    // first reading whose beats reach past its end. Blocks whose beats have left the stretch
    // unmeasured are passed over.
    /** @type {number[]} */
    const blockStarts = [];
    if (this.follow) {
      if (this.nextBlock === null) this.nextBlock = window[0];
      while (this.nextBlock < window[0] - 1e-6) this.nextBlock += BLOCK_SECONDS;
      for (let a = this.nextBlock; a + BLOCK_SECONDS <= window[1] + BLOCK_END_SLACK_S; a += BLOCK_SECONDS) blockStarts.push(a);
    }
    const steps = readBeatsSteps(timed.beats, this.fe, timed.gapMs, input.bph, this.liftAngle, { ...this.readOptions, irregular: false, halfway: false, onTrend, blockStarts });
    this.job = { steps, startedAt: now, every, window, computeMs: 0, blockStarts, bph: input.bph, liftAngle: this.liftAngle, again: false, beats: { timed, onTrend } };
    this.credit = 0;
    this.workedAt = NaN;
  }

  /**
   * The lift angle a reading refused for its lift time is read again at: the other
   * escapement's, unless that is the angle already set, or reading again is switched off.
   * @returns {number|null}
   */
  otherLiftAngle() {
    const other = KIND_LIFT_ANGLE[this.escapement === 'coaxial' ? 'lever' : 'coaxial'];
    return this.readAgain && other !== this.liftAngle ? other : null;
  }

  /**
   * Take the reading in progress as far as its share of the time since the last audio block
   * allows.
   * @param {number} now
   * @param {number} seconds length of the audio block
   */
  work(now, seconds) {
    if (!this.job) return;
    const t0 = this.clock();
    const block = seconds * 1e3;
    if (this.share === Infinity) {
      this.credit = Infinity;
    } else {
      // The first block of a reading counts as one block's time. A gap in the audio earns no
      // more than two blocks do, and what is earned and not used is not saved up beyond that,
      // so the steps stay spread out.
      const passed = Number.isNaN(this.workedAt) ? block : Math.min(t0 - this.workedAt, 2 * block);
      this.credit = Math.min(this.credit + this.share * passed, this.share * 2 * block);
    }
    this.workedAt = t0;
    if (!(this.credit > 0)) return;
    let t = t0;
    // A reading refused for its lift time is followed at once by its second reading, which
    // takes what is left of the time.
    while (this.job && t - t0 < this.credit) {
      const current = this.job;
      const from = t;
      /** @type {SoundsReading|null} */
      let done = null;
      while (t - t0 < this.credit) {
        const step = current.steps.next();
        const after = this.clock();
        if (after - t > this.longestStepMs) this.longestStepMs = after - t;
        t = after;
        if (step.done) {
          done = step.value;
          break;
        }
      }
      current.computeMs += t - from;
      if (done) this.complete(current, done, now);
    }
    const spent = t - t0;
    this.computeMs += spent;
    this.credit = this.job ? this.credit - spent : 0;
  }

  /**
   * A reading is done: publish it, or, for a second reading, keep it to be judged.
   * @param {NonNullable<SoundStage['job']>} job
   * @param {SoundsReading} done
   * @param {number} now
   */
  complete(job, done, now) {
    this.job = null;
    const took = now - job.startedAt;
    if (job.again) {
      this.againFinished++;
      // Never shown and never fed to the filter. The next reading rests after it as after any
      // other, so that the two together keep to the stage's share of the time.
      this.nextAt = Math.max(this.nextAt, now + Math.max(1, Math.round(this.rest * took)));
      this.toJudge = { reading: done, liftAngle: job.liftAngle };
      return;
    }
    this.finished++;
    this.nextAt = Math.max(job.startedAt + job.every, now + Math.max(1, Math.round(this.rest * took)));
    if (done.why === null && done.blocks) {
      // Every reading made feeds the filter, whether or not its own amplitude is fit to show
      // (decided on 1 December 2026): the filter's own gate and dash judge each block. A reading
      // not made leaves its blocks to the next.
      this.track.feed(done.blocks, this.liftAngle, job.bph);
      this.trackBph = job.bph;
      if (job.blockStarts.length) this.nextBlock = job.blockStarts[job.blockStarts.length - 1] + BLOCK_SECONDS;
    }
    this.publish(done, job.window, job.computeMs / 1e3, took / this.fe);
    const other = done.why === 'lift-range' && job.beats ? this.otherLiftAngle() : null;
    if (other === null || !job.beats) {
      this.toJudge = { reading: done, liftAngle: job.liftAngle };
      return;
    }
    // A co-axial's time from unlock to lock is too short to believe at a Swiss lever's 52°, so
    // at the lever setting every reading of the Omega 3861 was refused and nothing could be
    // told (2 December 2026). The same beats are read again at the other escapement's angle.
    // A refused reading stops before its resamples, so the two together cost about one reading.
    const { timed, onTrend } = job.beats;
    const steps = readBeatsSteps(timed.beats, this.fe, timed.gapMs, job.bph, other, { ...this.readOptions, irregular: false, halfway: false, onTrend, blockStarts: [] });
    this.job = { steps, startedAt: now, every: 0, window: job.window, computeMs: 0, blockStarts: [], bph: job.bph, liftAngle: other, again: true, beats: null };
  }

  /**
   * Judge the latest reading finished, if it has not been: call the escapement from it when its
   * beat error from the unlocks is fit to show, and count the call. The pipeline calls this as
   * soon as a reading is done, with what it knows of the watch then.
   * @param {boolean} irregular the pipeline finds the watch's beats falling at scattered times
   * @param {boolean} halfway it finds a beat halfway between the tick and the tock
   */
  judge(irregular, halfway) {
    const pending = this.toJudge;
    if (!pending) return;
    this.toJudge = null;
    const r = pending.reading;
    // Only from a beat error that may be shown (decided on 21 November 2026): a reading whose
    // unlock was lost can put the impulse where the unlock is looked for and look like a
    // co-axial, as one of the ETA's did on 1 December.
    const shown = r.why === null && heldBack(r, irregular, halfway).beatError === null;
    const call = shown && r.impulseRatio !== null && r.pair ? escapementOf(r.impulseRatio, r.pair.liftMs) : null;
    this.lastJudged = { call, ratio: r.impulseRatio, liftAngle: pending.liftAngle };
    this.judged++;
    if (call !== null) {
      if (call === this.agreedOn) {
        this.agreeing++;
      } else {
        this.agreedOn = call;
        this.agreeing = 1;
      }
      if (this.agreeing >= AGREEING_CALLS && call !== this.escapement) this.prompt = call;
    }
    this.version++;
  }

  /** @returns {EscapementReport} */
  escapementReport() {
    const last = this.lastJudged;
    return { prompt: this.prompt, call: last ? last.call : null, agreeing: this.agreeing, ratio: last ? last.ratio : null, liftAngle: last ? last.liftAngle : null, judged: this.judged };
  }

  /**
   * Take the reading in progress to its end in one go. This is for the end of the audio, at
   * Stop or where a recording finishes: no beats are left for the work to keep out of the way
   * of, and no audio blocks to spread it over. No reading of new beats is started; a reading
   * refused for its lift time is read again, as during the run, so that it can be judged.
   * @param {number} now cleaned samples received so far
   */
  finish(now) {
    if (!this.job) return;
    const share = this.share;
    this.share = Infinity;
    try {
      this.work(now, 0);
    } finally {
      this.share = share;
    }
  }

  /**
   * @param {SoundsReading} reading
   * @param {[number, number]} window
   * @param {number} computeSeconds
   * @param {number} audioSeconds
   */
  publish(reading, window, computeSeconds, audioSeconds) {
    this.reading = reading;
    this.restarted = false;
    this.made = { window, computeSeconds, audioSeconds };
    this.version++;
  }

  /**
   * What the stage has to show.
   * @param {boolean} irregular the pipeline finds the watch's beats falling at scattered times:
   *   the beat error is then not shown
   * @param {boolean} halfway the pipeline finds a beat halfway between the tick and the tock:
   *   neither reading is then shown
   * @returns {SoundsReport}
   */
  report(irregular, halfway) {
    const r = this.reading;
    const made = this.made;
    /** @type {SoundsReport} */
    const out = { liftAngle: this.liftAngle, amplitude: null, amplitudeSd: null, amplitudeWhy: this.idle, beatErrorMs: null, beatOffsetMs: null, beatErrorSd: null, beatErrorWhy: this.idle, liftMs: null, liftSd: null, window: null, detail: null, track: this.trackReport(this.idle, halfway), escapement: this.escapementReport() };
    if (!r || !made) return out;
    out.window = made.window;
    out.detail = {
      why: r.why,
      amplitude: r.amplitude,
      amplitudeSd: r.scatter ? r.scatter.amplitude : null,
      beatOffsetMs: r.unlockGapMs,
      beatErrorSd: r.scatter ? r.scatter.unlockGapMs : null,
      placementMs: r.placement ? r.placement.differenceMs : null,
      amplitudePlacement: r.placement ? r.placement.amplitudeDifference : null,
      liftMs: r.liftMs,
      counts: r.counts,
      failing: r.failing,
      lining: r.lining ? r.lining.state : null,
      unlockDb: r.unlockDb,
      computeSeconds: made.computeSeconds,
      audioSeconds: made.audioSeconds,
    };
    if (r.why !== null) {
      out.amplitudeWhy = out.beatErrorWhy = r.why;
      out.track = this.trackReport(r.why, halfway);
      return out;
    }
    const held = heldBack(r, irregular, halfway);
    out.amplitudeWhy = held.amplitude;
    out.beatErrorWhy = held.beatError;
    out.track = this.trackReport(held.amplitude, halfway);
    if (held.amplitude === null && r.scatter) {
      out.amplitude = r.amplitude;
      out.amplitudeSd = r.scatter.amplitude;
      out.liftMs = r.liftMs;
      out.liftSd = r.scatter.liftMs;
    }
    if (held.beatError === null && r.scatter) {
      out.beatErrorMs = r.beatErrorMs;
      out.beatOffsetMs = r.unlockGapMs;
      out.beatErrorSd = r.scatter.unlockGapMs;
    }
    return out;
  }

  /**
   * The filter's value as the screen shows it.
   * @param {StageWhy|null} why why the minute's own amplitude is not shown, which stands for the
   *   filter's reason while it has no value at all: no reading yet, or none made
   * @param {boolean} halfway as for `report`: the beat rate in use is half the watch's, so no
   *   amplitude is right
   * @returns {TrackReport}
   */
  trackReport(why, halfway) {
    const bph = this.trackBph;
    let v = bph === null ? null : this.track.value(this.toSeconds(this.now), this.liftAngle, bph);
    // A value is stale only once readings have stopped being made. While they are made, the
    // newest block can be older than STALE_SECONDS for no fault of the watch: a reading that
    // lines its sounds up costs several seconds of computing, which a phone spreads over twice
    // as much audio, and a block waits for the next reading after it ends. On Lawrence's ETA on
    // 2 December, every reading lined up, that left a dash for half of each minute.
    if (bph !== null && v && v.why === 'stale' && this.reading && this.reading.why === null) v = this.track.value(-Infinity, this.liftAngle, bph);
    const until = v ? v.until : null;
    if (halfway) return { amplitude: null, amplitudeSd: null, why: 'halfway', until };
    if (v && v.amplitude !== null) return { amplitude: v.amplitude, amplitudeSd: v.amplitudeSd, why: null, until };
    // A filter that has blocks but is unsure, or a reading made whose blocks gave nothing, is too
    // scattered; otherwise the minute's reason says why nothing has been read, except that the
    // filter does not wait for a second block.
    if (v && v.why === 'unsure') return { amplitude: null, amplitudeSd: null, why: 'scatter', until };
    return { amplitude: null, amplitudeSd: null, why: why === null || why === 'one-block' ? 'scatter' : why, until };
  }

  /**
   * Where the unlock and the lock start in the tick and in the tock, in milliseconds from each
   * beat's timestamp, when the amplitude that rests on them is shown.
   * @param {boolean} halfway as for `report`
   * @returns {[{unlockMs: number, lockMs: number}, {unlockMs: number, lockMs: number}] | null}
   */
  marks(halfway) {
    const r = this.reading;
    if (!r || !r.places || heldBack(r, false, halfway).amplitude !== null) return null;
    return [{ unlockMs: r.places[0][0], lockMs: r.places[0][1] }, { unlockMs: r.places[1][0], lockMs: r.places[1][1] }];
  }

  /** @returns {StageLoad} */
  load() {
    return {
      seconds: this.computeMs / 1e3,
      readings: this.finished,
      again: this.againFinished,
      lastSeconds: this.made ? this.made.computeSeconds : null,
      lastAudioSeconds: this.made ? this.made.audioSeconds : null,
      longestStepSeconds: this.longestStepMs / 1e3,
    };
  }
}
