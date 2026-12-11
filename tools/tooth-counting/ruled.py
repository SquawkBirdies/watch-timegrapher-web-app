"""Enlarge part of a picture with a ruled grid in the picture's own pixels, for reading places
and sizes by eye and for finding the boxes and centres that the counters ask for.

    python3 -I ruled.py box IMAGE OUT.png X0 Y0 X1 Y1 [--scale 3] [--grid 20]
    python3 -I ruled.py strip IMAGE OUT.png AX AY BX BY [--half-width 45] [--scale 10]

`box` enlarges a rectangle. `strip` straightens the picture along the line from (AX, AY) to
(BX, BY), such as an arbor: rows run along the line, marked in pixels from its first point, and
columns across it, marked in pixels from the line.
"""
import argparse

import cv2
import numpy as np

RED, BLUE = (0, 0, 255), (255, 0, 0)


def box(args):
    x0, y0, x1, y1 = args.box
    picture = cv2.imread(args.image)[y0:y1, x0:x1]
    picture = cv2.resize(picture, None, fx=args.scale, fy=args.scale, interpolation=cv2.INTER_CUBIC)
    for x in range((x0 // args.grid + 1) * args.grid, x1, args.grid):
        at = (x - x0) * args.scale
        cv2.line(picture, (at, 0), (at, picture.shape[0]), BLUE if x % (5 * args.grid) else RED, 1)
        cv2.putText(picture, str(x), (at + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.4, RED, 1)
    for y in range((y0 // args.grid + 1) * args.grid, y1, args.grid):
        at = (y - y0) * args.scale
        cv2.line(picture, (0, at), (picture.shape[1], at), BLUE if y % (5 * args.grid) else RED, 1)
        cv2.putText(picture, str(y), (2, at - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.4, RED, 1)
    cv2.imwrite(args.out, picture)
    print(f'saved {args.out}, {picture.shape[1]} x {picture.shape[0]} px')


def strip(args):
    ax, ay, bx, by = args.line
    picture = cv2.imread(args.image)
    length = np.hypot(bx - ax, by - ay)
    along = np.array([bx - ax, by - ay]) / length
    across = np.array([-along[1], along[0]])
    t = np.arange(-args.before, length + args.after, 1 / args.scale)
    s = np.arange(-args.half_width, args.half_width, 1 / args.scale)
    tt, ss = np.meshgrid(t, s, indexing='ij')
    straight = cv2.remap(picture, (ax + tt * along[0] + ss * across[0]).astype(np.float32),
                         (ay + tt * along[1] + ss * across[1]).astype(np.float32), cv2.INTER_LANCZOS4)
    for mark in range(int(-args.half_width // 5 * 5), int(args.half_width) + 1, 5):
        at = int((mark + args.half_width) * args.scale)
        cv2.line(straight, (at, 0), (at, straight.shape[0]), BLUE if mark % 10 else RED, 1)
        if mark % 10 == 0:
            cv2.putText(straight, str(mark), (at + 2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.4, RED, 1)
    for mark in range(int(-args.before // 10 * 10), int(length + args.after) + 1, 10):
        at = int((mark + args.before) * args.scale)
        cv2.line(straight, (0, at), (straight.shape[1], at), BLUE, 1)
        cv2.putText(straight, str(mark), (2, at - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.4, RED, 1)
    cv2.imwrite(args.out, straight)
    print(f'saved {args.out}, {straight.shape[1]} x {straight.shape[0]} px; the line is {length:.1f} px long, '
          f'{np.rad2deg(np.arctan2(-along[1], along[0])):.1f} deg above +x')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    kinds = parser.add_subparsers(dest='kind', required=True)
    one = kinds.add_parser('box', help='enlarge a rectangle')
    one.add_argument('image')
    one.add_argument('out')
    one.add_argument('box', type=int, nargs=4, metavar=('X0', 'Y0', 'X1', 'Y1'))
    one.add_argument('--scale', type=int, default=3)
    one.add_argument('--grid', type=int, default=20, help='pixels of the picture between lines (default 20)')
    one.set_defaults(run=box)
    two = kinds.add_parser('strip', help='straighten along a line')
    two.add_argument('image')
    two.add_argument('out')
    two.add_argument('line', type=float, nargs=4, metavar=('AX', 'AY', 'BX', 'BY'))
    two.add_argument('--half-width', type=float, default=45)
    two.add_argument('--scale', type=int, default=10)
    two.add_argument('--before', type=float, default=20, help='pixels shown before the line starts (default 20)')
    two.add_argument('--after', type=float, default=20, help='pixels shown after it ends (default 20)')
    two.set_defaults(run=strip)
    args = parser.parse_args()
    args.run(args)


if __name__ == '__main__':
    main()
