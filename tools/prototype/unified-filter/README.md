# Unified escapement filter: scratch prototypes

Scratch scripts from a study begun on 8 December 2026. They are not part of the app, nothing in
`js/` or `tests/` uses them, and they change nothing the app shows. The study is written up in a
separate Claude Doc kept by the owner, "Unified Escapement Kalman Filter: Investigation".

The question was Lawrence's: could one Kalman filter with a fuller state replace the app's three
estimators, which are the beat tracker, the amplitude filter and the unfiltered beat error? The
scripts run the app's real-time pipeline unchanged, log what it timed and read, and try other
estimators on those logs, so that only the estimator differs from what the screen shows today.

Where it stands: there is one state model for each escapement. The Swiss lever's has had two
rounds and the co-axial's one, all on a computer. Two later looks are here as well: where the
noise in a co-axial's beat error comes from, and whether a longer memory for a faint unlock's
place would steady it. Nothing here has been built into the app. The owner decided on 8 December
2026 not to build the lever's fast beat error, since a steady reading matters more to him than a
quick one, and the longer memory was tested and is not proposed.

## How these files are kept

- As they ran, apart from their header comments. This is scratch code: long lines, few types and
  no tests. `npm run typecheck` covers `js/` and `npm test` covers `tests/`, so neither sees this
  folder.
- Claude wrote them (Claude Fable 5.2), in a chat with the owner.
- They ran against the pipeline at commit 9b066a0 on `main`. A later pipeline may log other
  fields, and these scripts are not kept up with it.
- No data is kept here, neither logs nor results. Part of the study used recordings that are not
  in `tests/fixtures/` and are not published, noisy copies made from them, and pictures of a
  watch's wheels that belong to the site they came from. Every script takes its files as
  arguments.

## Running them

From the repository's root, with Node 22 or later and nothing to install. Write the logs
somewhere outside the repository.

```
P=tools/prototype/unified-filter
mkdir -p /tmp/ukf

# 1. The app's pipeline over a simulated watch or a recording, logged. The fifth argument is the
#    app's sudden-change rule: 0 feeds the prototypes, 1 is what the screen shows today.
node $P/run.mjs . /tmp/ukf/lever-be-step.s1.f0.json lever-be-step 1 0
node $P/run.mjs . /tmp/ukf/lever-be-step.s1.f1.json lever-be-step 1 1
node $P/run.mjs . /tmp/ukf/omega.s1.f0.json omega 1 0     # tests/fixtures/omega-3861-safari.wav
node $P/run.mjs . /tmp/ukf/mine.s1.f0.json file 1 0 mine.wav coaxial 36   # any recording

# 2. The Swiss lever's filter, scored against the truth of every simulated run in a folder.
node $P/round2.mjs /tmp/ukf

# 3. The co-axial: the six sounds block by block, then the filter and its score.
node $P/sounds6.mjs . tests/fixtures/omega-3861-safari.wav /tmp/ukf/omega.s1.f0.json \
  /tmp/ukf/s6.json 36 21600
node $P/coax2.mjs . /tmp/ukf/omega.s1.f0.json tests/fixtures/omega-3861-safari.wav /tmp/ukf/c2.json
node $P/coax2score.mjs /tmp/ukf/c2.json /tmp/ukf/omega.s1.f0.json
```

Logs are named `<scenario>.s<seed>.f<0 or 1>.json`, and `evaluate.mjs`, `compile.mjs` and
`round2.mjs` find them by that name. The scenarios are listed at the top of `run.mjs`: simulated
levers and co-axials that are steady, change their beat error or their amplitude, are heard
faintly or scatter their beats; the tests' irregular watches; the two published Safari captures;
and four co-axials of eight minutes for the longer memory. On a two-core computer a simulated run
of 150 s took 42 s, the 60 s capture 27 s, and a five-minute recording about five minutes.

## What is here

The runner:

| File | What it does |
| --- | --- |
| `run.mjs` | Runs the app's real-time pipeline over a simulated watch or a recording and logs every beat's timestamp, every reading of the sounds with its block shifts, the beat tracker's state once a second, and the truth where there is one |

First round, one filter for both escapements:

| File | What it does |
| --- | --- |
| `joint.mjs` | The joint filter. Its state is the mean time from unlock to lock, the beat error as a share of it, and how much further apart the timed sounds are than the unlocks |
| `evaluate.mjs`, `compile.mjs` | Today's screen against the joint filter on one run, and on every run in a folder |
| `budget.mjs` | What each measurement delivers, from steady runs |
| `look.mjs`, `debug.mjs`, `restarts.mjs` | What a log holds, the filter second by second, and how often it starts again |

Second round, the Swiss lever:

| File | What it does |
| --- | --- |
| `lever2.mjs` | The lever's beat error from the gap between timed beats. Its state is the gap's level and one offset for each tooth of the escape wheel; the newest reading of the sounds gives the offset to the unlocks. Its settings are in `R2`, with the rules for when the value may be shown |
| `round2.mjs` | Its scores on simulated watches, where the truth is known |
| `real2.mjs` | The same on a recording: steadiness, and known changes added to the beats' own times |
| `gaps.mjs`, `teeth.mjs`, `teeth2.mjs` | The gap between timed beats over a long recording, folded on the escape wheel's turn, and what is left once the wheel's pattern is taken out |

First round, the co-axial:

| File | What it does |
| --- | --- |
| `omega.mjs` | What a recording of a co-axial says about the model, from a log |
| `sounds6.mjs`, `coax1.mjs` | Where the unlock, the impulse and the lock of both beats lie, in blocks of 10, 5, 2 and 1 s, with the app's own averaging and matching; then their scatter and how well the beat keeps its shape |
| `coax2.mjs`, `coax2score.mjs` | The co-axial's filter (class `Joint`, settings in `C2`) and its scores. Its state is the mean time from unlock to lock, the gap between the unlocks, and the slope of the timestamps' gap on the first |
| `dumpsim.mjs` | Saves a simulated co-axial's audio for `sounds6.mjs` |
| `coaxwave.mjs`, `trainwaves.mjs`, `trainblocks.mjs` | Steady waves in the gap and in the block-by-block quantities, at any period and at the periods of the going train's wheels |

The beat error's noise, and a longer memory for a faint unlock:

| File | What it does |
| --- | --- |
| `offsetlook.mjs` | From a log: how far the app's own beat error moves over a recording, and which of its parts moves |
| `whichmoves.mjs` | From an output of `sounds6.mjs`: each sound placed in 10 s blocks that share no beats, by the app's start and by the matched filter |
| `shapes.mjs`, `shapeplot.py`, `noiselevels.mjs` | The averaged unlock of each beat over stretches that share no beats: its place taken 10% to 90% of the way up its rising edge, band by band, drawn, and how far it stands over the quiet stretch |
| `addnoise.py` | A copy of a recording with white noise added, to make its unlock fainter |
| `noisepairs.mjs`, `standin.mjs` | From outputs of `sounds6.mjs` for a clean recording and its noisy copies: what the noise does to each gap of a block, and whether the loud sounds can carry the beat error between readings of the unlock |
| `noisyapp.mjs` | The app's own screen on a noisy copy against its screen on the clean recording at the same second, from two logs |
| `longmem.mjs` | The longer memory, looking only backwards: the unlocks' starts taken in an average of the last minutes with every 10 s block lined up, and each block's shift against it |
| `longscore.mjs`, `longsim.mjs` | Its scores beside the app's own screen: against the clean recording's screen, and against the truth of a simulated co-axial |

`noisepairs.mjs` and `standin.mjs` stop with an error when the whole of a recording could not be
read by `sounds6.mjs`, which happens when its unlock is too faint. To try the longer memory on a
simulated watch:

```
node $P/run.mjs . /tmp/ukf/coax-long-steady.s1.f0.json coax-long-steady 1 0
node $P/longmem.mjs . sim /tmp/ukf/coax-long-steady.s1.f0.json /tmp/ukf/long.json 180
node $P/longsim.mjs /tmp/ukf/coax-long-steady.s1.f0.json /tmp/ukf/long.json
```

Other:

| File | What it does |
| --- | --- |
| `wavinfo.py` | Prints a WAV file's chunks and format from its headers, to check that a recording holds nothing but the audio |
| `tooth-count/` | Counts a wheel's teeth in a picture, to work out the periods of a going train. Python 3 with NumPy, SciPy, OpenCV and Pillow |

`addnoise.py` needs NumPy and `shapeplot.py` NumPy and Matplotlib.

In `tooth-count/`, `crop.py` and `unroll.py` enlarge a region and unroll a rim for a look;
`teethcount.py` and `rimcount.py` count a wheel seen nearly face-on; `arcfit.py`, `arcfit2.py`
and `arcfit3.py` count from a clear arc of a partly hidden wheel; `outline.py`, `sidepitch.py`
and `wheelfit.py` try a tilted wheel against a plain background. A wheel seen nearly face-on and
clear of its neighbours was counted all round. Tilted and half-hidden wheels were not counted
firmly, and `wheelfit.py` could not tell 78 teeth from 80 on a wheel known to have 78.
