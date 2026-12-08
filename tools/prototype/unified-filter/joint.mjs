// Scratch prototype of a joint escapement filter (8 December 2026). Not part of the app.
//
// It is run over the logs of run.mjs: the app's own timestamps and the app's own readings of the
// sounds, so that only the estimator differs from what the screen shows today.
//
//   state        t  the mean time from unlock to lock, in ms          (amplitude = lift / (2 sin(pi f t)))
//                e  ("eps") the beat error as a share of t             (beat error = eps * t)
//                g  how much further apart the timed sounds are than the unlocks, as a share of t
//   fed by       each tick-tock cycle's gap between its timed beats:   gap = (eps + g) * t
//                each 10 s block's time from unlock to lock:           y = t        (at the block's middle)
//                each reading of the sounds fit to show:               g = -(unlock gap - timestamp gap) / mean lift
//   may move     t by DRIFT_DEG a second, the beat error by DRIFT_BE_MS a second, g by DRIFT_G a second
//
// A gap more than GATE standard deviations off is left out; RUN gaps running that are left out and
// agree start the beat error and the lift time again with wide uncertainties, as the amplitude
// filter starts again from two blocks.

export const DEFAULTS = {
  DRIFT_DEG: 2, // as the amplitude filter
  DRIFT_BE_MS: 0.01,
  DRIFT_G: 0.001,
  GATE: 3,
  RUN: 6,
  JUMP_BE_MS: 1.0, // how far a sudden change may have moved the beat error (sd)
  JUMP_DEG: 30, // and the amplitude (sd)
  MIN_GAP_SD: 0.02,
  SCATTER_GAPS: 32,
  couple: true, // false: the gap does not inform t (the uncoupled filter: three filters in one)
};

const amplitudeOf = (lift, bph, ms) => lift / (2 * Math.sin(Math.PI * (bph / 7200) * ms * 1e-3));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };

/** Per-cycle gaps of the beats timed alone and confidently: the tock less the midpoint of its ticks. */
export function cycleGaps(beats) {
  const byN = new Map();
  for (const [n, t, type, ok, cycles] of beats) if (ok && cycles === 1) byN.set(n, { t, type });
  const gaps = [];
  for (const [n, b] of byN) {
    if (b.type !== 1) continue;
    const a = byN.get(n - 1);
    const c = byN.get(n + 1);
    if (!a || !c) continue;
    gaps.push({ t: b.t, g: 1e3 * (b.t - (a.t + c.t) / 2) });
  }
  return gaps.sort((x, y) => x.t - y.t);
}

class Filter {
  constructor(cfg, bph, lift) {
    this.cfg = cfg;
    this.bph = bph;
    this.lift = lift;
    this.x = null; // [t, eps, g]
    this.P = null; // 3x3, row-major
    this.time = 0;
    this.hasG = false;
    this.recent = []; // recent gap innovations, for the gap's scatter
    this.refused = []; // gaps left out, running
    this.restarts = 0;
    this.gated = 0;
  }

  clone() {
    const f = new Filter(this.cfg, this.bph, this.lift);
    f.x = this.x ? [...this.x] : null;
    f.P = this.P ? [...this.P] : null;
    f.time = this.time;
    f.hasG = this.hasG;
    f.recent = [...this.recent];
    f.refused = [...this.refused];
    f.restarts = this.restarts;
    f.gated = this.gated;
    f.leftOut = this.leftOut ? { ...this.leftOut } : null;
    f.shared = this.shared;
    return f;
  }

  msPerDeg() {
    return this.x[0] / amplitudeOf(this.lift, this.bph, this.x[0]);
  }

  advance(to) {
    if (!this.x) { this.time = to; return; }
    const dt = Math.max(0, to - this.time);
    this.time = to;
    const c = this.cfg;
    this.P[0] += (c.DRIFT_DEG * this.msPerDeg()) ** 2 * dt;
    this.P[4] += (c.DRIFT_BE_MS / this.x[0]) ** 2 * dt;
    this.P[8] += c.DRIFT_G ** 2 * dt;
  }

  /** Scalar update with predicted value h, row H, measurement z and variance R. */
  update(z, h, H, R) {
    const P = this.P;
    const PH = [P[0] * H[0] + P[1] * H[1] + P[2] * H[2], P[3] * H[0] + P[4] * H[1] + P[5] * H[2], P[6] * H[0] + P[7] * H[1] + P[8] * H[2]];
    const S = H[0] * PH[0] + H[1] * PH[1] + H[2] * PH[2] + R;
    const K = PH.map((v) => v / S);
    const y = z - h;
    for (let i = 0; i < 3; i++) this.x[i] += K[i] * y;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) P[3 * i + j] -= K[i] * PH[j];
    return { y, S };
  }

  gapScatter() {
    return this.recent.length >= 8 ? Math.max(this.cfg.MIN_GAP_SD, mad(this.recent)) : 0.1;
  }

  gapRow() {
    const [t, e, g] = this.x;
    // Uncoupled: the gap is taken as eps * t + (a constant the filter does not tie to t).
    return this.cfg.couple ? [e + g, t, t] : [0, t, 0];
  }

  /** One cycle's gap between its timed beats. */
  gap(time, value) {
    if (!this.x || !this.hasG) return;
    this.advance(time);
    const [t, e, g] = this.x;
    const h = (e + g) * t;
    const H = this.gapRow();
    const P = this.P;
    const PH = [P[0] * H[0] + P[1] * H[1] + P[2] * H[2], P[3] * H[0] + P[4] * H[1] + P[5] * H[2], P[6] * H[0] + P[7] * H[1] + P[8] * H[2]];
    const sd = this.gapScatter();
    const S = H[0] * PH[0] + H[1] * PH[1] + H[2] * PH[2] + sd * sd;
    const y = value - h;
    if (Math.abs(y) > this.cfg.GATE * Math.sqrt(S)) {
      this.gated++;
      this.refused.push(y);
      const r = this.refused;
      if (r.length >= this.cfg.RUN) {
        const last = r.slice(-this.cfg.RUN);
        const m = med(last);
        if (last.every((v) => Math.sign(v) === Math.sign(m)) && mad(last) <= this.cfg.GATE * Math.max(sd, 0.05)) {
          // A sudden change, seen RUN times. It is shared between the beat error and the lift
          // time by how well a jump of each would explain it: a lever's gap hardly depends on its
          // lift time, so there the change can only be the beat error's.
          const sdBe = this.cfg.JUMP_BE_MS;
          const sdT = this.cfg.JUMP_DEG * this.msPerDeg();
          const viaT = this.cfg.couple ? Math.max(sdT * Math.abs(e + g), 1e-6) : 0;
          const like = (/** @type {number} */ sdv) => (sdv > 0 ? Math.exp(-0.5 * (m / sdv) ** 2) / sdv : 0);
          const lBe = like(sdBe);
          const lT = like(viaT);
          const wT = lT / (lT + lBe || 1);
          this.P[4] += (1 - wT) * (sdBe / t) ** 2;
          this.P[0] += wT * sdT ** 2;
          this.shared = wT;
          this.restarts++;
          this.refused = [];
          for (const v of last) this.update(v + h, (this.x[1] + this.x[2]) * this.x[0], this.gapRow(), sd * sd);
          this.recent = [];
        }
      }
      return;
    }
    this.refused = [];
    this.recent.push(y);
    if (this.recent.length > this.cfg.SCATTER_GAPS) this.recent.shift();
    this.update(value, h, H, sd * sd);
  }

  /** A 10 s block's time from unlock to lock. */
  block(ms, sd) {
    if (ms === null || sd === null) return;
    if (!this.x) {
      this.x = [ms, 0, 0];
      this.P = [sd * sd, 0, 0, 0, 1, 0, 0, 0, 1];
      return;
    }
    const S = this.P[0] + sd * sd;
    if (Math.abs(ms - this.x[0]) > this.cfg.GATE * Math.sqrt(S)) {
      // Believed once seen twice, as the amplitude filter does it.
      if (this.leftOut && Math.abs(this.leftOut.ms - ms) <= this.cfg.GATE * Math.hypot(this.leftOut.sd, sd)) {
        this.P[0] += (this.cfg.JUMP_DEG * this.msPerDeg()) ** 2;
        this.update(this.leftOut.ms, this.x[0], [1, 0, 0], this.leftOut.sd ** 2);
        this.update(ms, this.x[0], [1, 0, 0], sd * sd);
        this.leftOut = null;
        this.blockRestarts = (this.blockRestarts || 0) + 1;
      } else {
        this.leftOut = { ms, sd };
      }
      return;
    }
    this.leftOut = null;
    this.update(ms, this.x[0], [1, 0, 0], sd * sd);
  }

  /** A reading of the sounds fit to show: its unlock gap, timestamp gap and mean lift. */
  shape(unlockGap, timestampGap, lift, sdGap) {
    const gMeas = -(unlockGap - timestampGap) / lift;
    const sdG = Math.max(sdGap, 0.005) / lift;
    if (!this.x) return;
    if (!this.hasG) {
      this.x[1] = unlockGap / this.x[0];
      this.x[2] = gMeas;
      this.P[4] = (Math.max(sdGap, 0.005) / this.x[0]) ** 2;
      this.P[8] = sdG * sdG;
      this.P[1] = this.P[2] = this.P[3] = this.P[5] = this.P[6] = this.P[7] = 0;
      this.hasG = true;
      return;
    }
    this.update(gMeas, this.x[2], [0, 0, 1], sdG * sdG);
  }

  value() {
    if (!this.x) return { be: null, beSd: null, amp: null, ampSd: null, lift: null };
    const [t, e] = this.x;
    const P = this.P;
    const amp = amplitudeOf(this.lift, this.bph, t);
    const ampSd = (amp * Math.sqrt(Math.max(P[0], 0))) / t;
    if (!this.hasG) return { be: null, beSd: null, amp, ampSd, lift: t };
    const be = e * t;
    const beVar = t * t * P[4] + e * e * P[0] + 2 * t * e * P[1];
    return { be, beSd: Math.sqrt(Math.max(beVar, 0)), amp, ampSd, lift: t, g: this.x[2] };
  }
}

/**
 * Run the joint filter over one log. Gaps are taken as their tock is timed. A block is applied
 * where its beats were, at its middle, though it arrives with the reading that measured it: the
 * filter is then worked out again from the measurements in order of the time they describe (in
 * an app, from a checkpoint a few tens of seconds back).
 * @returns {{at: number, be: number|null, beSd: number|null, amp: number|null, ampSd: number|null, blockAmp: number|null, blockAmpSd: number|null}[]} once a second
 */
export function runJoint(log, overrides = {}) {
  const cfg = { ...DEFAULTS, ...overrides };
  const bph = log.bph;
  const gaps = cycleGaps(log.beats);
  const arrivals = [];
  for (const g of gaps) arrivals.push({ at: g.t, eff: g.t, kind: 'gap', g });
  for (const s of log.stage) {
    if (s.why !== null) continue;
    for (const b of s.blocks || []) arrivals.push({ at: s.t, eff: b.start + 5, kind: 'block', ms: b.ms, sd: b.sd });
    if (s.beHeld === null && s.scatter) arrivals.push({ at: s.t, eff: s.t, kind: 'shape', unlockGap: s.unlockGapMs, timestampGap: s.timestampGapMs, lift: 0.5 * (s.liftMs[0] + s.liftMs[1]), sd: s.scatter.unlockGapMs });
  }
  const order = { block: 0, shape: 1, gap: 2 };
  arrivals.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  const apply = (f, ev) => {
    f.advance(Math.max(f.time, ev.eff));
    if (ev.kind === 'gap') f.gap(ev.g.t, ev.g.g);
    else if (ev.kind === 'block') f.block(ev.ms, ev.sd);
    else f.shape(ev.unlockGap, ev.timestampGap, ev.lift, ev.sd);
  };
  let f = new Filter(cfg, bph, log.liftAngle);
  /** @type {typeof arrivals} */
  const journal = [];
  /** The amplitude as it stood when the newest block was taken, as today's filter shows it. */
  let atBlock = { amp: null, ampSd: null, at: -Infinity };
  const out = [];
  let nextOut = 1;
  const emit = (upTo) => {
    while (nextOut <= upTo) {
      const live = f.clone();
      live.advance(Math.max(live.time, nextOut));
      const v = live.value();
      out.push({ at: nextOut, be: v.be, beSd: v.beSd, amp: v.amp, ampSd: v.ampSd, lift: v.lift, g: v.g ?? null, blockAmp: nextOut - atBlock.at <= 20 ? atBlock.amp : null, blockAmpSd: nextOut - atBlock.at <= 20 ? atBlock.ampSd : null, restarts: f.restarts, shared: f.shared ?? null });
      nextOut += 1;
    }
  };
  for (const ev of arrivals) {
    emit(ev.at);
    if (ev.kind === 'block') {
      if (ev.ms === null) continue;
      journal.push(ev);
      journal.sort((a, b) => a.eff - b.eff || order[a.kind] - order[b.kind]);
      f = new Filter(cfg, bph, log.liftAngle);
      let snap = null;
      for (const j of journal) {
        apply(f, j);
        if (j === ev) { const v = f.value(); snap = { amp: v.amp, ampSd: v.ampSd, at: ev.at }; }
      }
      if (snap && snap.amp !== null) atBlock = snap;
    } else {
      journal.push(ev);
      apply(f, ev);
    }
  }
  emit(log.seconds);
  return out;
}

/** The plain two-speed reading: the last 5 s of gaps plus the latest shown reading's correction, with no state. */
export function runTwoSpeed(log) {
  const gaps = cycleGaps(log.beats);
  const out = [];
  for (let t = 1; t <= log.seconds; t++) {
    const shown = log.stage.filter((s) => s.t <= t && s.why === null && s.beHeld === null);
    const recent = gaps.filter((g) => g.t > t - 5 && g.t <= t).map((g) => g.g);
    if (!shown.length || recent.length < 5) { out.push({ t, be: null }); continue; }
    const s = shown[shown.length - 1];
    out.push({ t, be: med(recent) + (s.unlockGapMs - s.timestampGapMs), beSd: Math.hypot(mad(recent) / Math.sqrt(recent.length), s.scatter ? s.scatter.unlockGapMs : 0) });
  }
  return out;
}

export { amplitudeOf, med, mad };
