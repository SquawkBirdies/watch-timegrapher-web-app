# Scratch: a copy of a float WAV recording with white noise added, to make its faint sounds fainter.
#   python3 -I addnoise.py <in.wav> <out.wav> <noise rms as a multiple of the recording's own quietest-tenth rms> [seed]
# The recording is read and written sample for sample (32-bit float, any chunks kept as they are); only the
# data chunk's samples change. The level is set against the recording's own quiet: the rms of the quietest
# tenth of its 10 ms frames.
import struct, sys
import numpy as np
src, dst, mult = sys.argv[1], sys.argv[2], float(sys.argv[3])
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
raw = open(src, 'rb').read()
assert raw[:4] == b'RIFF' and raw[8:12] == b'WAVE'
pos = 12
fmt = None
while pos < len(raw):
    cid, size = raw[pos:pos + 4], struct.unpack('<I', raw[pos + 4:pos + 8])[0]
    if cid == b'fmt ':
        fmt = struct.unpack('<HHIIHH', raw[pos + 8:pos + 24])
    if cid == b'data':
        break
    pos += 8 + size + (size & 1)
assert fmt and fmt[0] == 3 and fmt[5] == 32, 'expects 32-bit float'
x = np.frombuffer(raw, dtype='<f4', count=size // 4, offset=pos + 8).astype(np.float64)
ch, rate = fmt[1], fmt[2]
mono = x[::ch]
frame = int(0.010 * rate)
n = len(mono) // frame
e = np.sqrt(np.mean(mono[:n * frame].reshape(n, frame) ** 2, axis=1))
quiet = float(np.sqrt(np.mean(np.sort(e)[:max(1, n // 10)] ** 2)))
rng = np.random.default_rng(seed)
y = (x + rng.normal(0.0, mult * quiet, size=x.shape)).astype('<f4')
open(dst, 'wb').write(raw[:pos + 8] + y.tobytes() + raw[pos + 8 + size:])
print(f'{src.split("/")[-1]}: {len(mono) / rate:.1f} s at {rate} Hz, {ch} channel(s); its quietest tenth has rms {quiet:.3g}; noise added at {mult} times that, rms {mult * quiet:.3g}; whole recording rms {np.sqrt(np.mean(mono ** 2)):.3g}')
