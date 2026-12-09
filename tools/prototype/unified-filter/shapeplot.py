# Scratch: draw each stretch's averaged unlock for both beat types, from the output of shapes.mjs.
#   python3 -I shapeplot.py <shapes.json> <out.png> [window ms before the unlock's start, after]
import json, sys
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
d = json.load(open(sys.argv[1]))
out = sys.argv[2]
ms = np.array(d['ms'])
rows = [r for r in d['stretches'] if r['why'] is None]
fig, axes = plt.subplots(2, 2, figsize=(13, 8))
cmap = plt.get_cmap('viridis')
for j in range(2):
    starts = [r['types'][j]['unlock']['at'][2] for r in rows]
    centre = float(np.median(starts))
    for col, (lo, hi, norm) in enumerate(((-0.9, 1.3, True), (-0.9, 1.3, False))):
        ax = axes[j][col]
        for i, r in enumerate(rows):
            ty = r['types'][j]
            c = np.array(ty['curve'])
            # each stretch drawn from its own lock's start, so that a change of amplitude does not slide it
            x = ms - ty['lock']['at'][2]
            ref = centre - float(np.median([q['types'][j]['lock']['at'][2] for q in rows]))
            sel = (x > ref + lo) & (x < ref + hi)
            pk = max(c[(ms > ty['unlock']['peak'] - 0.05) & (ms < ty['unlock']['peak'] + 0.05)])
            y = c[sel] / pk if norm else c[sel]
            ax.plot(x[sel], y, color=cmap(i / max(1, len(rows) - 1)), lw=1.4, marker='.', ms=3, label=f"{r['from']:.0f} s")
        if norm:
            ax.axhline(0.5, color='k', lw=0.6, ls='--')
            ax.set_ylim(-0.05, 1.3)
        ax.set_title(f"type {j}: the unlock, {'as a share of its own peak' if norm else 'as averaged'} (time from the same beat's lock)")
        ax.set_xlabel('ms from the lock\'s start')
        ax.grid(alpha=0.3)
    axes[j][0].legend(fontsize=7, ncol=3)
fig.tight_layout()
fig.savefig(out, dpi=90)
