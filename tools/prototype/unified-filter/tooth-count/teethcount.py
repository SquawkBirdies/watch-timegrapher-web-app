# Scratch: count the teeth of a wheel in a picture.
#   python3 -I teethcount.py gold <image> x0 y0 x1 y1 <out prefix>      a gold wheel: fit an ellipse to its outline, unroll its rim
#   python3 -I teethcount.py ring <image> cx cy r0 r1 <out prefix> [kmin kmax]   any toothed ring about a given centre: search centre and tilt nearby
import sys
import numpy as np
import cv2

def profile(feature, cx, cy, r, aspect=1.0, theta=0.0, n=4096):
    """The feature along an ellipse of mean radius r about (cx, cy), n angles."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    x = r * np.cos(a)
    y = r * aspect * np.sin(a)
    ct, st = np.cos(theta), np.sin(theta)
    px = (cx + x * ct - y * st).astype(np.float32)
    py = (cy + x * st + y * ct).astype(np.float32)
    return cv2.remap(feature, px.reshape(1, -1), py.reshape(1, -1), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)[0]

def spectrum(p, kmin, kmax):
    q = p - np.convolve(np.r_[p, p, p], np.ones(257) / 257, 'same')[len(p):2 * len(p)]   # take out slow shading
    f = np.abs(np.fft.rfft(q)) ** 2
    ks = np.arange(kmin, kmax + 1)
    return ks, f[kmin:kmax + 1], f[2:400].sum()

def peaks(p):
    """Count the bumps of a profile by its crossings of its own running mean."""
    s = np.convolve(np.r_[p, p, p], np.ones(9) / 9, 'same')[len(p):2 * len(p)]
    m = np.convolve(np.r_[s, s, s], np.ones(513) / 513, 'same')[len(s):2 * len(s)]
    up = np.sum((s[:-1] < m[:-1]) & (s[1:] >= m[1:])) + int(s[-1] < m[-1] and s[0] >= m[0])
    return int(up)

mode, path = sys.argv[1], sys.argv[2]
img = cv2.imread(path)
gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)

if mode == 'gold':
    x0, y0, x1, y1 = map(int, sys.argv[3:7]); out = sys.argv[7]
    h, s, v = [hsv[..., i].astype(np.float32) for i in range(3)]
    mask = ((h > 8) & (h < 40) & (s > 50) & (v > 90)).astype(np.uint8)
    roi = np.zeros_like(mask); roi[y0:y1, x0:x1] = mask[y0:y1, x0:x1]
    roi = cv2.morphologyEx(roi, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(roi)
    big = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
    comp = (lab == big).astype(np.uint8)
    cnts, _ = cv2.findContours(comp, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cnt = max(cnts, key=cv2.contourArea)
    hull = cv2.convexHull(cnt)
    (cx, cy), (d1, d2), ang = cv2.fitEllipse(hull)
    print(f'gold wheel: area {stats[big, cv2.CC_STAT_AREA]} px; outline ellipse centre ({cx:.1f}, {cy:.1f}), axes {d1:.1f} x {d2:.1f} px, angle {ang:.1f} deg, aspect {min(d1, d2) / max(d1, d2):.3f}')
    feat = comp.astype(np.float32)
    # fitEllipse: d1 along angle ang, d2 across it
    theta = np.deg2rad(ang)
    best = []
    for frac in np.arange(0.90, 1.001, 0.01):
        r = 0.5 * d1 * frac
        p = profile(feat, cx, cy, r, aspect=d2 / d1, theta=theta)
        ks, f, tot = spectrum(p, 20, 200)
        k = ks[np.argmax(f)]
        order = np.argsort(f)[::-1]
        best.append((frac, k, f.max() / tot, ks[order[1]], f[order[1]] / tot, peaks(p), p.mean()))
    for b in best:
        print(f'  ring at {b[0]:.2f} of the outline: strongest count {b[1]} ({b[2]:.2f} of the power), next {b[3]} ({b[4]:.2f}); bumps counted {b[5]}; gold share {b[6]:.2f}')
    # unrolled rim for a look
    rows = []
    for frac in np.arange(0.86, 1.03, 0.004):
        rows.append(profile(gray, cx, cy, 0.5 * d1 * frac, aspect=d2 / d1, theta=theta, n=4096))
    un = np.array(rows)[::-1]
    un = cv2.resize(un, (4096, un.shape[0] * 6), interpolation=cv2.INTER_CUBIC)
    for i, part in enumerate(np.array_split(un, 4, axis=1)):
        cv2.imwrite(f'{out}-unrolled{i}.png', np.clip(part, 0, 255).astype(np.uint8))
    print('unrolled rim saved in 4 parts')
else:
    cx0, cy0, r0, r1 = map(float, sys.argv[3:7]); out = sys.argv[7]
    kmin = int(sys.argv[8]) if len(sys.argv) > 8 else 6
    kmax = int(sys.argv[9]) if len(sys.argv) > 9 else 40
    feat = cv2.GaussianBlur(gray, (0, 0), 0.8)
    results = []
    for dx in np.arange(-6, 6.1, 1.5):
        for dy in np.arange(-6, 6.1, 1.5):
            for aspect in (1.0, 0.95, 0.9, 0.85):
                for theta in ((0.0,) if aspect == 1.0 else np.deg2rad(np.arange(0, 180, 30))):
                    tot_k = {}
                    for r in np.linspace(r0, r1, 5):
                        p = profile(feat, cx0 + dx, cy0 + dy, r, aspect, theta, n=2048)
                        ks, f, tot = spectrum(p, kmin, kmax)
                        for k, v in zip(ks, f / tot):
                            tot_k[k] = tot_k.get(k, 0) + v / 5
                    k = max(tot_k, key=tot_k.get)
                    results.append((tot_k[k], k, dx, dy, aspect, theta, tot_k))
    results.sort(key=lambda t: -t[0])
    print(f'ring about ({cx0}, {cy0}), radius {r0} to {r1}: best fits')
    for sc, k, dx, dy, aspect, theta, tot_k in results[:8]:
        second = sorted(tot_k.items(), key=lambda kv: -kv[1])[1]
        print(f'  count {k} with {sc:.2f} of the power (next: {second[0]} with {second[1]:.2f}); centre moved ({dx:+.1f}, {dy:+.1f}), aspect {aspect}, turned {np.rad2deg(theta):.0f} deg')
    votes = {}
    for sc, k, *_ in results[:60]:
        votes[k] = votes.get(k, 0) + 1
    print('  counts among the 60 best fits:', dict(sorted(votes.items(), key=lambda kv: -kv[1])))
    sc, k, dx, dy, aspect, theta, _ = results[0]
    rows = [profile(gray, cx0 + dx, cy0 + dy, r, aspect, theta, n=1440) for r in np.linspace(r0 * 0.6, r1 * 1.25, 60)]
    un = np.array(rows)[::-1]
    un = cv2.resize(un, (1440, 360), interpolation=cv2.INTER_CUBIC)
    cv2.imwrite(f'{out}-unrolled.png', np.clip(un, 0, 255).astype(np.uint8))
    print('unrolled ring saved')
