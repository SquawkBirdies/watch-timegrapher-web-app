"""Estimate a gilt wheel's tooth count from the spacing of its tips on arcs that are clear.

    python3 -I arc_spacing.py IMAGE X0 Y0 X1 Y1 CX CY R --arc FROM TO [--arc FROM TO] [--mark OUT.png]

For a wheel that is partly hidden, so that no count can go all the way round. CX CY and R are
a rough centre and radius in the picture's pixels. Each `--arc` is a clear stretch of rim, in
degrees about that centre from +x towards +y (down the picture).

The tips on the arcs are fitted with an upright ellipse of their own, so the wheel has to lean
about a line that runs across or up the picture. The angle from each tip to the next is then
measured in the wheel's plane, and 360 over the usual angle estimates the count.

This is an estimate and not a count. The squash of the ellipse is poorly fixed by part of a
rim, and one hundredth of squash moves the answer by about one tooth, which the output shows.
On a barrel of 86 teeth leaning at 0.934, its two clear sides read 86.3 and 88.4.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.optimize import least_squares
from scipy.signal import find_peaks

import wheelpics as wp


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    parser.add_argument('cx', type=float)
    parser.add_argument('cy', type=float)
    parser.add_argument('r', type=float)
    parser.add_argument('--arc', type=float, nargs=2, action='append', required=True, metavar=('FROM', 'TO'))
    parser.add_argument('--scale', type=int, default=4, help='enlargement before reading (default 4)')
    parser.add_argument('--mark', metavar='OUT.png', help='save the picture with the tips marked')
    args = parser.parse_args()
    scale = args.scale
    x0, y0 = args.box[:2]

    picture = wp.read_box(args.image, args.box, scale)
    centre_x, centre_y = (args.cx - x0) * scale, (args.cy - y0) * scale
    gilt = cv2.morphologyEx(wp.gold_mask(picture, saturation=70), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    wheel = wp.largest_blob(gilt)
    # Filling the middle leaves the rim as the only outline, whatever the spokes do.
    cv2.circle(wheel, (int(centre_x), int(centre_y)), int(0.9 * args.r * scale), 1, -1)
    outline = wp.outer_outline(wheel)

    def tips_on(start, end):
        """The tips on one arc, in the picture's pixels."""
        dx, dy = outline[:, 0] - centre_x, outline[:, 1] - centre_y
        angle = np.mod(np.rad2deg(np.arctan2(dy, dx)) - start, 360) + start
        far = np.hypot(dx, dy)
        on_arc = np.nonzero((angle >= start) & (angle <= end) & (far > 0.85 * args.r * scale) & (far < 1.15 * args.r * scale))[0]
        runs = np.split(on_arc, np.nonzero(np.diff(on_arc) > 1)[0] + 1)
        # The outline's first point may fall inside the arc, which cuts one run in two.
        if len(runs) > 1 and runs[0][0] == 0 and runs[-1][-1] == len(outline) - 1:
            runs[0] = np.r_[runs[-1], runs[0]]
            runs.pop()
        points = outline[max(runs, key=len)]
        height = uniform_filter1d(np.hypot(points[:, 0] - centre_x, points[:, 1] - centre_y), 2 * scale + 1, mode='nearest')
        height = height - median_filter(height, size=int(40 * scale) | 1, mode='nearest')
        peaks, _ = find_peaks(height, prominence=0.25 * (np.percentile(height, 95) - np.percentile(height, 5)))
        return points[peaks] / scale + [x0, y0]

    arcs = [tips_on(*arc) for arc in args.arc]
    tips = np.vstack(arcs)
    fit = least_squares(lambda q: (np.hypot((tips[:, 0] - q[0]) / q[2], (tips[:, 1] - q[1]) / q[3]) - 1) * q[2], [args.cx, args.cy, args.r, 0.95 * args.r])
    cx, cy, across, up = fit.x
    print(f'ellipse through the tips of every arc: centre ({cx:.1f}, {cy:.1f}), half-axes {across:.1f} across and {up:.1f} up and down '
          f'(squash {min(across, up) / max(across, up):.3f}), tips off it by {np.sqrt(np.mean(fit.fun ** 2)):.2f} px rms')
    for number, points in enumerate(arcs, 1):
        for other_up, label in ((up, 'its own ellipse'), (up + 0.01 * across, 'squash 0.01 more'), (up - 0.01 * across, 'squash 0.01 less')):
            turn = np.rad2deg(np.unwrap(np.arctan2((points[:, 1] - cy) / other_up, (points[:, 0] - cx) / across)))
            steps = np.abs(np.diff(turn))
            usual = np.median(steps)
            whole = np.round(steps / usual).astype(int)
            # A step of 2 is a tip that was missed and a step of 0 a tooth marked twice. The
            # median does not mind either, which is why the estimate rests on it.
            print(f'  arc {number}, {label}: {len(points)} tips; angle between neighbours median {usual:.3f} deg, so {360 / usual:.1f} teeth '
                  f'(steps of one tooth: {int((whole == 1).sum())}, of two: {int((whole == 2).sum())}, of none: {int((whole == 0).sum())})')
    if args.mark:
        marked = picture.copy()
        for points in arcs:
            for number, (x, y) in enumerate(points):
                px, py = (x - x0) * scale, (y - y0) * scale
                out_x, out_y = px - centre_x, py - centre_y
                far = np.hypot(out_x, out_y)
                cv2.circle(marked, (int(round(px + 6 * out_x / far)), int(round(py + 6 * out_y / far))), 3, (0, 0, 255) if number % 5 else (255, 0, 0), -1)
        cv2.imwrite(args.mark, marked)
        print(f'saved {args.mark}')


if __name__ == '__main__':
    main()
