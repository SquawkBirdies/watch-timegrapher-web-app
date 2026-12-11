"""Shared parts of the tooth counters: finding a wheel in a picture and reading round it.

A wheel photographed at a tilt is an ellipse in the picture. Everything here works in the
wheel's own plane: a point is placed by its angle round the wheel and by its distance from the
centre as a share of the outline's, so that the teeth stay evenly spaced however the wheel leans.
"""
from dataclasses import dataclass

import cv2
import numpy as np

# How many steps a turn is cut into when a rim is read. A wheel of 140 teeth still has 29 steps
# a tooth at this setting.
STEPS = 4096

# A rhythm that falls under this share of its usual strength has faded out at that place.
FADE = 0.15

# The local rate of a rhythm is averaged over this many teeth.
RATE_OVER = 4


@dataclass
class Ellipse:
    """An ellipse in the picture: the outline of a wheel seen at a tilt."""

    cx: float
    cy: float
    a: float      # half-axis along `turned`
    b: float      # half-axis across it
    turned: float  # direction of the `a` axis, radians from +x towards +y (down the picture)

    @property
    def long(self):
        """The longer half-axis, which is the wheel's true radius in the picture."""
        return max(self.a, self.b)

    @property
    def squash(self):
        """Short axis over long axis: 1 for a wheel seen flat."""
        return min(self.a, self.b) / max(self.a, self.b)

    def points(self, share, angles):
        """Picture coordinates at `share` of the ellipse's size, at angles in the wheel's plane."""
        x, y = share * self.a * np.cos(angles), share * self.b * np.sin(angles)
        c, s = np.cos(self.turned), np.sin(self.turned)
        return self.cx + x * c - y * s, self.cy + x * s + y * c

    def plane(self, pts):
        """Each point's distance from the centre, as a share of the ellipse's, and its angle."""
        dx, dy = pts[:, 0] - self.cx, pts[:, 1] - self.cy
        c, s = np.cos(self.turned), np.sin(self.turned)
        u, w = (dx * c + dy * s) / self.a, (-dx * s + dy * c) / self.b
        return np.hypot(u, w), np.mod(np.arctan2(w, u), 2 * np.pi)


@dataclass
class Rhythm:
    """What `winding` found in one reading round a wheel."""

    turns: float     # turns of the rhythm's phase once round the wheel: the count, when whole
    strongest: int   # the strongest single rhythm in the range asked for
    share: float     # that rhythm's share of the range's power
    weakest: float   # the rhythm's weakest point, as a share of its usual strength
    slowest: float   # least local rate, in teeth a turn
    fastest: float   # greatest local rate
    slip: float      # how far one slipped tooth would move the local rate
    inside: bool     # whether the count lies in the range asked for
    phase: np.ndarray  # the phase at every step and back at the start, unwrapped
    strength: np.ndarray  # the rhythm's strength at every step

    @property
    def count(self):
        return int(round(self.turns))

    @property
    def no_slip(self):
        """Whether the rhythm kept its rate all the way round. Where the phase slips a tooth,
        gaining or losing one, the local rate moves by `slip`; a rate that stays within half of
        that from the count shows no such place."""
        return self.inside and max(self.count - self.slowest, self.fastest - self.count) < 0.5 * self.slip

    @property
    def no_fade(self):
        """Whether the rhythm kept some strength all the way round."""
        return self.weakest > FADE

    def crests(self):
        """The steps at which the rhythm peaks: one a tooth, or one a gap if the gaps are bright."""
        whole = np.floor(self.phase / (2 * np.pi))
        return np.nonzero(whole[1:] != whole[:-1])[0]


def read_box(path, box, scale, interpolation=cv2.INTER_CUBIC):
    """The part of a picture inside box = (x0, y0, x1, y1), enlarged `scale` times."""
    picture = cv2.imread(path)
    if picture is None:
        raise SystemExit(f'cannot read {path}')
    x0, y0, x1, y1 = box
    return cv2.resize(picture[y0:y1, x0:x1], None, fx=scale, fy=scale, interpolation=interpolation)


def hue_sat_val(picture):
    hsv = cv2.cvtColor(picture, cv2.COLOR_BGR2HSV).astype(np.float32)
    return hsv[..., 0], hsv[..., 1], hsv[..., 2]


def grey(picture):
    return cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY).astype(np.float32)


def wheel_mask(picture, ground, value, saturation):
    """Where the wheel is, by brightness (value) and colourfulness (saturation), both 0 to 255.

    On a dark ground the wheel is what is both brighter than `value` and more colourful than
    `saturation`. On a pale ground it is whatever is darker than `value` or more colourful than
    `saturation`, and specks are opened away.
    """
    _, sat, val = hue_sat_val(picture)
    if ground == 'pale':
        mask = ((val < value) | (sat > saturation)).astype(np.uint8)
        return cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    return ((val > value) & (sat > saturation)).astype(np.uint8)


def gold_mask(picture, saturation=45, value=80):
    """Brass and gilt parts: yellow to orange, colourful and not dark."""
    hue, sat, val = hue_sat_val(picture)
    return ((hue > 8) & (hue < 40) & (sat > saturation) & (val > value)).astype(np.uint8)


def largest_blob(mask):
    """The largest connected part of a mask, with its label picture's statistics left behind."""
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    if count < 2:
        raise SystemExit('nothing in the box passes the brightness and colour limits')
    return (labels == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8)


def outer_outline(blob):
    """The blob's outer outline as points in order round it."""
    outlines, _ = cv2.findContours(blob, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    return max(outlines, key=cv2.contourArea)[:, 0, :].astype(np.float64)


def outline_ellipse(outline):
    """The ellipse through an outline's convex hull, so that the gaps between teeth do not pull
    it inwards."""
    (cx, cy), (d1, d2), turned = cv2.fitEllipse(cv2.convexHull(outline.astype(np.float32)))
    return Ellipse(cx, cy, d1 / 2, d2 / 2, np.deg2rad(turned))


def reach(outline, ellipse, steps=STEPS):
    """How far out the outline reaches at each of `steps` angles round the wheel."""
    rho, phi = ellipse.plane(outline)
    bins = (phi / (2 * np.pi) * steps).astype(int) % steps
    furthest = np.full(steps, np.nan)
    np.fmax.at(furthest, bins, rho)
    known = ~np.isnan(furthest)
    return np.interp(np.arange(steps), np.nonzero(known)[0], furthest[known], period=steps)


def ring(grey_picture, ellipse, share, steps=STEPS):
    """The brightness on the ring at `share` of the ellipse, read evenly in the wheel's plane."""
    angles = np.linspace(0, 2 * np.pi, steps, endpoint=False)
    x, y = ellipse.points(share, angles)
    return cv2.remap(grey_picture, x.astype(np.float32).reshape(1, -1), y.astype(np.float32).reshape(1, -1), cv2.INTER_LINEAR)[0]


def winding(signal, least, most, band=(0.65, 1.45)):
    """Count the turns that a rhythm's phase makes once round a wheel.

    The signal is one reading round the wheel. It is filtered to a band about its strongest
    rhythm between `least` and `most` teeth, and the phase of what is left is followed once
    round. A count of peaks takes a tooth's shine for a second tooth, and the place of a
    spectrum's peak is not a whole number when the spacing varies round the picture. The turns
    of the phase are whole whatever the spacing does. They are wrong where the phase slips a
    tooth, which the local rate shows (`Rhythm.no_slip`), and a slip is likely wherever the
    rhythm fades out (`Rhythm.no_fade`).
    """
    steps = len(signal)
    spectrum = np.fft.fft(signal - signal.mean())
    power = np.abs(spectrum[:steps // 2]) ** 2
    strongest = least + int(np.argmax(power[least:most + 1]))
    low, high = int(np.floor(band[0] * strongest)), int(np.ceil(band[1] * strongest))
    # Keeping the band's positive frequencies only gives a signal whose angle is the phase.
    kept = np.zeros_like(spectrum)
    kept[low:high + 1] = spectrum[low:high + 1]
    wave = np.fft.ifft(kept)
    phase = np.unwrap(np.angle(np.r_[wave, wave[0]]))
    strength = np.abs(wave)
    if not np.median(strength) > 0:
        # Nothing to follow: a ring that misses the wheel, or a flat part of the picture.
        return Rhythm(0.0, strongest, 0.0, 0.0, 0.0, 0.0, 0.0, False, phase, strength)
    rate = np.diff(phase) * steps / (2 * np.pi)
    half = max(1, round(0.5 * RATE_OVER * steps / strongest))
    rate = np.convolve(np.r_[rate[-half:], rate, rate[:half]], np.ones(2 * half + 1) / (2 * half + 1), 'valid')
    turns = (phase[-1] - phase[0]) / (2 * np.pi)
    return Rhythm(
        turns=turns,
        strongest=strongest,
        share=power[strongest] / power[least:most + 1].sum(),
        weakest=strength.min() / np.median(strength),
        slowest=rate.min(),
        fastest=rate.max(),
        slip=steps / (2 * half + 1),
        inside=least <= round(turns) <= most,
        phase=phase,
        strength=strength,
    )


def save_quarters(path, picture, overlap=40):
    """Save a marked picture whole and in four overlapping quarters, which are easier to check
    by eye than the whole."""
    cv2.imwrite(path, picture)
    high, wide = picture.shape[:2]
    stem = path[:-4] if path.lower().endswith('.png') else path
    quarters = {
        'tl': (0, 0, wide // 2 + overlap, high // 2 + overlap),
        'tr': (wide // 2 - overlap, 0, wide, high // 2 + overlap),
        'bl': (0, high // 2 - overlap, wide // 2 + overlap, high),
        'br': (wide // 2 - overlap, high // 2 - overlap, wide, high),
    }
    for name, (x0, y0, x1, y1) in quarters.items():
        cv2.imwrite(f'{stem}-{name}.png', picture[y0:y1, x0:x1])


def tally(counts):
    """How often each count came up, most often first."""
    values, times = np.unique(counts, return_counts=True)
    order = np.argsort(-times)
    return ', '.join(f'{int(values[i])} ({int(times[i])})' for i in order) if len(counts) else 'none'
