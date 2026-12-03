// History of six-position logs and their export as CSV files (milestone 9, asked for by Lawrence
// Fan on 26 November 2026). "Start new log" moves the finished log here; the list keeps each log
// as it was saved, with its watch's name, and a log can be opened, exported or deleted. Nothing
// here touches the page, so that the tests can run it.

import { POSITIONS, MAX_RATE_SD, positionName, summarise, describeSummary, readingNotes, countText, cleanLog, formatSd } from './positions.js';
import { formatRate, formatMs } from './model.js';
import { stampedName } from './save.js';

/**
 * @typedef {import('./positions.js').PositionLog} PositionLog
 * @typedef {import('./positions.js').PositionReading} PositionReading
 */

/**
 * The history with a finished log put first. A log without readings is not kept. A log already
 * in the history (the same start) is replaced, so that moving it twice keeps one.
 * @param {PositionLog[]} history newest first
 * @param {PositionLog} log
 * @returns {PositionLog[]}
 */
export function archive(history, log) {
  if (!log.started || Object.keys(log.readings).length === 0) return history;
  return newestFirst([log, ...history.filter((h) => h.started !== log.started)]);
}

/**
 * Logs in the order History lists them: by when they were started, newest first.
 * @param {PositionLog[]} logs each with a start
 * @returns {PositionLog[]}
 */
function newestFirst(logs) {
  return logs.sort((a, b) => (/** @type {string} */ (b.started) < /** @type {string} */ (a.started) ? -1 : 1));
}

/**
 * The history without one log.
 * @param {PositionLog[]} history
 * @param {string} started the log's start, which names it
 * @returns {PositionLog[]}
 */
export function withoutLog(history, started) {
  return history.filter((h) => h.started !== started);
}

/**
 * Keep only valid logs from stored history, newest first, each once.
 * @param {unknown} raw
 * @returns {PositionLog[]}
 */
export function cleanHistory(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {PositionLog[]} */
  const logs = [];
  for (const item of raw) {
    const log = cleanLog(item);
    if (log.started && !logs.some((l) => l.started === log.started)) logs.push(log);
  }
  return newestFirst(logs);
}

/**
 * A log's line in the History list, after its watch's name: when it was started, how many
 * positions it holds, and its average and spread.
 * @param {PositionLog} log
 * @param {(date: Date) => string} formatDate the page's way of writing a date
 * @returns {string}
 */
export function describeLogLine(log, formatDate) {
  const count = Object.keys(log.readings).length;
  if (!log.started || count === 0) return 'No positions yet';
  const s = summarise(log);
  const words = describeSummary(s);
  const parts = [formatDate(new Date(log.started)), `${count} of ${POSITIONS.length} positions`];
  parts.push(s.average === null ? 'no certain rate' : `average ${words.average}`);
  if (s.spread !== null) parts.push(`spread ${words.spread}`);
  return parts.join(' · ');
}

/**
 * The CSV file's name: the watch's name, then when the log was started, as
 * timegrapher-omega-seamaster-20261203-143005.csv.
 * @param {PositionLog} log
 * @returns {string}
 */
export function csvName(log) {
  // Letters and digits only, so that the name is safe on every file system; accents are taken
  // off rather than the letters dropped.
  const slug = log.watch
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  // A long name is cut after its last whole word within 48 characters.
  const short = slug.length > 48 ? slug.slice(0, 49).replace(/-[^-]*$/, '') : slug;
  return stampedName(`timegrapher-${short || 'log'}`, 'csv', log.started ? new Date(log.started) : new Date());
}

/**
 * A local date and time as a spreadsheet reads it: 2026-12-03 14:30:05.
 * @param {Date} date
 * @returns {string}
 */
export function localStamp(date) {
  const pad = (/** @type {number} */ v) => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** The columns of the table of positions, after the header lines. */
export const CSV_COLUMNS = Object.freeze([
  'Position',
  'Rate (s/day)',
  'Rate ± (s/day)',
  'Beat error (ms)',
  'Beat error ± (ms)',
  'Amplitude (°)',
  'Amplitude ± (°)',
  'Lift angle (°)',
  'Window (s)',
  'Beats',
  'Saved',
  'Notes',
]);

/**
 * A field as CSV writes it: in quotes when it holds a comma, a quote or a line break, its quotes
 * doubled (RFC 4180).
 * @param {string} text
 * @returns {string}
 */
function field(text) {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * A number as the screen rounds it, written plainly for a spreadsheet: an ASCII minus and no plus
 * sign, where the screen shows "+1.2" and "−1.2".
 * @param {string} shown as the screen shows it
 * @returns {string}
 */
function plain(shown) {
  return shown === '—' ? '' : shown.replace('−', '-').replace('+', '');
}

/**
 * The log as a CSV file's text: a header of the watch's name, when the log was started and
 * exported, the time zone those are in and the app's version; a blank line; then a table with a
 * row for each position, in the usual order, and a summary row. Every number is rounded as the
 * screen shows it, so that the file and the screen agree. Lines end in CRLF, as RFC 4180 has it,
 * and the text starts with a byte order mark so that spreadsheets read ± and ° as UTF-8.
 * @param {PositionLog} log
 * @param {{exported: Date, version: string|null, timeZone: string}} context
 * @returns {string}
 */
export function logCsv(log, context) {
  /** @type {string[][]} */
  const lines = [
    ['Watch', log.watch.trim()],
    ['Log started', log.started ? localStamp(new Date(log.started)) : ''],
    ['Exported', localStamp(context.exported)],
    ['Time zone', context.timeZone],
    ['App version', context.version || 'unknown'],
    [],
    [...CSV_COLUMNS],
  ];
  for (const { id } of POSITIONS) {
    const r = log.readings[id];
    if (!r) {
      lines.push([positionName(id), '', '', '', '', '', '', '', '', '', '', 'not measured']);
      continue;
    }
    const notes = readingNotes(r);
    // The beats column counts timestamps; for a faint watch each averages several cycles, which
    // the notes say, as the row's detail on the screen does.
    const count = countText(r);
    if (!/ beats$/.test(count)) notes.unshift(count);
    if (r.source !== 'Microphone') notes.push(`measured from ${r.source}`);
    lines.push([
      positionName(id),
      plain(formatRate(r.rate)),
      formatSd(r.rateSd),
      r.beatErrorMs === null ? '' : formatMs(r.beatErrorMs),
      r.beatErrorMs === null || r.beatErrorSd === null ? '' : Math.max(r.beatErrorSd, 0.01).toFixed(2),
      r.amplitude === null ? '' : r.amplitude.toFixed(0),
      r.amplitude === null || r.amplitudeSd === null ? '' : Math.max(r.amplitudeSd, 0.1).toFixed(1),
      r.liftAngle === null ? '' : String(r.liftAngle),
      String(Math.round(r.windowSeconds)),
      String(r.beats),
      localStamp(new Date(r.savedAt)),
      notes.join('; '),
    ]);
  }
  const s = summarise(log);
  const words = describeSummary(s);
  const summaryNotes = [
    s.average === null ? 'no average: no certain rate' : `average rate ${words.averageNote}`,
    s.spread === null ? 'no spread: needs two positions' : `spread ${plain(words.spread).replace(' s/d', ' s/day')}, ${words.spreadNote.toLowerCase()}`,
    s.largestBeatError ? `largest beat error in ${positionName(s.largestBeatError.position).toLowerCase()}` : `no beat error: ${words.beatErrorNote}`,
    s.medianAmplitude ? `median amplitude ${words.amplitudeNote}` : `no amplitude: ${words.amplitudeNote}`,
  ];
  if (s.leftOut.length) summaryNotes.push(`left out as uncertain by more than ±${MAX_RATE_SD} s/day: ${s.leftOut.map((id) => positionName(id).toLowerCase()).join(', ')}`);
  lines.push([
    'Summary',
    plain(words.average.replace(' s/d', '')),
    '',
    s.largestBeatError ? formatMs(s.largestBeatError.ms) : '',
    '',
    s.medianAmplitude ? s.medianAmplitude.degrees.toFixed(0) : '',
    '',
    '',
    '',
    '',
    '',
    summaryNotes.join('; '),
  ]);
  return '﻿' + lines.map((line) => line.map(field).join(',')).join('\r\n') + '\r\n';
}
