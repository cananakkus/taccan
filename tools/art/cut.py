#!/usr/bin/env python3
# Cuts the 3x3 portrait sheets (made for Murmur with an image model, tools/art/prompts.md) into the
# card pictures in public/art. The sheet's background becomes exactly the card's colour, every
# portrait is trimmed, scaled to one height and stands on the bottom edge.
#   python3 tools/art/cut.py <orange.jpg> <blue.jpg> <pigeon.jpg> <cat.jpg>
import sys, os
import numpy as np
from PIL import Image
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'art')
COL = {'orange': (0xf9, 0x6b, 0x1b), 'blue': (0x26, 0x74, 0xe6), 'neutral': (0xd9, 0xc1, 0x91), 'cat': (0x1d, 0x16, 0x22)}
W, H = 300, 280
def cut(im, kind, name, size=(W, H)):
    a = np.asarray(im.convert('RGB')).astype(np.int32); h, w, _ = a.shape
    edge = np.concatenate([a[:6].reshape(-1, 3), a[:, :6].reshape(-1, 3), a[:, -6:].reshape(-1, 3)]); bg = np.median(edge, axis=0)
    d = np.abs(a - bg).sum(axis=2); far = d > 90
    rows, cols = np.where(far.sum(1) > 2)[0], np.where(far.sum(0) > 2)[0]
    t, b, l, r = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    k = np.clip(d / 60, 0, 1)[..., None]; k = np.where(d[..., None] < 30, 0, k)   # the flat background, exactly
    a = (np.array(COL[kind]) * (1 - k) + a * k).clip(0, 255).astype(np.uint8)
    alpha = np.where((k[..., 0] == 0), 0, 255).astype(np.uint8)   # and see-through, so no compression shows on it
    p = Image.fromarray(np.dstack([a, alpha])[t:b, l:r]); W, H = size
    s = min(W * 0.94 / p.width, H * 0.96 / p.height); p = p.resize((round(p.width * s), round(p.height * s)), Image.LANCZOS)
    c = Image.new('RGBA', (W, H), COL[kind] + (0,)); c.paste(p, ((W - p.width) // 2, H - p.height)); c.save(os.path.join(OUT, name + '.webp'), quality=84, method=6)
    print(name, bg, p.size, os.path.getsize(os.path.join(OUT, name + '.webp')))
def sheet(path, kind):
    im = Image.open(path); w, h = im.size
    a = np.asarray(im.convert('RGB')).astype(np.int32); bg = np.median(a[:6].reshape(-1, 3), axis=0); far = np.abs(a - bg).sum(axis=2) > 90
    # the gutters: the emptiest lines near each third
    def gut(sums, n): return [0] + [int(np.argmin(np.convolve(sums, np.ones(9), 'same')[x - n // 14:x + n // 14]) + x - n // 14) for x in (n // 3, 2 * n // 3)] + [n]
    ys = gut(far.sum(1), h)
    for i in range(3):
        xs = gut(far[ys[i]:ys[i + 1]].sum(0), w)
        for j in range(3): cut(im.crop((xs[j], ys[i], xs[j + 1], ys[i + 1])), kind, f'{kind}-{i * 3 + j}')
os.makedirs(OUT, exist_ok=True)
for path, kind in zip(sys.argv[1:4], ('orange', 'blue', 'neutral')):
    if path != '-': sheet(path, kind)
if len(sys.argv) > 4: cut(Image.open(sys.argv[4]), 'cat', 'cat', (640, 600))
