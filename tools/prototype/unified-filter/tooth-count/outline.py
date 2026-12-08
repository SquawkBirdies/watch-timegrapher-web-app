# Scratch: count a gold wheel's teeth from its outline against a plain background, however it is tilted.
#   python3 -I outline.py <image> [guess]
# The outline's distance from the wheel's centre, measured in the wheel's own plane, has one bump for each tooth.
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
from scipy.ndimage import median_filter, uniform_filter1d
path = sys.argv[1]
guess = float(sys.argv[2]) if len(sys.argv) > 2 else 70
mark = sys.argv[3] if len(sys.argv) > 3 else None
img = cv2.imread(path)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
mask = ((h > 8) & (h < 40) & (s > 45) & (v > 80)).astype(np.uint8)
n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
big = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
comp = (lab == big).astype(np.uint8)
# fill the inside so that only the outer outline is left
cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
cnt = max(cnts, key=cv2.contourArea)[:, 0, :].astype(np.float64)
ell = cv2.fitEllipse(cv2.convexHull(cnt.astype(np.float32)))
N = 8192
for it in range(3):
    (cx, cy), (d1, d2), ang = ell
    th = np.deg2rad(ang)
    dx, dy = cnt[:, 0] - cx, cnt[:, 1] - cy
    u = (dx * np.cos(th) + dy * np.sin(th)) / (d1 / 2)
    w = (-dx * np.sin(th) + dy * np.cos(th)) / (d2 / 2)
    rho = np.hypot(u, w)
    phi = np.mod(np.arctan2(w, u), 2 * np.pi)
    bins = (phi / (2 * np.pi) * N).astype(int) % N
    env = np.full(N, np.nan)
    for b, r in zip(bins, rho):
        if np.isnan(env[b]) or r > env[b]:
            env[b] = r
    ok = ~np.isnan(env)
    env = np.interp(np.arange(N), np.nonzero(ok)[0], env[ok], period=N)
    sm = uniform_filter1d(env, 9, mode='wrap')
    base = median_filter(sm, size=int(3 * N / guess) | 1, mode='wrap')
    q = sm - base
    pk, _ = find_peaks(np.r_[q, q, q], distance=int(0.55 * N / guess), prominence=0.25 * np.std(q))
    pk = pk[(pk >= N) & (pk < 2 * N)] - N
    # refit the ellipse through the tips
    tips = []
    for p in pk:
        sel = np.nonzero(bins == p)[0]
        if len(sel):
            i = sel[np.argmax(rho[sel])]
            tips.append(cnt[i])
    if len(tips) > 20:
        ell = cv2.fitEllipse(np.array(tips, np.float32))
gaps = np.diff(np.r_[pk, pk[0] + N])
med = np.median(gaps)
steps = np.round(gaps / med).astype(int)
F = np.abs(np.fft.rfft(q)) ** 2
k = 20 + np.argsort(F[20:200])[::-1][:3]
(cx, cy), (d1, d2), ang = ell
print(f'{path.split("/")[-1]}: ellipse through the tips {d1:.0f} x {d2:.0f} px, aspect {min(d1, d2) / max(d1, d2):.3f}')
print(f'  bumps found {len(pk)}; spacing median {med:.1f} of {N} (so {N / med:.1f} teeth); filling the wider gaps by whole steps gives {int(steps.sum())}; spacings of 1 step: {int((steps == 1).sum())}, 2 steps: {int((steps == 2).sum())}, 3 or more: {int((steps >= 3).sum())}, under 0.6 of a step: {int((gaps < 0.6 * med).sum())}')
print(f'  spectrum of the outline: {k[0]} ({F[k[0]] / F[20:200].sum():.2f} of the power), then {k[1]} ({F[k[1]] / F[20:200].sum():.2f}), {k[2]} ({F[k[2]] / F[20:200].sum():.2f})')
reg = gaps[(gaps > 0.75 * med) & (gaps < 1.25 * med)]
print(f'  regular spacings only: mean {reg.mean():.1f} (so {N / reg.mean():.1f} teeth), {len(reg)} of {len(gaps)}')

if mark:
    out = img.copy()
    (cx, cy), (d1, d2), ang = ell
    th = np.deg2rad(ang)
    for j, p in enumerate(pk):
        sel = np.nonzero(bins == p)[0]
        if not len(sel):
            sel = np.nonzero(np.abs(bins - p) <= 3)[0]
        if not len(sel):
            continue
        i = sel[np.argmax(rho[sel])]
        x, y = cnt[i]
        ox, oy = x - cx, y - cy
        n_ = np.hypot(ox, oy)
        tx, ty = x + 26 * ox / n_, y + 26 * oy / n_
        cv2.circle(out, (int(x), int(y)), 4, (0, 0, 255) if j % 5 else (255, 0, 0), -1)
        if j % 5 == 0:
            cv2.putText(out, str(j), (int(tx) - 10, int(ty) + 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 0, 0), 2)
    cv2.imwrite(mark, out)
