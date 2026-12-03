// Shared drawing helpers: a canvas sized for the screen's pixel density, and the chart colours
// read from the page's style sheet so that light and dark mode come from one place.

/**
 * Size a canvas's backing store to its displayed size and return a context in CSS pixels.
 * @param {HTMLCanvasElement} canvas
 * @returns {{ctx: CanvasRenderingContext2D, width: number, height: number}}
 */
export function prepare(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/**
 * A message in the middle of an empty chart ("Press Start", "Downloading 10.3 of 23.0 MB"), on a
 * patch of the card's colour, so that no gridline runs through it.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} x centre
 * @param {number} y middle
 * @param {{faint: string, surface: string, font: string}} c
 * @param {number} [size] font size in CSS pixels
 */
export function drawMessage(ctx, text, x, y, c, size = 14) {
  if (!text) return;
  ctx.font = `${size}px ${c.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width;
  ctx.fillStyle = c.surface;
  ctx.fillRect(x - w / 2 - 6, y - size * 0.75, w + 12, size * 1.5);
  ctx.fillStyle = c.faint;
  ctx.fillText(text, x, y);
}

/**
 * @typedef {Object} ChartColors
 * @property {string} tick
 * @property {string} tock
 * @property {string} beat a beat the pipeline has not yet named tick or tock
 * @property {string} dim low-confidence points
 * @property {string} grid
 * @property {string} text
 * @property {string} faint secondary text
 * @property {string} surface
 * @property {string} accent the Rate & Amplitude graph's lines
 * @property {string} font
 */

/**
 * @param {Element} element
 * @returns {ChartColors}
 */
export function chartColors(element) {
  const style = getComputedStyle(element);
  const v = (/** @type {string} */ name) => style.getPropertyValue(name).trim();
  return {
    tick: v('--tick'),
    tock: v('--tock'),
    beat: v('--beat'),
    dim: v('--dim'),
    grid: v('--grid'),
    text: v('--muted'),
    faint: v('--faint'),
    surface: v('--surface'),
    accent: v('--accent'),
    font: v('--font'),
  };
}
