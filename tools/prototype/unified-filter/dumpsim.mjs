// Scratch: save the audio of one of coax2.mjs's simulated co-axials as raw float32, for sounds6.mjs.
//   node dumpsim.mjs <repo> <scenario> <seed> <out.raw> [lockJitterMs]
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
const [repo, scenario, seedArg, outPath, jitterArg] = process.argv.slice(2);
const mod = (p) => import(pathToFileURL(path.join(repo, p)).href);
const { BalanceStream } = await mod('js/audio/balance.js');
const SIM = {
  'coax-steady': { seconds: 180 },
  'coax-be-step': { seconds: 180, changes: [{ at: 60, set: { beatOffsetMs: 1.0 } }] },
  'coax-amp-step': { seconds: 180, changes: [{ at: 60, set: { amplitude: 215 } }] },
  'coax-amp-swing': { seconds: 180, swing: { deg: 15, period: 60 } },
  'coax-amp-swing10': { seconds: 180, swing: { deg: 10, period: 60 } },
};
const sc = SIM[scenario];
const sampleRate = 48000;
const base = { rate: 8, beatOffsetMs: 0.4, amplitude: 270, gain: 3 };
const stream = new BalanceStream({ bph: 21600, ...base, liftAngle: 36, sampleRate, seed: Number(seedArg), record: true });
if (jitterArg !== undefined) stream.escapement = { ...stream.escapement, lockJitterMs: Number(jitterArg) };
const total = Math.floor(sc.seconds * sampleRate);
const audio = new Float32Array(total);
const done = new Set();
for (let i = 0; i < total; i += 1920) {
  const t = i / sampleRate;
  for (const c of sc.changes || []) if (t >= c.at && !done.has(c)) { Object.assign(stream, c.set); done.add(c); }
  if (sc.swing) stream.amplitude = base.amplitude + sc.swing.deg * Math.sin((2 * Math.PI * t) / sc.swing.period);
  audio.set(stream.next(Math.min(1920, total - i))[0], i);
}
writeFileSync(outPath, Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength));
console.log(`${scenario} seed ${seedArg}: ${sc.seconds} s saved; lock jitter ${stream.escapement.lockJitterMs} ms`);
