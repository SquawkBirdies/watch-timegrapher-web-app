import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archive, withoutLog, cleanHistory, describeLogLine, csvName, logCsv, localStamp, CSV_COLUMNS } from '../js/ui/history.js';
import { emptyLog, withReading, withWatch, watchTitle, cleanLog, WATCH_NAME_MAX } from '../js/ui/positions.js';
import { loadHistory, saveHistory } from '../js/store.js';

/**
 * @typedef {import('../js/ui/positions.js').PositionReading} PositionReading
 * @typedef {import('../js/ui/positions.js').PositionLog} PositionLog
 */

/**
 * A saved reading with the fields a test does not care about filled in.
 * @param {number} rate
 * @param {number} rateSd
 * @param {number|null} beatErrorMs
 * @param {Partial<PositionReading>} [more]
 * @returns {PositionReading}
 */
function reading(rate, rateSd, beatErrorMs, more = {}) {
  return {
    rate,
    rateSd,
    beatErrorMs,
    beatErrorSd: beatErrorMs === null ? null : 0.03,
    beatErrorGap: beatErrorMs === null ? 'waiting' : null,
    amplitude: 262.4,
    amplitudeSd: 2.44,
    amplitudeGap: null,
    liftAngle: 36,
    irregular: false,
    beats: 96,
    cycles: [1, 1],
    windowSeconds: 20,
    seconds: 19.6,
    bph: 25200,
    escapement: 'coaxial',
    source: 'Microphone',
    savedAt: '2026-12-03T17:30:05.000Z',
    ...more,
  };
}

/** Local times, so that what the tests expect does not depend on the computer's time zone. */
const at = (/** @type {number} */ day, /** @type {number} */ h, /** @type {number} */ m, /** @type {number} */ s = 0) => new Date(2026, 11, day, h, m, s).toISOString();

/**
 * A log of the Omega, six positions, one saved before its sounds were read and one uncertain.
 * @returns {PositionLog}
 */
function omegaLog() {
  let log = withWatch(emptyLog(), 'Omega Seamaster 300');
  log = withReading(log, 'dialUp', reading(1.84, 0.12, 0.112, { savedAt: at(3, 9, 30, 5) }));
  log = withReading(log, 'dialDown', reading(2.31, 0.15, 0.094, { amplitude: 265.1, savedAt: at(3, 9, 31, 40) }));
  log = withReading(log, 'crownUp', reading(-1.44, 0.21, 0.143, { amplitude: 241, amplitudeSd: 3.3, savedAt: at(3, 9, 33, 2) }));
  log = withReading(log, 'crownDown', reading(-0.04, 0.18, 0.12, { amplitude: 238.2, savedAt: at(3, 9, 34, 30) }));
  log = withReading(log, 'crownLeft', reading(-1.2, 0.33, null, { amplitude: null, amplitudeSd: null, amplitudeGap: 'one-block', savedAt: at(3, 9, 35, 58) }));
  log = withReading(log, 'crownRight', reading(0.3, 1.4, 0.13, { amplitude: 236, amplitudeSd: 4, beats: 33, cycles: [8, 8], windowSeconds: 40.2, seconds: 38, source: 'Simulator', savedAt: at(3, 9, 37, 20) }));
  return log;
}

test('a log carries its watch\'s name through saves and storage, and an unnamed one says so', () => {
  const log = omegaLog();
  assert.equal(log.watch, 'Omega Seamaster 300');
  assert.equal(log.started, at(3, 9, 30, 5), 'started at its first save');
  assert.equal(watchTitle(log), 'Omega Seamaster 300');
  assert.equal(watchTitle(withWatch(log, '   ')), 'Unnamed watch');
  assert.equal(withWatch(log, 'x'.repeat(200)).watch.length, WATCH_NAME_MAX);
  assert.deepEqual(cleanLog(JSON.parse(JSON.stringify(log))), log);
  // A name typed before the first position is saved is kept too.
  assert.deepEqual(cleanLog({ watch: 'ETA 2836-2', readings: {} }), { started: null, watch: 'ETA 2836-2', readings: {} });
  // A log saved before 3 December 2026 has no name.
  const { watch, ...before } = JSON.parse(JSON.stringify(log));
  assert.equal(watch, 'Omega Seamaster 300');
  assert.equal(cleanLog(before).watch, '');
  assert.equal(cleanLog({ ...before, watch: 42 }).watch, '');
});

test('Start new log moves a finished log into History, newest first, and a deleted log leaves it', () => {
  const omega = omegaLog();
  const eta = withReading(withWatch(emptyLog(), 'ETA 2836-2'), 'dialUp', reading(6.9, 0.1, 0.3, { savedAt: at(2, 20, 10) }));
  let history = archive([], eta);
  history = archive(history, omega);
  assert.deepEqual(history.map((h) => h.watch), ['Omega Seamaster 300', 'ETA 2836-2']);
  assert.equal(archive(history, emptyLog()), history, 'an empty log is not kept');
  assert.equal(archive(history, omega).length, 2, 'the same log twice is kept once');
  // Ordered by when each log was started, whatever the order they were moved in.
  assert.deepEqual(archive(archive([], omega), eta).map((h) => h.watch), ['Omega Seamaster 300', 'ETA 2836-2']);
  assert.deepEqual(withoutLog(history, /** @type {string} */ (eta.started)).map((h) => h.watch), ['Omega Seamaster 300']);
  assert.deepEqual(withoutLog(history, 'no such log'), history);
  // From storage: valid logs only, each once, newest first.
  const stored = JSON.parse(JSON.stringify([eta, omega, eta, { watch: 'empty', readings: {} }, 'junk']));
  assert.deepEqual(cleanHistory(stored), history);
  assert.deepEqual(cleanHistory({}), []);
  // Without the browser's storage (as here, in Node) History is empty and cannot be kept, so the
  // page keeps the log rather than clearing it.
  assert.deepEqual(loadHistory(), []);
  assert.equal(saveHistory(history), false);
});

test('a log\'s line in History gives its date, positions, average and spread', () => {
  const date = (/** @type {Date} */ d) => `${d.getDate()}/${d.getMonth() + 1}`;
  // Crown right is uncertain, so left out of the average and the spread, as on the screen.
  assert.equal(describeLogLine(omegaLog(), date), '3/12 · 6 of 6 positions · average +0.3 s/d · spread 3.8 s/d');
  const one = withReading(emptyLog(), 'dialUp', reading(6.9, 0.1, 0.3, { savedAt: at(2, 20, 10) }));
  assert.equal(describeLogLine(one, date), '2/12 · 1 of 6 positions · average +6.9 s/d');
  const uncertain = withReading(emptyLog(), 'dialUp', reading(6.9, 3, 0.3, { savedAt: at(2, 20, 10) }));
  assert.equal(describeLogLine(uncertain, date), '2/12 · 1 of 6 positions · no certain rate');
  assert.equal(describeLogLine(emptyLog(), date), 'No positions yet');
});

test('an exported file is named for its watch and when its log was started', () => {
  const log = omegaLog();
  assert.equal(csvName(log), 'timegrapher-omega-seamaster-300-20261203-093005.csv');
  assert.equal(csvName(withWatch(log, 'Jaeger-LeCoultre Reverso “Tribute”, 1931 / 2016')), 'timegrapher-jaeger-lecoultre-reverso-tribute-1931-2016-20261203-093005.csv');
  assert.equal(
    csvName(withWatch(log, 'Grand Seiko Spring Drive Chronograph GMT Limited Edition SBGC001')),
    'timegrapher-grand-seiko-spring-drive-chronograph-gmt-limited-20261203-093005.csv',
    'a long name is cut after a whole word',
  );
  assert.equal(csvName(withWatch(log, 'Montre à quartz')), 'timegrapher-montre-a-quartz-20261203-093005.csv');
  assert.equal(csvName(withWatch(log, '')), 'timegrapher-log-20261203-093005.csv');
  assert.equal(csvName(withWatch(log, '時計')), 'timegrapher-log-20261203-093005.csv');
  assert.equal(localStamp(new Date(2026, 0, 5, 7, 8, 9)), '2026-01-05 07:08:09');
});

test('the CSV file has a header, a row for each position as the screen rounds it, and a summary row', () => {
  const log = omegaLog();
  const text = logCsv(log, { exported: new Date(2026, 11, 3, 10, 20, 56), version: '04dc24c', timeZone: 'America/Los_Angeles' });
  assert.ok(text.startsWith('﻿'), 'starts with a byte order mark, so that ± and ° read as UTF-8');
  assert.ok(text.endsWith('\r\n'));
  const lines = text.slice(1).split('\r\n');
  assert.deepEqual(lines, [
    'Watch,Omega Seamaster 300',
    'Log started,2026-12-03 09:30:05',
    'Exported,2026-12-03 10:20:56',
    'Time zone,America/Los_Angeles',
    'App version,04dc24c',
    '',
    CSV_COLUMNS.join(','),
    'Dial up,1.8,0.1,0.11,0.03,262,2.4,36,20,96,2026-12-03 09:30:05,',
    'Dial down,2.3,0.1,0.09,0.03,265,2.4,36,20,96,2026-12-03 09:31:40,',
    'Crown up,-1.4,0.2,0.14,0.03,241,3.3,36,20,96,2026-12-03 09:33:02,',
    // A rate that rounds to nothing has no sign.
    'Crown down,0.0,0.2,0.12,0.03,238,2.4,36,20,96,2026-12-03 09:34:30,',
    'Crown left,-1.2,0.3,,,,,36,20,96,2026-12-03 09:35:58,no beat error: saved before 15 s of beats; no amplitude: saved before 20 s of beats',
    'Crown right,0.3,1.4,0.13,0.03,236,4.0,36,40,33,2026-12-03 09:37:20,"33 timestamps of 8 cycles; uncertain, left out of the average; measured from Simulator"',
    'Summary,0.3,,0.14,,241,,,,,,"average rate over 5 positions; spread 3.8 s/day, dial down fastest, crown up slowest; largest beat error in crown up; median amplitude of 5 positions; left out as uncertain by more than ±1 s/day: crown right"',
    '',
  ]);
  // Every line of the table has a field for each column.
  for (const line of lines.slice(6, 14)) assert.equal(line.replace(/"[^"]*"/g, '').split(',').length, CSV_COLUMNS.length, line);
  // A name with commas and quotes stays one field; a missing version and positions not measured say so.
  const odd = logCsv(withWatch(withReading(emptyLog(), 'dialUp', reading(2, 0.1, 0.2)), 'Omega "Spectre", 2016'), { exported: new Date(2026, 11, 3), version: null, timeZone: 'UTC' }).slice(1).split('\r\n');
  assert.equal(odd[0], 'Watch,"Omega ""Spectre"", 2016"');
  assert.equal(odd[4], 'App version,unknown');
  assert.equal(odd[8], 'Dial down,,,,,,,,,,,not measured');
  assert.match(odd[13], /^Summary,2\.0,,0\.20,,262,,,,,,average rate over 1 position; no spread: needs two positions; /);
});
