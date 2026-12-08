// Scratch: print the first round's joint filter second by second, from a log of run.mjs.
//   node debug.mjs <log.json> [from second] [to second]
import { readFileSync } from 'node:fs';
import { runJoint } from './joint.mjs';
const log = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (log.bph === null) log.bph = 21600;
const out = runJoint(log);
for (const r of out.slice(Number(process.argv[3] || 20), Number(process.argv[4] || 70))) console.log(r.t, 'be', r.be?.toFixed(3), '±', r.beSd?.toFixed(3), 'amp', r.amp?.toFixed(1), '±', r.ampSd?.toFixed(1), 't', r.t_?.toFixed?.(3), 'g', r.g?.toFixed(4), 'restarts', r.restarts);
