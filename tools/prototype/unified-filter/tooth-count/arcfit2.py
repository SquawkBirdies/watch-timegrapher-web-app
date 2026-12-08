# Scratch: a wheel partly hidden by another. Its outline is fitted over a clear arc with the shape (aspect, angle)
# borrowed from a neighbour in the same plane; teeth are then counted on that arc and scaled to the full turn.
#   python3 -I arcfit2.py <image> cxRough cyRough rRough aspect angleDeg arcFromDeg arcToDeg <out prefix>
# aspect = minor over major; angleDeg = direction of the MINOR axis as cv2.fitEllipse gave it for the neighbour (d1 < d2).
import sys
import numpy as np
import cv2
from scipy.optimize import least_squares
from scipy.signal import find_peaks
path = sys.argv[1]
cx0, cy0, r0, aspect, ang, a0, a1 = map(float, sys.argv[2:9]); out = sys.argv[9]
img = cv2.imread(path)
gray = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 0.6)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
gold = ((h > 8) & (h < 40) & (s > 45) & (v > 90)).astype(np.uint8)
pts = []
for deg in np.arange(a0, a1, 0.25):
    a = np.deg2rad(deg)
    rr = np.arange(r0 * 0.8, r0 * 1.2, 0.25)
    xs = np.clip((cx0 + rr * np.cos(a)).round().astype(int), 0, img.shape[1] - 1)
    ys = np.clip((cy0 + rr * np.sin(a)).round().astype(int), 0, img.shape[0] - 1)
    on = gold[ys, xs] > 0
    if on.any():
        i = np.max(np.nonzero(on)[0])
        pts.append((cx0 + rr[i] * np.cos(a), cy0 + rr[i] * np.sin(a)))
pts = np.array(pts)
rad = np.hypot(pts[:, 0] - cx0, pts[:, 1] - cy0)
keep = np.array([rad[i] >= np.percentile(rad[max(0, i - 20):i + 21], 75) for i in range(len(rad))])
tips = pts[keep]
th = np.deg2rad(ang)
def to_wheel(p, cx, cy):
    """Picture point -> the wheel's own plane (minor axis stretched back)."""
    dx, dy = p[:, 0] - cx, p[:, 1] - cy
    u = dx * np.cos(th) + dy * np.sin(th)        # along the minor axis
    w = -dx * np.sin(th) + dy * np.cos(th)       # along the major axis
    return u / aspect, w
def resid(q):
    u, w = to_wheel(tips, q[0], q[1])
    return np.hypot(u, w) - q[2]
fit = least_squares(resid, [cx0, cy0, r0], loss='soft_l1', f_scale=1.0)
cx, cy, R = fit.x
print(f'fitted over {len(tips)} tip points on the arc {a0:.0f} to {a1:.0f} deg: centre ({cx:.1f}, {cy:.1f}), major radius {R:.1f}, residual rms {np.sqrt(np.mean(fit.fun ** 2)):.2f} px')
n = 8192
phi = np.linspace(0, 2 * np.pi, n, endpoint=False)
def prof(feat, frac):
    u = R * frac * np.cos(phi) * aspect; w = R * frac * np.sin(phi)
    px = (cx + u * np.cos(th) - w * np.sin(th)).astype(np.float32)
    py = (cy + u * np.sin(th) + w * np.cos(th)).astype(np.float32)
    return cv2.remap(feat, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_LINEAR)[0]
# which wheel angles (phi) does the clear arc cover?
u, w = to_wheel(tips, cx, cy)
ph = np.unwrap(np.arctan2(w, u))
lo, hi = ph.min(), ph.max()
span = hi - lo
print(f'the clear arc covers {np.rad2deg(span):.1f} deg of the wheel')
i0 = int((lo % (2 * np.pi)) / (2 * np.pi) * n); m = int(span / (2 * np.pi) * n)
for name, feat in (('grey', -gray), ('saturation', cv2.GaussianBlur(s, (0, 0), 0.6))):
    for frac in (0.95, 0.96, 0.97, 0.98, 0.99, 1.0):
        p = prof(feat, frac)
        seg = np.r_[p, p][i0:i0 + m]
        sm = np.convolve(seg, np.ones(13) / 13, 'same')
        q = sm - np.convolve(sm, np.ones(513) / 513, 'same')
        pk, _ = find_peaks(q, distance=40, prominence=0.3 * np.std(q))
        g = np.diff(pk)
        if len(g) > 3:
            print(f'  {name} at {frac:.2f}: {len(pk)} bumps on the arc; spacing median {np.median(g):.1f}, mean of the middle {np.mean(np.sort(g)[len(g)//5:len(g)-len(g)//5]):.1f} of {n} a turn, so {n / np.median(g):.1f} or {n / np.mean(np.sort(g)[len(g)//5:len(g)-len(g)//5]):.1f} teeth; first to last bump {(pk[-1] - pk[0]) / n * 360:.1f} deg for {len(pk) - 1} gaps, so {(len(pk) - 1) / ((pk[-1] - pk[0]) / n):.1f}; spacing least {g.min()}, most {g.max()}')
rows = np.array([np.r_[prof(gray, f), prof(gray, f)][i0:i0 + m] for f in np.linspace(0.86, 1.08, 60)])[::-1]
un = cv2.resize(rows, (max(800, int(m / 2)), 240), interpolation=cv2.INTER_CUBIC)
cv2.imwrite(f'{out}-arc.png', np.clip(un, 0, 255).astype(np.uint8))
print('arc saved', un.shape)
