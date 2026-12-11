"""Count a wheel's teeth by walking its outline and counting the tips.

    python3 -I count_outline.py IMAGE X0 Y0 X1 Y1 [--ground pale|dark] [--mark PREFIX] [--check]

For a large, sharp wheel with its whole outline clear, on a plain pale ground (the default) or
a dark one. The picture is enlarged, the wheel is taken by brightness and colour, and its
outline is walked once round. Each tooth is one rise and fall of the outline's distance from
the centre, measured as a share of the outline's own ellipse so that a tilt does not hide
teeth.

The number of tips is a count only if every step from one tip to the next is about the same.
A tooth counted twice shows as a step of about half the usual and a missed tooth as a double
step, and the output says how many of each there are. The hollows are counted too, but they
alternate with the tips on any closed outline, so their agreeing proves little. `--mark` saves
the picture with a dot at every tip, whole and in quarters, and the wheel as it was taken, so
that every dot can be checked against its tooth by eye. `--check` repeats the walk at other
enlargements and limits and prints the distance from each tip to the next in order.

Shine and blur on small teeth make false tips: on photographs of wheels with teeth 5 to 6 px
apart this walk counted 75 for a wheel of 60 and 107 for one of 78, and flagged both. Use
`count_rim.py` for those.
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


def turning_points(height, prominence):
    """Where a closed curve peaks, by prominence. Three copies end to end let a peak at the
    seam be found like any other."""
    length = len(height)
    peaks, _ = find_peaks(np.r_[height, height, height], prominence=prominence)
    return peaks[(peaks >= length) & (peaks < 2 * length)] - length


def walk(path, box, ground, value, saturation, scale, interpolation=cv2.INTER_CUBIC, smoothing=None, prominence=0.25):
    """One walk round the wheel. `smoothing` is in outline points, and `prominence` is a share
    of the tooth depth."""
    picture = wp.read_box(path, box, scale, interpolation)
    blob = wp.largest_blob(wp.wheel_mask(picture, ground, value, saturation))
    outline = wp.outer_outline(blob)
    ellipse = wp.outline_ellipse(outline)
    reach, angle = ellipse.plane(outline)
    reach = uniform_filter1d(reach, smoothing or 2 * scale + 1, mode='wrap')
    depth = np.percentile(reach, 95) - np.percentile(reach, 5)
    return {
        'picture': picture, 'blob': blob, 'outline': outline, 'ellipse': ellipse, 'angle': angle,
        'tips': turning_points(reach, prominence * depth),
        'hollows': turning_points(-reach, prominence * depth),
    }


def tip_steps(found):
    """The angle from each tip to the next, in the wheel's plane, in radians."""
    turn = np.unwrap(found['angle'][found['tips']])
    return np.abs(np.diff(np.r_[turn, turn[0] + np.sign(turn[-1] - turn[0]) * 2 * np.pi]))


def mark(found, ground, prefix):
    """Save the picture with a dot outside every tip, numbered every fifth."""
    marked = found['picture'].copy()
    ellipse = found['ellipse']
    for number, point in enumerate(found['tips']):
        x, y = found['outline'][point]
        out_x, out_y = x - ellipse.cx, y - ellipse.cy
        far = np.hypot(out_x, out_y)
        colour = (255, 0, 0) if number % 10 == 0 else ((0, 160, 0) if number % 5 == 0 else (0, 0, 255))
        cv2.circle(marked, (int(round(x + 6 * out_x / far)), int(round(y + 6 * out_y / far))), 3, colour, -1)
        if number % 5 == 0:
            cv2.putText(marked, str(number), (int(x + 34 * out_x / far) - 12, int(y + 34 * out_y / far) + 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, colour, 2)
    edge = (255, 255, 255) if ground == 'pale' else (0, 0, 0)
    wp.save_quarters(f'{prefix}-marked.png', cv2.copyMakeBorder(marked, 50, 50, 50, 50, cv2.BORDER_CONSTANT, value=edge), overlap=60)
    cv2.imwrite(f'{prefix}-wheel.png', found['blob'] * 255)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    parser.add_argument('--ground', choices=('pale', 'dark'), default='pale', help='what the wheel lies on')
    parser.add_argument('--value', type=float, help='brightness limit, 0 to 255 (default 190 on pale, 120 on dark)')
    parser.add_argument('--saturation', type=float, help='colour limit, 0 to 255 (default 60 on pale, 40 on dark)')
    parser.add_argument('--scale', type=int, default=4, help='enlargement before walking (default 4)')
    parser.add_argument('--mark', metavar='PREFIX', help='save PREFIX-marked.png, its quarters and PREFIX-wheel.png')
    parser.add_argument('--check', action='store_true', help='repeat at other settings and print the tip-to-tip distances')
    args = parser.parse_args()
    pale = args.ground == 'pale'
    value = args.value if args.value is not None else (190 if pale else 120)
    saturation = args.saturation if args.saturation is not None else (60 if pale else 40)

    found = walk(args.image, args.box, args.ground, value, saturation, args.scale)
    ellipse, tips = found['ellipse'], found['tips']
    print(f'outline of {len(found["outline"])} points at {args.scale}x; ellipse {2 * ellipse.long / args.scale:.1f} x '
          f'{2 * ellipse.long * ellipse.squash / args.scale:.1f} px (squash {ellipse.squash:.3f})')
    print(f'{len(tips)} tips and {len(found["hollows"])} hollows')
    # The angle from each tip to the next, in the wheel's plane, is the check on the count:
    # 360 over the usual angle is near it, and no angle should be half or double the usual.
    steps = tip_steps(found)
    usual = np.median(steps)
    short, double = int((steps < 0.67 * usual).sum()), int((steps > 1.5 * usual).sum())
    print(f'angle between neighbouring tips: median {np.rad2deg(usual):.2f} deg (360 over it: {2 * np.pi / usual:.1f}), '
          f'least {np.rad2deg(steps.min()):.2f}, most {np.rad2deg(steps.max()):.2f}')
    print(f'steps under 0.67 of the usual: {short}; over 1.5 times it: {double}'
          + ('' if short + double == 0 else '  <- not a count: teeth were marked twice or missed'))
    if args.mark:
        mark(found, args.ground, args.mark)
        print(f'saved {args.mark}-marked.png, its four quarters and {args.mark}-wheel.png')
    if not args.check:
        return

    print('other smoothing (outline points) and prominence (share of the tooth depth): tips, hollows')
    for smoothing in (5, 9, 13):
        for prominence in (0.15, 0.25, 0.4):
            other = walk(args.image, args.box, args.ground, value, saturation, args.scale, smoothing=smoothing, prominence=prominence)
            print(f'  smoothing {smoothing}, prominence {prominence:.2f}: {len(other["tips"])}, {len(other["hollows"])}')
    print('other enlargements and limits: tips, hollows')
    # Looser and tighter limits than the ones asked for. On a pale ground a tighter limit lets
    # less of the shaded sides of the teeth into the wheel.
    limits = [(value + 10, saturation - 20), (value, saturation), (value - 20, saturation + 20), (value - 40, saturation + 40)]
    for scale in (2, 3, 4, 6):
        for other_value, other_saturation in limits:
            for name, interpolation in (('cubic', cv2.INTER_CUBIC), ('lanczos', cv2.INTER_LANCZOS4)):
                other = walk(args.image, args.box, args.ground, other_value, other_saturation, scale, interpolation)
                print(f'  {scale}x {name}, value {other_value:.0f}, saturation {other_saturation:.0f}: {len(other["tips"])}, {len(other["hollows"])}')
    places = found['outline'][tips] / args.scale
    apart = np.hypot(*(np.roll(places, -1, axis=0) - places).T)
    usual = np.median(apart)
    print(f'distance from each tip to the next, px of the picture, in order ({len(apart)}):')
    print('  ' + ' '.join(f'{d:.1f}' for d in apart))
    print(f'  median {usual:.2f}, least {apart.min():.2f}, most {apart.max():.2f}; over 1.5 times the median: {int((apart > 1.5 * usual).sum())}; '
          f'under 0.67 of it: {int((apart < 0.67 * usual).sum())}')
    # Perspective changes the spacing smoothly round the wheel, so each distance should sit
    # close to the mean of its two neighbours.
    between = 0.5 * (np.roll(apart, 1) + np.roll(apart, -1))
    print(f'  each against the mean of its neighbours: largest difference {np.abs(apart - between).max():.2f} px, rms {np.sqrt(np.mean((apart - between) ** 2)):.2f} px')


if __name__ == '__main__':
    main()
