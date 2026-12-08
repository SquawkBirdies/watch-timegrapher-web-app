# Scratch: which tooth count fits a tilted wheel's tips, with the camera's perspective allowed for in full.
#   python3 -I wheelfit.py <image> <nMin> <nMax> [limit deg, default 65] [marked.png]
# Model: the tips sit at equal steps round a circle; the picture of that circle is a general projection (8 numbers),
# and the tips on the near side belong to the wheel's other face, shifted by a small vector (2 numbers).
# Only the tips on the two long sides are used (within <limit> of the short axis), where each one is seen clearly.
# For each candidate count every tip takes the nearest place on the circle, the 10 numbers are fitted, and the
# misfit is reported. The right count is the one whose misfit stands out as smallest.
import sys
import numpy as np
import cv2
from scipy.signal import find_peaks
from scipy.ndimage import median_filter, uniform_filter1d
from scipy.optimize import least_squares
path, n_min, n_max = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
limit = float(sys.argv[4]) if len(sys.argv) > 4 else 65
mark = sys.argv[5] if len(sys.argv) > 5 else None
guess = (n_min + n_max) / 2
img = cv2.imread(path)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
mask = ((h > 8) & (h < 40) & (s > 45) & (v > 80)).astype(np.uint8)
n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
comp = (lab == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8)
cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
cnt = max(cnts, key=cv2.contourArea)[:, 0, :].astype(np.float64)
(cx, cy), (d1, d2), ang = cv2.fitEllipse(cv2.convexHull(cnt.astype(np.float32)))
if d1 > d2:
    d1, d2, ang = d2, d1, ang + 90
th = np.deg2rad(ang)
NB = 8192
dx, dy = cnt[:, 0] - cx, cnt[:, 1] - cy
u = (dx * np.cos(th) + dy * np.sin(th)) / (d1 / 2)
w = (-dx * np.sin(th) + dy * np.cos(th)) / (d2 / 2)
rho, phi = np.hypot(u, w), np.mod(np.arctan2(w, u), 2 * np.pi)
bins = (phi / (2 * np.pi) * NB).astype(int) % NB
env = np.full(NB, np.nan); idx = np.full(NB, -1)
for i, (b, r) in enumerate(zip(bins, rho)):
    if np.isnan(env[b]) or r > env[b]:
        env[b], idx[b] = r, i
ok = ~np.isnan(env)
envf = np.interp(np.arange(NB), np.nonzero(ok)[0], env[ok], period=NB)
sm = uniform_filter1d(envf, 9, mode='wrap')
q = sm - median_filter(sm, size=int(3 * NB / guess) | 1, mode='wrap')
pk, _ = find_peaks(np.r_[q, q, q], distance=int(0.55 * NB / guess), prominence=0.25 * np.std(q))
pk = pk[(pk >= NB) & (pk < 2 * NB)] - NB
T = []
for p in pk:
    near = [b for b in range(p - 4, p + 5) if idx[b % NB] >= 0]
    if near:
        b = max(near, key=lambda b: env[b % NB])
        T.append(cnt[idx[b % NB]])
T = np.array(T)
tu = ((T[:, 0] - cx) * np.cos(th) + (T[:, 1] - cy) * np.sin(th)) / (d1 / 2)
tw = (-(T[:, 0] - cx) * np.sin(th) + (T[:, 1] - cy) * np.cos(th)) / (d2 / 2)
tphi = np.degrees(np.arctan2(tw, tu))            # 0 and 180 are the two ends of the short axis
dist = np.minimum(np.abs(tphi), 180 - np.abs(tphi))
use = dist < limit
side = (np.abs(tphi) > 90).astype(float)[use]
Q = T[use]
pitch_px = np.pi * (d1 + d2) / 2 / guess
print(f'{path.split("/")[-1]}: outline {d1:.0f} x {d2:.0f} px, tips found {len(T)}, on the two long sides within {limit:.0f} deg: {int((side == 0).sum())} and {int((side == 1).sum())}; a step is about {pitch_px:.0f} px')
# affine start: unit circle -> hull ellipse
A0 = np.array([[d1 / 2 * np.cos(th), -d2 / 2 * np.sin(th), cx], [d1 / 2 * np.sin(th), d2 / 2 * np.cos(th), cy], [0, 0, 1]])
def project(p, psi, sd):
    H = np.array([[p[0], p[1], p[2]], [p[3], p[4], p[5]], [p[6], p[7], 1.0]])
    P = np.stack([np.cos(psi), np.sin(psi), np.ones_like(psi)])
    r = H @ P
    return np.stack([r[0] / r[2] + sd * p[8], r[1] / r[2] + sd * p[9]], 1)
def angles(p, Q, sd):
    H = np.array([[p[0], p[1], p[2]], [p[3], p[4], p[5]], [p[6], p[7], 1.0]])
    X = np.linalg.inv(H) @ np.stack([Q[:, 0] - sd * p[8], Q[:, 1] - sd * p[9], np.ones(len(Q))])
    return np.arctan2(X[1] / X[2], X[0] / X[2])
rows = []
for N in range(n_min, n_max + 1):
    best = None
    for j in range(6):
        ph = 2 * np.pi / N * j / 6
        R = np.array([[np.cos(ph), -np.sin(ph), 0], [np.sin(ph), np.cos(ph), 0], [0, 0, 1]])
        H0 = A0 @ R
        p = np.r_[H0[0], H0[1], H0[2, :2], 0, 0]
        for it in range(12):
            k = np.round(angles(p, Q, side) * N / (2 * np.pi))
            psi = 2 * np.pi * k / N
            f = lambda p: (project(p, psi, side) - Q).ravel()
            sol = least_squares(f, p, loss='soft_l1', f_scale=0.15 * pitch_px, x_scale='jac')
            if np.allclose(sol.x, p, rtol=1e-9, atol=1e-9):
                break
            p = sol.x
        r = np.hypot(*(project(p, psi, side) - Q).T)
        inl = r < 0.3 * pitch_px
        rms = np.sqrt(np.mean(r[inl] ** 2))
        cost = np.sqrt(np.mean(np.minimum(r, 0.5 * pitch_px) ** 2))
        if best is None or cost < best[0]:
            best = (cost, rms, int(inl.sum()), p.copy(), k.copy())
    cost, rms, ninl, p, k = best
    ka, kb = np.sort(k[side == 0]) % N, np.sort(k[side == 1]) % N
    rows.append((N, cost, rms, ninl, np.hypot(p[8], p[9]), p, k))
rows.sort(key=lambda r: r[1])
print('  count  misfit px (all tips, capped at half a step)  misfit px (tips within 0.3 step)  tips within  face shift px')
for N, cost, rms, ninl, dsh, p, k in rows[:6]:
    print(f'  {N:5d}  {cost:8.2f}  {rms:8.2f}  {ninl:3d} of {len(Q)}  {dsh:6.1f}')
print(f'  best {rows[0][0]}; next {rows[1][0]} is {rows[1][1] / rows[0][1]:.2f} times its misfit, third {rows[2][0]} is {rows[2][1] / rows[0][1]:.2f} times')
if mark:
    N, cost, rms, ninl, dsh, p, k = rows[0]
    out = img.copy()
    allpsi = 2 * np.pi * np.arange(N) / N
    for sd, col in ((0.0, (255, 0, 0)), (1.0, (0, 160, 0))):
        pts = project(p, allpsi, np.full(N, sd))
        for x, y in pts:
            cv2.circle(out, (int(round(x)), int(round(y))), 5, col, 1)
    for x, y in Q:
        cv2.circle(out, (int(x), int(y)), 2, (0, 0, 255), -1)
    cv2.imwrite(mark, out)
