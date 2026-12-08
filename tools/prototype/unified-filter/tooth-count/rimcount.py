# Scratch: count teeth along a wheel's rim, given the ellipse of its outline, by finding every gap.
#   python3 -I rimcount.py <image> cx cy d1 d2 angleDeg [fractions...]
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
path = sys.argv[1]
cx, cy, d1, d2, ang = map(float, sys.argv[2:7])
fracs = [float(v) for v in sys.argv[7:]] or [0.975, 0.98, 0.985, 0.99]
img = cv2.imread(path)
gray = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 0.7)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
sat = cv2.GaussianBlur(hsv[..., 1], (0, 0), 0.7)
n = 8192
a = np.linspace(0, 2 * np.pi, n, endpoint=False)
th = np.deg2rad(ang)
def prof(feat, frac):
    r = 0.5 * d1 * frac
    x = r * np.cos(a); y = r * (d2 / d1) * np.sin(a)
    px = (cx + x * np.cos(th) - y * np.sin(th)).astype(np.float32)
    py = (cy + x * np.sin(th) + y * np.cos(th)).astype(np.float32)
    return cv2.remap(feat, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_LINEAR)[0]
for name, feat in (('saturation', sat), ('grey', -gray)):
    for frac in fracs:
        p = prof(feat, frac)
        p3 = np.r_[p, p, p]
        s = np.convolve(p3, np.ones(15) / 15, 'same')
        base = np.convolve(s, np.ones(1025) / 1025, 'same')
        q = (s - base)
        pk, _ = find_peaks(q, distance=45, prominence=0.25 * np.std(q[n:2 * n]))
        pk = pk[(pk >= n) & (pk < 2 * n)] - n
        gaps = np.diff(np.r_[pk, pk[0] + n])
        print(f'{name} at {frac:.3f}: {len(pk)} teeth; spacing median {np.median(gaps):.0f} of {n} (so {n / np.median(gaps):.1f}), least {gaps.min()}, most {gaps.max()}; spacings over 1.5 times the median: {int(np.sum(gaps > 1.5 * np.median(gaps)))}, under 0.6: {int(np.sum(gaps < 0.6 * np.median(gaps)))}')
