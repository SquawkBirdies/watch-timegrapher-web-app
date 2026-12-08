# Scratch: unroll a ring of a picture about a centre, on an ellipse, for counting teeth by eye and by spectrum.
#   python3 -I unroll.py <image> <out.png> cx cy rMajor aspect angleDeg rInner rOuter [kmin kmax]
# rInner and rOuter are fractions of rMajor.
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
path, out = sys.argv[1], sys.argv[2]
cx, cy, rM, aspect, ang, f0, f1 = map(float, sys.argv[3:10])
kmin = int(sys.argv[10]) if len(sys.argv) > 10 else 6
kmax = int(sys.argv[11]) if len(sys.argv) > 11 else 30
img = cv2.imread(path)
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
n = 1440
a = np.linspace(0, 2 * np.pi, n, endpoint=False)
th = np.deg2rad(ang)
def prof(frac):
    x = rM * frac * np.cos(a); y = rM * frac * aspect * np.sin(a)
    px = (cx + x * np.cos(th) - y * np.sin(th)).astype(np.float32)
    py = (cy + x * np.sin(th) + y * np.cos(th)).astype(np.float32)
    return cv2.remap(gray, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_CUBIC)[0]
fr = np.linspace(f0, f1, 48)
rows = np.array([prof(f) for f in fr])
un = cv2.resize(rows[::-1], (n, 300), interpolation=cv2.INTER_CUBIC)
# mark every 30 degrees
for d in range(0, 360, 30):
    cv2.line(un, (d * 4, 0), (d * 4, 12), 255, 1)
cv2.imwrite(out, np.clip(un, 0, 255).astype(np.uint8))
for f in np.linspace(f0, f1, 7):
    p = prof(f)
    q = p - p.mean()
    F = np.abs(np.fft.rfft(q)) ** 2
    ks = np.arange(kmin, kmax + 1)
    order = np.argsort(F[kmin:kmax + 1])[::-1]
    s = np.convolve(np.r_[q, q, q], np.ones(11) / 11, 'same')
    pk, _ = find_peaks(s, distance=n // (2 * kmax), prominence=0.5 * np.std(q))
    pk = pk[(pk >= n) & (pk < 2 * n)] - n
    print(f'  ring at {f:.2f}: strongest counts {ks[order[0]]} ({F[ks[order[0]]] / F[2:200].sum():.2f}), {ks[order[1]]} ({F[ks[order[1]]] / F[2:200].sum():.2f}); bright bumps {len(pk)} at degrees {[int(v / 4) for v in pk]}')
