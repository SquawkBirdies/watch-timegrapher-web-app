"""Draw a wheel with a known number of teeth, to check the counters against the truth.

    python3 draw_wheel.py OUT.png --teeth 75 [--radius 65] [--squash 0.66] [--turned 20]
                          [--ground dark|pale] [--tops flat|pointed] [--blur 0.8] [--noise 4]

The wheel is gilt with a rim, five spokes and a hub, drawn as it would look leaning by
`--squash` (short axis over long) about a line turned `--turned` degrees. Uneven lighting, a
blur and noise are added so that the counters have something of a photograph to work on. A
drawn wheel has no thickness and no shine, so it is easier than a real one: it shows that a
counter counts, not how a photograph can mislead it.
"""
import argparse

import cv2
import numpy as np

GILT, DARK, PALE = (70, 170, 215), (28, 26, 26), (242, 244, 244)  # blue, green, red
FINE = 8  # the wheel is drawn this many times too large and shrunk, to smooth its edges


def draw(teeth, radius=65.0, squash=1.0, turned=0.0, ground='dark', tops='flat', blur=0.8, noise=4.0, depth=None, seed=1):
    """The picture of one wheel, with its centre. `radius` is to the tips, in pixels."""
    margin = int(0.35 * radius) + 12
    size = int(2 * (radius + margin))
    centre = size / 2
    pitch = 2 * np.pi / teeth
    # Teeth about as deep as they are far apart, as on a watch's wheels.
    root = radius * (1 - (depth if depth is not None else 1.1 * pitch))
    turn = np.deg2rad(turned)

    def to_picture(r, angle):
        x, y = r * np.cos(angle), r * np.sin(angle) * squash
        px = centre + x * np.cos(turn) - y * np.sin(turn)
        py = centre + x * np.sin(turn) + y * np.cos(turn)
        return np.round(np.c_[px, py] * FINE * 16).astype(np.int32)  # sixteenths of a fine pixel

    canvas = np.zeros((size * FINE, size * FINE), np.uint8)

    def fill(points, shade=255):
        cv2.fillPoly(canvas, [points], shade, lineType=cv2.LINE_AA, shift=4)

    around = np.linspace(0, 2 * np.pi, 720, endpoint=False)
    fill(to_picture(np.full(720, root + 0.01 * radius), around))
    for tooth in range(teeth):
        at = tooth * pitch
        if tops == 'flat':
            r = np.array([root, radius, radius, root])
            angle = at + pitch * np.array([-0.30, -0.16, 0.16, 0.30])
        else:
            r = np.array([root, 0.5 * (root + radius), radius, 0.5 * (root + radius), root])
            angle = at + pitch * np.array([-0.30, -0.20, 0.0, 0.20, 0.30])
        fill(to_picture(r, angle))
    # Open the middle between rim and hub, then lay the spokes back in.
    fill(to_picture(np.full(720, 0.80 * root), around), 0)
    fill(to_picture(np.full(720, 0.22 * radius), around))
    for spoke in range(5):
        at = spoke * 2 * np.pi / 5 + 0.3
        half = 0.07 * radius
        ends = np.array([[0.0, -half], [0.85 * root, -half], [0.85 * root, half], [0.0, half]])
        r, angle = np.hypot(ends[:, 0], ends[:, 1]), at + np.arctan2(ends[:, 1], ends[:, 0])
        fill(to_picture(r, angle))

    cover = cv2.resize(canvas, (size, size), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255
    picture = cover * np.array(GILT, np.float32) + (1 - cover) * np.array(DARK if ground == 'dark' else PALE, np.float32)
    # Light falling off from one corner to the other, by a quarter.
    ramp = np.linspace(1.1, 0.85, size, dtype=np.float32)
    picture *= (0.5 * (ramp[:, None] + ramp[None, :]))[..., None]
    if blur:
        picture = cv2.GaussianBlur(picture, (0, 0), blur)
    if noise:
        picture += np.random.default_rng(seed).normal(0, noise, picture.shape).astype(np.float32)
    return np.clip(picture, 0, 255).astype(np.uint8), (centre, centre)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('out')
    parser.add_argument('--teeth', type=int, required=True)
    parser.add_argument('--radius', type=float, default=65, help='to the tips, in pixels (default 65)')
    parser.add_argument('--squash', type=float, default=1.0, help='short axis over long (default 1: seen flat)')
    parser.add_argument('--turned', type=float, default=0.0, help='direction of the long axis, degrees')
    parser.add_argument('--ground', choices=('dark', 'pale'), default='dark')
    parser.add_argument('--tops', choices=('flat', 'pointed'), default='flat')
    parser.add_argument('--blur', type=float, default=0.8, help='in pixels (default 0.8)')
    parser.add_argument('--noise', type=float, default=4.0, help='in grey levels (default 4)')
    parser.add_argument('--seed', type=int, default=1)
    args = parser.parse_args()
    picture, (cx, cy) = draw(args.teeth, args.radius, args.squash, args.turned, args.ground, args.tops, args.blur, args.noise, seed=args.seed)
    cv2.imwrite(args.out, picture)
    print(f'saved {args.out}: {args.teeth} teeth, {picture.shape[1]} x {picture.shape[0]} px, centre ({cx:.1f}, {cy:.1f}), '
          f'{2 * np.pi * args.radius / args.teeth:.1f} px from tooth to tooth')


if __name__ == '__main__':
    main()
