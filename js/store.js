// Settings and the six-position log, kept on this device between visits. The browser's storage
// can be unavailable (private browsing, storage turned off), so every read and write is allowed
// to fail: the app then starts from the defaults each time, with an empty log.

import { cleanLog, emptyLog } from './ui/positions.js';
import { cleanHistory } from './ui/history.js';

/** @typedef {import('./ui/positions.js').PositionLog} PositionLog */
/**
 * The presets themselves are in js/dsp/steps.js, which the page does not load.
 * @typedef {'high'|'medium'|'low'} Sensitivity
 */

/**
 * @typedef {Object} Settings
 * @property {number} bph beat rate in vibrations per hour; 0 means detect it
 * @property {import('./dsp/estimate.js').Escapement} escapement
 * @property {number} liftAngle degrees, for amplitude
 * @property {50|60} humHz mains frequency
 * @property {number} averagingSeconds window of the rate readings
 * @property {Sensitivity} sensitivity how readily the amplitude and the beat error start their
 *   stretch of beats again after the watch changes, and how long that stretch is
 * @property {string} microphoneId the input chosen in the microphone picker; '' for the default
 * @property {boolean} magnetNoticeSeen the magnetism notice has been read once
 * @property {number} saveMinutes how many minutes of microphone audio are kept for saving
 * @property {Mode} mode continuous, or a reading for each of six positions
 * @property {Theme} theme light or dark, or 'auto' to follow the phone
 */

/**
 * 'auto' follows the phone's light or dark setting; 'light' and 'dark' keep to one.
 * @typedef {'auto'|'light'|'dark'} Theme
 */

/**
 * 'continuous' measures for as long as the source runs, recording no position; 'positions' saves
 * a reading for each of the six positions a watch is checked in.
 * @typedef {'continuous'|'positions'} Mode
 */

/** @type {Readonly<Settings>} */
export const DEFAULTS = Object.freeze({
  bph: 0,
  escapement: 'lever',
  liftAngle: 52,
  humHz: 60,
  averagingSeconds: 20,
  sensitivity: 'medium',
  microphoneId: '',
  magnetNoticeSeen: false,
  saveMinutes: 1,
  mode: 'continuous',
  theme: 'auto',
});

export const BEAT_RATES = [18000, 19800, 21600, 25200, 28800, 36000];
export const AVERAGING_CHOICES = [10, 20, 40, 60];
/** Minutes of microphone audio that can be kept for saving. About 12 MB of memory a minute. */
export const SAVE_MINUTES = [1, 2, 5];
export const LIFT_RANGE = [30, 70];

/** Where the settings are kept. index.html reads the theme from here before the page is drawn. */
/**
 * The settings the Settings dialog shows, which its Reset to defaults button sets back (added at
 * Lawrence Fan's request on 28 November 2026). The microphone, the length of audio kept, the
 * mode and whether the magnet notice was seen are set elsewhere, and stay.
 * @type {ReadonlyArray<'bph'|'escapement'|'liftAngle'|'humHz'|'averagingSeconds'|'sensitivity'|'theme'>}
 */
export const DIALOG_SETTINGS = Object.freeze(['bph', 'escapement', 'liftAngle', 'humHz', 'averagingSeconds', 'sensitivity', 'theme']);

/**
 * The settings with those of the Settings dialog back at their defaults.
 * @param {Settings} settings
 * @returns {Settings}
 */
export function withDialogDefaults(settings) {
  /** @type {Record<string, unknown>} */
  const out = { ...settings };
  for (const name of DIALOG_SETTINGS) out[name] = DEFAULTS[name];
  return clean(out);
}

/**
 * What a run takes from a change made in the Settings dialog.
 * @typedef {Object} SettingsChange
 * @property {boolean} restart start the run again: the beat rate or the mains frequency changed
 * @property {boolean} fromSettings when starting again, measure with the escapement and lift
 *   angle of the settings rather than a demo's or the simulator's own
 * @property {import('./dsp/estimate.js').Escapement|null} escapement the escapement the running
 *   run now takes, or null when it keeps its own
 * @property {number|null} liftAngle the lift angle the run now takes, or null when it keeps its own
 * @property {number|null} averagingSeconds the new averaging window, or null
 * @property {Sensitivity|null} sensitivity the new sensitivity, or null
 * @property {boolean} changedAfter a stopped run's escapement or lift angle was changed in
 *   Settings, so that the note on lift angles now speaks of the settings
 */

/**
 * What a change made in the Settings dialog does to the run. A new beat rate or mains frequency
 * starts it again. Otherwise the averaging window and the sensitivity go to the pipeline, and an
 * escapement or lift angle that was changed takes over from the run's own, which a demo or the
 * simulator brings (decided on 27 November 2026). Reset to defaults applies every one of them to
 * a running run, also those it leaves as they were, so that the run then matches the dialog,
 * and a run it starts again is measured with the dialog's too (option B, decided by Lawrence Fan
 * on 28 November 2026). Until then Reset applied only what it changed, so that on his phone a
 * co-axial simulator run with the dialog already at Swiss lever took the default lift angle and
 * kept its co-axial escapement. A stopped run takes from Reset only what it changes.
 * @param {Settings} before
 * @param {Settings} after
 * @param {{running: boolean, escapement: import('./dsp/estimate.js').Escapement, liftAngle: number}|null} run
 * @param {boolean} [reset] the change is Reset to defaults
 * @returns {SettingsChange}
 */
export function settingsChange(before, after, run, reset = false) {
  const all = reset && !!run && run.running;
  const lift = after.liftAngle !== before.liftAngle || (all && !!run && run.liftAngle !== after.liftAngle);
  const escapement = after.escapement !== before.escapement || (all && !!run && run.escapement !== after.escapement);
  return {
    restart: after.bph !== before.bph || after.humHz !== before.humHz,
    fromSettings: all,
    escapement: run && run.running && escapement ? after.escapement : null,
    liftAngle: run && lift ? after.liftAngle : null,
    averagingSeconds: after.averagingSeconds !== before.averagingSeconds ? after.averagingSeconds : null,
    sensitivity: after.sensitivity !== before.sensitivity ? after.sensitivity : null,
    changedAfter: !!run && !run.running && (after.liftAngle !== before.liftAngle || after.escapement !== before.escapement),
  };
}

export const SETTINGS_KEY = 'timegrapher.settings.v1';
const LOG_KEY = 'timegrapher.positions.v1';
const HISTORY_KEY = 'timegrapher.history.v1';

/**
 * A lift angle as typed, if it is one: a number within LIFT_RANGE, to a tenth of a degree.
 * Settings and the simulator's own lift angle both take it this way.
 * @param {unknown} value
 * @returns {number|null}
 */
export function liftAngleOf(value) {
  const lift = Number(value);
  return Number.isFinite(lift) && lift >= LIFT_RANGE[0] && lift <= LIFT_RANGE[1] ? Math.round(lift * 10) / 10 : null;
}

/**
 * Keep only valid values; anything else falls back to the default.
 * @param {Record<string, unknown>} raw
 * @returns {Settings}
 */
export function clean(raw) {
  const s = { ...DEFAULTS };
  const bph = Number(raw.bph);
  if (bph === 0 || BEAT_RATES.includes(bph)) s.bph = bph;
  if (raw.escapement === 'lever' || raw.escapement === 'coaxial') s.escapement = raw.escapement;
  const lift = liftAngleOf(raw.liftAngle);
  if (lift !== null) s.liftAngle = lift;
  const hum = Number(raw.humHz);
  if (hum === 50 || hum === 60) s.humHz = hum;
  const avg = Number(raw.averagingSeconds);
  if (AVERAGING_CHOICES.includes(avg)) s.averagingSeconds = avg;
  if (raw.sensitivity === 'high' || raw.sensitivity === 'medium' || raw.sensitivity === 'low') s.sensitivity = raw.sensitivity;
  if (typeof raw.microphoneId === 'string' && raw.microphoneId.length <= 256) s.microphoneId = raw.microphoneId;
  if (raw.magnetNoticeSeen === true) s.magnetNoticeSeen = true;
  const minutes = Number(raw.saveMinutes);
  if (SAVE_MINUTES.includes(minutes)) s.saveMinutes = minutes;
  if (raw.mode === 'continuous' || raw.mode === 'positions') s.mode = raw.mode;
  if (raw.theme === 'auto' || raw.theme === 'light' || raw.theme === 'dark') s.theme = raw.theme;
  return s;
}

/** @returns {Settings} */
export function loadSettings() {
  try {
    const text = localStorage.getItem(SETTINGS_KEY);
    return clean(text ? JSON.parse(text) : {});
  } catch {
    return { ...DEFAULTS };
  }
}

/** @param {Settings} settings */
export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable: the settings last until the page is closed.
  }
}

/** @returns {PositionLog} the saved log, or an empty one */
export function loadLog() {
  try {
    const text = localStorage.getItem(LOG_KEY);
    return cleanLog(text ? JSON.parse(text) : {});
  } catch {
    return emptyLog();
  }
}

/** @param {PositionLog} log */
export function saveLog(log) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log));
  } catch {
    // Storage unavailable: the log lasts until the page is closed.
  }
}

/** @returns {PositionLog[]} the finished logs kept on the device, newest first */
export function loadHistory() {
  try {
    const text = localStorage.getItem(HISTORY_KEY);
    return cleanHistory(text ? JSON.parse(text) : []);
  } catch {
    return [];
  }
}

/**
 * @param {PositionLog[]} history
 * @returns {boolean} false when it could not be kept, as when the device's storage for the site
 *   is full, so that a log is not cleared before it is safe in History
 */
export function saveHistory(history) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
}
