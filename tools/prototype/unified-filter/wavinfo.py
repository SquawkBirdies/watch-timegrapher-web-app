# Print the chunks and the format of WAV files given as arguments. Reads headers only.
import struct, sys
for path in sys.argv[1:]:
    with open(path, 'rb') as f:
        head = f.read(12)
        riff, size, wave = struct.unpack('<4sI4s', head)
        out = [f'{path.split("/")[-1]}: {riff!r} {wave!r} riff size {size}']
        fmt = None
        while True:
            h = f.read(8)
            if len(h) < 8:
                break
            cid, n = struct.unpack('<4sI', h)
            if cid == b'fmt ':
                body = f.read(n)
                tag, ch, rate, byterate, align, bits = struct.unpack('<HHIIHH', body[:16])
                fmt = (tag, ch, rate, bits, align)
                out.append(f'  fmt: tag {tag} channels {ch} rate {rate} bits {bits} align {align} ({n} bytes)')
            elif cid == b'data':
                secs = n / (fmt[2] * fmt[4]) if fmt else float('nan')
                out.append(f'  data: {n} bytes = {secs:.3f} s')
                f.seek(n + (n & 1), 1)
            else:
                out.append(f'  chunk {cid!r}: {n} bytes')
                f.seek(n + (n & 1), 1)
        print('\n'.join(out))
