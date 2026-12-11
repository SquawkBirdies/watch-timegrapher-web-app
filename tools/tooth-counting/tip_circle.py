"""Find the tip circle of a steel pinion seen end-on against a gilt wheel.

    python3 -I tip_circle.py IMAGE X0 Y0 X1 Y1 [--skip-top SHARE]

The pinion is the steel-grey part nearest the middle of the box. A circle is fitted through its
outline's convex hull, which touches the pinion at its tips. `--skip-top` leaves out the
outline in the top share of the box, for a pinion whose arbor leans across it there. The fit is
made at three darkness limits to show how far the answer moves with the limit.

The centre is what `count_ring.py` needs to count the leaves, and the diameter is the pinion's
size for comparing with another pinion's.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np
from scipy.optimize import least_squares

import wheelpics as wp


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    parser.add_argument('--skip-top', type=float, default=0.0, metavar='SHARE', help='leave out the outline in this share of the box from the top')
    parser.add_argument('--scale', type=int, default=8, help='enlargement before reading (default 8)')
    args = parser.parse_args()
    scale = args.scale
    x0, y0 = args.box[:2]

    picture = wp.read_box(args.image, args.box, scale)
    high, wide = picture.shape[:2]
    _, saturation, value = wp.hue_sat_val(picture)
    for limit in (150, 170, 190):
        steel = ((saturation < 75) & (value > 50) & (value < limit)).astype(np.uint8)
        steel = cv2.morphologyEx(steel, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
        count, labels, stats, centres = cv2.connectedComponentsWithStats(steel)
        if count < 2:
            print(f'value under {limit}: nothing steel-grey in the box')
            continue
        # Large and near the middle: the pinion, and not a spoke's shadow at the box's edge.
        pinion = max(range(1, count), key=lambda i: stats[i, cv2.CC_STAT_AREA] - 50 * np.hypot(centres[i][0] - wide / 2, centres[i][1] - high / 2))
        hull = cv2.convexHull(wp.outer_outline((labels == pinion).astype(np.uint8)).astype(np.float32))[:, 0, :].astype(np.float64)
        kept = hull[hull[:, 1] > args.skip_top * high]
        fit = least_squares(lambda q: np.hypot(kept[:, 0] - q[0], kept[:, 1] - q[1]) - q[2], [wide / 2, high / 2, 40 * scale])
        print(f'value under {limit}: circle through {len(kept)} outline points: diameter {2 * fit.x[2] / scale:.1f} px, '
              f'centre ({fit.x[0] / scale + x0:.1f}, {fit.x[1] / scale + y0:.1f}), off by {np.sqrt(np.mean(fit.fun ** 2)) / scale:.2f} px rms')


if __name__ == '__main__':
    main()
