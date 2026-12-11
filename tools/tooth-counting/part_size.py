"""Measure how wide a part is in a picture: the longest distance across the largest gilt or
steel part in a box.

    python3 -I part_size.py IMAGE X0 Y0 X1 Y1 gold|steel [--mark OUT.png]

A wheel seen at a tilt is as wide as its true diameter only along its long axis, so the longest
distance across is the figure to use for it, and not its width in any other direction. The
ellipse through the outline and the smallest circle round it are printed beside it.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np

import wheelpics as wp


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    parser.add_argument('kind', choices=('gold', 'steel'))
    parser.add_argument('--scale', type=int, default=4, help='enlargement before reading (default 4)')
    parser.add_argument('--mark', metavar='OUT.png', help='save the picture with the outline and the longest distance drawn')
    args = parser.parse_args()
    scale = args.scale
    x0, y0, x1, y1 = args.box

    picture = wp.read_box(args.image, args.box, scale)
    if args.kind == 'gold':
        mask = wp.gold_mask(picture)
    else:
        _, saturation, value = wp.hue_sat_val(picture)
        mask = ((saturation < 70) & (value > 40) & (value < 215)).astype(np.uint8)
    part = wp.largest_blob(cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)))
    hull = cv2.convexHull(wp.outer_outline(part).astype(np.float32))[:, 0, :].astype(np.float64)
    apart = np.hypot(hull[:, None, 0] - hull[None, :, 0], hull[:, None, 1] - hull[None, :, 1])
    i, j = np.unravel_index(np.argmax(apart), apart.shape)
    (ex, ey), (d1, d2), _ = cv2.fitEllipse(hull.astype(np.float32))
    _, radius = cv2.minEnclosingCircle(hull.astype(np.float32))
    print(f'{args.kind} part in ({x0},{y0})-({x1},{y1}): longest distance across {apart.max() / scale:.1f} px; '
          f'ellipse {max(d1, d2) / scale:.1f} x {min(d1, d2) / scale:.1f} px; smallest circle round it {2 * radius / scale:.1f} px; '
          f'centre ({ex / scale + x0:.1f}, {ey / scale + y0:.1f})')
    if args.mark:
        marked = picture.copy()
        cv2.drawContours(marked, [hull.astype(np.int32).reshape(-1, 1, 2)], -1, (0, 0, 255), 1)
        cv2.line(marked, tuple(int(v) for v in hull[i]), tuple(int(v) for v in hull[j]), (255, 0, 0), 1)
        cv2.imwrite(args.mark, marked)


if __name__ == '__main__':
    main()
