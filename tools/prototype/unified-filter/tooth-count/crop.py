# Scratch: crop and enlarge a region of a picture for a closer look.
#   python3 -I crop.py <image> <out.png> x0 y0 x1 y1 [scale]
import sys
from PIL import Image
src, out, x0, y0, x1, y1 = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7])
scale = float(sys.argv[7]) if len(sys.argv) > 7 else 3
im = Image.open(src).convert('RGB')
print('size', im.size)
c = im.crop((x0, y0, x1, y1))
c = c.resize((int(c.width * scale), int(c.height * scale)), Image.LANCZOS)
c.save(out)
print('saved', out, c.size)
