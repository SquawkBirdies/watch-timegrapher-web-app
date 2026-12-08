// Scratch prototype for the second round (8 December 2026): the Swiss lever's beat error from the
// gap between timed beats, with the escape wheel's teeth in the state. Not part of the app.
//
// It is run over the logs of run.mjs, as joint.mjs is: the app's own timestamps and the app's own
// readings of the sounds, so that only the beat error's estimator differs from today's screen.
//
//   state        level   the gap between timed beats, averaged over a turn of the escape wheel, in ms
//                tooth   one offset for each tooth of the escape wheel, summing to nothing
//   fed by       each tick-tock cycle's gap:   gap = level + tooth[cycle mod TEETH] + noise
//   beat error   level less the offset between the timed sounds and the unlocks, which the newest
//                reading of the sounds fit to show gives with its own stated scatter
//   may move     the level by DRIFT_BE_MS a second, each tooth by TOOTH_DRIFT_MS a second
//
// What the first round's filter had and this keeps: a gap more than GATE standard deviations off is
// left out; RUN such gaps running that agree start the level again with a wide uncertainty.
// What is new: the teeth; the gap's noise taken from every gap, left out or not, and widened for
// what neighbouring cycles share; and the rules for when the value may be shown.

import { cycleGaps, med, mad } from './joint.mjs';

export const R2 = {
  DRIFT_BE_MS: 0.01,
  TEETH: 20, // 0: no teeth in the state
  TOOTH_PRIOR_MS: 0.05,
  TOOTH_DRIFT_MS: 0.0005,
  TEETH_CHECK: true,
  GATE: 3,
  RUN: 6,
  JUMP_BE_MS: 1.0,
  MIN_GAP_SD: 0.02,
  SCATTER_GAPS: 32,
  COLOUR: true, // widen the gap's noise by what neighbouring cycles share
  COLOUR_GAPS: 240,
  COLOUR_MIN: 4 / 3, // a tock and its two ticks: neighbouring gaps share a tick
  COLOUR_START: 2.5,
  // When the value may be shown.
  MAX_SD: 0.1, // today's limit for the beat error's stated scatter
  MAX_GAP_SD: 0.15, // beyond this the gaps scatter too far for a few seconds of them to say anything
  FOLLOWING: 16, // of the last so many gaps, most must have been taken
  OFFSET_STALE_S: 120,
  OFFSET_AGE_MS: 0.001, // a second
};

/** Cycle gaps keyed by their cycle number, which counts teeth. */
export function numberedGaps(beats) {
  const byN = new Map();
  for (const [n, t, type, ok, cycles] of beats) if (ok && cycles === 1) byN.set(n, { t, type });
  const gaps = [];
  for (const [n, b] of byN) {
    if (b.type !== 1) continue;
    const a = byN.get(n - 1);
    const c = byN.get(n + 1);
    if (!a || !c) continue;
    gaps.push({ k: (n - 1) / 2, t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) });
  }
  return gaps.sort((x, y) => x.t - y.t);
}

export class GapFilter {
  /** @param {typeof R2} cfg */
  constructor(cfg) {
    this.cfg = cfg;
    this.n = 1 + cfg.TEETH;
    this.x = null;
    this.P = null;
    this.time = 0;
    /** every gap's innovation over the last SCATTER_GAPS, taken or not */
    this.recent = [];
    /** innovations of the gaps taken, for what neighbours share */
    this.taken = [];
    this.refused = [];
    /** 1 for each of the last FOLLOWING gaps that was taken */
    this.following = [];
    this.restarts = 0;
    this.gated = 0;
    this.count = 0;
    this.plain = [];
    this.fitted = [];
    this.teethRestarts = 0;
    /** the gaps' scatter as it stood at the last sudden change */
    this.carried = null;
  }

  start(level) {
    const { n, cfg } = this;
    const T = cfg.TEETH;
    this.x = new Float64Array(n);
    this.x[0] = level;
    this.P = new Float64Array(n * n);
    this.P[0] = 1;
    // Teeth that sum to nothing: sigma^2 (I - 11'/T).
    for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) this.P[(1 + i) * n + 1 + j] = cfg.TOOTH_PRIOR_MS ** 2 * ((i === j ? 1 : 0) - 1 / T);
  }

  advance(to) {
    const dt = Math.max(0, to - this.time);
    this.time = Math.max(this.time, to);
    if (!this.x || dt === 0) return;
    const { n, cfg } = this;
    const T = cfg.TEETH;
    this.P[0] += cfg.DRIFT_BE_MS ** 2 * dt;
    const q = cfg.TOOTH_DRIFT_MS ** 2 * dt;
    for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) this.P[(1 + i) * n + 1 + j] += q * ((i === j ? 1 : 0) - 1 / T);
  }

  scatter() {
    // A sudden change of the level is not a change of the gaps' scatter: the figure from before it
    // stands until half a window of new gaps is in.
    if (this.carried !== null && this.recent.length < this.cfg.SCATTER_GAPS / 2) return this.carried;
    return this.recent.length >= 8 ? Math.max(this.cfg.MIN_GAP_SD, mad(this.recent)) : 0.1;
  }

  /** By how much neighbouring cycles' shared errors widen the noise of a mean of many gaps. */
  colour() {
    const c = this.cfg;
    if (!c.COLOUR) return 1;
    const xs = this.taken;
    if (xs.length < 80) return c.COLOUR_START;
    const m = xs.reduce((s, v) => s + v.y, 0) / xs.length;
    let v0 = 0;
    for (const v of xs) v0 += (v.y - m) ** 2;
    const byK = new Map(xs.map((v) => [v.k, v.y - m]));
    let k = 1;
    for (let lag = 1; lag <= 3; lag++) {
      let s = 0;
      let cnt = 0;
      for (const [kk, y] of byK) { const w = byK.get(kk + lag); if (w !== undefined) { s += y * w; cnt++; } }
      if (cnt > 20) k += 2 * Math.max(0, (s / cnt) / (v0 / xs.length));
    }
    return Math.max(c.COLOUR_MIN, k);
  }

  /** Row of the measurement: the level and one tooth. */
  tooth(k) {
    const T = this.cfg.TEETH;
    return T ? 1 + (((k % T) + T) % T) : -1;
  }

  predict(j) {
    return this.x[0] + (j > 0 ? this.x[j] : 0);
  }

  update(j, value, R) {
    const { n, P, x } = this;
    const PH = new Float64Array(n);
    for (let i = 0; i < n; i++) PH[i] = P[i * n] + (j > 0 ? P[i * n + j] : 0);
    const S = PH[0] + (j > 0 ? PH[j] : 0) + R;
    const y = value - this.predict(j);
    for (let i = 0; i < n; i++) x[i] += (PH[i] / S) * y;
    for (let i = 0; i < n; i++) { const Ki = PH[i] / S; for (let l = 0; l < n; l++) P[i * n + l] -= Ki * PH[l]; }
  }

  /** One cycle's gap. */
  gap(k, time, value) {
    const c = this.cfg;
    if (!this.x) { this.time = time; this.start(value); this.count = 1; return; }
    this.advance(time);
    this.count++;
    const { n, P } = this;
    const j = this.tooth(k);
    const sd = this.scatter();
    const R = sd * sd * this.colour();
    const S = P[0] + (j > 0 ? P[j * n + j] + 2 * P[j] : 0) + sd * sd;
    const y = value - this.predict(j);
    this.recent.push(y);
    if (this.recent.length > c.SCATTER_GAPS) this.recent.shift();
    // The same gaps without the teeth: if they fit clearly better that way over four turns, the teeth in the
    // state are not the wheel's (the count is wrong, or the cycle numbers slipped) and start again.
    if (j > 0) {
      this.plain.push(value - this.x[0]);
      if (this.plain.length > 4 * c.TEETH) this.plain.shift();
      this.fitted.push(y);
      if (this.fitted.length > 4 * c.TEETH) this.fitted.shift();
      if (c.TEETH_CHECK && this.plain.length === 4 * c.TEETH && mad(this.fitted) > 1.3 * mad(this.plain)) {
        const T = c.TEETH;
        for (let i = 0; i < T; i++) { this.x[1 + i] = 0; this.P[1 + i] = 0; this.P[(1 + i) * n] = 0; for (let l = 0; l < T; l++) this.P[(1 + i) * n + 1 + l] = c.TOOTH_PRIOR_MS ** 2 * ((i === l ? 1 : 0) - 1 / T); }
        this.plain = [];
        this.fitted = [];
        this.teethRestarts++;
      }
    }
    if (Math.abs(y) > c.GATE * Math.sqrt(S)) {
      this.gated++;
      this.following.push(0);
      if (this.following.length > c.FOLLOWING) this.following.shift();
      this.refused.push({ k, value, y, t: time });
      if (this.refused.length >= c.RUN) {
        const last = this.refused.slice(-c.RUN);
        const ys = last.map((v) => v.y);
        const m = med(ys);
        if (ys.every((v) => Math.sign(v) === Math.sign(m)) && mad(ys) <= c.GATE * Math.max(sd, 0.05)) {
          // A sudden change, seen RUN times running: the level starts again; the teeth are the wheel's and stay.
          this.P[0] += c.JUMP_BE_MS ** 2;
          this.restarts++;
          // The change itself came with the first of the gaps left out.
          this.lastRestart = last[0].t ?? time;
          this.carried = sd;
          for (const v of last) this.update(this.tooth(v.k), v.value, R);
          this.refused = [];
          this.recent = [];
          this.following = [];
          this.plain = [];
          this.fitted = [];
        }
      }
      return;
    }
    this.refused = [];
    this.following.push(1);
    if (this.following.length > c.FOLLOWING) this.following.shift();
    this.taken.push({ k, y });
    if (this.taken.length > c.COLOUR_GAPS) this.taken.shift();
    this.update(j, value, R);
  }

  value() {
    if (!this.x) return null;
    const f = this.following;
    return { level: this.x[0], sd: Math.sqrt(Math.max(this.P[0], 0)), gapSd: this.scatter(), colour: this.colour(), following: f.length ? f.reduce((s, v) => s + v, 0) / f.length : 1, teeth: Array.from(this.x.slice(1)) };
  }
}

/**
 * Run the second round's beat error over one log, once a second.
 * @param {any} log a log of run.mjs, made with the sudden-change rule off
 * @param {Partial<typeof R2>} [overrides]
 * @param {{shift?: (t: number) => number, tooth?: (k: number) => number}} [more] `shift`: a known change
 *   added to every tock's time from the log, in ms, to try a step on a real recording; `tooth`: a
 *   pattern added by cycle number, to give a simulated watch a real escape wheel's teeth
 */
export function runLever2(log, overrides = {}, more = {}) {
  const cfg = { ...R2, ...overrides };
  const gaps = numberedGaps(log.beats);
  if (more.shift) for (const g of gaps) g.g += more.shift(g.t);
  if (more.tooth) for (const g of gaps) g.g += more.tooth(g.k);
  // The offset between the timed sounds and the unlocks, from each reading of the sounds fit to show.
  // Each reading in which the sounds were found gives an offset. `sd` is the reading's own stated
  // scatter of the beat error; `placed` is the scatter of the two unlocks' places alone (no more than
  // the two lifts' scatters together), which is all the offset depends on. `shown`: fit to show today.
  const offsets = log.stage.filter((s) => s.why === null && s.scatter && s.failing !== null && s.failing <= 0.05 && ['scatter', 'placement', null].includes(s.beHeld)).map((s) => ({ at: s.t, from: s.window[0], c: s.timestampGapMs - s.unlockGapMs, sd: s.scatter.unlockGapMs, placed: Math.hypot(s.scatter.liftMs[0], s.scatter.liftMs[1]), shown: s.beHeld === null }));
  const irregularAt = (t) => { let cur = false; for (const r of log.readings) { if (r.t > t) break; if (!r.final) cur = !!r.irregular; } return cur; };
  // The beat numbers carry on through the tracker's own restarts (the teeth of both ETA recordings
  // fold cleanly across them), so only a lost lock starts the filter again.
  const lostAt = log.status.filter((s, i) => s.state === 'listening' && i > 0).map((s) => s.t);
  const lostBy = (t) => lostAt.filter((x) => x <= t).length;
  let f = new GapFilter(cfg);
  let lost = 0;
  let gi = 0;
  const out = [];
  for (let at = 1; at <= log.seconds; at++) {
    while (gi < gaps.length && gaps[gi].t <= at) {
      const g = gaps[gi++];
      // The app lost the beats and found them again: the cycle numbers no longer count the same teeth.
      const ls = lostBy(g.t);
      if (ls !== lost) { lost = ls; const restarts = f.restarts; f = new GapFilter(cfg); f.restarts = restarts; }
      f.gap(g.k, g.t, g.g);
    }
    const live = f.value();
    // The newest offset whose reading does not mix beats from before and after a sudden change: one
    // made before the change, or one whose beats all come after it.
    // A reading whose beats straddle a sudden change mixes two gaps, which widens its stated scatter
    // and can hold it back, though its unlocks are placed as well as ever: its offset is taken with the
    // scatter of the places alone. Any other reading must be fit to show, and keeps its stated scatter.
    // An offset also ages: on the 2 December recording it moved 0.11 ms in 150 s, so each second since
    // its reading adds OFFSET_AGE_MS to its uncertainty. Of the offsets to hand, the one with the least
    // uncertainty now is used, which is the newest unless the newest is much the worse placed.
    const changed = f.lastRestart ?? null;
    let off = null;
    for (const o of offsets) {
      if (o.at > at) break;
      if (at - o.at > cfg.OFFSET_STALE_S) continue;
      const straddles = changed !== null && o.at >= changed && o.from < changed - 1;
      if (!straddles && !o.shown) continue;
      const sdNow = Math.hypot(straddles ? o.placed : o.sd, cfg.OFFSET_AGE_MS * (at - o.at));
      if (!off || sdNow <= off.sd) off = { at: o.at, c: o.c, sd: sdNow, straddles };
    }
    let why = null;
    let be = null;
    let sd = null;
    if (!live || f.count < 8) why = 'few-gaps';
    else if (!off) why = 'no-offset';
    else {
      // The level's uncertainty at this second, with its drift since the last gap.
      const levelSd = Math.sqrt(live.sd ** 2 + cfg.DRIFT_BE_MS ** 2 * Math.max(0, at - f.time));
      be = live.level - off.c;
      sd = Math.hypot(levelSd, off.sd);
      if (irregularAt(at)) why = 'irregular';
      else if (live.gapSd > cfg.MAX_GAP_SD) why = 'scattered';
      else if (live.following < 0.5) why = 'not-following';
      else if (at - f.time > 3) why = 'no-gaps';
      else if (sd > cfg.MAX_SD) why = 'uncertain';
    }
    out.push({ at, be, sd, why, level: live ? live.level : null, levelSd: live ? live.sd : null, gapSd: live ? live.gapSd : null, colour: live ? live.colour : null, offset: off ? off.c : null, offsetSd: off ? off.sd : null, restarts: f.restarts, lastRestart: f.lastRestart ?? null });
  }
  return { rows: out, teeth: f.value() ? f.value().teeth : null, gated: f.gated, gaps: gaps.length, teethRestarts: f.teethRestarts };
}

/** The plain alternative: the mean of the gaps over the last whole turn of the escape wheel, with no state. */
export function runTurnMean(log, teeth = 20, more = {}) {
  const gaps = numberedGaps(log.beats);
  if (more.shift) for (const g of gaps) g.g += more.shift(g.t);
  if (more.tooth) for (const g of gaps) g.g += more.tooth(g.k);
  const offsets = log.stage.filter((s) => s.why === null && s.beHeld === null && s.scatter).map((s) => ({ at: s.t, c: s.timestampGapMs - s.unlockGapMs, sd: s.scatter.unlockGapMs }));
  const out = [];
  let gi = 0;
  for (let at = 1; at <= log.seconds; at++) {
    while (gi < gaps.length && gaps[gi].t <= at) gi++;
    const last = gaps.slice(Math.max(0, gi - teeth), gi);
    let off = null;
    for (const o of offsets) { if (o.at <= at) off = o; else break; }
    // A whole turn: the last `teeth` cycles with none missing.
    const whole = last.length === teeth && last[teeth - 1].k - last[0].k === teeth - 1 && at - last[teeth - 1].t < 1;
    if (!whole || !off) { out.push({ at, be: null, sd: null }); continue; }
    const m = last.reduce((s, v) => s + v.g, 0) / teeth;
    out.push({ at, be: m - off.c, sd: Math.hypot(mad(last.map((v) => v.g)) / Math.sqrt(teeth), off.sd), level: m });
  }
  return out;
}

export { cycleGaps, med, mad };
