// Scratch, for the co-axial's state model: what the six sounds' places say, from the output of sounds6.mjs.
//   node coax1.mjs <s6.json>... [--rows]
// L is the beat with the longer time from unlock to lock, S the shorter.
//   lift   unlock to lock            J  unlock to impulse          I  impulse to lock
//   e      the gap between the unlocks (the beat error), S against L; likewise the gaps between the
//          impulses and between the locks
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith('--'));
const showRows = args.includes('--rows');
const f = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v) ? '-' : v.toFixed(d));
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, xs.length - 1)); };
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const mad = (xs) => { const m = med(xs); return 1.4826 * med(xs.map((v) => Math.abs(v - m))); };
function ols(x, y) {
  const mx = mean(x); const my = mean(y);
  let sxx = 0; let sxy = 0; let syy = 0;
  for (let i = 0; i < x.length; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) ** 2; }
  const slope = sxy / sxx;
  const res = y.map((v, i) => v - (my + slope * (x[i] - mx)));
  return { slope, r: sxy / Math.sqrt(sxx * syy), resSd: Math.sqrt(res.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length - 2)), mx, my, n: x.length, se: Math.sqrt(res.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length - 2) / sxx) };
}

/** Everything one block gives, in L and S terms. `d` holds the recording, `b` one block of the reference grid. */
function quantities(d, b, L) {
  if (!b.shifts || b.gap.median === null) return null;
  const S = 1 - L;
  const sign = L === 0 ? 1 : -1;
  const place = (j, k) => (b.shifts[j][k] === null ? null : d.ref.at[j][k] + b.shifts[j][k]);
  const p = { uL: place(L, 0), iL: place(L, 1), lL: place(L, 2), uS: place(S, 0), iS: place(S, 1), lS: place(S, 2) };
  const sub = (a, c) => (a === null || c === null ? null : a - c);
  const g = sign * b.gap.median; // S's timestamp against midway between L's
  const q = {
    start: b.start, counts: b.counts, ...p, gap: g,
    liftL: sub(p.lL, p.uL), liftS: sub(p.lS, p.uS), JL: sub(p.iL, p.uL), JS: sub(p.iS, p.uS), IL: sub(p.lL, p.iL), IS: sub(p.lS, p.iS),
    e: p.uS === null || p.uL === null ? null : g + p.uS - p.uL,
    gI: p.iS === null || p.iL === null ? null : g + p.iS - p.iL,
    gK: p.lS === null || p.lL === null ? null : g + p.lS - p.lL,
  };
  q.t = q.liftL === null || q.liftS === null ? null : 0.5 * (q.liftL + q.liftS);
  q.I = q.IL === null || q.IS === null ? null : 0.5 * (q.IL + q.IS);
  q.J = q.JL === null || q.JS === null ? null : 0.5 * (q.JL + q.JS);
  return q;
}

const all = [];
for (const file of files) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  const name = file.replace(/.*\//, '').replace(/\.json$/, '');
  if (!d.ref.at) { console.log(`${name}: no reference (${d.ref.why})`); continue; }
  const lifts = d.ref.at.map((x) => x[2] - x[0]);
  const L = lifts[0] >= lifts[1] ? 0 : 1;
  const amp = (t) => d.liftAngle / (2 * Math.sin(Math.PI * (d.bph / 7200) * t * 1e-3));
  const q10 = d.ref.blocks[10].map((b) => quantities(d, b, L)).filter(Boolean);
  const full = q10.filter((q) => q.t !== null && q.I !== null && q.e !== null);
  console.log(`\n${name}: ${d.seconds.toFixed(0)} s; L is type ${L}; in the whole recording's averaged beat, from each beat's timestamp: L unlock ${f(d.ref.at[L][0], 2)}, impulse ${f(d.ref.at[L][1], 2)}, lock ${f(d.ref.at[L][2], 2)} ms; S unlock ${f(d.ref.at[1 - L][0], 2)}, impulse ${f(d.ref.at[1 - L][1], 2)}, lock ${f(d.ref.at[1 - L][2], 2)} ms`);
  console.log(`  ${full.length} of ${q10.length} blocks of 10 s with every sound placed`);
  const col = (k, rows = full) => rows.map((q) => q[k]);
  const span = (k, d2 = 3) => `${f(med(col(k)), d2)} (${f(Math.min(...col(k)), d2)} to ${f(Math.max(...col(k)), d2)})`;
  console.log(`  lift L ${span('liftL', 2)}, S ${span('liftS', 2)}; mean ${span('t', 2)} ms = ${f(amp(med(col('t'))), 0)} deg (${f(amp(Math.max(...col('t'))), 0)} to ${f(amp(Math.min(...col('t'))), 0)})`);
  console.log(`  unlock to impulse  L ${span('JL', 2)}, S ${span('JS', 2)};  impulse to lock  L ${span('IL', 2)}, S ${span('IS', 2)} ms; I_L/I_S ${f(med(full.map((q) => q.IL / q.IS)), 2)}`);
  console.log(`  gaps, S against L: timestamps ${span('gap')}; unlocks (beat error) ${span('e')}; impulses ${span('gI')}; locks ${span('gK')} ms`);
  // My blocks against the app's own.
  const both = d.ref.blocks[10].map((b, i) => ({ b, app: (d.blocks.find((x) => Math.abs(x.start - b.start) < 0.01) || {}).app, q: quantities(d, b, L) })).filter((x) => x.app && x.q && x.q.t !== null);
  if (both.length > 2) { const diff = both.map((x) => x.q.t - x.app.ms); const o = ols(both.map((x) => x.app.ms), both.map((x) => x.q.t)); console.log(`  my block lift less the app's, over ${both.length} blocks: mean ${f(mean(diff))} ms, sd ${f(sd(diff))}; mine against the app's: slope ${f(o.slope, 2)}, r ${f(o.r, 2)} (the app states each to ±${f(med(both.map((x) => x.app.sd)))})`); }
  if (showRows) {
    console.log('    start    t   liftL  liftS   J_L    J_S    I_L    I_S    gap     e      gI     gK');
    for (const q of q10) console.log(`   ${f(q.start, 0).padStart(5)} ${f(q.t, 3)} ${f(q.liftL, 3)} ${f(q.liftS, 3)} ${f(q.JL, 3)} ${f(q.JS, 3)} ${f(q.IL, 3)} ${f(q.IS, 3)} ${f(q.gap, 3)} ${f(q.e, 3)} ${f(q.gI, 3)} ${f(q.gK, 3)}`);
  }
  if (full.length >= 12) {
    console.log('  block by block (slope y on x, r, scatter left over; in proportion the slope would be y/x):');
    const rel = (yk, xk, note = '') => { const o = ols(col(xk), col(yk)); console.log(`    ${yk.padEnd(6)} on ${xk.padEnd(6)}: slope ${f(o.slope, 2).padStart(6)} ±${f(o.se, 2)}, r ${f(o.r, 2).padStart(5)}, left over ${f(o.resSd)} ms; proportion ${f(o.my / o.mx, 2)}${note}`); return o; };
    // Sounds of one beat against sounds of the other share no error.
    rel('liftL', 'liftS', '   (the two beats share no sound)');
    rel('IL', 'IS', '   (loud sounds only, and no sound shared)');
    rel('JL', 'JS');
    rel('IL', 'liftS');
    rel('IS', 'liftL');
    rel('JL', 'liftS');
    rel('JS', 'liftL');
    rel('IL', 'JS');
    rel('IS', 'JL');
    console.log('    the gaps against the lift time and against each other:');
    rel('e', 't');
    rel('gI', 't');
    rel('gK', 't');
    rel('gap', 't');
    rel('gI', 'I', '   (loud sounds only)');
    rel('gK', 'I', '   (loud sounds only)');
    rel('gK', 'gI', '   (loud sounds only)');
    rel('e', 'gI');
    rel('e', 'gK');
  }
  // Noise by block length: each short block against the 10 s block that holds it.
  const noise = {};
  for (const len of [5, 2, 1]) {
    const short = d.ref.blocks[len].map((b) => quantities(d, b, L)).filter(Boolean);
    const acc = {};
    const keys = ['uL', 'iL', 'lL', 'uS', 'iS', 'lS', 'liftL', 'liftS', 'JL', 'JS', 'IL', 'IS', 't', 'I', 'gap', 'e', 'gI', 'gK'];
    let lost = 0;
    let total = 0;
    for (const big of q10) {
      const mine = short.filter((q) => q.start >= big.start - 1e-6 && q.start < big.start + 10 - 1e-6);
      for (const k of keys) {
        const vals = mine.map((q) => q[k]).filter((v) => v !== null);
        if (k === 'uL') { total += mine.length * 6; for (const q of mine) for (const kk of ['uL', 'iL', 'lL', 'uS', 'iS', 'lS']) if (q[kk] === null) lost++; }
        if (vals.length < 2 || big[k] === null) continue;
        const m = mean(vals);
        (acc[k] = acc[k] || { dev: [], bias: [] }).bias.push(m - big[k]);
        // Scatter about the block's own mean of its short blocks, made unbiased for the count.
        for (const v of vals) acc[k].dev.push((v - m) * Math.sqrt(vals.length / (vals.length - 1)));
      }
    }
    noise[len] = { lost, total };
    for (const k of keys) if (acc[k]) noise[len][k] = { sd: Math.sqrt(mean(acc[k].dev.map((v) => v * v))), robust: mad(acc[k].dev), bias: mean(acc[k].bias) };
  }
  console.log('  scatter of a block of 5, 2 and 1 s about its 10 s block (plain sd | robust), ms:');
  for (const k of ['uL', 'iL', 'lL', 'uS', 'iS', 'lS', 'liftL', 'liftS', 'JL', 'JS', 'IL', 'IS', 't', 'I', 'gap', 'e', 'gI', 'gK']) {
    console.log(`    ${k.padEnd(6)} ` + [5, 2, 1].map((len) => (noise[len][k] ? `${f(noise[len][k].sd)} | ${f(noise[len][k].robust)}` : '   -   ').padStart(15)).join('   ') + `   short less long: ${[5, 2, 1].map((len) => (noise[len][k] ? f(noise[len][k].bias) : '-')).join(', ')}`);
  }
  console.log(`    sounds not placed: ${[5, 2, 1].map((len) => `${noise[len].lost} of ${noise[len].total} at ${len} s`).join(', ')}`);
  all.push({ name, d, L, full, noise, amp });
}

if (all.length > 1) {
  console.log('\nacross the recordings (medians over the 10 s blocks; ratios to the mean lift time t):');
  console.log('  recording   deg     t    liftL/liftS  J_L/t  J_S/t  I_L/t  I_S/t  I_L/I_S   e     e/t    gI     gK   gK-e  (gK-e)/t');
  for (const r of all) {
    const m = (fn) => med(r.full.map(fn));
    console.log(`  ${r.name.padEnd(9)} ${f(r.amp(m((q) => q.t)), 0).padStart(5)} ${f(m((q) => q.t), 2)}    ${f(m((q) => q.liftL / q.liftS), 3)}     ${f(m((q) => q.JL / q.t), 3)}  ${f(m((q) => q.JS / q.t), 3)}  ${f(m((q) => q.IL / q.t), 3)}  ${f(m((q) => q.IS / q.t), 3)}  ${f(m((q) => q.IL / q.IS), 2)}   ${f(m((q) => q.e))}  ${f(m((q) => q.e / q.t), 4)} ${f(m((q) => q.gI))} ${f(m((q) => q.gK))} ${f(m((q) => q.gK - q.e))} ${f(m((q) => (q.gK - q.e) / q.t), 4)}`);
  }
}
