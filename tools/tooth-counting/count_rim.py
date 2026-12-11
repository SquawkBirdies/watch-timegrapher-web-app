"""Count a wheel's teeth by the turns of their rhythm round the rim.

    python3 -I count_rim.py IMAGE X0 Y0 X1 Y1 [--ground dark|pale] [--mark OUT.png] ...

For a wheel whose whole outline is clear of its neighbours, seen flat or at a tilt, on a dark
ground (the default) or a pale one. The box X0 Y0 X1 Y1 holds the wheel and nothing larger of
its colour.

The outline gives the wheel's ellipse. Round it, evenly in the wheel's own plane, two things
are read: how far out the outline reaches, and the picture's brightness on rings just inside
the tips. Each reading is filtered to its tooth rhythm, and the turns of that rhythm's phase
once round are the count (`wheelpics.winding`). The outline is read at three brightness limits
and the brightness on each ring asked for, so one run gives several readings that share the
picture but not the way of reading it.

A reading is wrong by one where its phase slips a tooth. A slip shows in the rhythm's local
rate, which is printed, and readings with a slip are set aside. So, in a second tally, are
those whose rhythm fades out anywhere, since a fade is where a slip can hide. The count to
trust is one on which the readings left in both tallies agree.

`--mark` saves the picture with a dot at every crest of the rhythm on one ring, whole and in
quarters, so that the dots can be checked against the teeth by eye.
"""
import argparse
import sys
from pathlib import Path

# Sibling modules are found by their own folder, so that the scripts also run under
# `python3 -I`, which keeps the current folder and the picture's folder off the import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np

import wheelpics as wp


def read_rim(picture, ground, value, saturation, least, most, rings):
    """Every reading of one wheel: (what was read, its rhythm), with the outline's ellipse."""
    readings = []
    middle = None
    for limit in (value - 20, value, value + 20):
        outline = wp.outer_outline(wp.largest_blob(wp.wheel_mask(picture, ground, limit, saturation)))
        ellipse = wp.outline_ellipse(outline)
        side = 'under' if ground == 'pale' else 'over'
        readings.append((f'outline, value {side} {limit:.0f}', wp.winding(wp.reach(outline, ellipse), least, most)))
        if limit == value:
            middle = ellipse
            grey = wp.grey(picture)
            for share in rings:
                readings.append((f'brightness on the ring at {share:.2f}', wp.winding(wp.ring(grey, ellipse, share), least, most)))
    return readings, middle


def mark(picture, ellipse, rhythm, ground, path):
    """Save the picture with a dot just outside the rim at each crest, numbered every fifth."""
    pad = 40
    edge, ink = ((255, 255, 255), (0, 0, 0)) if ground == 'pale' else ((0, 0, 0), (255, 255, 255))
    marked = cv2.copyMakeBorder(picture, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=edge)
    angles = np.linspace(0, 2 * np.pi, wp.STEPS, endpoint=False)
    for number, step in enumerate(rhythm.crests()):
        x, y = ellipse.points(1.06, angles[step])
        colour = (255, 120, 0) if number % 10 == 0 else ((0, 255, 0) if number % 5 == 0 else (0, 0, 255))
        cv2.circle(marked, (int(round(x)) + pad, int(round(y)) + pad), 3, colour, -1)
        if number % 5 == 0:
            x, y = ellipse.points(1.16, angles[step])
            cv2.putText(marked, str(number), (int(x) + pad - 8, int(y) + pad + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, ink, 1)
    wp.save_quarters(path, marked)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    parser.add_argument('--ground', choices=('dark', 'pale'), default='dark', help='what the wheel lies on')
    parser.add_argument('--value', type=float, help='brightness limit, 0 to 255 (default 120 on dark, 190 on pale)')
    parser.add_argument('--saturation', type=float, help='colour limit, 0 to 255 (default 40 on dark, 60 on pale)')
    parser.add_argument('--scale', type=int, default=6, help='enlargement before reading (default 6)')
    parser.add_argument('--teeth', type=int, nargs=2, default=(30, 140), metavar=('LEAST', 'MOST'), help='range to look in (default 30 140)')
    parser.add_argument('--rings', default='0.93,0.95,0.97,0.99', help='rings to read, as shares of the outline')
    parser.add_argument('--mark', metavar='OUT.png', help='save the marked picture here')
    parser.add_argument('--mark-ring', type=float, default=0.97, help='the ring whose crests are marked (default 0.97)')
    args = parser.parse_args()
    value = args.value if args.value is not None else (190 if args.ground == 'pale' else 120)
    saturation = args.saturation if args.saturation is not None else (60 if args.ground == 'pale' else 40)
    rings = [float(share) for share in args.rings.split(',')]
    least, most = args.teeth

    picture = wp.read_box(args.image, args.box, args.scale)
    readings, ellipse = read_rim(picture, args.ground, value, saturation, least, most, rings)
    x0, y0 = args.box[:2]
    print(f'outline ellipse {2 * ellipse.long / args.scale:.1f} x {2 * ellipse.long * ellipse.squash / args.scale:.1f} px '
          f'(squash {ellipse.squash:.3f}), centre ({ellipse.cx / args.scale + x0:.1f}, {ellipse.cy / args.scale + y0:.1f})')
    for label, rhythm in readings:
        flaws = ', '.join(flaw for flaw, found in (('slip', not rhythm.no_slip), ('fade-out', not rhythm.no_fade)) if found)
        print(f'  {label}: {rhythm.turns:.2f} turns; strongest rhythm {rhythm.strongest} with {rhythm.share:.2f} of the range; '
              f'local rate {rhythm.slowest:.0f} to {rhythm.fastest:.0f}; weakest point {rhythm.weakest:.2f}' + (f'  [{flaws}]' if flaws else ''))
    print(f'all {len(readings)} readings: {wp.tally([rhythm.count for _, rhythm in readings])}')
    whole = [rhythm.count for _, rhythm in readings if rhythm.no_slip]
    print(f'the {len(whole)} with no slip: {wp.tally(whole)}')
    steady = [rhythm.count for _, rhythm in readings if rhythm.no_slip and rhythm.no_fade]
    print(f'the {len(steady)} with no slip and no fade-out: {wp.tally(steady)}')
    if args.mark:
        rhythm = wp.winding(wp.ring(wp.grey(picture), ellipse, args.mark_ring), least, most)
        mark(picture, ellipse, rhythm, args.ground, args.mark)
        print(f'marked {len(rhythm.crests())} crests on the ring at {args.mark_ring:.2f} ({rhythm.turns:.2f} turns): {args.mark}')


if __name__ == '__main__':
    main()
