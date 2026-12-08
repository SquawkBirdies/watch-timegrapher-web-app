// Scratch: every scenario and seed that has both runs, scored, in one table.
//   node compile.mjs <outDir>
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const f = (v, d = 0) => (v === null || v === undefined ? 'never' : v.toFixed(d));
const names = [...new Set(readdirSync(dir).filter((n) => /\.s\d+\.f[01]\.json$/.test(n)).map((n) => n.replace(/\.f[01]\.json$/, '')))].sort();
for (const n of names) {
  const [scenario, s] = n.split('.s');
  const steady = /steady|swing|omega|eta/.test(scenario);
  if (!existsSync(path.join(dir, `${n}.f1.json`))) continue;
  if (!steady && !existsSync(path.join(dir, `${n}.f0.json`))) continue;
  const tol = scenario.startsWith('coax') || scenario === 'omega' ? '0.1' : '0.05';
  const out = path.join(dir, `eval-${scenario}.s${s}.json`);
  execFileSync('node', [path.join(here, 'evaluate.mjs'), dir, scenario, s, out, tol], { stdio: 'ignore' });
  const { summary } = JSON.parse(readFileSync(out, 'utf8'));
  const line = (name) => {
    const st = summary.steady[name];
    const sp = summary.step[name];
    let text = `    ${name.padEnd(9)} steady e ${st.e.shown}/${st.e.of} rms ${st.e.rms.toFixed(3)} ±${st.e.sd === null ? '-' : st.e.sd.toFixed(3)} in2sd ${st.e.within2}`;
    if (st.a) text += ` | A ${st.a.shown}/${st.a.of} rms ${st.a.rms.toFixed(1)} ±${st.a.sd === null ? '-' : st.a.sd.toFixed(1)}`;
    if (sp.e) text += ` || step e: first right ${f(sp.e.firstRight)} s, dash before ${sp.e.dashBeforeFirst}, wrong ${sp.e.wrongTotal} s (worst ${sp.e.worst.toFixed(2)}), dash total ${sp.e.dashTotal}`;
    if (sp.a) text += ` | A: first right ${f(sp.a.firstRight)} s, dash before ${sp.a.dashBeforeFirst}, wrong ${sp.a.wrongTotal} s (worst ${sp.a.worst.toFixed(1)}), dash total ${sp.a.dashTotal}`;
    return text;
  };
  console.log(`${scenario} seed ${s} (tolerance ${tol} ms)`);
  for (const name of ['today', 'joint', 'uncoupled']) console.log(line(name));
}
