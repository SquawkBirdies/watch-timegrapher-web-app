# Scratch: fit an ellipse to the part of a gold wheel's outline that is clear of its neighbours, then count teeth all round.
#   python3 -I arcfit.py <image> cx cy rRough skipFromDeg skipToDeg <out prefix>
# Angles are measured from +x towards +y (down), about the rough centre; the outline between skipFrom and skipTo is left out of the fit.
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
path = sys.argv[1]
cx0, cy0, r0, s0, s1 = map(float, sys.argv[2:7]); out = sys.argv[7]
img = cv2.imread(path)
gray = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 0.6)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
gold = ((h > 8) & (h < 40) & (s > 45) & (v > 90)).astype(np.uint8)
# outline: for each direction, the outermost gold pixel within 1.25 of the rough radius
pts = []
for deg in np.arange(0, 360, 0.25):
    if (deg - s0) % 360 < (s1 - s0) % 360:
        continue
    a = np.deg2rad(deg)
    rr = np.arange(r0 * 0.75, r0 * 1.25, 0.25)
    xs = np.clip((cx0 + rr * np.cos(a)).round().astype(int), 0, img.shape[1] - 1)
    ys = np.clip((cy0 + rr * np.sin(a)).round().astype(int), 0, img.shape[0] - 1)
    on = gold[ys, xs] > 0
    if on.any():
        i = np.max(np.nonzero(on)[0])
        pts.append((cx0 + rr[i] * np.cos(a), cy0 + rr[i] * np.sin(a)))
pts = np.array(pts, np.float32)
# keep the tips: points at or beyond the running 80th percentile radius
rad = np.hypot(pts[:, 0] - cx0, pts[:, 1] - cy0)
keep = np.array([rad[i] >= np.percentile(rad[max(0, i - 20):i + 21], 75) for i in range(len(rad))])
(cx, cy), (d1, d2), ang = cv2.fitEllipse(pts[keep])
print(f'ellipse through the tips: centre ({cx:.1f}, {cy:.1f}), axes {d1:.1f} x {d2:.1f}, angle {ang:.1f}, aspect {min(d1, d2) / max(d1, d2):.3f}; {keep.sum()} points')
n = 8192
a = np.linspace(0, 2 * np.pi, n, endpoint=False)
th = np.deg2rad(ang)
def prof(feat, frac):
    x = 0.5 * d1 * frac * np.cos(a); y = 0.5 * d2 * frac * np.sin(a)
    px = (cx + x * np.cos(th) - y * np.sin(th)).astype(np.float32)
    py = (cy + x * np.sin(th) + y * np.cos(th)).astype(np.float32)
    return cv2.remap(feat, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_LINEAR)[0]
for name, feat in (('grey', -gray), ('saturation', cv2.GaussianBlur(s, (0, 0), 0.6))):
    for frac in (0.95, 0.96, 0.97, 0.98, 0.99, 1.0):
        p = prof(feat, frac)
        p3 = np.r_[p, p, p]
        sm = np.convolve(p3, np.ones(13) / 13, 'same')
        q = sm - np.convolve(sm, np.ones(1025) / 1025, 'same')
        F = np.abs(np.fft.rfft(q[n:2 * n])) ** 2
        k = 20 + np.argmax(F[20:200])
        pk, _ = find_peaks(q, distance=40, prominence=0.3 * np.std(q[n:2 * n]))
        pk = pk[(pk >= n) & (pk < 2 * n)] - n
        g = np.diff(np.r_[pk, pk[0] + n])
        print(f'  {name} at {frac:.2f}: spectrum says {k} ({F[k] / F[20:200].sum():.2f}); bumps {len(pk)}, spacing median {np.median(g):.0f} (so {n / np.median(g):.1f}), least {g.min()}, most {g.max()}')
rows = np.array([prof(gray, f) for f in np.linspace(0.88, 1.06, 60)])[::-1]
un = cv2.resize(rows, (4096, 240), interpolation=cv2.INTER_CUBIC)
for i, part in enumerate(np.array_split(un, 4, axis=1)):
    cv2.imwrite(f'{out}-un{i}.png', np.clip(part, 0, 255).astype(np.uint8))
