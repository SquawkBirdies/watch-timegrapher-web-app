# Scratch: count a wheel's teeth from the tips along a clear arc of its rim.
#   python3 -I arcfit3.py <image> cxRough cyRough rRough aspect angleDeg arcFromDeg arcToDeg [band]
# Rays from the rough centre find the rim (gold against the plate); each tooth tip is a local maximum of the rim's radius.
# A circle in the wheel's own plane (aspect and angle given) is fitted through the tips; their spacing in that plane gives the count.
import sys
import numpy as np
import cv2
from scipy.optimize import least_squares
from scipy.signal import find_peaks
path = sys.argv[1]
cx0, cy0, r0, aspect, ang, a0, a1 = map(float, sys.argv[2:9])
band = float(sys.argv[9]) if len(sys.argv) > 9 else 0.1
img = cv2.imread(path)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
goldness = cv2.GaussianBlur(np.where((h > 8) & (h < 40), s, 0).astype(np.float32), (0, 0), 0.7)
degs = np.arange(a0, a1, 0.1)
rr = np.arange(r0 * (1 - band), r0 * (1 + band), 0.1)
edge = []
for deg in degs:
    a = np.deg2rad(deg)
    px = (cx0 + rr * np.cos(a)).astype(np.float32); py = (cy0 + rr * np.sin(a)).astype(np.float32)
    g = cv2.remap(goldness, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_LINEAR)[0]
    thr = 0.5 * (np.percentile(g, 90) + np.percentile(g, 10))
    on = np.nonzero(g > thr)[0]
    edge.append(rr[on.max()] if len(on) else np.nan)
edge = np.array(edge)
ok = ~np.isnan(edge)
e = np.interp(np.arange(len(edge)), np.nonzero(ok)[0], edge[ok])
sm = np.convolve(e, np.ones(5) / 5, 'same')
pk, _ = find_peaks(sm, distance=int(1.8 / 0.1), prominence=0.6)
tips = np.c_[cx0 + sm[pk] * np.cos(np.deg2rad(degs[pk])), cy0 + sm[pk] * np.sin(np.deg2rad(degs[pk]))]
th = np.deg2rad(ang)
def plane(p, cx, cy):
    dx, dy = p[:, 0] - cx, p[:, 1] - cy
    return (dx * np.cos(th) + dy * np.sin(th)) / aspect, -dx * np.sin(th) + dy * np.cos(th)
fit = least_squares(lambda q: np.hypot(*plane(tips, q[0], q[1])) - q[2], [cx0, cy0, r0], loss='soft_l1', f_scale=0.7)
cx, cy, R = fit.x
u, w = plane(tips, cx, cy)
phi = np.rad2deg(np.unwrap(np.arctan2(w, u)))
d = np.abs(np.diff(phi))
med = np.median(d)
good = d[(d > 0.7 * med) & (d < 1.3 * med)]
steps = np.round(d / med)
print(f'{len(tips)} tips on the arc {a0:.0f} to {a1:.0f} deg; circle in the wheel plane: centre ({cx:.1f}, {cy:.1f}), radius {R:.1f} px, tips off it by {np.sqrt(np.mean(fit.fun ** 2)):.2f} px rms')
print(f'  spacing between neighbouring tips: median {med:.3f} deg, mean of the regular ones {good.mean():.3f} deg ({len(good)} of {len(d)}), so {360 / med:.1f} or {360 / good.mean():.1f} teeth')
print(f'  first tip to last: {abs(phi[-1] - phi[0]):.1f} deg over {int(steps.sum())} tooth steps (gaps filled), so {int(steps.sum()) / abs(phi[-1] - phi[0]) * 360:.1f} teeth; pitch along the rim {2 * np.pi * R / (360 / med):.2f} px')
