// The Rate & Amplitude graph: the rate in seconds per day above and the amplitude in degrees
// below, over the whole run, as a bench timegrapher plots them over hours to show a watch's
// trouble that one reading cannot: a rate that drifts as the mainspring runs down, or an
// amplitude that dips once an hour. Each line is what the readout showed second by second, with
// its uncertainty as a shaded band, and a break wherever the readout showed a dash. The two
// share the time across but each has its own scale: two measures, two panels. Touching the graph
// reads both at that moment.

import { prepare, chartColors, drawMessage } from './canvas.js';
import { historyRange, ticks, timeTicks, formatRate, formatElapsed } from './model.js';

/** @typedef {import('./model.js').HistorySample} HistorySample */

/** `top` and `gap` leave room above each panel for its name, clear of the line. */
const PAD = { left: 44, right: 10, top: 18, bottom: 22, gap: 28 };
/** The narrowest scales: a steady watch's rate wanders by a second a day or so between
 *  readings and its amplitude by a few degrees, and neither should fill the panel. */
const RATE_MIN_SPAN = 4;
const AMPLITUDE_MIN_SPAN = 20;
/** At least this much of the time axis is drawn, so that the first seconds are not stretched. */
const MIN_SECONDS = 60;

/**
 * One panel's series: a value and its uncertainty at each sample, null for a dash.
 * @typedef {{v: (s: HistorySample) => number|null, sd: (s: HistorySample) => number|null}} Series
 */

/** @type {Series} */
const RATE = { v: (s) => s.rate, sd: (s) => s.rateSd };
/** @type {Series} */
const AMPLITUDE = { v: (s) => s.amplitude, sd: (s) => s.amplitudeSd };

export class RateAmplitudeView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {(picked: HistorySample|null) => void} onPick told which moment is being read, or
   *   null when none is
   */
  constructor(canvas, onPick) {
    this.canvas = canvas;
    this.onPick = onPick;
    /** @type {HistorySample[]} */
    this.samples = [];
    this.to = MIN_SECONDS;
    this.message = '';
    /** @type {HistorySample|null} */
    this.picked = null;
    /** What was last drawn, so that the graph is drawn again only when it would change. */
    this.drawn = '';
    /** The plot's width in CSS pixels, read once a draw rather than once a sample. */
    this.plotWidth = 1;
    /** Whether any rate or amplitude has been drawn, so that there is something to read. */
    this.hasData = false;
    const pick = (/** @type {PointerEvent} */ e) => {
      this.picked = this.nearest(e.offsetX);
      this.onPick(this.picked);
      this.draw();
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pick(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType === 'mouse') pick(e);
    });
    // As on the trace: a mouse reading ends when the pointer leaves, a finger's at the next touch.
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.picked = null;
      this.onPick(null);
      this.draw();
    });
  }

  /**
   * @param {HistorySample[]} samples in time order
   * @param {number} now seconds of the run so far
   * @param {string} message shown while there is nothing to draw
   */
  set(samples, now, message) {
    this.samples = samples;
    // Whole seconds: the screen is redrawn for every chunk of audio, and this graph changes once
    // a second, when a reading comes.
    this.to = Math.max(MIN_SECONDS, Math.ceil(now));
    this.message = message;
    // A new run takes the reading away.
    if (this.picked && !samples.includes(this.picked)) {
      this.picked = null;
      this.onPick(null);
    }
    const c = chartColors(this.canvas);
    const key = [samples.length, samples.length ? samples[samples.length - 1].t : 0, this.to, message, this.canvas.clientWidth, this.canvas.clientHeight, c.accent, c.surface].join('|');
    if (key === this.drawn) return;
    this.draw();
  }

  /** @param {number} t */
  x(t) {
    return PAD.left + (t / this.to) * this.plotWidth;
  }

  /**
   * The sample nearest a point across: the crosshair finds the moment, the finger need not land
   * on a line.
   * @param {number} px
   * @returns {HistorySample|null}
   */
  nearest(px) {
    let best = null;
    let bestD = Infinity;
    for (const s of this.samples) {
      if (s.rate === null && s.amplitude === null) continue;
      const d = Math.abs(this.x(s.t) - px);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return bestD <= 24 ? best : null;
  }

  draw() {
    const { ctx, width, height } = prepare(this.canvas);
    this.plotWidth = Math.max(1, width - PAD.left - PAD.right);
    const c = chartColors(this.canvas);
    const last = this.samples[this.samples.length - 1];
    this.drawn = [this.samples.length, last ? last.t : 0, this.to, this.message, this.canvas.clientWidth, this.canvas.clientHeight, c.accent, c.surface].join('|');
    ctx.font = `11px ${c.font}`;
    const panelHeight = (height - PAD.top - PAD.bottom - PAD.gap) / 2;
    const panels = [
      { series: RATE, top: PAD.top, unit: 's/d', range: historyRange(this.values(RATE), RATE_MIN_SPAN) },
      { series: AMPLITUDE, top: PAD.top + panelHeight + PAD.gap, unit: '°', range: historyRange(this.values(AMPLITUDE), AMPLITUDE_MIN_SPAN, [240, 300]) },
    ];
    // Time across, under the lower panel; its gridlines run through both, behind the lines.
    ctx.fillStyle = c.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = 1;
    for (const { t, label } of timeTicks(this.to, Math.max(2, Math.floor(this.plotWidth / 70)))) {
      const px = Math.round(this.x(t)) + 0.5;
      for (const p of panels) {
        ctx.beginPath();
        ctx.moveTo(px, p.top);
        ctx.lineTo(px, p.top + panelHeight);
        ctx.stroke();
      }
      ctx.fillText(label, Math.min(width - PAD.right - 12, Math.max(PAD.left + 4, px)), height - PAD.bottom + 6);
    }
    for (const p of panels) this.panel(ctx, c, p.series, p.top, panelHeight, p.range, p.unit, width);

    // The moment being read: a hairline through both panels.
    if (this.picked) {
      const px = Math.round(this.x(this.picked.t)) + 0.5;
      ctx.strokeStyle = c.text;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, PAD.top);
      ctx.lineTo(px, height - PAD.bottom);
      ctx.stroke();
    }

    this.hasData = this.samples.some((s) => s.rate !== null || s.amplitude !== null);
    this.canvas.setAttribute('aria-label', this.label());
    if (!this.hasData) {
      // In the middle of the rate panel: the gap between the panels holds the amplitude's name,
      // which a long message such as "Downloading 10.3 of 23.0 MB" ran into until 3 December 2026.
      drawMessage(ctx, this.message, PAD.left + (width - PAD.left - PAD.right) / 2, PAD.top + panelHeight / 2, c, 13);
    }
  }

  /**
   * The graph for a screen reader: how long it covers and between what values each reading
   * moved. Worked out when the graph is drawn, once a second, not at every redraw of the screen.
   * @returns {string}
   */
  label() {
    if (!this.hasData) return `Rate and amplitude: ${this.message}`;
    /** @param {Series} series */
    const span = (series) => {
      // A loop rather than Math.min(...values): a day of samples is more arguments than Safari
      // allows in one call.
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of this.samples) {
        const v = series.v(s);
        if (v === null) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      return lo <= hi ? [lo, hi] : null;
    };
    const rate = span(RATE);
    const amplitude = span(AMPLITUDE);
    const last = this.samples[this.samples.length - 1];
    const parts = [`Rate and amplitude over ${formatElapsed(last ? last.t : 0)}`];
    if (rate) parts.push(`rate from ${formatRate(rate[0])} to ${formatRate(rate[1])} s/d`);
    if (amplitude) parts.push(`amplitude from ${amplitude[0].toFixed(0)}° to ${amplitude[1].toFixed(0)}°`);
    return parts.join(', ');
  }

  /**
   * @param {Series} series
   * @returns {number[]}
   */
  values(series) {
    // The scale needs only the spread of the values, so a long run is sampled evenly: sorting a
    // day's 86,400 values twice a second would take much of a phone's time.
    const every = Math.max(1, Math.floor(this.samples.length / 4000));
    /** @type {number[]} */
    const out = [];
    for (let i = 0; i < this.samples.length; i += every) {
      const v = series.v(this.samples[i]);
      if (v !== null) out.push(v);
    }
    return out;
  }

  /**
   * One panel: its scale and gridlines, the uncertainty band and the line, broken at every dash.
   * When there are more samples than pixels across, each pixel column shows the lowest and the
   * highest of its samples, so that a brief dip still shows on a long run.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('./canvas.js').ChartColors} c
   * @param {Series} series
   * @param {number} top
   * @param {number} h
   * @param {[number, number]} range
   * @param {string} unit
   * @param {number} width
   */
  panel(ctx, c, series, top, h, range, unit, width) {
    const [lo, hi] = range;
    const y = (/** @type {number} */ v) => top + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * h;
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.grid;
    ctx.fillStyle = c.text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const marks = ticks(lo, hi, 5);
    const step = marks.length > 1 ? marks[1] - marks[0] : 1;
    const digits = step < 1 ? 1 : 0;
    for (const v of marks) {
      const py = Math.round(y(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD.left, py);
      ctx.lineTo(width - PAD.right, py);
      ctx.stroke();
      ctx.fillText(`${v.toFixed(digits).replace('-', '−')}${unit === '°' ? '°' : ''}`, PAD.left - 6, py);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(unit === '°' ? 'Amplitude, degrees' : 'Rate, seconds a day', PAD.left, top - 4);

    // Runs of consecutive shown samples, each drawn on its own.
    /** @type {{x: number, v: number, sd: number}[][]} */
    const runs = [];
    /** @type {{x: number, v: number, sd: number}[]} */
    let current = [];
    for (const s of this.samples) {
      const v = series.v(s);
      const sd = series.sd(s);
      if (v === null || sd === null) {
        if (current.length) runs.push(current);
        current = [];
        continue;
      }
      current.push({ x: this.x(s.t), v, sd });
    }
    if (current.length) runs.push(current);

    for (const run of runs) {
      const cols = columns(run);
      // The band: from the lowest value less its uncertainty to the highest plus its own.
      ctx.fillStyle = c.accent;
      ctx.globalAlpha = 0.18;
      ctx.beginPath();
      cols.forEach((k, i) => (i ? ctx.lineTo(k.x, y(k.top)) : ctx.moveTo(k.x, y(k.top))));
      for (let i = cols.length - 1; i >= 0; i--) ctx.lineTo(cols[i].x, y(cols[i].bottom));
      ctx.closePath();
      if (cols.length > 1) ctx.fill();
      ctx.globalAlpha = 1;
      // The line, and in a crowded column a stroke from its lowest value to its highest.
      ctx.strokeStyle = c.accent;
      ctx.fillStyle = c.accent;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (cols.length === 1) {
        ctx.beginPath();
        ctx.arc(cols[0].x, y(cols[0].mid), 2.5, 0, 2 * Math.PI);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      cols.forEach((k, i) => (i ? ctx.lineTo(k.x, y(k.mid)) : ctx.moveTo(k.x, y(k.mid))));
      // The crowded columns' strokes go in the same path, so the line is drawn in one go.
      for (const k of cols) {
        if (k.max - k.min <= 0) continue;
        ctx.moveTo(k.x, y(k.min));
        ctx.lineTo(k.x, y(k.max));
      }
      ctx.stroke();
    }

    // The moment being read: a dot on the line.
    if (this.picked) {
      const v = series.v(this.picked);
      if (v !== null) {
        ctx.fillStyle = c.accent;
        ctx.strokeStyle = c.surface;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(this.x(this.picked.t), y(v), 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
    }
  }
}

/**
 * A run of samples reduced to at most one point per pixel column: the mean, the lowest and the
 * highest value there, and the band's edges.
 * @param {{x: number, v: number, sd: number}[]} run
 * @returns {{x: number, mid: number, min: number, max: number, top: number, bottom: number}[]}
 */
function columns(run) {
  /** @type {{x: number, mid: number, min: number, max: number, top: number, bottom: number}[]} */
  const out = [];
  let i = 0;
  while (i < run.length) {
    const col = Math.floor(run[i].x);
    let sum = 0;
    let n = 0;
    let min = Infinity;
    let max = -Infinity;
    let top = -Infinity;
    let bottom = Infinity;
    let x = 0;
    while (i < run.length && Math.floor(run[i].x) === col) {
      const p = run[i];
      sum += p.v;
      x += p.x;
      n++;
      min = Math.min(min, p.v);
      max = Math.max(max, p.v);
      top = Math.max(top, p.v + p.sd);
      bottom = Math.min(bottom, p.v - p.sd);
      i++;
    }
    out.push({ x: x / n, mid: sum / n, min, max, top, bottom });
  }
  return out;
}
