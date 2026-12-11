"""Check the counters against drawn wheels whose tooth counts are known.

    python3 selfcheck.py

Wheels are drawn by `draw_wheel.py` at sizes, tilts and grounds like those of the photographs
the counters were written for, and each counter has to give the count that was drawn. The
second part is not a pass or fail: it shrinks a wheel until the count is lost, to show how
small a tooth may be. Exits with 1 if any check fails.

A drawn wheel has no thickness and no shine, so passing here shows that a counter counts. It
does not show that a photograph cannot mislead it.
"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np

import count_outline
import count_rim
import count_ring
import draw_wheel
import wheelpics as wp


def drawn(folder, name, **wheel):
    picture, centre = draw_wheel.draw(**wheel)
    path = str(Path(folder) / f'{name}.png')
    cv2.imwrite(path, picture)
    return path, (0, 0, picture.shape[1], picture.shape[0]), centre


def rim(path, box, ground, teeth):
    """The rim counter's readings with no slip and no fade-out, those with no slip, and all."""
    value, saturation = (190, 60) if ground == 'pale' else (120, 40)
    readings, _ = count_rim.read_rim(wp.read_box(path, box, 6), ground, value, saturation, 30, 140, [0.93, 0.95, 0.97, 0.99])
    steady = [rhythm.count for _, rhythm in readings if rhythm.no_slip and rhythm.no_fade]
    whole = [rhythm.count for _, rhythm in readings if rhythm.no_slip]
    return steady, whole, [rhythm.count for _, rhythm in readings]


def main():
    failed = 0

    def check(what, passed, detail):
        nonlocal failed
        failed += not passed
        print(f'  {"ok  " if passed else "FAIL"} {what}: {detail}')

    with tempfile.TemporaryDirectory() as folder:
        print('count_rim.py: every reading with no slip gives the count drawn, and at least two have no fade-out either')
        wheels = [
            dict(teeth=60, radius=61, squash=0.67, turned=20, ground='dark'),
            dict(teeth=75, radius=66, squash=0.66, turned=-15, ground='dark'),
            dict(teeth=78, radius=78, squash=0.69, turned=40, ground='dark'),
            dict(teeth=80, radius=37, squash=0.98, turned=0, ground='dark'),
            dict(teeth=86, radius=60, squash=0.97, turned=10, ground='dark'),
            dict(teeth=72, radius=105, squash=1.0, turned=0, ground='pale'),
            dict(teeth=78, radius=223, squash=0.87, turned=5, ground='pale'),
            dict(teeth=86, radius=170, squash=0.914, turned=30, ground='pale', tops='pointed'),
        ]
        for number, wheel in enumerate(wheels):
            path, box, _ = drawn(folder, f'rim{number}', **wheel)
            steady, whole, every = rim(path, box, wheel['ground'], wheel['teeth'])
            pitch = 2 * np.pi * wheel['radius'] / wheel['teeth']
            check(f'{wheel["teeth"]} teeth, {pitch:.1f} px apart, squash {wheel["squash"]}, {wheel["ground"]} ground',
                  len(steady) >= 2 and all(count == wheel['teeth'] for count in whole),
                  f'no slip {wp.tally(whole)}; no slip and no fade-out {wp.tally(steady)}; all {wp.tally(every)}')

        print('count_outline.py: the tips give the count drawn, with no half or double step')
        for teeth, radius, squash, ground, tops in ((86, 170, 0.914, 'pale', 'pointed'), (60, 150, 0.8, 'pale', 'pointed'),
                                                    (75, 160, 0.7, 'dark', 'pointed'), (60, 150, 0.8, 'dark', 'flat')):
            path, box, _ = drawn(folder, f'walk{teeth}{ground}{tops}', teeth=teeth, radius=radius, squash=squash, turned=25, ground=ground, tops=tops)
            value, saturation = (190, 60) if ground == 'pale' else (120, 40)
            found = count_outline.walk(path, box, ground, value, saturation, 4)
            steps = count_outline.tip_steps(found)
            odd = int(((steps < 0.67 * np.median(steps)) | (steps > 1.5 * np.median(steps))).sum())
            check(f'{teeth} {tops} teeth, squash {squash}, {ground} ground', len(found['tips']) == teeth and odd == 0,
                  f'{len(found["tips"])} tips, {odd} half or double steps')

        print('count_ring.py: rings about the true centre, and a search from 2 px off it, give the count drawn')
        for teeth, radius in ((13, 42), (16, 50), (43, 32)):
            path, _, (cx, cy) = drawn(folder, f'ring{teeth}', teeth=teeth, radius=radius, ground='dark')
            least, most = max(4, teeth // 2), 2 * teeth
            rings = count_ring.Rings(path, cx, cy, 1.4 * radius + 3)
            depth = 1.1 * 2 * np.pi / teeth
            between = np.arange(radius * (1 - 0.8 * depth), radius * (1 - 0.2 * depth), 1.0)
            fixed = [rings.rhythm(cx, cy, r, 1.0, 0.0, least, most) for r in between]
            steady = [rhythm.count for rhythm in fixed if rhythm.no_slip and rhythm.no_fade]
            check(f'{teeth} teeth, {len(between)} rings about the centre', len(steady) >= 2 and all(count == teeth for count in steady),
                  f'no slip and no fade-out {wp.tally(steady)}')
            tried = count_ring.search(rings, cx + 2, cy - 2, radius * (1 - 0.8 * depth), radius * (1 - 0.2 * depth), least, most, 3, least_squash=0.92)
            best = [one[1] for one in tried[:50]]
            check(f'{teeth} teeth, search', all(count == teeth for count in best), f'best 50 of {len(tried)}: {wp.tally(best)}')

        print('how small a tooth may be (not a check): 80 teeth, seen flat, blurred by 0.8 px')
        for radius in (45, 37, 31, 26, 22, 18):
            path, box, _ = drawn(folder, f'small{radius}', teeth=80, radius=radius, ground='dark')
            steady, whole, every = rim(path, box, 'dark', 80)
            print(f'       {2 * np.pi * radius / 80:.1f} px apart: no slip {wp.tally(whole)}; no slip and no fade-out {wp.tally(steady)}; all {wp.tally(every)}')


    print('all checks passed' if not failed else f'{failed} checks FAILED')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
