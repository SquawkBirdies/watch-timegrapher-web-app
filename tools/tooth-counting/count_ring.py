"""Count teeth or leaves on rings about a given centre, where no outline can be walked.

    python3 -I count_ring.py IMAGE CX CY R0 R1 --teeth LEAST MOST [--read steel] [--search PX]

For a small wheel in among others, or a pinion seen end-on. CX CY is the centre in the
picture's pixels and R0 to R1 the radii, also in pixels, between which the teeth lie.

Without `--search` the picture is read on rings from R0 to R1 about exactly that centre (a
circle, or the ellipse given by `--squash` and `--turned`), and each ring's count is the turns
of its tooth rhythm (`wheelpics.winding`). This is the reading to trust when the centre is
known, for instance from `tip_circle.py`.

`--read steel` reads how steel-grey the picture is in place of how bright. Use it for a steel
pinion whose ground is pale in one place and dark in another: there the brightness between the
leaves changes sign on the way round, the rhythm slips by a leaf, and it need not fade out
where it slips. A pinion known to have 13 leaves read 12 by brightness about its true centre
and 13 by steel.

With `--search PX` the centre and tilt are not taken as known. Every centre within PX pixels,
every long half-axis from R0 to R1, squashes from `--squash` up to 1 and directions every 15
degrees are tried, one ring each. The ellipses are ranked by how strong the rhythm is all the
way round, and the counts on the best of them are tallied. Treat the result as good to about
one tooth at best, and as no count at all where part of the ring is hidden. On a 16-leaf
pinion with its arbor leaning across it the search read 11 to 13.
"""
import argparse
import sys
from pathlib import Path

# See count_rim.py: this keeps the sibling module importable under `python3 -I`.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np

import wheelpics as wp

STEPS = 1024


class Rings:
    """An enlarged crop about a centre, ready to be read on any ring."""

    def __init__(self, path, cx, cy, reach, scale=8, read='brightness', value=190):
        margin = int(reach)
        self.scale = scale
        self.x0, self.y0 = int(cx) - margin, int(cy) - margin
        picture = wp.read_box(path, (self.x0, self.y0, self.x0 + 2 * margin, self.y0 + 2 * margin), scale)
        if read == 'steel':
            _, saturation, brightness = wp.hue_sat_val(picture)
            read_from = ((saturation < 75) & (brightness > 50) & (brightness < value)).astype(np.float32)
        else:
            read_from = wp.grey(picture)
        # A light blur, so that single pixels of the enlargement make no rhythm of their own.
        self.read_from = cv2.GaussianBlur(read_from, (0, 0), 0.25 * scale)

    def rhythm(self, cx, cy, half_axis, squash, turned, least, most, band=(0.7, 1.4)):
        scale = self.scale
        ellipse = wp.Ellipse((cx - self.x0) * scale, (cy - self.y0) * scale, half_axis * scale, half_axis * squash * scale, turned)
        return wp.winding(wp.ring(self.read_from, ellipse, 1.0, STEPS), least, most, band=band)


def search(rings, cx, cy, r0, r1, least, most, within, least_squash=0.8, step=1.0, band=(0.7, 1.4)):
    """Every ellipse tried, strongest rhythm first:
    (strength, count, strongest rhythm, whether it neither slipped nor faded, cx, cy, half-axis,
    squash, turned in degrees)."""
    tried = []
    for x in np.arange(cx - within, cx + within + 0.1, 1.0):
        for y in np.arange(cy - within, cy + within + 0.1, 1.0):
            for half_axis in np.arange(r0, r1 + 0.1, step):
                for squash in np.arange(least_squash, 1.001, 0.04):
                    # A circle looks the same whichever way it is turned.
                    for turned in ((0.0,) if squash > 0.99 else np.deg2rad(np.arange(0, 180, 15))):
                        rhythm = rings.rhythm(x, y, half_axis, squash, turned, least, most, band)
                        usual = np.median(rhythm.strength)
                        faint = np.mean(rhythm.strength < 0.3 * usual)
                        sound = rhythm.no_slip and rhythm.no_fade
                        tried.append((usual * (1 - faint), rhythm.count, rhythm.strongest, sound, x, y, half_axis, squash, np.rad2deg(turned)))
    tried.sort(key=lambda one: -one[0])
    return tried


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('image')
    parser.add_argument('cx', type=float)
    parser.add_argument('cy', type=float)
    parser.add_argument('r0', type=float)
    parser.add_argument('r1', type=float)
    parser.add_argument('--teeth', type=int, nargs=2, required=True, metavar=('LEAST', 'MOST'), help='range to look in')
    parser.add_argument('--read', choices=('brightness', 'steel'), default='brightness', help='what is read on each ring (default brightness)')
    parser.add_argument('--value', type=float, default=190, help='with --read steel: steel is no brighter than this, 0 to 255 (default 190)')
    parser.add_argument('--search', type=float, default=0, metavar='PX', help='try centres this far from CX CY, and tilts (default 0: none)')
    parser.add_argument('--squash', type=float, help='short axis over long: the ellipse to read, or with --search the least to try (default 1, or 0.8)')
    parser.add_argument('--turned', type=float, default=0, metavar='DEG', help='direction of the long axis, from +x towards +y (without --search)')
    parser.add_argument('--step', type=float, help='radius step in px (default 0.5, or 1 with --search)')
    parser.add_argument('--scale', type=int, default=8, help='enlargement before reading (default 8)')
    parser.add_argument('--band', type=float, nargs=2, default=(0.7, 1.4), metavar=('LOW', 'HIGH'), help='band kept about the strongest rhythm (default 0.7 1.4)')
    args = parser.parse_args()
    least, most = args.teeth
    band = tuple(args.band)
    rings = Rings(args.image, args.cx, args.cy, 1.4 * args.r1 + args.search, args.scale, args.read, args.value)

    if not args.search:
        squash = args.squash if args.squash is not None else 1.0
        counts, whole, steady = [], [], []
        for radius in np.arange(args.r0, args.r1 + 1e-9, args.step or 0.5):
            rhythm = rings.rhythm(args.cx, args.cy, radius, squash, np.deg2rad(args.turned), least, most, band)
            counts.append(rhythm.count)
            if rhythm.no_slip:
                whole.append(rhythm.count)
                if rhythm.no_fade:
                    steady.append(rhythm.count)
            flaws = ', '.join(flaw for flaw, found in (('slip', not rhythm.no_slip), ('fade-out', not rhythm.no_fade)) if found)
            print(f'  ring at {radius:.1f} px: {rhythm.turns:.2f} turns; strongest rhythm {rhythm.strongest} with {rhythm.share:.2f} of the range; '
                  f'local rate {rhythm.slowest:.1f} to {rhythm.fastest:.1f}; weakest point {rhythm.weakest:.2f}' + (f'  [{flaws}]' if flaws else ''))
        print(f'all {len(counts)} rings: {wp.tally(counts)}')
        print(f'the {len(whole)} with no slip: {wp.tally(whole)}')
        print(f'the {len(steady)} with no slip and no fade-out: {wp.tally(steady)}')
        return

    tried = search(rings, args.cx, args.cy, args.r0, args.r1, least, most, args.search,
                   args.squash if args.squash is not None else 0.8, args.step or 1.0, band)
    print(f'{len(tried)} ellipses tried')
    for strength, count, strongest, sound, cx, cy, half_axis, squash, turned in tried[:8]:
        print(f'  strength {strength:.1f}: {count} turns (strongest rhythm {strongest}){"" if sound else ", slipped or faded"}; '
              f'centre ({cx:.0f}, {cy:.0f}), half-axis {half_axis:.0f} px, squash {squash:.2f}, turned {turned:.0f} deg')
    for best in (50, 200, 1000):
        counts = [one[1] for one in tried[:best]]
        steady = [one[1] for one in tried[:best] if one[3]]
        print(f'best {best}: {wp.tally(counts)}; of those with no slip and no fade-out: {wp.tally(steady)}')


if __name__ == '__main__':
    main()
