#!/usr/bin/env python3
# Cuts the 3x3 portrait sheets (made for Murmur with an image model, tools/art/prompts.md) into the
# pictures of the game: public/art/birds (large: the sides, the home page, the lobby) and
# public/art/cards (small: a turned card). The sheet's flat background goes, every portrait is trimmed
# to its ink, and src/portraits.js notes the side on which the drawing itself ends in a straight
# line (told by eye, ENDS below): the page puts it against an edge, so that no bird stops in mid-air.
#   python3 tools/art/cut.py <orange.jpg> <blue.jpg> <pigeon.jpg> <cat.jpg>      (2048 px sheets)
import sys, os, json
import numpy as np
from PIL import Image
from scipy import ndimage
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
COL = {'orange': (0xf9, 0x6b, 0x1b), 'blue': (0x26, 0x74, 0xe6), 'neutral': (0xd9, 0xc1, 0x91), 'cat': (0x1d, 0x16, 0x22)}
CARD = 320
ENDS = {'orange-3': 'l', 'orange-4': 'l', 'orange-6': 'l', 'blue-0': 'l', 'blue-2': 'r', 'blue-3': 'l', 'blue-5': 'r', 'blue-7': 'l', 'blue-8': 'r',
        'neutral-1': 'l', 'neutral-2': 'r', 'neutral-3': 'l', 'neutral-4': 'l', 'neutral-5': 'r', 'neutral-6': 'l', 'neutral-7': 'l'}
def save(p, folder, name, q):
    d = os.path.join(ROOT, 'public', 'art', folder); os.makedirs(d, exist_ok=True); f = os.path.join(d, name + '.webp'); p.save(f, quality=q, method=6); return os.path.getsize(f) // 1024
def cut(im, kind, name):
    a = np.asarray(im.convert('RGB')).astype(np.int32)
    bg = np.median(np.concatenate([a[:8].reshape(-1, 3), a[:, :8].reshape(-1, 3), a[:, -8:].reshape(-1, 3)]), axis=0)
    d = np.abs(a - bg).sum(axis=2)
    # the bird is the large piece; crumbs of the neighbours and of the compression are not
    lab, n = ndimage.label(ndimage.binary_dilation(d > 90, iterations=5)); size = ndimage.sum(d > 90, lab, range(1, n + 1)); keep = np.isin(lab, [i + 1 for i in range(n) if size[i] > 0.02 * size.max()])
    k = np.clip(d / 60, 0, 1); k[(d < 30) | ~keep] = 0
    far = (d > 90) & keep; rows, cols = np.where(far.sum(1) > 2)[0], np.where(far.sum(0) > 2)[0]; t, b, l, r = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    if kind != 'cat': b -= 4   # the uneven foot of the drawing goes under the edge it stands on
    k = k[..., None]; rgb = (np.array(COL[kind]) * (1 - k) + a * k).clip(0, 255).astype(np.uint8)
    p = Image.fromarray(np.dstack([rgb, np.where(k[..., 0] == 0, 0, 255).astype(np.uint8)])[t:b, l:r])
    small = p.resize((round(p.width * CARD / max(p.size)), round(p.height * CARD / max(p.size))), Image.LANCZOS)
    print(name, p.size, save(p, 'birds', name, 82), 'KB', save(small, 'cards', name, 76), 'KB')
def sheet(path, kind):
    im = Image.open(path); w, h = im.size
    a = np.asarray(im.convert('RGB')).astype(np.int32); bg = np.median(a[:6].reshape(-1, 3), axis=0); far = np.abs(a - bg).sum(axis=2) > 90
    # the gutters: the emptiest lines near each third
    def gut(sums, n): return [0] + [int(np.argmin(np.convolve(sums, np.ones(9), 'same')[x - n // 14:x + n // 14]) + x - n // 14) for x in (n // 3, 2 * n // 3)] + [n]
    ys = gut(far.sum(1), h)
    for i in range(3):
        xs = gut(far[ys[i]:ys[i + 1]].sum(0), w)
        for j in range(3): cut(im.crop((xs[j], ys[i], xs[j + 1], ys[i + 1])), kind, f'{kind}-{i * 3 + j}')
for path, kind in zip(sys.argv[1:4], ('orange', 'blue', 'neutral')): sheet(path, kind)
cut(Image.open(sys.argv[4]), 'cat', 'cat')
with open(os.path.join(ROOT, 'src', 'portraits.js'), 'w') as f:
    f.write("// Written by tools/art/cut.py: the side (l or r) on which a portrait's drawing ends in a straight line.\nexport const ENDS = " + json.dumps(ENDS) + ';\n')
