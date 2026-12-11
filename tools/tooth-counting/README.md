# Tooth counting

Scripts that count a wheel's teeth or a pinion's leaves in a photograph, written to work out the
periods of a watch's going train, whose waves show in the gap between timed beats. They were
used on 10 December 2026 to settle the train of the Omega 3861 for the unified-filter study,
whose write-up is a separate Claude Doc kept by the owner. They are not part of the app, and
nothing in `js/` or `tests/` uses them.

They replace the ten scratch scripts that were in `tools/prototype/unified-filter/tooth-count/`
and the further ones that stayed in the study's workspace. What was dropped, and why, is at the
end.

## Running them

Python 3 with NumPy, SciPy and OpenCV (`opencv-python`); they were run with Python 3.13,
NumPy 2.5, SciPy 1.18 and OpenCV 5.0. Run them with `python3 -I` on pictures from anywhere
else, which keeps the current folder and the picture's folder off the import path. They find
`wheelpics.py` by their own folder. Every script prints its options with `--help`.

No pictures are kept here. Those the study used belong to a watch repairer's blog and to Omega.
Every script takes its picture as an argument, and boxes, centres and radii are in the picture's
own pixels: `ruled.py` makes an enlarged, ruled copy to read them from.

```
python3 tools/tooth-counting/selfcheck.py                  # about 10 s
python3 tools/tooth-counting/draw_wheel.py /tmp/w75.png --teeth 75 --squash 0.66 --turned 20
python3 -I tools/tooth-counting/count_rim.py /tmp/w75.png 0 0 198 198 --mark /tmp/w75-marked.png
python3 -I tools/tooth-counting/ruled.py box photo.jpg /tmp/ruled.png 0 0 400 300
python3 -I tools/tooth-counting/count_rim.py photo.jpg X0 Y0 X1 Y1 --ground pale
python3 -I tools/tooth-counting/count_ring.py photo.jpg CX CY R0 R1 --teeth 8 20 --read steel
```

## The scripts

| File | What it does |
| --- | --- |
| `count_rim.py` | Counts a wheel whose whole outline is clear, flat or tilted, on a dark or pale ground, by the turns of its tooth rhythm. The one to use first. `--mark` puts a dot on every tooth for checking by eye |
| `count_outline.py` | Counts a large, sharp wheel by walking its outline tip by tip. `--check` repeats it at other settings and lists the distance from each tip to the next |
| `count_ring.py` | Counts on rings about a given centre: a pinion seen end-on, or a small wheel among others. `--search` tries centres and tilts when the centre is not known |
| `arc_spacing.py` | Estimates a partly hidden wheel's count from the spacing of its tips on clear arcs |
| `hub_notches.py` | Reads the notches round a wheel's hub seen from above, which are the ends of its pinion's spaces |
| `pinion_width.py` | Measures a pinion's width against its wheel's diameter, for a loose wheel seen nearly edge-on |
| `tip_circle.py` | Finds the centre and diameter of a steel pinion seen end-on, for `count_ring.py` |
| `part_size.py` | The longest distance across a gilt or steel part: a tilted wheel's true diameter |
| `ruled.py` | An enlarged, ruled copy of part of a picture, or of a strip straightened along an arbor |
| `draw_wheel.py` | Draws a wheel with a known number of teeth |
| `selfcheck.py` | Runs the counters on drawn wheels and checks that they give the counts drawn |
| `wheelpics.py` | The shared parts: finding a wheel's ellipse, reading round it, and the winding count |

## How a count is read

`count_rim.py` and `count_ring.py` read something evenly round the wheel, in its own plane: how
far out the outline reaches, or the brightness on a ring just inside the tips. The reading is
filtered to a band about its strongest tooth rhythm, and the phase of what is left is followed
once round. The number of whole turns the phase makes is the count. Counting peaks takes a
tooth's shine for a second tooth, and the place of a peak in a spectrum is not a whole number
when the spacing varies round a tilted wheel: on the 86-tooth barrel it read 93 or 79. The turns
of the phase stay whole whatever the spacing does.

They are wrong where the phase slips a tooth. A slip shows in the rhythm's local rate, averaged
over four teeth: a tooth gained or lost there moves that average by a quarter of the count.
Readings whose rate strays from the count by half that anywhere are set aside. Those whose
rhythm also fades out anywhere, below 0.15 of its usual strength, are set aside in a second,
stricter tally, since a fade is where a slip can hide. One run of
`count_rim.py` makes seven readings, three from the outline at three brightness limits and four
from rings, and a count is the one the readings left in the strict tally agree on, when there
are at least two of them.

## How far they can be trusted

On drawn wheels (`selfcheck.py`) every counter gives the count drawn. Shrinking a drawn wheel of
80 teeth, `count_rim.py` still counts it with teeth 2.9 px apart. At 2.4 px two readings have no
slip and none passes the strict tally, and below that nothing does.

On photographs, `count_rim.py` with its default settings gave these readings on the wheels whose
counts the study settled. The third and centre wheels were first counted this way and then held
by the train's arithmetic. The others rest on other counts as well.

| Wheel | Count | Picture | Teeth apart | Readings with no slip and no fade-out |
| --- | --- | --- | --- | --- |
| Fourth | 60 | Omega's close-up, tilted | 6.4 px | 7 of 7, all 60 |
| Third | 75 | Omega's close-up, tilted | 5.5 px | 6 of 7, all 75 |
| Intermediate | 78 | Omega's close-up, tilted | 5.4 px | 3 of 7, all 78 |
| Centre | 80 | Omega's close-up, out of focus | 5.9 px | none |
| Barrel | 86 | Omega's close-up, thick drum | 10.0 px | none |
| Hour recorder | 72 | Omega's close-up, steel, tilted (`--saturation 0`) | 3.7 px | none |
| Centre | 80 | Omega's flat view | 2.9 px | 2 of 7, both 80 |
| Third | 75 | Omega's flat view | 2.5 px | 2 of 7, both 75 |
| Fourth | 60 | Omega's flat view | 2.8 px | none (the 4 with no slip are all 60) |
| Intermediate | 78 | Omega's flat view | 2.3 px | 4 of 7, all 78 |
| Barrel | 86 | Omega's flat view | 4.4 px | 1 of 7, 86 |
| Barrel | 86 | the repairer's, pale ground | 12.8 px | 5 of 7, all 86 |
| Hour recorder | 72 | the repairer's, pale ground | 7.8 px | 2 of 7, both 72 |
| Intermediate | 78 | the repairer's, pale ground | 18.2 px | 3 of 7, all 78 |

Over a wider run of the same 14 wheels, 462 readings at three brightness limits and eight rings
each, the strict tally kept 175 readings and all were right. The tally of readings with no
fade-out alone kept 180, of which 4 were one tooth out (74 three times on the flat view's third
wheel, 59 once on its fourth). The tally with no slip alone kept 237, all right, but in one
further run on the repairer's intermediate wheel it kept a reading of 79 that had faded out. So
the strict tally is the count, and the others are guides.

Limits:

- A count needs the rhythm all the way round. A blurred wheel, a thick drum in front of the teeth
  or teeth under about 2.5 px apart give no sound reading, and the script says so rather than
  give a count.
- Pinions are the weak point. About its own centre, `count_ring.py` read 12 on a co-axial pinion
  known to have 13 leaves, with no slip or fade-out flagged: its ground is pale on one side and
  gilt on the other, so the brightness between leaves changes sign on the way round. Reading how
  steel-grey the picture is (`--read steel`) gave 13. Its search read 9 on a third wheel's
  pinion that the train's arithmetic makes 10. A pinion count from it wants a check on a pinion
  of known count in the same picture, and still rests on arithmetic for the study's train.
- `count_outline.py` takes shine on small teeth for extra tips: on Omega's close-up it marked 75
  or 76 tips on the 60-tooth fourth wheel, and flagged the half steps. Use it on large,
  sharp wheels, and believe it only with no half or double step.
- `hub_notches.py`, `pinion_width.py` and `arc_spacing.py` are indirect and good to about one tooth
  or leaf at best. `arc_spacing.py` read 86.3 and 88.4 on the two clear sides of the 86-tooth
  barrel leaning at 0.934.
- A drawn wheel has no thickness and no shine. `selfcheck.py` shows that the counters count, not
  that a photograph cannot mislead them.

## A pinion's leaves from its width

`pinion_width.py` gives a pinion's width over its own wheel's diameter. A wheel's tip diameter is
its module times (teeth + 2.7) for the teeth used here, so the pinion's width can be put in
modules of the wheel it meshes with. Its leaves are that, less what its tips add. On the 3861's
co-axial pinion, 13 leaves driven by the 78-tooth intermediate wheel, the width came to 15.06 to
15.22 modules, so the tips add 2.15 for pinions of that form. The centre wheel's pinion, which
meshes with the 86-tooth barrel, came to 14.54 barrel modules once two pictures were joined to
scale it, so 12.4 leaves. It has 12. Loose parts in one picture differ in scale by up to about 9%,
so this is good to about one leaf.

## What was dropped

- Counting peaks round the rim (`rimcount.py`, and the bump count in `teethcount.py`): a shiny
  tooth gives two peaks. The winding count replaces it.
- The place of the strongest rhythm in a spectrum as the count: it is not a whole number when the
  spacing varies round a tilted wheel.
- Fitting each candidate count with the camera's perspective (`wheelfit.py`): it could not tell
  78 teeth from 80 on a wheel known to have 78.
- The tip spacing along a tilted wheel's long sides and the fits to partial arcs (`sidepitch.py`,
  `arcfit.py`, `arcfit2.py`, `arcfit3.py`): `arc_spacing.py` keeps the one that held up.
- An outline walk for bright wheels on a dark ground: it counted the two corners of each
  flat-topped tooth, 65 to 110 on wheels of 60 and 78. `count_outline.py` now flags half steps.
- Counting the dark lines along a pinion seen from the side: they are not a count. On a pinion
  of 12 leaves the 11 lines read 14 or 18.

Claude wrote these scripts (Claude Fable 5.2, and Claude Opus 5.5 for this folder's README), in a
chat with the owner.
