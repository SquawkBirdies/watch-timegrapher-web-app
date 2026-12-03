// Start-up and wiring of the timegrapher screen. A source (the microphone, the simulator, a demo
// recording or the user's own file) is sent to the pipeline in a worker as it arrives, or paced
// in real time for the simulator and recordings; the worker's events update the measurement
// model, and the screen is redrawn from the model.

import { RateAmplitudeView } from './ui/rate-amplitude.js';
import { Measurement, formatElapsed, formatRate, formatBph, signalLevel, averagingNote, guidance, graphsWaiting, stageNote, soundsReadout, liftHint, escapementPrompt, readingsLine, stateText, irregularWarning, shiftEvent, microphoneProblem, describeInput, formatDuration, saveLabel, recordingMegabytes } from './ui/model.js';
import { TraceView } from './ui/trace.js';
import { WaveformView } from './ui/waveform.js';
import { ScreenWake } from './ui/wake.js';
import { offerFile, offerFiles, stampedName } from './ui/save.js';
import { applyTheme } from './ui/theme.js';
import { WatchStream, SIMULATED_LIFT_ANGLE } from './audio/simulator.js';
import { BalanceStream, COAXIAL_LIFT_ANGLE } from './audio/balance.js';
import { decodeRecording, RecordingSource } from './audio/file-source.js';
import { Player } from './audio/player.js';
import { LiveInput } from './audio/live.js';
import { listMicrophones } from './audio/capture.js';
import { encodeWav } from './audio/wav.js';
import { POSITION_ICONS } from './ui/position-icons.js';
import { POSITIONS, positionName, readiness, takeReading, withReading, nextPosition, summarise, describeReading, describeSummary, positionStep, soundsWaiting, isUncertain, emptyLog, isPosition, describeRecordings, recordedPositions, recordingName, withWatch, watchTitle } from './ui/positions.js';
import { archive, withoutLog, describeLogLine, logCsv, csvName } from './ui/history.js';
import { repositoryUrl, showVersion } from './version.js';
import { loadSettings, saveSettings, clean, loadLog, saveLog, loadHistory, saveHistory, BEAT_RATES, AVERAGING_CHOICES, SAVE_MINUTES, DIALOG_SETTINGS, withDialogDefaults, liftAngleOf, settingsChange } from './store.js';

/**
 * @typedef {import('./audio/file-source.js').Recording} Recording
 * @typedef {import('./dsp/pipeline.js').PipelineEvent} PipelineEvent
 * @typedef {import('./dsp/session.js').Load} Load
 * @typedef {import('./dsp/estimate.js').Escapement} Escapement
 * @typedef {import('./store.js').Sensitivity} Sensitivity
 * @typedef {import('./store.js').Settings} Settings
 * @typedef {import('./ui/positions.js').PositionId} PositionId
 */

/**
 * The two watch recordings among the repository's test fixtures that Safari saved from the
 * phone's microphone, served from the same site. They are what the microphone gives the app, so
 * the sounds inside their beats can be read, which the Voice Memos recordings do not allow.
 * Each carries its watch's escapement and lift angle, which the readings of those sounds need.
 */
const DEMOS = [
  { id: 'eta', name: 'ETA 2836-2', detail: 'Swiss lever escapement, lift angle 50°. 30 s, 12 MB.', url: 'tests/fixtures/eta-2836-2-safari.wav', escapement: /** @type {Escapement} */ ('lever'), liftAngle: 50 },
  { id: 'omega', name: 'Omega 3861', detail: 'Co-axial escapement, lift angle 36°. 60 s, 23 MB.', url: 'tests/fixtures/omega-3861-safari.wav', escapement: /** @type {Escapement} */ ('coaxial'), liftAngle: 36 },
];

/** Seconds of trace shown while a source runs. */
const TRACE_SECONDS = 30;
/** Chunks the pipeline may have waiting before a replay pauses for it. */
const MAX_BACKLOG = 3;
/** Seconds of microphone audio the pipeline may have waiting before the measurement stops: the
 *  microphone cannot wait, so a device too slow to keep up would fall further and further
 *  behind. */
const LIVE_MAX_BACKLOG_SECONDS = 8;

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const ui = {
  state: $('state'),
  rate: $('rate'),
  rateWhy: $('rate-why'),
  numRate: $('num-rate'),
  amplitude: $('amplitude'),
  amplitudeWhy: $('amplitude-why'),
  beatError: $('beat-error'),
  beatErrorWhy: $('beat-error-why'),
  liftHint: $('lift-hint'),
  escapementPrompt: $('escapement-prompt'),
  escapementPromptText: $('escapement-prompt-text'),
  escapementSwitch: $('escapement-switch'),
  escapementKeep: $('escapement-keep'),
  irregular: $('irregular'),
  irregularText: $('irregular-text'),
  numBeatError: $('num-beat-error'),
  sub: $('sub'),
  trace: /** @type {HTMLCanvasElement} */ ($('trace')),
  traceLegend: $('trace-legend'),
  traceCaption: $('trace-caption'),
  meter: $('meter'),
  meterFill: $('meter-fill'),
  meterLabel: $('meter-label'),
  signalZ: $('signal-z'),
  guidance: $('guidance'),
  levels: $('levels'),
  waveform: /** @type {HTMLCanvasElement} */ ($('waveform')),
  waveLegend: $('wave-legend'),
  waveCaption: $('wave-caption'),
  simBph: /** @type {HTMLSelectElement} */ ($('sim-bph')),
  simEscapement: /** @type {HTMLSelectElement} */ ($('sim-escapement')),
  simLift: /** @type {HTMLInputElement} */ ($('sim-lift')),
  simRate: /** @type {HTMLInputElement} */ ($('sim-rate')),
  simBe: /** @type {HTMLInputElement} */ ($('sim-be')),
  simAmp: /** @type {HTMLInputElement} */ ($('sim-amp')),
  simGain: /** @type {HTMLInputElement} */ ($('sim-gain')),
  simJitter: /** @type {HTMLInputElement} */ ($('sim-jitter')),
  demos: $('demos'),
  file: /** @type {HTMLInputElement} */ ($('file')),
  fileInfo: $('file-info'),
  speedRow: $('speed-row'),
  speed: $('speed'),
  progress: $('progress'),
  progressFill: $('progress-fill'),
  progressText: $('progress-text'),
  micInput: /** @type {HTMLSelectElement} */ ($('mic-input')),
  micInfo: $('mic-info'),
  micWake: $('mic-wake'),
  micKeep: /** @type {HTMLSelectElement} */ ($('mic-keep')),
  micSave: /** @type {HTMLButtonElement} */ ($('mic-save')),
  micSaveInfo: $('mic-save-info'),
  magnet: /** @type {HTMLDialogElement} */ ($('magnet')),
  magnetContinue: $('magnet-continue'),
  dockSource: $('dock-source'),
  dockDetail: $('dock-detail'),
  start: /** @type {HTMLButtonElement} */ ($('start')),
  settings: /** @type {HTMLDialogElement} */ ($('settings')),
  settingsForm: /** @type {HTMLFormElement} */ ($('settings-form')),
  settingsRestart: $('settings-restart'),
  mode: $('mode'),
  positions: $('positions'),
  positionsCount: $('positions-count'),
  positionStep: $('position-step'),
  positionStepIcon: $('position-step-icon'),
  savePosition: /** @type {HTMLButtonElement} */ ($('save-position')),
  positionList: $('position-list'),
  sumAverage: $('sum-average'),
  sumAverageNote: $('sum-average-note'),
  sumSpread: $('sum-spread'),
  sumSpreadNote: $('sum-spread-note'),
  sumBeatError: $('sum-beat-error'),
  sumBeatErrorNote: $('sum-beat-error-note'),
  sumAmplitude: $('sum-amplitude'),
  sumAmplitudeNote: $('sum-amplitude-note'),
  sumLeftOut: $('sum-left-out'),
  saveRecordings: /** @type {HTMLButtonElement} */ ($('save-recordings')),
  recordingsInfo: $('recordings-info'),
  newLog: $('new-log'),
  logInfo: $('log-info'),
  newLogDialog: /** @type {HTMLDialogElement} */ ($('new-log-dialog')),
  newLogText: $('new-log-text'),
  newLogConfirm: $('new-log-confirm'),
  watchName: /** @type {HTMLInputElement} */ ($('watch-name')),
  exportLog: /** @type {HTMLButtonElement} */ ($('export-log')),
  logHistory: $('log-history'),
  logHistoryList: $('log-history-list'),
  logHistoryCount: $('log-history-count'),
  logDialog: /** @type {HTMLDialogElement} */ ($('log-dialog')),
  logDialogTitle: $('log-dialog-title'),
  logDialogInfo: $('log-dialog-info'),
  logDialogRows: $('log-dialog-rows'),
  logDialogSummary: $('log-dialog-summary'),
  logDialogLeftOut: $('log-dialog-left-out'),
  logDialogMessage: $('log-dialog-message'),
  logDialogDelete: /** @type {HTMLButtonElement} */ ($('log-dialog-delete')),
  logDialogExport: /** @type {HTMLButtonElement} */ ($('log-dialog-export')),
  deleteLogDialog: /** @type {HTMLDialogElement} */ ($('delete-log-dialog')),
  deleteLogText: $('delete-log-text'),
  deleteLogConfirm: $('delete-log-confirm'),
};

let settings = loadSettings();
applyTheme(settings.theme);
/** @typedef {'microphone'|'simulator'|'demo'|'file'} SourceKind */
/** @type {SourceKind} */
let tab = 'microphone';
let demoId = DEMOS[0].id;
/** @type {{name: string, recording: Recording}|null} */
let userFile = null;
/** @type {Map<string, Recording>} */
const demoCache = new Map();
let speed = 1;
/** The six-position log, and the position the next reading is saved as: the first without a
 *  reading, until the user taps another. */
let log = loadLog();
/** @type {PositionId|null} */
let target = nextPosition(log);
/**
 * Each position's recording, made when its reading is saved from the microphone, as the WAV file
 * the Microphone panel would save then. Held in memory only, so gone when the page is reloaded
 * (decided on 26 November 2026). The file is made at once, so that Save the recordings can offer
 * the share sheet straight from its tap.
 * @type {Partial<Record<PositionId, import('./ui/positions.js').HeldRecording & {blob: Blob}>>}
 */
let heldRecordings = {};
/** What became of the last Save the recordings, until the log changes. */
let recordingsMessage = '';
/** Finished logs, newest first, kept on the device (milestone 9). */
let history = loadHistory();
/** What became of the last export or Start new log, shown under the log's buttons until the log changes. */
let logMessage = '';
/** The commit the site was built from, for exported files; null until known, or without one. */
/** @type {string|null} */
let appCommit = null;

/**
 * What is running, or ran last.
 * @typedef {Object} Run
 * @property {SourceKind} kind
 * @property {string} name
 * @property {number|null} duration seconds, for recordings
 * @property {number} sampleRate
 * @property {Escapement} escapement
 * @property {number} liftAngle degrees: the setting's, or a demo watch's own. A change of the
 *   setting replaces it, during the run and after it. During the run the pipeline reads the
 *   amplitude again with the new angle; after it, the amplitude on screen was made with the old
 *   one, and shows a dash instead
 * @property {boolean} running
 * @property {boolean} ended the source has no more audio
 * @property {boolean} finished the recording reached its end and the pipeline has heard all of it
 * @property {boolean} stopping Stop was pressed and the pipeline is still analysing audio handed
 *   to it before then; the run ends when it has answered every chunk and given its last answer
 * @property {boolean} closing the pipeline has heard all of the run's audio and has been asked
 *   for its last answer: the reading of the beats' sounds it was working out, finished
 * @property {boolean} changedAfter the escapement or the lift angle was changed in Settings after
 *   the run ended, so that the co-axial note speaks of the ones set
 * @property {number} fed frames sent to the pipeline
 * @property {number} posted chunks sent to the pipeline
 * @property {number} answered chunks the pipeline has finished with
 * @property {number} offset seconds on the run's timeline where the pipeline's time starts; the
 *   microphone restarts the pipeline after each interruption
 * @property {boolean} interrupted the microphone is interrupted
 * @property {boolean} resumed the microphone came back after an interruption, and the pipeline
 *   has not locked since
 * @property {number} interruptions so far
 * @property {PositionId|null} savedAs the position this run's reading was saved as; a run's
 *   reading is saved once at most
 * @property {boolean} kept Keep was chosen on the escapement prompt, which then stays away for
 *   the rest of the run
 * @property {{escapement: Escapement, liftAngle: number}|null} watch the escapement and lift angle
 *   of the watch itself, known for a demo and for the Simulator, whatever the run is measured with;
 *   null for the microphone and for a recording of the user's own
 */
/** @type {Run|null} */
let run = null;
/** @type {Player|null} */
let player = null;
/** @type {WatchStream|BalanceStream|null} */
let simulator = null;
/**
 * The lift angle each escapement of the simulator starts with: the app's default for the Swiss
 * lever, and for the co-axial the one the Omega 3861 is read at (decided 28 November 2026).
 * @type {Record<Escapement, number>}
 */
const SIMULATOR_LIFT = { lever: SIMULATED_LIFT_ANGLE, coaxial: COAXIAL_LIFT_ANGLE };
/** The simulator's own lift angle, kept when what is typed is not one. A browser may have put
 *  back the box's value from an earlier visit; it is taken as it stands. */
let simulatorLift = liftAngleOf(ui.simLift.value) ?? SIMULATOR_LIFT.lever;
/** The microphone of the current or last microphone run; kept after stopping, for saving.
 *  @type {LiveInput|null} */
let live = null;
let saveMessage = '';
let sessionId = 0;
let loading = '';
/** @type {Load|null} */
let load = null;
let inputPeak = 0;
let problem = '';

const measurement = new Measurement();
const traceView = new TraceView(ui.trace);
// The graph's reading goes on the line above it, as text: the values lead, the moment follows.
// With nothing touched the line says how to read the graph, once there is something to read.
const rateAmplitudeView = new RateAmplitudeView(/** @type {HTMLCanvasElement} */ ($('rate-amplitude')), (picked) => {
  $('ra-pick').textContent = picked ? historyReading(picked) : rateAmplitudeView.hasData ? 'Touch the graph to read it.' : '';
});
const waveView = new WaveformView(ui.waveform);
const worker = new Worker(new URL('./dsp/worker.js', import.meta.url), { type: 'module' });
const wake = new ScreenWake();

worker.onmessage = (event) => {
  const m = event.data;
  if (m.type === 'events') {
    if (m.id !== sessionId || !run) return;
    for (const e of /** @type {PipelineEvent[]} */ (m.events)) measurement.apply(shiftEvent(e, run.offset));
    if (measurement.state === 'tracking') run.resumed = false;
    if (m.load) load = m.load;
    run.answered++;
    finishIfDone(run);
    finishStopping(run);
    schedule();
  } else if (m.type === 'error') {
    problem = `The measurement stopped with an error: ${m.message}`;
    stop();
  }
};

// ---- Sources -------------------------------------------------------------------------------

/**
 * Download a demo recording, with progress shown in the dock.
 * @param {typeof DEMOS[number]} demo
 * @param {number} id session that asked for it
 * @returns {Promise<Recording>}
 */
async function loadDemo(demo, id) {
  const cached = demoCache.get(demo.id);
  if (cached) return cached;
  const response = await fetch(demo.url);
  if (!response.ok || !response.body) throw new Error(`Could not download ${demo.name} (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  /** @type {Uint8Array[]} */
  const parts = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    if (id === sessionId) {
      loading = total ? `Downloading ${(received / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB` : `Downloading ${(received / 1e6).toFixed(1)} MB`;
      schedule();
    }
  }
  const bytes = new Uint8Array(received);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  const decoded = await decodeRecording(bytes.buffer);
  // Safari saved the phone's one microphone as two channels, the second of them silent. A demo
  // plays the first alone, as the microphone gives it to the app: the silent one changes no
  // reading and nearly doubles the pipeline's computing.
  const recording = { ...decoded, channels: [decoded.channels[0]] };
  demoCache.set(demo.id, recording);
  return recording;
}

/**
 * @param {boolean} [fromSettings] measure a demo or the simulator with the escapement and lift
 *   angle of the settings, not its own: Reset to defaults starting a run again
 */
async function start(fromSettings = false) {
  stopPlayer();
  stopLive();
  const id = ++sessionId;
  // The tab may change while a demo downloads; the run is of the source chosen now.
  const kind = tab;
  problem = '';
  saveMessage = '';
  if (kind === 'microphone') {
    startMicrophone(id);
    return;
  }
  /** @type {import('./audio/player.js').PacedSource} */
  let source;
  /** @type {Run} */
  let next;
  try {
    if (kind === 'simulator') {
      // The simulated watch has an escapement and a lift angle of its own, and is measured with
      // them, as a demo is, so that the amplitude read is the amplitude set on its slider; a
      // change in Settings during the run takes over, as it would for a real watch.
      const own = /** @type {Escapement} */ (ui.simEscapement.value === 'coaxial' ? 'coaxial' : 'lever');
      const watch = {
        bph: Number(ui.simBph.value),
        rate: Number(ui.simRate.value),
        beatOffsetMs: Number(ui.simBe.value),
        gain: Number(ui.simGain.value),
        jitterMs: Number(ui.simJitter.value),
        amplitude: Number(ui.simAmp.value),
        liftAngle: simulatorLift,
        seed: Math.floor(Math.random() * 2 ** 31),
      };
      simulator = own === 'coaxial' ? new BalanceStream(watch) : new WatchStream(watch);
      source = simulator;
      next = newRun('simulator', 'Simulator', null, simulator.sampleRate, fromSettings ? settings.escapement : own, fromSettings ? settings.liftAngle : simulatorLift, { escapement: own, liftAngle: simulatorLift });
      next.running = true;
    } else {
      simulator = null;
      /** @type {Recording} */
      let recording;
      let name;
      /** @type {Escapement} */
      let escapement = settings.escapement;
      let liftAngle = settings.liftAngle;
      /** @type {Run['watch']} */
      let watch = null;
      if (kind === 'demo') {
        const demo = DEMOS.find((d) => d.id === demoId) || DEMOS[0];
        watch = { escapement: demo.escapement, liftAngle: demo.liftAngle };
        // The demo watch's escapement and lift angle are known, whatever the settings for the
        // user's own watch, unless Reset to defaults is starting it again.
        if (!fromSettings) {
          escapement = demo.escapement;
          liftAngle = demo.liftAngle;
        }
        loading = 'Downloading';
        run = newRun('demo', demo.name, null, 48000, escapement, liftAngle, watch);
        schedule();
        recording = await loadDemo(demo, id);
        name = demo.name;
      } else {
        if (!userFile) {
          problem = 'Choose a recording first.';
          schedule();
          return;
        }
        recording = userFile.recording;
        name = userFile.name;
      }
      if (id !== sessionId) return;
      source = new RecordingSource(recording);
      next = newRun(kind, name, recording.duration, recording.sampleRate, escapement, liftAngle, watch);
      next.running = true;
    }
  } catch (error) {
    if (id !== sessionId) return;
    loading = '';
    problem = error instanceof Error ? error.message : String(error);
    if (run) run.running = false;
    schedule();
    return;
  }
  loading = '';
  run = next;
  const thisRun = next;
  measurement.start();
  load = null;
  inputPeak = 0;
  worker.postMessage({
    type: 'start',
    id,
    sampleRate: source.sampleRate,
    channelCount: kind === 'simulator' ? 1 : /** @type {RecordingSource} */ (source).channelCount,
    options: { humHz: settings.humHz, bph: settings.bph || undefined, escapement: thisRun.escapement, averagingSeconds: settings.averagingSeconds, liftAngle: thisRun.liftAngle, sensitivity: settings.sensitivity },
  });
  player = new Player(source, {
    speed: thisRun.kind === 'simulator' ? 1 : speed,
    onChunk: (channels) => {
      let peak = 0;
      for (const v of channels[0]) {
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
      inputPeak = Math.max(peak, inputPeak * 0.8);
      thisRun.fed += channels[0].length;
      thisRun.posted++;
      measurement.setPosition(thisRun.fed / thisRun.sampleRate);
      worker.postMessage({ type: 'chunk', channels }, channels.map((c) => c.buffer));
      schedule();
    },
    onEnd: () => {
      // The run finishes when the pipeline has answered the last chunk, which may already
      // have happened.
      thisRun.ended = true;
      finishIfDone(thisRun);
      schedule();
    },
    busy: () => thisRun.posted - thisRun.answered > MAX_BACKLOG,
  });
  player.start();
  wake.want(true);
  schedule();
}

/**
 * @param {SourceKind} kind
 * @param {string} name
 * @param {number|null} duration
 * @param {number} sampleRate
 * @param {Escapement} escapement
 * @param {number} liftAngle degrees
 * @param {Run['watch']} [watch] the watch's own escapement and lift angle, when known
 * @returns {Run}
 */
function newRun(kind, name, duration, sampleRate, escapement, liftAngle, watch = null) {
  return { kind, name, duration, sampleRate, escapement, liftAngle, running: false, ended: false, finished: false, stopping: false, closing: false, changedAfter: false, fed: 0, posted: 0, answered: 0, offset: 0, interrupted: false, resumed: false, interruptions: 0, savedAs: null, kept: false, watch };
}

/**
 * Measure from the microphone. This runs inside the tap on Start, or on Continue in the
 * magnetism notice: iOS only lets audio start in response to the user, so the audio context is
 * created before anything waits.
 * @param {number} id session of this start
 */
async function startMicrophone(id) {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    problem = 'This browser does not offer the microphone to this page. It needs a secure (https) address.';
    schedule();
    return;
  }
  const thisRun = newRun('microphone', 'Microphone', null, 48000, settings.escapement, settings.liftAngle);
  const input = new LiveInput({
    onAudio: (channels) => {
      if (live !== input || !thisRun.running) return;
      // The arrays are handed to the worker, which empties them, so they are measured first.
      const frames = channels[0].length;
      let peak = 0;
      for (const v of channels[0]) {
        const a = Math.abs(v);
        if (a > peak) peak = a;
      }
      inputPeak = Math.max(peak, inputPeak * 0.8);
      thisRun.fed += frames;
      thisRun.posted++;
      measurement.setPosition(input.position());
      worker.postMessage({ type: 'chunk', channels }, channels.map((c) => c.buffer));
      if ((thisRun.posted - thisRun.answered) * frames > LIVE_MAX_BACKLOG_SECONDS * thisRun.sampleRate) {
        problem = 'This device could not analyse the sound as fast as it arrived, so the measurement stopped.';
        stop();
        return;
      }
      schedule();
    },
    onInterrupt: () => {
      if (live !== input || !thisRun.running) return;
      // The pipeline's session ends here; answers still on their way are ignored.
      thisRun.interrupted = true;
      thisRun.interruptions++;
      sessionId++;
      worker.postMessage({ type: 'stop' });
      measurement.interrupt();
      measurement.setPosition(input.position());
      schedule();
    },
    onResume: () => {
      if (live !== input || !thisRun.running) return;
      thisRun.interrupted = false;
      thisRun.resumed = true;
      beginLiveSession(thisRun, input.segmentStart);
    },
    onEnd: (message) => {
      if (live !== input) return;
      problem = message;
      stop();
    },
  });
  live = input;
  run = thisRun;
  loading = 'Waiting for the microphone';
  schedule();
  try {
    input.keep(settings.saveMinutes * 60);
    await input.open(settings.microphoneId);
  } catch (error) {
    if (id !== sessionId) return;
    loading = '';
    problem = microphoneProblem(error);
    schedule();
    return;
  }
  if (id !== sessionId || live !== input) {
    input.close();
    return;
  }
  loading = '';
  thisRun.sampleRate = input.sampleRate;
  thisRun.running = true;
  measurement.start();
  inputPeak = 0;
  beginLiveSession(thisRun, 0);
  wake.want(true);
  refreshMicrophones();
}

/**
 * Start a pipeline session for the microphone, whose time begins at `offset` on the run's
 * timeline: at the start, after an interruption, or after a restart.
 * @param {Run} r
 * @param {number} offset
 */
function beginLiveSession(r, offset) {
  r.offset = offset;
  r.fed = 0;
  r.posted = 0;
  r.answered = 0;
  load = null;
  worker.postMessage({
    type: 'start',
    id: sessionId,
    sampleRate: r.sampleRate,
    channelCount: 1,
    options: { humHz: settings.humHz, bph: settings.bph || undefined, escapement: r.escapement, averagingSeconds: settings.averagingSeconds, liftAngle: r.liftAngle, sensitivity: settings.sensitivity },
  });
  schedule();
}

/** The microphone run starts again from nothing, keeping the microphone open. */
function restartMicrophone() {
  const r = run;
  if (!r || !live || r.kind !== 'microphone' || !r.running) return;
  sessionId++;
  worker.postMessage({ type: 'stop' });
  live.restart();
  measurement.start();
  measurement.setPosition(live.position());
  inputPeak = 0;
  saveMessage = '';
  if (r.interrupted) {
    // The new session begins when the sound comes back.
    r.offset = 0;
    schedule();
  } else {
    beginLiveSession(r, 0);
  }
}

/** Fill the input picker. Names are only given once the microphone has been allowed. */
async function refreshMicrophones() {
  let inputs;
  try {
    inputs = await listMicrophones();
  } catch {
    return;
  }
  /** @type {[string, string][]} */
  const options = [['', 'Default microphone']];
  inputs.forEach((d, i) => {
    if (!d.deviceId || d.deviceId === 'default') return;
    options.push([d.deviceId, d.label || `Microphone ${i + 1}`]);
  });
  fill(ui.micInput, options);
  ui.micInput.value = options.some(([value]) => value === settings.microphoneId) ? settings.microphoneId : '';
}

/**
 * Ask the pipeline for its last answer, once: it has heard all of the run's audio, and a
 * reading of the sounds inside the beats that it was still working out is finished and shown
 * instead of being dropped. The worker ends its session with that answer, which is counted as a
 * chunk's is. On the iPhone a reading takes about 1.4 s of computing, so the last numbers can
 * come that long after the audio ended.
 * @param {Run} r
 * @returns {boolean} whether the answer is still to come
 */
function awaitLast(r) {
  if (r.closing) return r.answered < r.posted;
  r.closing = true;
  r.posted++;
  worker.postMessage({ type: 'finish', id: sessionId });
  return true;
}

/**
 * A recording's run is finished once its audio has ended and the pipeline has answered every
 * chunk of it and given its last answer.
 * @param {Run} r
 */
function finishIfDone(r) {
  if (!r.ended || r.finished || r.answered < r.posted || awaitLast(r)) return;
  r.running = false;
  r.finished = true;
  wake.want(false);
}

/**
 * A run stopped with Stop ends once the pipeline has answered every chunk handed to it before
 * then and given its last answer.
 * @param {Run} r
 */
function finishStopping(r) {
  if (!r.stopping || r.answered < r.posted || awaitLast(r)) return;
  r.stopping = false;
  sessionId++;
}

function stopPlayer() {
  if (player) player.stop();
  player = null;
}

/** Close the microphone. Its last minute of audio stays available for saving. */
function stopLive() {
  if (live) live.close();
}

/**
 * End the run: the source stops at once. With `finish`, as when Stop is pressed, the audio
 * already handed to the pipeline is still analysed and shown, so that the trace and the last
 * reading cover all the audio heard, which is all that a saved recording holds; a run that fits
 * in the length kept then reads exactly as a replay of its saved file. Until 22 November 2026 the
 * answers still on their way were ignored, up to a second of audio or more while an analysis
 * ran. Since 26 November the reading of the beats' sounds that was being worked out is finished
 * and shown as well (see `awaitLast`). Without `finish`, as after an error or when the analysis
 * cannot keep up, none of this is waited for.
 * @param {boolean} [finish]
 */
function stop(finish = false) {
  stopPlayer();
  stopLive();
  loading = '';
  const r = run;
  // An interrupted microphone has no session whose answers count: they were set aside when the
  // interruption began. A recording that has reached its end is already giving its last answer.
  if (finish && r && r.running && !r.interrupted) {
    r.stopping = true;
    finishStopping(r);
  } else {
    sessionId++;
    worker.postMessage({ type: 'stop' });
  }
  if (r) {
    r.running = false;
    r.interrupted = false;
  }
  wake.want(false);
  schedule();
}

/** Start again with the same source, for settings the pipeline cannot change while running. */
/** @param {boolean} [fromSettings] as for `start` */
function restart(fromSettings = false) {
  if (!run || !run.running) return;
  if (run.kind === 'microphone') restartMicrophone();
  else start(fromSettings);
}

// ---- Drawing -------------------------------------------------------------------------------

let pending = false;
/** The escapement prompt on the screen, for its buttons. @type {ReturnType<typeof escapementPrompt>} */
let shownPrompt = null;
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    render();
  });
}

function render() {
  const m = measurement;
  const micRun = run && run.kind === 'microphone' ? run : null;
  /** @type {import('./ui/model.js').SourceState} */
  const src = {
    running: !!(run && run.running),
    finished: !!(run && run.finished),
    interrupted: !!(micRun && micRun.running && micRun.interrupted),
    resumed: !!(micRun && micRun.resumed),
  };
  const tracking = m.state === 'tracking';
  const r = m.readings;

  ui.state.textContent = loading ? 'Loading' : stateText(m, src);
  ui.state.dataset.state = tracking && (src.running || src.finished) ? 'tracking' : src.running ? 'listening' : 'idle';

  // Header readout. Numbers are only shown while locked; otherwise a dash, never a stale value.
  ui.rate.textContent = tracking && r ? formatRate(r.rate) : '—';
  const span = r && r.window ? r.window[1] - r.window[0] : 0;
  ui.rateWhy.textContent = tracking && r && r.rate !== null && r.rateSd !== null ? `±${r.rateSd < 0.1 ? r.rateSd.toFixed(2) : r.rateSd.toFixed(1)} over ${Math.round(span)} s` : '';
  const escapement = run ? run.escapement : settings.escapement;
  // A demo runs with its own watch's lift angle, so the one shown is the run's.
  const lift = run ? run.liftAngle : settings.liftAngle;
  // Amplitude and beat error both come from the sounds inside the beats, for either
  // escapement: a number with its scatter, or a dash with the reason.
  const sounds = soundsReadout(tracking, r, lift, src.running);
  ui.amplitude.textContent = sounds.amplitude;
  ui.amplitudeWhy.textContent = sounds.amplitudeNote;
  ui.beatError.textContent = sounds.beatError;
  ui.beatErrorWhy.textContent = sounds.beatErrorNote;
  // The note speaks of the run's escapement and lift angle, which a demo brings with it, until
  // either is changed in Settings after the run has ended; from then on, and before any run, it
  // speaks of the ones set, so that a change made after Stop shows at once. Until 27 November
  // 2026 a stopped run's escapement was used whatever was set, and the note came only at the
  // next Start (issue 37). Following Settings as soon as a run ends would instead bring the note
  // up beside a demo's readings, made at its own lift angle, whenever the settings for the
  // user's own watch were co-axial at more than 40 degrees. The stopped run's readings and names
  // stay as they were made.
  const fromSettings = !run || (!run.running && run.changedAfter);
  const hint = liftHint(fromSettings ? settings.escapement : escapement, fromSettings ? settings.liftAngle : lift);
  ui.liftHint.hidden = hint === null;
  ui.liftHint.textContent = hint || '';
  // The escapement prompt, when two readings in a row suggest the other escapement. It stays
  // beside a stopped run's readings, so that a recording that ends soon after it can still be
  // answered.
  shownPrompt = escapementPrompt(tracking ? r : null, fromSettings ? settings.escapement : escapement, !!(run && run.kept), run ? run.watch : null);
  ui.escapementPrompt.hidden = shownPrompt === null;
  ui.escapementPromptText.textContent = shownPrompt ? shownPrompt.text : '';
  // The escapement and lift angle shown are those the readings were made with: a demo's own.
  ui.sub.textContent = readingsLine({ bph: m.bph || settings.bph, escapement, liftAngle: lift, averagingSeconds: settings.averagingSeconds, span, tracking });
  // Irregular running: a warning in the readout, for as long as the latest readings say so.
  const warning = tracking ? irregularWarning(r) : null;
  ui.irregular.hidden = warning === null;
  ui.irregularText.textContent = warning || '';

  // Rate & Amplitude over the whole run.
  const historyMessage = tracking ? 'Waiting for the first reading' : src.interrupted ? 'Interrupted' : src.running ? 'Shown once locked' : run && (run.posted || run.interruptions) ? 'No lock' : 'Press Start';
  // While a demo downloads its progress is in the dock; the graphs only say they wait for it.
  const waiting = graphsWaiting(loading);
  rateAmplitudeView.set(m.history, m.audioSeconds, waiting || historyMessage);
  if (!rateAmplitudeView.picked) $('ra-pick').textContent = rateAmplitudeView.hasData ? 'Touch the graph to read it.' : '';

  // Trace.
  const now = m.audioSeconds;
  // The whole run once it has ended; until anything has been heard, as while a demo downloads,
  // the usual 30 s, rather than a whole run of no seconds.
  const whole = (src.finished || (!src.running && run && run.kind !== 'simulator')) && now > 0;
  const from = whole ? 0 : Math.max(0, now - TRACE_SECONDS);
  const to = whole ? Math.max(now, 1) : Math.max(TRACE_SECONDS, now);
  const message = tracking ? 'Waiting for beats' : src.interrupted ? 'Interrupted' : src.running ? 'Listening for a steady beat' : run && (run.posted || run.interruptions) ? 'No lock' : 'Press Start';
  const points = m.points(from, to);
  traceView.set(points, from, to, waiting || message);
  // Beats the pipeline has not named yet are counted and drawn as beats.
  const count = (/** @type {import('./ui/model.js').BeatName|null} */ name) => points.filter((p) => p.name === name).length;
  const unnamed = points.some((p) => p.ok && p.name === null);
  const named = points.some((p) => p.ok && p.name !== null);
  const counts = [count('tick') ? `${count('tick')} ticks` : '', count('tock') ? `${count('tock')} tocks` : '', count(null) ? `${count(null)} beats not yet named` : ''].filter(Boolean);
  ui.trace.setAttribute('aria-label', points.length ? `Trace of ${counts.join(', ')} from ${from.toFixed(0)} to ${to.toFixed(0)} s` : `Trace: ${waiting || message}`);
  setLegend(ui.traceLegend, [
    ...(named || !unnamed ? [['tick', 'tick'], ['tock', 'tock']] : []),
    ...(unnamed ? [['beat', 'not yet named']] : []),
    ['dim', 'low confidence'],
  ]);
  const note = tracking ? averagingNote(r, m.tick) : '';
  ui.traceCaption.textContent =
    // Shortened on 3 December 2026 at Lawrence Fan's request; the README explains the gap between
    // the lines at length.
    'Milliseconds ahead of an ideal clock; a gaining watch climbs. ' +
    (escapement === 'coaxial' ? 'In a co-axial the gap between the lines is not the beat error.' : 'The gap between the lines is near the beat error, not the same.') +
    (unnamed ? ' One colour until tick and tock are told apart.' : '') +
    (note ? ` ${note}` : '') +
    (micRun && micRun.interruptions ? ' Gaps: the microphone was interrupted.' : '') +
    ' Touch a dot to read it.';

  // Signal.
  const level = tracking ? signalLevel(r) : null;
  ui.meterFill.style.width = level ? `${Math.round(level.fraction * 100)}%` : '0%';
  ui.meter.setAttribute('aria-valuenow', level ? String(Math.round(level.fraction * 100)) : '0');
  ui.meterLabel.textContent = level ? level.level[0].toUpperCase() + level.level.slice(1) : '—';
  ui.signalZ.textContent = level ? `${level.z.toFixed(0)}× the noise spread` : '';
  ui.guidance.textContent = problem || guidance(m, { ...src, loading });
  const levels = [];
  if (src.running && inputPeak > 0) levels.push(`Input peak ${(20 * Math.log10(inputPeak)).toFixed(0).replace('-', '−')} dBFS`);
  if (load && load.audioSeconds > 1) levels.push(`analysis uses ${((100 * load.busySeconds) / load.audioSeconds).toFixed(0)}% of real time`);
  const stage = load ? stageNote(load.stage, tracking && r ? r.sounds : null) : '';
  if (stage) levels.push(stage);
  ui.levels.textContent = levels.join(' · ');

  // Averaged beat.
  const wave = tracking ? m.waveform : null;
  // The bars rest on the sounds the amplitude is followed by, so they go when the amplitude does.
  const marks = wave && sounds.amplitude !== '—' ? wave.marks : null;
  waveView.set(wave && { ...wave, marks }, waiting || (src.interrupted ? 'Interrupted' : src.running ? 'Shown once locked' : run && run.posted ? 'No lock' : 'Press Start'), m.tick);
  setLegend(ui.waveLegend, wave && m.tick === null ? [['beat', 'tick and tock, not yet named']] : [['tick', 'tick'], ['tock', 'tock']]);
  const first = m.tick === null ? 0 : m.tick;
  ui.waveform.setAttribute(
    'aria-label',
    marks
      ? `Averaged ${m.tick === null ? 'beats' : 'tick and tock'}; from unlock to lock ${(marks[first].lockMs - marks[first].unlockMs).toFixed(2)} and ${(marks[1 - first].lockMs - marks[1 - first].unlockMs).toFixed(2)} ms`
      : 'Averaged tick and tock',
  );
  ui.waveCaption.textContent =
    (wave ? `Sound above 1.5 kHz around each beat, averaged over ${wave.cycles} tick–tock cycles.` : 'Sound above 1.5 kHz around each beat, averaged.') +
    (marks ? " Bars: each beat's unlock to its lock, over the last minute; the amplitude comes from their length, the beat error from the unlocks." : '');

  // Source and dock.
  const recordingRun = run && run.kind !== 'simulator' && run.duration !== null;
  ui.speedRow.hidden = tab === 'simulator' || tab === 'microphone';
  const listening = !!(micRun && micRun.running && live && !live.closed);
  ui.micInfo.textContent = listening && live ? describeInput(live.label, live.inputSampleRate || live.sampleRate).text : 'Start asks for the microphone. The sound stays on this device.';
  ui.micWake.hidden = wake.supported;
  const kept = live ? live.recordedSeconds : 0;
  const minutes = settings.saveMinutes;
  ui.micSave.disabled = kept < 1;
  ui.micSave.textContent = saveLabel(minutes);
  const since = micRun && micRun.interrupted && micRun.running ? ' before the interruption' : micRun && micRun.interruptions ? ' since the last interruption' : '';
  ui.micSaveInfo.textContent =
    saveMessage ||
    (kept >= 1 && live
      ? `Saves the last ${formatDuration(kept)}${since} (${recordingMegabytes(kept, live.sampleRate).toFixed(0)} MB) as a WAV file, which you can replay under Your file.`
      : `Keeps the last ${minutes === 1 ? 'minute' : `${minutes} minutes`} of what the microphone hears, about ${recordingMegabytes(minutes * 60, 48000).toFixed(0)} MB, to save as a WAV file you can replay under Your file.`);
  ui.progress.hidden = ui.progressText.hidden = !(recordingRun && run && (run.running || run.finished) && run.kind === tab);
  if (recordingRun && run && run.duration) {
    const seconds = run.fed / run.sampleRate;
    ui.progressFill.style.width = `${Math.min(100, (100 * seconds) / run.duration).toFixed(1)}%`;
    ui.progressText.textContent = `${seconds.toFixed(1)} of ${run.duration.toFixed(1)} s`;
  }
  const busy = !!loading || src.running;
  ui.start.textContent = busy ? 'Stop' : 'Start';
  ui.start.toggleAttribute('data-running', busy);
  // While something runs the dock names it, even if another source's tab is open.
  ui.dockSource.textContent = run && (run.running || loading) ? run.name : selectedName();
  ui.dockDetail.textContent = loading
    ? loading
    : run && run.stopping
      ? 'Finishing the last audio'
      : src.running && run
        ? run.kind === 'simulator'
          ? 'Running'
          : run.kind === 'microphone'
            ? run.interrupted
              ? 'Interrupted · waiting for sound'
              : `Listening · ${(live && live.label) || 'microphone'}`
            : run.ended
              ? 'Finishing'
              : speed > 16
                ? 'Replaying as fast as this device allows'
                : `Replaying at ${speed}×`
        : src.finished && run && run.kind === tab
          ? 'Replay finished'
          : tab === 'file' && !userFile
            ? 'No file chosen'
            : 'Ready';

  renderPositions(tracking, src);
}

/**
 * The mode switch, and in Six positions the log: what to do next, the save button, a row for
 * each position and the summary.
 * @param {boolean} tracking
 * @param {import('./ui/model.js').SourceState} src
 */
function renderPositions(tracking, src) {
  for (const b of modeButtons) b.setAttribute('aria-checked', String(b.dataset.mode === settings.mode));
  const show = settings.mode === 'positions';
  ui.positions.hidden = !show;
  ui.logHistory.hidden = !show;
  if (!show) return;
  const r = measurement.readings;
  const state = readiness(tracking, r, settings.averagingSeconds, measurement.lockSince);
  const savedAs = run ? run.savedAs : null;
  const canSave = state.ready && !!target && !!run && !savedAs && !loading;
  // "Saved" is said only while the log still holds that reading, not after a new log.
  const saved = savedAs && log.readings[savedAs] ? savedAs : null;
  ui.savePosition.disabled = !canSave;
  ui.savePosition.textContent = target ? `Save as ${positionName(target)}` : 'Save';
  ui.positionStep.textContent = positionStep({
    target,
    saved,
    running: src.running,
    tracking,
    covered: state.covered,
    needed: state.needed,
    ready: canSave,
    rateSd: r ? r.rateSd : null,
    waiting: soundsWaiting(r ? r.sounds : null),
  });
  // The drawing beside the instruction is of the position to measure next.
  if (ui.positionStepIcon.dataset.position !== (target || '')) {
    ui.positionStepIcon.dataset.position = target || '';
    ui.positionStepIcon.innerHTML = target ? POSITION_ICONS[target] : '';
  }
  ui.positionStepIcon.hidden = !target;
  const count = Object.keys(log.readings).length;
  ui.positionsCount.textContent = `${count} of ${POSITIONS.length} saved`;
  for (const { id } of POSITIONS) {
    const row = positionRows[id];
    const reading = log.readings[id];
    row.input.checked = target === id;
    row.toggleAttribute('data-empty', !reading);
    row.toggleAttribute('data-uncertain', !!reading && isUncertain(reading));
    if (reading) {
      const words = describeReading(reading);
      row.reading.textContent = words.main;
      row.detail.textContent = words.detail;
    } else {
      row.reading.textContent = '—';
      row.detail.textContent = 'Not measured yet';
    }
  }
  const summary = describeSummary(summarise(log));
  ui.sumAverage.textContent = summary.average;
  ui.sumAverageNote.textContent = summary.averageNote;
  ui.sumSpread.textContent = summary.spread;
  ui.sumSpreadNote.textContent = summary.spreadNote;
  ui.sumBeatError.textContent = summary.beatError;
  ui.sumBeatErrorNote.textContent = summary.beatErrorNote;
  ui.sumAmplitude.textContent = summary.amplitude;
  ui.sumAmplitudeNote.textContent = summary.amplitudeNote;
  ui.sumLeftOut.textContent = summary.leftOut;
  ui.sumLeftOut.hidden = !summary.leftOut;
  const recordings = describeRecordings(log, heldRecordings);
  ui.saveRecordings.textContent = recordings.label;
  ui.saveRecordings.disabled = recordings.count === 0;
  ui.recordingsInfo.textContent = recordingsMessage || recordings.info;
  ui.newLog.toggleAttribute('disabled', count === 0);
  ui.exportLog.disabled = count === 0;
  ui.logInfo.textContent = logMessage || (log.started ? `Started ${dateTime(log.started)}. Kept on this device.` : 'The log is kept on this device.');
  // The field is left alone while it is being typed in.
  if (document.activeElement !== ui.watchName && ui.watchName.value !== log.watch) ui.watchName.value = log.watch;
  renderHistory();
}

/**
 * @param {string} iso
 * @returns {string} the date and time as the phone writes them
 */
function dateTime(iso) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** @param {Date} date */
const shortDate = (date) => date.toLocaleDateString(undefined, { dateStyle: 'medium' });

/** What the History list shows now, so that it is built again only when that changes. */
let historyKey = '';

/** The History card: the current log first, then the finished logs, newest first. */
function renderHistory() {
  const entries = [{ key: 'current', log, current: true }, ...history.map((h) => ({ key: /** @type {string} */ (h.started), log: h, current: false }))];
  const items = entries.map((e) => ({ key: e.key, current: e.current, title: watchTitle(e.log), line: (e.current ? 'Current log · ' : '') + describeLogLine(e.log, shortDate) }));
  const key = JSON.stringify(items);
  if (key === historyKey) return;
  historyKey = key;
  ui.logHistoryCount.textContent = history.length ? `${history.length} finished` : 'none finished yet';
  ui.logHistoryList.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'log-entry';
      button.toggleAttribute('data-current', item.current);
      const title = document.createElement('strong');
      title.textContent = item.title;
      const line = document.createElement('span');
      line.textContent = item.line;
      button.append(title, line);
      button.addEventListener('click', () => openLog(item.key));
      li.append(button);
      return li;
    }),
  );
}

/** The log the log dialog shows: 'current', or a finished log's start. */
let openKey = '';

/**
 * @param {string} key 'current', or a finished log's start
 * @returns {import('./ui/positions.js').PositionLog|null}
 */
function logOf(key) {
  return key === 'current' ? log : history.find((h) => h.started === key) || null;
}

/**
 * Show a log as it was saved: its rows and its summary, with Export and, for a finished log,
 * Delete.
 * @param {string} key
 */
function openLog(key) {
  const shown = logOf(key);
  if (!shown) return;
  openKey = key;
  ui.logDialogTitle.textContent = watchTitle(shown);
  ui.logDialogInfo.textContent =
    (shown.started ? `Started ${dateTime(shown.started)}. ` : '') + (key === 'current' ? 'The current log: Start new log moves it to History.' : 'In History.');
  const rows = [];
  for (const p of POSITIONS) {
    const reading = shown.readings[p.id];
    const row = document.createElement('div');
    row.className = 'choice position-row';
    row.toggleAttribute('data-empty', !reading);
    row.toggleAttribute('data-uncertain', !!reading && isUncertain(reading));
    const icon = document.createElement('span');
    icon.className = 'position-icon';
    // Markup from js/ui/position-icons.js, not from the user.
    icon.innerHTML = POSITION_ICONS[p.id];
    const title = document.createElement('strong');
    const name = document.createElement('span');
    name.textContent = p.name;
    const value = document.createElement('span');
    value.className = 'reading';
    const detail = document.createElement('span');
    const words = reading ? describeReading(reading) : { main: '—', detail: 'Not measured' };
    value.textContent = words.main;
    detail.textContent = words.detail;
    title.append(name, value);
    row.append(icon, title, detail);
    rows.push(row);
  }
  ui.logDialogRows.replaceChildren(...rows);
  const summary = describeSummary(summarise(shown));
  /** @type {[string, string, string][]} */
  const figures = [
    ['Average rate', summary.average, summary.averageNote],
    ['Spread', summary.spread, summary.spreadNote],
    ['Largest beat error', summary.beatError, summary.beatErrorNote],
    ['Median amplitude', summary.amplitude, summary.amplitudeNote],
  ];
  ui.logDialogSummary.replaceChildren(
    ...figures.map(([k, v, why]) => {
      const div = document.createElement('div');
      div.className = 'num';
      for (const [cls, text] of [['k', k], ['v', v], ['why', why]]) {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        div.append(span);
      }
      return div;
    }),
  );
  ui.logDialogLeftOut.textContent = summary.leftOut;
  ui.logDialogLeftOut.hidden = !summary.leftOut;
  ui.logDialogMessage.textContent = '';
  ui.logDialogMessage.hidden = true;
  ui.logDialogDelete.hidden = key === 'current';
  ui.logDialogExport.disabled = Object.keys(shown.readings).length === 0;
  ui.logDialog.showModal();
  // The heading takes the focus, as in Settings, so that nothing is pressed by accident.
  ui.logDialogTitle.focus();
}

/**
 * Offer a log as a CSV file through the share sheet, or as a download. Called straight from a
 * tap: the file is made first, so that the share sheet still answers the tap.
 * @param {import('./ui/positions.js').PositionLog} shown
 * @returns {Promise<string>} what became of it, in words; '' when the share sheet was dismissed
 */
async function exportLog(shown) {
  const text = logCsv(shown, { exported: new Date(), version: appCommit ? appCommit.slice(0, 7) : null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const name = csvName(shown);
  const how = await offerFile(new Blob([text], { type: 'text/csv' }), name);
  if (how === 'shared') return `Shared ${name}.`;
  if (how === 'downloaded') return `Saved ${name}.`;
  return '';
}

/**
 * Set a chart's legend, leaving the page alone when it already says the same.
 * @param {HTMLElement} legend
 * @param {string[][]} chips each a colour class of the style sheet and its words
 */
function setLegend(legend, chips) {
  const key = chips.map((chip) => chip.join(':')).join('|');
  if (legend.dataset.chips === key) return;
  legend.dataset.chips = key;
  legend.replaceChildren(
    ...chips.map(([colour, words]) => {
      const chip = document.createElement('span');
      const dot = document.createElement('i');
      dot.className = colour;
      chip.append(dot, words);
      return chip;
    }),
  );
}

/**
 * One moment of the Rate & Amplitude graph in words, for its card's head.
 * @param {import('./ui/model.js').HistorySample} h
 * @returns {string}
 */
function historyReading(h) {
  const rate = h.rate !== null && h.rateSd !== null ? `${formatRate(h.rate)} s/d ±${h.rateSd < 0.1 ? h.rateSd.toFixed(2) : h.rateSd.toFixed(1)}` : 'rate —';
  const amplitude = h.amplitude !== null && h.amplitudeSd !== null ? `${h.amplitude.toFixed(0)}° ±${h.amplitudeSd.toFixed(1)}` : 'amplitude —';
  return `${rate} · ${amplitude} at ${formatElapsed(h.t)}`;
}

function selectedName() {
  if (tab === 'microphone') return 'Microphone';
  if (tab === 'simulator') return 'Simulator';
  if (tab === 'demo') return (DEMOS.find((d) => d.id === demoId) || DEMOS[0]).name;
  return userFile ? userFile.name : 'Your file';
}

// ---- Controls ------------------------------------------------------------------------------

/**
 * @param {HTMLSelectElement} select
 * @param {[string, string][]} options value and label
 */
function fill(select, options) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
}

fill(ui.simBph, BEAT_RATES.map((b) => [String(b), `${formatBph(b)} vph`]));
ui.simBph.value = '28800';

function showSimulatorValues() {
  /** @param {string} id @param {string} text */
  const out = (id, text) => {
    $(id).textContent = text;
  };
  const rate = Number(ui.simRate.value);
  out('sim-rate-out', `${formatRate(rate)} s/d`);
  out('sim-be-out', `${Number(ui.simBe.value).toFixed(2)} ms`);
  out('sim-amp-out', `${Number(ui.simAmp.value).toFixed(0)}°`);
  const gain = Number(ui.simGain.value);
  out('sim-gain-out', gain === 0 ? 'silent' : `${gain.toFixed(2)}×`);
  const jitter = Number(ui.simJitter.value);
  out('sim-jitter-out', jitter === 0 ? 'none' : `${jitter.toFixed(1)} ms`);
}
showSimulatorValues();
for (const input of [ui.simRate, ui.simBe, ui.simAmp, ui.simGain, ui.simJitter]) {
  input.addEventListener('input', () => {
    showSimulatorValues();
    if (simulator && run && run.running && run.kind === 'simulator') {
      simulator.rate = Number(ui.simRate.value);
      simulator.beatOffsetMs = Number(ui.simBe.value);
      simulator.amplitude = Number(ui.simAmp.value);
      simulator.gain = Number(ui.simGain.value);
      simulator.jitterMs = Number(ui.simJitter.value);
    }
  });
}
// A new beat rate, escapement or lift angle is another watch, so the simulator starts again with
// it. Its beats from before a change of lift angle would otherwise be read with the new angle for
// up to a minute, at amplitudes the watch never had: 186 degrees for half a minute after a change
// from 52 to 36 degrees with 270 set.
ui.simBph.addEventListener('change', () => {
  if (run && run.running && run.kind === 'simulator') start();
});
ui.simEscapement.addEventListener('change', () => {
  simulatorLift = SIMULATOR_LIFT[ui.simEscapement.value === 'coaxial' ? 'coaxial' : 'lever'];
  ui.simLift.value = String(simulatorLift);
  if (run && run.running && run.kind === 'simulator') start();
});
ui.simLift.addEventListener('change', () => {
  // An empty or out-of-range lift angle keeps the previous one.
  const lift = liftAngleOf(ui.simLift.value);
  ui.simLift.value = String(lift ?? simulatorLift);
  if (lift === null || lift === simulatorLift) return;
  simulatorLift = lift;
  if (run && run.running && run.kind === 'simulator') start();
});

for (const demo of DEMOS) {
  const label = document.createElement('label');
  label.className = 'choice';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'demo';
  input.value = demo.id;
  input.checked = demo.id === demoId;
  input.addEventListener('change', () => {
    demoId = demo.id;
    schedule();
  });
  const name = document.createElement('strong');
  name.textContent = demo.name;
  const detail = document.createElement('span');
  detail.textContent = demo.detail;
  label.append(input, name, detail);
  ui.demos.append(label);
}

ui.file.addEventListener('change', async () => {
  const file = ui.file.files && ui.file.files[0];
  if (!file) return;
  ui.fileInfo.textContent = `Reading ${file.name}…`;
  try {
    const recording = await decodeRecording(await file.arrayBuffer());
    userFile = { name: file.name, recording };
    ui.fileInfo.textContent = `${file.name} · ${recording.duration.toFixed(1)} s · ${(recording.sampleRate / 1000).toFixed(1)} kHz · ${recording.channels.length === 1 ? 'mono' : 'stereo'}`;
  } catch (error) {
    userFile = null;
    ui.fileInfo.textContent = `Could not read ${file.name}: ${error instanceof Error ? error.message : error}`;
  }
  schedule();
});

/** @type {HTMLButtonElement[]} */
const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
for (const button of tabButtons) {
  button.addEventListener('click', () => {
    tab = /** @type {SourceKind} */ (button.id.replace('tab-', ''));
    for (const b of tabButtons) {
      const selected = b === button;
      b.setAttribute('aria-selected', String(selected));
      $(/** @type {string} */ (b.getAttribute('aria-controls'))).hidden = !selected;
    }
    schedule();
  });
}

/** @type {HTMLButtonElement[]} */
const speedButtons = Array.from(ui.speed.querySelectorAll('button'));
for (const button of speedButtons) {
  button.addEventListener('click', () => {
    speed = Number(button.dataset.speed);
    for (const b of speedButtons) {
      b.setAttribute('aria-checked', String(b === button));
      b.setAttribute('aria-selected', String(b === button));
    }
    if (player && run && run.running && run.kind !== 'simulator') player.setSpeed(speed);
    schedule();
  });
}

ui.start.addEventListener('click', () => {
  if (loading || (run && run.running)) stop(true);
  // The magnetism notice comes once, before the first microphone measurement.
  else if (tab === 'microphone' && !settings.magnetNoticeSeen) ui.magnet.showModal();
  else start();
});

ui.magnetContinue.addEventListener('click', () => {
  settings = { ...settings, magnetNoticeSeen: true };
  saveSettings(settings);
  // Still inside the tap, so the microphone may start.
  start();
});

ui.micInput.addEventListener('change', async () => {
  settings = { ...settings, microphoneId: ui.micInput.value };
  saveSettings(settings);
  const input = live;
  if (input && !input.closed && run && run.running && run.kind === 'microphone') {
    try {
      await input.switchInput(settings.microphoneId);
    } catch (error) {
      if (live === input) {
        problem = microphoneProblem(error);
        stop();
      }
      return;
    }
    if (live === input) restartMicrophone();
  }
  schedule();
});

fill(ui.micKeep, SAVE_MINUTES.map((m) => /** @type {[string, string]} */ ([String(m), m === 1 ? 'Last minute' : `Last ${m} minutes`])));
ui.micKeep.value = String(settings.saveMinutes);
ui.micKeep.addEventListener('change', () => {
  settings = clean({ ...settings, saveMinutes: Number(ui.micKeep.value) });
  saveSettings(settings);
  // Takes effect at once, also on what a stopped run kept: a shorter length drops the oldest.
  if (live) live.keep(settings.saveMinutes * 60);
  saveMessage = '';
  schedule();
});

ui.micSave.addEventListener('click', async () => {
  const recording = live && live.recording();
  if (!recording) return;
  const seconds = recording.channels[0].length / recording.sampleRate;
  const name = stampedName('timegrapher-live', 'wav');
  const blob = new Blob([encodeWav(recording.channels, recording.sampleRate)], { type: 'audio/wav' });
  const how = await offerFile(blob, name);
  if (how === 'shared') saveMessage = `Shared ${Math.round(seconds)} s as ${name}. Choose Save to Files if you have not already.`;
  else if (how === 'downloaded') saveMessage = `Saved ${Math.round(seconds)} s as ${name}.`;
  schedule();
});

ui.saveRecordings.addEventListener('click', async () => {
  const ids = recordedPositions(log, heldRecordings);
  if (!ids.length) return;
  const files = ids.map((id) => {
    const h = /** @type {{blob: Blob, savedAt: string}} */ (heldRecordings[id]);
    return new File([h.blob], recordingName(id, h.savedAt), { type: 'audio/wav' });
  });
  const how = await offerFiles(files, files.length === 1 ? files[0].name : `${files.length} recordings`);
  const what = files.length === 1 ? files[0].name : `${files.length} WAV files`;
  if (how === 'shared') recordingsMessage = `Shared ${what}. Choose Save to Files if you have not already.`;
  else if (how === 'downloaded') recordingsMessage = `Saved ${what}.`;
  schedule();
});

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', refreshMicrophones);
refreshMicrophones();

// Coming back to the page: reopen or restart the microphone if the system took it away.
const wakeMicrophone = () => {
  if (document.visibilityState === 'visible' && live && !live.closed && run && run.running) live.wake();
};
document.addEventListener('visibilitychange', wakeMicrophone);
window.addEventListener('pageshow', wakeMicrophone);
// While the microphone is interrupted no audio arrives, so the clock moves the trace on.
setInterval(() => {
  if (live && !live.closed && run && run.running && run.interrupted) {
    measurement.setPosition(live.position());
    schedule();
  }
}, 500);

// ---- Mode and positions --------------------------------------------------------------------

/** @type {HTMLButtonElement[]} */
const modeButtons = Array.from(ui.mode.querySelectorAll('button'));
for (const button of modeButtons) {
  button.addEventListener('click', () => {
    settings = clean({ ...settings, mode: button.dataset.mode });
    saveSettings(settings);
    schedule();
  });
}

/**
 * A row of the log for each position: a choice of which position to measure next, a drawing of
 * the position, its name and its saved reading.
 * @typedef {HTMLLabelElement & {input: HTMLInputElement, reading: HTMLElement, detail: HTMLElement}} PositionRow
 */
/** @type {Record<PositionId, PositionRow>} */
const positionRows = /** @type {Record<PositionId, PositionRow>} */ ({});
for (const p of POSITIONS) {
  const row = /** @type {PositionRow} */ (document.createElement('label'));
  row.className = 'choice position-row';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'position';
  input.value = p.id;
  input.addEventListener('change', () => {
    if (isPosition(input.value)) target = input.value;
    schedule();
  });
  const title = document.createElement('strong');
  const name = document.createElement('span');
  name.textContent = p.name;
  const reading = document.createElement('span');
  reading.className = 'reading';
  title.append(name, reading);
  const detail = document.createElement('span');
  const icon = document.createElement('span');
  icon.className = 'position-icon';
  // Markup from js/ui/position-icons.js, not from the user.
  icon.innerHTML = POSITION_ICONS[p.id];
  row.append(input, icon, title, detail);
  Object.assign(row, { input, reading, detail });
  ui.positionList.append(row);
  positionRows[p.id] = row;
}

ui.savePosition.addEventListener('click', () => {
  const r = run;
  const readings = measurement.readings;
  const id = target;
  if (!r || r.savedAs || !id || !readings || loading) return;
  if (!readiness(measurement.state === 'tracking', readings, settings.averagingSeconds, measurement.lockSince).ready) return;
  const reading = takeReading(readings, { bph: measurement.bph || settings.bph, escapement: r.escapement, source: r.name, now: new Date() });
  if (!reading) return;
  log = withReading(log, id, reading);
  saveLog(log);
  r.savedAs = id;
  // The position's recording: what the microphone kept of this run, up to the length chosen in
  // the Microphone panel. A position measured from another source has none, and one measured
  // again drops the recording of its earlier reading.
  const audio = r.kind === 'microphone' && live ? live.recording() : null;
  if (audio) {
    const blob = new Blob([encodeWav(audio.channels, audio.sampleRate)], { type: 'audio/wav' });
    heldRecordings[id] = { blob, savedAt: reading.savedAt, seconds: audio.channels[0].length / audio.sampleRate, bytes: blob.size };
  } else {
    delete heldRecordings[id];
  }
  recordingsMessage = '';
  logMessage = '';
  target = nextPosition(log, id);
  // The watch is moved to its next position now, so the run ends here and the screen keeps the
  // reading just saved: answers still on their way would mix in the handling of the watch.
  if (r.running || r.stopping) {
    r.stopping = false;
    stop();
  }
  schedule();
});

ui.newLog.addEventListener('click', () => {
  const count = Object.keys(log.readings).length;
  if (count === 0) return;
  const recorded = recordedPositions(log, heldRecordings).length;
  ui.newLogText.textContent =
    `This log of ${watchTitle(log).replace(/^Unnamed watch$/, 'an unnamed watch')}, with ${count === 1 ? 'one position' : `${count} positions`}, moves to History, where you can open, export or delete it.` +
    (log.watch.trim() ? '' : ' To name its watch, fill in Watch first.') +
    (recorded ? ` ${recorded === 1 ? 'Its recording is' : `Its ${recorded} recordings are`} dropped: save ${recorded === 1 ? 'it' : 'them'} first to keep ${recorded === 1 ? 'it' : 'them'}.` : '');
  ui.newLogDialog.showModal();
});
ui.newLogConfirm.addEventListener('click', () => {
  // History is read again first, in case another tab changed it, and the log is cleared only once
  // it is safe in History.
  const next = archive(loadHistory(), log);
  if (!saveHistory(next)) {
    logMessage = 'This log could not be moved to History, as the storage on this device is full or unavailable. It is kept as it is; export it, or delete old logs from History, and try again.';
    schedule();
    return;
  }
  history = next;
  log = emptyLog();
  saveLog(log);
  heldRecordings = {};
  recordingsMessage = '';
  logMessage = '';
  ui.watchName.value = '';
  target = nextPosition(log);
  schedule();
});

ui.watchName.addEventListener('input', () => {
  log = withWatch(log, ui.watchName.value);
  saveLog(log);
  schedule();
});
// The keyboard's Done key ends the typing.
ui.watchName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') ui.watchName.blur();
});

ui.exportLog.addEventListener('click', async () => {
  if (Object.keys(log.readings).length === 0) return;
  const said = await exportLog(log);
  if (said) logMessage = said;
  schedule();
});

ui.logDialogExport.addEventListener('click', async () => {
  const shown = logOf(openKey);
  if (!shown) return;
  const said = await exportLog(shown);
  ui.logDialogMessage.textContent = said;
  ui.logDialogMessage.hidden = !said;
});

ui.logDialogDelete.addEventListener('click', () => {
  const shown = logOf(openKey);
  if (!shown || openKey === 'current' || !shown.started) return;
  ui.deleteLogText.textContent = `The log of ${watchTitle(shown).replace(/^Unnamed watch$/, 'an unnamed watch')}, started ${dateTime(shown.started)}, is deleted from this device. This cannot be undone.`;
  ui.deleteLogDialog.showModal();
});

ui.deleteLogConfirm.addEventListener('click', () => {
  const key = openKey;
  if (key === 'current') return;
  const next = withoutLog(loadHistory(), key);
  if (saveHistory(next)) history = next;
  ui.logDialog.close();
  schedule();
});

// ---- Settings ------------------------------------------------------------------------------

fill(/** @type {HTMLSelectElement} */ ($('set-bph')), [['0', 'Automatic'], ...BEAT_RATES.map((b) => /** @type {[string, string]} */ ([String(b), `${formatBph(b)} vph`]))]);
fill(/** @type {HTMLSelectElement} */ ($('set-avg')), AVERAGING_CHOICES.map((s) => /** @type {[string, string]} */ ([String(s), `${s} s${s === 20 ? ' (default)' : ''}`])));

function showSettings() {
  const f = ui.settingsForm.elements;
  /** @param {string} name @param {string|number} value */
  const set = (name, value) => {
    /** @type {HTMLInputElement} */ (f.namedItem(name)).value = String(value);
  };
  set('bph', settings.bph);
  set('escapement', settings.escapement);
  set('liftAngle', settings.liftAngle);
  set('humHz', settings.humHz);
  set('averagingSeconds', settings.averagingSeconds);
  set('sensitivity', settings.sensitivity);
  set('theme', settings.theme);
  ui.settingsRestart.hidden = !(run && run.running);
}

/**
 * Take the values in the Settings dialog, keep them and apply them to the run (`settingsChange`
 * in js/store.js says how).
 * @param {boolean} reset the values are Reset to defaults
 */
function applySettings(reset) {
  const values = Object.fromEntries(new FormData(ui.settingsForm));
  // An empty or out-of-range lift angle keeps the previous value.
  if (values.liftAngle === '' || !Number.isFinite(Number(values.liftAngle))) values.liftAngle = String(settings.liftAngle);
  // Settings kept elsewhere on the screen (the microphone) are not in this form.
  useSettings(clean({ ...settings, ...values }), reset);
}

/**
 * Keep new settings and apply them to the run, from the Settings dialog or from Switch on the
 * escapement prompt.
 * @param {Settings} after
 * @param {boolean} reset the values are Reset to defaults
 */
function useSettings(after, reset) {
  const before = settings;
  settings = after;
  saveSettings(settings);
  // The theme changes at once; the charts are drawn again with its colours below.
  if (settings.theme !== before.theme) applyTheme(settings.theme);
  const change = settingsChange(before, settings, run, reset);
  // A lift angle set now is the one meant from here on: it replaces a demo's or the simulator's
  // own while it runs, and it is what the line under the readings shows once a run is over. The
  // simulated watch keeps its own, so its amplitude then reads wrong by the ratio of the two, as
  // a real watch's does.
  if (run && change.liftAngle !== null) run.liftAngle = change.liftAngle;
  if (run && change.changedAfter) run.changedAfter = true;
  if (change.restart) {
    restart(change.fromSettings);
  } else if (run && run.running) {
    /** @type {{averagingSeconds?: number, escapement?: Escapement, liftAngle?: number, sensitivity?: Sensitivity}} */
    const changes = {};
    if (change.averagingSeconds !== null) changes.averagingSeconds = change.averagingSeconds;
    if (change.sensitivity !== null) changes.sensitivity = change.sensitivity;
    // The sounds inside the beats are read again with the new lift angle.
    if (change.liftAngle !== null) changes.liftAngle = change.liftAngle;
    if (change.escapement !== null) {
      changes.escapement = change.escapement;
      run.escapement = change.escapement;
    }
    worker.postMessage({ type: 'settings', changes });
  }
  schedule();
}
ui.settingsForm.addEventListener('change', () => applySettings(false));

// Switch on the escapement prompt sets the escapement the sounds suggest and that kind's lift
// angle together, 52 degrees for a Swiss lever and 36 for a co-axial, or the watch's own lift
// angle when it takes a demo or a Simulator run back to the watch's own escapement. A demo or a
// Simulator run has its own escapement and lift angle, which Switch changes, leaving Settings for
// the user's own watch as they are; a microphone or file run is measured with Settings, so Switch
// changes Settings (decided on 2 December 2026).
ui.escapementSwitch.addEventListener('click', () => {
  const prompt = shownPrompt;
  if (!prompt || !run) return;
  if (run.kind === 'demo' || run.kind === 'simulator') {
    run.escapement = prompt.escapement;
    run.liftAngle = prompt.liftAngle;
    if (run.running) worker.postMessage({ type: 'settings', changes: { escapement: prompt.escapement, liftAngle: prompt.liftAngle } });
    schedule();
  } else {
    useSettings({ ...settings, escapement: prompt.escapement, liftAngle: prompt.liftAngle }, false);
  }
});
// Keep leaves the escapement as it is and silences the prompt for the rest of the run; it can
// come again after the next Start.
ui.escapementKeep.addEventListener('click', () => {
  if (run) run.kept = true;
  schedule();
});
// Reset to defaults puts this dialog's settings back as a first visit has them, and applies them
// all: a new beat rate or mains frequency restarts the measurement, and a running demo or
// simulator takes the escapement and lift angle too, whatever they were. The settings kept
// elsewhere (the microphone, the mode) stay.
$('settings-reset').addEventListener('click', () => {
  const reset = withDialogDefaults(settings);
  const f = ui.settingsForm.elements;
  for (const name of DIALOG_SETTINGS) /** @type {HTMLInputElement} */ (f.namedItem(name)).value = String(reset[name]);
  applySettings(true);
});
ui.settingsForm.addEventListener('submit', () => {
  // Show the lift angle as it was kept, in case the typed value was out of range.
  showSettings();
});

$('open-settings').addEventListener('click', () => {
  showSettings();
  ui.settings.showModal();
});
ui.settings.addEventListener('click', (e) => {
  // A tap on the backdrop closes the dialog.
  if (e.target === ui.settings) ui.settings.close();
});

window.addEventListener('resize', schedule);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);

// On GitHub Pages the source is the repository the site is served from.
const repository = repositoryUrl(location);
if (repository) /** @type {HTMLAnchorElement} */ ($('source-link')).href = repository;
// The commit the site was built from, in the fine print, linked to it on GitHub; nothing when the
// page is served some other way.
showVersion(document, location).then((commit) => {
  appCommit = commit;
});

render();
