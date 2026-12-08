// Scratch: the second round's score on simulated watches, where the truth is known.
//   node round2.mjs <outDir> [--teeth] [--detail <scenario>] [--json <file>]
// Each scenario and seed needs its log with the sudden-change rule off (f0), or failing that on (f1):
// the prototypes are fed from it. Today's screen is the log with the rule on (f1) where there is one.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runLever2, runTurnMean, med } from './lever2.mjs';
import { runJoint } from './joint.mjs';

const args = process.argv.slice(2);
const dir = args[0];
const withTeeth = args.includes('--teeth');
const detail = args.includes('--detail') ? args[args.indexOf('--detail') + 1] : null;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const TOL = 0.05;
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN);
const rms = (xs) => Math.sqrt(mean(xs.map((v) => v * v)));

// The first ETA recording's teeth, as folded on 20 cycles (teeth.mjs), for giving a simulated watch a real wheel.
const REAL_TEETH = [0.007, -0.009, -0.014, 0.014, 0.020, 0.021, 0.025, 0.014, 0.017, 0.015, 0.047, 0.017, 0.034, -0.025, -0.021, -0.035, -0.075, -0.065, -0.058, -0.011];
const toothMean = mean(REAL_TEETH);
const tooth = withTeeth ? (k) => REAL_TEETH[((k % 20) + 20) % 20] - toothMean : null;

const files = readdirSync(dir).filter((n) => /^(lever|basket|jitter)[\w-]*\.s\d+\.f[01]\.json$/.test(n));
const keys = [...new Set(files.map((n) => n.replace(/\.f[01]\.json$/, '')))].sort();
const load = (key, fl) => { const p = path.join(dir, `${key}.f${fl}.json`); try { const l = JSON.parse(readFileSync(p, 'utf8')); if (l.bph === null) l.bph = l.status.find((s) => s.bph)?.bph ?? null; return l; } catch { return null; } };

const all = [];
for (const key of keys) {
  const [scenario, seedPart] = key.split('.s');
  if (/-amp-|coax/.test(scenario)) continue;
  const f0 = load(key, 0);
  const f1 = load(key, 1);
  const feed = f0 || f1;
  if (!feed || feed.bph === null) { console.log(`${key}: no beat rate found; skipped`); continue; }
  const truthAt = (t) => { let cur = feed.truth[0]; for (const x of feed.truth) { if (x.t <= t) cur = x; else break; } return cur; };
  const irregular = feed.truth[0].irregular === true;
  const offsets = feed.truth.map((x) => x.beatOffsetMs);
  const jitters = feed.truth.map((x) => x.jitterMs ?? 0);
  const distinct = [...new Set(offsets)];
  const kind = irregular ? 'irregular' : new Set(jitters).size > 1 ? 'jitter-onset' : jitters[0] > 0 ? 'jittery' : distinct.length === 1 ? 'steady' : distinct.length === 2 ? 'step' : 'ramp';
  const change = kind === 'step' ? feed.truth.find((x) => x.beatOffsetMs !== offsets[0]).t : kind === 'jitter-onset' ? feed.truth.find((x) => (x.jitterMs ?? 0) !== jitters[0]).t : null;
  const size = kind === 'step' ? distinct[1] - distinct[0] : null;
  const todayRows = (log) => { const out = []; let i = 0; let cur = null; for (let at = 1; at <= log.seconds; at++) { while (i < log.readings.length && log.readings[i].t <= at) { if (!log.readings[i].final) cur = log.readings[i]; i++; } out.push({ at, be: cur && cur.be !== null && cur.beWhy === null ? cur.be : null, sd: cur ? cur.beSd : null, why: cur ? cur.beWhy : 'none', amp: cur ? cur.amp : null, ampWhy: cur ? cur.ampWhy : null, from: cur && cur.window ? cur.window[0] : null }); } return out; };
  const more = tooth ? { tooth } : {};
  const second = runLever2(feed, {}, more);
  const plain = runLever2(feed, { TEETH: 0 }, more);
  const first = withTeeth ? null : runJoint(feed, { couple: false }).map((r) => ({ at: r.at, be: r.be, sd: r.beSd, why: r.be === null ? 'none' : r.beSd > 0.1 ? 'uncertain' : null, restarts: r.restarts }));
  const turn = runTurnMean(feed, 20, more).map((r) => ({ ...r, why: r.be === null ? 'none' : null, restarts: 0 }));
  const today = f1 ? todayRows(f1) : null;
  const fallback = todayRows(feed); // today's reading in the same run as the prototype's feed
  // What the screen would show: the fast value, and today's reading where the fast value is held.
  // Today's reading stands in only when its beats do not straddle a sudden change the fast value has seen.
  const combined = second.rows.map((r, i) => {
    if (r.why === null) return r;
    const fb = fallback[i];
    const clean = r.lastRestart === null || (fb.from !== null && fb.from >= r.lastRestart - 1);
    return { at: r.at, be: clean ? fb.be : null, sd: fb.sd, why: clean && fb.be !== null ? null : r.why, restarts: r.restarts, slow: true };
  });
  const sets = { today, first, second: second.rows, plain: plain.rows, turn, combined };
  const res = { key, scenario, seed: Number(seedPart), kind, change, size, bph: feed.bph, fed: f0 ? 'rule off' : 'rule on', seconds: feed.seconds, sets: {} };
  for (const [name, rows] of Object.entries(sets)) {
    if (!rows) continue;
    const shown = (r) => r.be !== null && r.why === null;
    const err = (r) => Math.abs(r.be) - truthAt(r.at).beatOffsetMs;
    const m = { restarts: rows[rows.length - 1].restarts ?? null };
    if (kind === 'step') {
      const after = rows.filter((r) => r.at > change);
      let right = null;
      for (let i = 0; i + 10 <= after.length; i++) if (after.slice(i, i + 10).every((r) => shown(r) && Math.abs(err(r)) <= TOL)) { right = after[i].at - change; break; }
      // The first second it shows a value within the tolerance at all.
      const firstOk = after.find((r) => shown(r) && Math.abs(err(r)) <= TOL);
      m.right = right;
      m.firstRight = firstOk ? firstOk.at - change : null;
      m.dash = after.filter((r) => r.at <= change + 60 && !shown(r)).length;
      m.wrong = after.filter((r) => r.at <= change + 60 && shown(r) && Math.abs(err(r)) > TOL).length;
      m.lateWrong = right === null ? null : after.filter((r) => r.at - change >= right && shown(r) && Math.abs(err(r)) > TOL).length;
      m.worstLate = right === null ? null : Math.max(0, ...after.filter((r) => r.at - change >= right && shown(r)).map((r) => Math.abs(err(r))));
      const before = rows.filter((r) => r.at >= 45 && r.at <= change && shown(r));
      m.beforeRms = before.length ? rms(before.map(err)) : null;
      m.restartsAfter = (rows[rows.length - 1].restarts ?? 0) - ((rows.find((r) => r.at === Math.floor(change)) || {}).restarts ?? 0);
      // Of the values shown from the first value within the tolerance on, how many lie within twice their stated uncertainty.
      const since = firstOk ? after.filter((r) => r.at >= firstOk.at && r.at <= change + 60 && shown(r)) : [];
      m.sinceShown = since.length;
      m.sinceWithin2 = since.filter((r) => r.sd && Math.abs(err(r)) <= 2 * r.sd).length;
      m.sinceWorst = since.length ? Math.max(...since.map((r) => Math.abs(err(r)))) : null;
      // The amplitude through the change, as the same run reads it.
      if (name === 'second' || name === 'today') { const src = name === 'today' ? today : fallback; const a = src.filter((r) => r.at > change && r.at <= change + 60); m.ampDash = a.filter((r) => r.amp === null).length; const tr = truthAt(change + 1).amplitude; m.ampWorst = tr === null ? null : Math.max(0, ...a.filter((r) => r.amp !== null).map((r) => Math.abs(r.amp - tr))); }
    } else if (kind === 'steady' || kind === 'jittery' || kind === 'ramp') {
      const span = rows.filter((r) => r.at >= 45);
      const sh = span.filter(shown);
      const es = sh.map(err);
      m.shown = sh.length;
      m.of = span.length;
      m.rms = es.length ? rms(es) : null;
      m.bias = es.length ? mean(es) : null;
      m.worst = es.length ? Math.max(...es.map(Math.abs)) : null;
      m.sd = sh.length ? med(sh.map((r) => r.sd)) : null;
      m.within2 = sh.filter((r) => Math.abs(err(r)) <= 2 * r.sd).length;
      m.wrong = sh.filter((r) => Math.abs(err(r)) > TOL).length;
      if (kind === 'ramp') { const during = sh.filter((r) => r.at > 60 && r.at <= 120); m.rampRms = during.length ? rms(during.map(err)) : null; m.rampBias = during.length ? mean(during.map(err)) : null; m.rampShown = during.length; }
    } else {
      // Irregular from the start, or from `change` on: nothing should be shown once the watch scatters.
      const from = kind === 'jitter-onset' ? change : 0;
      const span = rows.filter((r) => r.at > from);
      const sh = span.filter(shown);
      m.shown = sh.length;
      m.of = span.length;
      m.lastShown = sh.length ? sh[sh.length - 1].at - from : null;
      m.worst = sh.length ? Math.max(...sh.map((r) => Math.abs(err(r)))) : null;
      m.whys = span.reduce((acc, r) => { const k = shown(r) ? 'shown' : r.why ?? 'none'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
    }
    res.sets[name] = m;
  }
  res.unread = feed.stage.filter((x) => x.why === null).length === 0;
  res.gated = second.gated;
  res.gaps = second.gaps;
  res.teethRestarts = second.teethRestarts;
  all.push(res);
  if (detail && scenario === detail) {
    console.log(`${key} (${kind}${change !== null ? `, change at ${change.toFixed(1)} s` : ''}): t | truth | today | first | second (why) ±sd | no teeth | turn | combined`);
    for (let i = 0; i < second.rows.length; i++) {
      const at = i + 1;
      if (change !== null ? at < change - 3 || at > change + 40 : at % 5) continue;
      const v = (rows) => (rows && rows[i] && rows[i].be !== null && rows[i].why === null ? f(Math.abs(rows[i].be)) : '  -  ');
      console.log(`  ${String(at).padStart(3)} | ${f(truthAt(at).beatOffsetMs, 2)} | ${v(today)} | ${v(first)} | ${v(second.rows)} ${second.rows[i].why ?? ''} ±${f(second.rows[i].sd)} | ${v(plain.rows)} | ${v(turn)} | ${v(combined)}`);
    }
  }
}

// The tables.
const by = (pred) => all.filter(pred);
const show = (title, rows, line) => { if (!rows.length) return; console.log(`\n${title}`); for (const r of rows) console.log('  ' + line(r)); };
const names = ['today', 'first', 'second', 'plain', 'turn', 'combined'];
show(`Steps (seconds until within ${TOL} ms for 10 s running | dash s in the next 60 | wrong s shown in the next 60 | later s wrong, worst later)`, by((r) => r.kind === 'step'), (r) => `${r.key.padEnd(28)} ${(r.size > 0 ? '+' : '') + r.size.toFixed(1)} ms ${String(r.bph).padStart(5)} vph  ` + names.filter((n) => r.sets[n]).map((n) => { const m = r.sets[n]; return `${n}: ${f(m.right, 1)} | ${m.dash} | ${m.wrong} | ${m.lateWrong ?? '-'}, ${f(m.worstLate)}`; }).join('   '));
show('Steady and slowly changing (from 45 s: shown of seconds | rms | bias | worst | stated | within twice stated | restarts)', by((r) => ['steady', 'jittery', 'ramp'].includes(r.kind)), (r) => `${r.key.padEnd(28)} ${String(r.bph).padStart(5)} vph  ` + names.filter((n) => r.sets[n]).map((n) => { const m = r.sets[n]; return `${n}: ${m.shown}/${m.of} | ${f(m.rms)} | ${f(m.bias)} | ${f(m.worst)} | ±${f(m.sd)} | ${m.within2} | ${m.restarts ?? '-'}` + (r.kind === 'ramp' ? ` | ramp rms ${f(m.rampRms)} bias ${f(m.rampBias)} (${m.rampShown} s)` : ''); }).join('   '));
show('Irregular (seconds shown of seconds | last shown, s after the start or the onset | worst shown | states)', by((r) => ['irregular', 'jitter-onset'].includes(r.kind)), (r) => `${r.key.padEnd(28)} ${String(r.bph).padStart(5)} vph  ` + names.filter((n) => r.sets[n]).map((n) => { const m = r.sets[n]; return `${n}: ${m.shown}/${m.of} | ${f(m.lastShown, 0)} | ${f(m.worst)}` + (n === 'second' ? ` ${JSON.stringify(m.whys)}` : ''); }).join('   '));

// Pooled summaries.
const pool = (rows, name, fn) => rows.map((r) => (r.sets[name] ? fn(r.sets[name]) : null)).filter((v) => v !== null && v !== undefined);
console.log('\nPooled:');
console.log('  runs in which the sounds were never read (nothing to show today either): ' + by((r) => r.unread).map((r) => r.key).join(', '));
for (const [label, pred] of [['0.6 ms steps, 28,800 vph', (r) => !r.unread && r.bph === 28800 && r.kind === 'step' && Math.abs(Math.abs(r.size) - 0.6) < 1e-9], ['0.6 ms steps, 21,600 and 18,000 vph', (r) => !r.unread && r.bph !== 28800 && r.kind === 'step' && Math.abs(Math.abs(r.size) - 0.6) < 1e-9], ['0.1 ms steps, 28,800 vph', (r) => !r.unread && r.bph === 28800 && r.kind === 'step' && Math.abs(Math.abs(r.size) - 0.1) < 1e-9], ['0.1 ms steps, 21,600 and 18,000 vph', (r) => !r.unread && r.bph !== 28800 && r.kind === 'step' && Math.abs(Math.abs(r.size) - 0.1) < 1e-9]]) {
  const rows = by(pred);
  for (const n of names) {
    const rights = pool(rows, n, (m) => (m.right === null ? Infinity : m.right));
    if (!rights.length) continue;
    const finite = rights.filter(Number.isFinite).sort((a, b) => a - b);
    const firsts = pool(rows, n, (m) => (m.firstRight === null ? Infinity : m.firstRight)).filter(Number.isFinite).sort((a, b) => a - b);
    const sw = pool(rows, n, (m) => m.sinceWithin2).reduce((s, v) => s + v, 0);
    const ss = pool(rows, n, (m) => m.sinceShown).reduce((s, v) => s + v, 0);
    const amp = pool(rows, n, (m) => m.ampDash);
    console.log(`  ${label}, ${n.padEnd(8)} ${rights.length} runs: first within ${TOL} after ${f(firsts[0], 1)} to ${f(firsts[firsts.length - 1], 1)} s; from then on within twice stated ${sw} of ${ss} s, worst ${f(Math.max(...pool(rows, n, (m) => m.sinceWorst)))}${amp.length ? `; amplitude dash ${Math.min(...amp)} to ${Math.max(...amp)} s, worst off ${f(Math.max(...pool(rows, n, (m) => m.ampWorst)), 1)} deg` : ''}\n      right for 10 s running after ${f(finite[0], 1)} to ${f(finite[finite.length - 1], 1)} s (median ${f(med(finite), 1)}), never within the run in ${rights.length - finite.length}; dash ${f(mean(pool(rows, n, (m) => m.dash)), 1)} s a run (most ${Math.max(...pool(rows, n, (m) => m.dash))}); wrong shown ${f(mean(pool(rows, n, (m) => m.wrong)), 1)} s a run (most ${Math.max(...pool(rows, n, (m) => m.wrong))}); later wrong ${pool(rows, n, (m) => m.lateWrong).reduce((s, v) => s + v, 0)} s; sudden-change restarts after the step ${pool(rows, n, (m) => m.restartsAfter).reduce((s, v) => s + v, 0)}`);
  }
}
{
  const rows = by((r) => r.kind === 'steady' && !r.unread);
  console.log(`  steady runs: ${rows.map((r) => r.key).join(', ')}`);
  for (const n of names) {
    const ms = rows.map((r) => r.sets[n]).filter(Boolean);
    if (!ms.length) continue;
    const shown = ms.reduce((s, m) => s + m.shown, 0);
    const within = ms.reduce((s, m) => s + m.within2, 0);
    const rmss = ms.filter((m) => m.rms !== null).map((m) => m.rms).sort((a, b) => a - b);
    const cover = ms.filter((m) => m.shown > 0).map((m) => m.within2 / m.shown).sort((a, b) => a - b);
    console.log(`  steady, ${n.padEnd(8)} ${ms.length} runs: shown ${shown} of ${ms.reduce((s, m) => s + m.of, 0)} s; rms ${f(rmss[0])} to ${f(rmss[rmss.length - 1])}; stated ±${f(Math.min(...ms.filter((m) => m.sd !== null).map((m) => m.sd)))} to ±${f(Math.max(...ms.filter((m) => m.sd !== null).map((m) => m.sd)))}; within twice stated ${within} of ${shown} (${f((100 * within) / shown, 1)}%), by run ${f(100 * cover[0], 0)}% to ${f(100 * cover[cover.length - 1], 0)}%; more than ${TOL} off ${ms.reduce((s, m) => s + m.wrong, 0)} s; restarts ${ms.reduce((s, m) => s + (m.restarts ?? 0), 0)}`);
  }
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all));
