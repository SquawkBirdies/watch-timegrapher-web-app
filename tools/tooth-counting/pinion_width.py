"""Measure how wide a pinion is against its own wheel, in a picture of the loose wheel seen
nearly edge-on against a pale ground.

    python3 -I pinion_width.py IMAGE AX0 AY0 AX1 AY1 T0 T1 [--straightened OUT.png]

The box AX0 AY0 AX1 AY1 holds only the bare arbor (dark steel on the pale ground): its long
axis gives the arbor's direction. T0 to T1 is the stretch along that axis, in pixels from the
middle of the arbor in the box, over which the pinion's leaves run. The picture is
straightened along the arbor, and the pinion's width is read where the brightness across it
falls halfway from the ground's level to the pinion's own. The wheel's diameter is the longest
distance across the gilt part that the arbor's line passes through. A wheel seen at a tilt
shows its true diameter only along its long axis, so the longest distance is the one to use.

The ratio of the two gives the pinion's leaves once it is scaled on a pinion whose count is
known (see the README). It is an indirect reading, good to about one leaf.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np
from scipy.ndimage import uniform_filter1d

import wheelpics as wp


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('arbor', type=int, nargs=4, metavar=('AX0', 'AY0', 'AX1', 'AY1'))
    parser.add_argument('t0', type=float)
    parser.add_argument('t1', type=float)
    parser.add_argument('--scale', type=int, default=12, help='enlargement of the straightened picture (default 12)')
    parser.add_argument('--straightened', metavar='OUT.png', help='save the straightened picture, ruled across the arbor')
    args = parser.parse_args()
    scale = args.scale
    bx0, by0, bx1, by1 = args.arbor

    picture = cv2.imread(args.image)
    if picture is None:
        raise SystemExit(f'cannot read {args.image}')
    _, _, value = wp.hue_sat_val(picture)
    dark = np.zeros(picture.shape[:2], np.uint8)
    dark[by0:by1, bx0:bx1] = (value[by0:by1, bx0:bx1] < 150).astype(np.uint8)
    ys, xs = np.nonzero(wp.largest_blob(dark))
    points = np.c_[xs, ys].astype(np.float64)
    middle = points.mean(axis=0)
    spread, axes = np.linalg.eigh(np.cov((points - middle).T))
    along = axes[:, 1]
    if along[1] > 0:
        along = -along
    across = np.array([-along[1], along[0]])
    print(f'arbor: direction {np.rad2deg(np.arctan2(-along[1], along[0])):.1f} deg above +x, about {np.sqrt(12 * spread[0]):.1f} px wide')

    t = np.arange(args.t0 - 25, args.t1 + 25, 1 / scale)
    s = np.arange(-70, 70, 1 / scale)
    tt, ss = np.meshgrid(t, s, indexing='ij')
    straight = cv2.remap(picture, (middle[0] + tt * along[0] + ss * across[0]).astype(np.float32),
                         (middle[1] + tt * along[1] + ss * across[1]).astype(np.float32), cv2.INTER_LANCZOS4)
    grey = wp.grey(straight)
    if args.straightened:
        for mark in range(-70, 70, 10):
            x = int((mark + 70) * scale)
            cv2.putText(straight, str(mark), (x + 2, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 0, 0), 1)
            cv2.line(straight, (x, 0), (x, 22), (255, 0, 0), 1)
        cv2.imwrite(args.straightened, straight)

    first, last = int(25 * scale), int((25 + args.t1 - args.t0) * scale)
    widths = []
    for name, (start, end) in {'whole length': (first, last), 'half nearer the arbor': (first, (first + last) // 2), 'half nearer the wheel': ((first + last) // 2, last)}.items():
        level = uniform_filter1d(grey[start:end].mean(axis=0), scale, mode='nearest')
        ground = np.median(np.r_[level[:5 * scale], level[-5 * scale:]])
        # The pinion's own level is taken from its middle, leaves and spaces together, so
        # that the ground at either side does not drag the halfway mark outwards.
        body = np.median(level[level < ground - 40])
        inside = np.nonzero(level < 0.5 * (ground + body))[0]
        left, right = s[inside.min()], s[inside.max()]
        widths.append(right - left)
        print(f'  {name}: ground {ground:.0f}; pinion from {left:.1f} to {right:.1f} px across the arbor, so {right - left:.1f} px wide')

    # The wheel is the gilt part that the arbor's line crosses beyond the pinion.
    count, labels, _, _ = cv2.connectedComponentsWithStats(wp.gold_mask(picture))
    votes = {}
    for step in np.arange(args.t1, args.t1 + 80, 1.0):
        x, y = middle + step * along
        label = labels[int(round(y)), int(round(x))]
        if label:
            votes[label] = votes.get(label, 0) + 1
    if not votes:
        raise SystemExit('no gilt wheel on the arbor\'s line beyond the pinion')
    wheel = (labels == max(votes, key=votes.get)).astype(np.uint8)
    hull = cv2.convexHull(wp.outer_outline(wheel).astype(np.float32))[:, 0, :].astype(np.float64)
    apart = np.hypot(hull[:, None, 0] - hull[None, :, 0], hull[:, None, 1] - hull[None, :, 1])
    i, j = np.unravel_index(np.argmax(apart), apart.shape)
    _, (d1, d2), _ = cv2.fitEllipse(hull.astype(np.float32))
    print(f'wheel: longest distance across {apart.max():.1f} px, from ({hull[i][0]:.0f}, {hull[i][1]:.0f}) to ({hull[j][0]:.0f}, {hull[j][1]:.0f}); '
          f'ellipse through its outline {max(d1, d2):.1f} x {min(d1, d2):.1f} px')
    print(f'pinion over wheel: {np.mean(widths):.1f} / {apart.max():.1f} = {np.mean(widths) / apart.max():.4f} (by the ellipse {np.mean(widths) / max(d1, d2):.4f})')


if __name__ == '__main__':
    main()
