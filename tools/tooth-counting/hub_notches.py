"""Read the dark notches round a wheel's steel hub seen from above: the ends of the spaces
between its pinion's leaves.

    python3 -I hub_notches.py IMAGE CX CY R [--squash K] [--unrolled PREFIX]

CX CY is the hub's centre and R its radius, roughly, in the picture's pixels. The hub is found
as the grey part there, an ellipse is fitted to its outline, and the darkness just inside the
outline is read all round on three bands of rings. With `--squash`, the rings are also read on
a circle squashed by that much, for when the tilt of the wheel is known better from the wheel
than from its small hub.

For each band the notches found one by one are counted, and the strongest rhythms are listed
with their share. An indirect reading, good to about one leaf at best: the bands seldom agree
on the notches, and the strongest rhythm is the steadier of the two. On the 3861's centre
wheel it read 12, which the hour recorder's gearing later confirmed.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import find_peaks

import wheelpics as wp

STEPS = 1440  # four a degree


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('cx', type=float)
    parser.add_argument('cy', type=float)
    parser.add_argument('r', type=float)
    parser.add_argument('--squash', type=float, help='also read on a circle squashed up and down by this much')
    parser.add_argument('--scale', type=int, default=8, help='enlargement before reading (default 8)')
    parser.add_argument('--unrolled', metavar='PREFIX', help='save the unrolled rings as PREFIX-own.png and PREFIX-squash.png')
    args = parser.parse_args()
    scale = args.scale

    margin = int(2.2 * args.r)
    x0, y0 = int(args.cx) - margin, int(args.cy) - margin
    picture = wp.read_box(args.image, (x0, y0, x0 + 2 * margin, y0 + 2 * margin), scale)
    _, saturation, value = wp.hue_sat_val(picture)
    steel = ((saturation < 70) | (value < 110)).astype(np.uint8)
    rows, columns = np.mgrid[:picture.shape[0], :picture.shape[1]]
    steel[np.hypot(columns - (args.cx - x0) * scale, rows - (args.cy - y0) * scale) > 1.5 * args.r * scale] = 0
    steel = cv2.morphologyEx(steel, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    (hub_x, hub_y), (d1, d2), turned = cv2.fitEllipse(cv2.convexHull(wp.outer_outline(wp.largest_blob(steel)).astype(np.float32)))
    print(f'hub: outline ellipse {d1 / scale:.1f} x {d2 / scale:.1f} px (squash {min(d1, d2) / max(d1, d2):.3f}, turned {turned:.0f} deg), '
          f'centre ({hub_x / scale + x0:.1f}, {hub_y / scale + y0:.1f})')

    grey = cv2.GaussianBlur(wp.grey(picture), (0, 0), 0.4 * scale)
    angles = np.linspace(0, 2 * np.pi, STEPS, endpoint=False)
    # The hub's ellipse is read with its axes across and up the picture, which holds for a
    # wheel that leans about a line across or up it.
    own = (0.5 * d1, 0.5 * d2) if abs(np.cos(np.deg2rad(turned))) > 0.7 else (0.5 * d2, 0.5 * d1)
    shapes = [("the hub's own ellipse", own, 'own')]
    if args.squash is not None:
        shapes.append((f'a circle squashed to {args.squash:.3f}', (max(d1, d2) / 2, args.squash * max(d1, d2) / 2), 'squash'))
    for label, (across, up), name in shapes:
        rings = []
        for share in np.arange(0.80, 1.001, 0.02):
            x = (hub_x + share * across * np.cos(angles)).astype(np.float32)
            y = (hub_y + share * up * np.sin(angles)).astype(np.float32)
            rings.append(cv2.remap(grey, x.reshape(1, -1), y.reshape(1, -1), cv2.INTER_LINEAR)[0])
        rings = np.array(rings)
        print(f'  read on {label}:')
        for band, chosen in (('rings 0.80 to 0.90', slice(0, 6)), ('rings 0.88 to 0.96', slice(4, 9)), ('rings 0.92 to 1.00', slice(6, 11))):
            level = uniform_filter1d(rings[chosen].mean(axis=0), 25, mode='wrap')
            level = level - uniform_filter1d(level, 361, mode='wrap')
            notches, _ = find_peaks(-np.r_[level, level, level], prominence=0.35 * np.std(level) * 2, distance=int(STEPS / 20))
            notches = notches[(notches >= STEPS) & (notches < 2 * STEPS)] - STEPS
            apart = np.diff(np.r_[notches, notches[0] + STEPS]) / 4
            power = np.abs(np.fft.rfft(level)) ** 2
            strongest = 8 + np.argsort(power[8:21])[::-1][:3]
            regular = apart[(apart > 0.75 * np.median(apart)) & (apart < 1.25 * np.median(apart))]
            shares = ', '.join(f'{int(k)} ({power[k] / power[4:60].sum():.2f})' for k in strongest)
            print(f'    {band}: {len(notches)} notches; apart by median {np.median(apart):.1f} deg, least {apart.min():.1f}, most {apart.max():.1f}; '
                  f'regular ones mean {regular.mean():.1f} deg, so {360 / regular.mean():.1f}; strongest rhythms {shares}')
        if args.unrolled:
            unrolled = cv2.resize(np.clip(rings, 0, 255).astype(np.uint8)[::-1], (STEPS, 220), interpolation=cv2.INTER_CUBIC)
            for degrees in range(0, 360, 30):
                cv2.line(unrolled, (degrees * 4, 0), (degrees * 4, 10), 255, 1)
            cv2.imwrite(f'{args.unrolled}-{name}.png', unrolled)


if __name__ == '__main__':
    main()
