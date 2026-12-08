# Scratch: count a tilted wheel's teeth from the spacing of the tips along its two long sides.
#   python3 -I sidepitch.py <image> <guess> [marked.png]
# A tip's place along the wheel's long axis is a*sin(angle), whatever the tilt and whatever the wheel's thickness
# (the far face is shifted along the short axis only). So angle = asin(x / a), the tips on each long side fall on a
# straight line against their running number, and 360 / (the line's step) is the number of teeth. The near side
# reads a little high and the far side a little low (perspective); their mean is the count.
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
from scipy.ndimage import median_filter, uniform_filter1d
path, guess = sys.argv[1], float(sys.argv[2])
mark = sys.argv[3] if len(sys.argv) > 3 else None
img = cv2.imread(path)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
mask = ((h > 8) & (h < 40) & (s > 45) & (v > 80)).astype(np.uint8)
n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
comp = (lab == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8)
cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
cnt = max(cnts, key=cv2.contourArea)[:, 0, :].astype(np.float64)
(cx, cy), (d1, d2), ang = cv2.fitEllipse(cv2.convexHull(cnt.astype(np.float32)))
if d1 > d2:                      # make axis 2 the long one
    d1, d2, ang = d2, d1, ang + 90
th = np.deg2rad(ang)
N = 8192
def tips(cx, cy, d1, d2, th):
    dx, dy = cnt[:, 0] - cx, cnt[:, 1] - cy
    u = (dx * np.cos(th) + dy * np.sin(th)) / (d1 / 2)     # short axis
    w = (-dx * np.sin(th) + dy * np.cos(th)) / (d2 / 2)    # long axis
    rho, phi = np.hypot(u, w), np.mod(np.arctan2(w, u), 2 * np.pi)
    bins = (phi / (2 * np.pi) * N).astype(int) % N
    env = np.full(N, np.nan); idx = np.full(N, -1)
    for i, (b, r) in enumerate(zip(bins, rho)):
        if np.isnan(env[b]) or r > env[b]:
            env[b], idx[b] = r, i
    ok = ~np.isnan(env)
    envf = np.interp(np.arange(N), np.nonzero(ok)[0], env[ok], period=N)
    sm = uniform_filter1d(envf, 9, mode='wrap')
    q = sm - median_filter(sm, size=int(3 * N / guess) | 1, mode='wrap')
    pk, _ = find_peaks(np.r_[q, q, q], distance=int(0.55 * N / guess), prominence=0.25 * np.std(q))
    pk = pk[(pk >= N) & (pk < 2 * N)] - N
    out = []
    for p in pk:
        near = [b for b in range(p - 4, p + 5) if idx[b % N] >= 0]
        if near:
            b = max(near, key=lambda b: env[b % N])
            out.append(cnt[idx[b % N]])
    return np.array(out)
T = tips(cx, cy, d1, d2, th)
# long-axis coordinate of every outline point: its extent is the tip circle's diameter
long_all = -(cnt[:, 0] - cx) * np.sin(th) + (cnt[:, 1] - cy) * np.cos(th)
a = (long_all.max() - long_all.min()) / 2
x0 = (long_all.max() + long_all.min()) / 2
xl = -(T[:, 0] - cx) * np.sin(th) + (T[:, 1] - cy) * np.cos(th) - x0
ys = (T[:, 0] - cx) * np.cos(th) + (T[:, 1] - cy) * np.sin(th)
print(f'{path.split("/")[-1]}: outline {d1:.0f} x {d2:.0f} px (aspect {d1 / d2:.3f}), long half-axis by extent {a:.1f} px, tips found {len(T)}')
res = {}
keep_all = []
for side in (+1, -1):
    sel = np.nonzero(np.sign(ys) == side)[0]
    for lim in (40, 50, 60):
        ph = np.degrees(np.arcsin(np.clip(xl[sel] / a, -1, 1)))
        use = sel[np.abs(ph) < lim]
        p = np.sort(np.degrees(np.arcsin(xl[use] / a)))
        order = use[np.argsort(np.degrees(np.arcsin(xl[use] / a)))]
        g = np.diff(p)
        step0 = np.median(g)
        k = np.r_[0, np.cumsum(np.maximum(1, np.round(g / step0)))]
        good = np.ones(len(p), bool)
        for it in range(4):
            c = np.polyfit(k[good], p[good], 1)
            r = (p - np.polyval(c, k)) / c[0]
            good = np.abs(r) < 0.3
        rms = np.sqrt(np.mean(r[good] ** 2))
        n_ = good.sum()
        se = rms / np.sqrt(np.sum((k[good] - k[good].mean()) ** 2)) * (360 / c[0])
        print(f'  side {"A" if side > 0 else "B"}, within {lim} deg of the short axis: {n_} tips of {len(p)} over {int(k[good].max() - k[good].min())} steps, step {c[0]:.3f} deg, so {360 / c[0]:.2f} teeth (+/- {se:.2f} from the fit; tips off the line by {rms:.2f} of a step rms); steps wider than one: {int((np.diff(k) > 1).sum())}')
        res[(side, lim)] = 360 / c[0]
        if lim == 60:
            keep_all.append(order[good])
for lim in (40, 50, 60):
    print(f'  mean of the two sides, within {lim} deg: {(res[(1, lim)] + res[(-1, lim)]) / 2:.2f} teeth')
if mark:
    out = img.copy()
    for grp, col in zip(keep_all, ((0, 0, 255), (255, 0, 0))):
        for i in grp:
            cv2.circle(out, (int(T[i, 0]), int(T[i, 1])), 4, col, -1)
    cv2.imwrite(mark, out)
