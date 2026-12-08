// Scratch: how often the first round's filters restart, with and without the join, from logs of run.mjs.
//   node restarts.mjs <log.json>...
import { readFileSync } from 'node:fs';
import { runJoint } from './joint.mjs';
for (const p of process.argv.slice(2)) {
  const log = JSON.parse(readFileSync(p, 'utf8'));
  if (log.bph === null) log.bph = /eta/.test(p) ? 28800 : 21600;
  const a = runJoint(log, { couple: false });
  const b = runJoint(log);
  console.log(p.replace(/.*\//, ''), 'design 2 restarts', a[a.length - 1].restarts, 'design 3 restarts', b[b.length - 1].restarts, '| rule B today from', log.steps ? log.steps.from : null);
}
