#!/usr/bin/env python3
# Packs the game's sounds from CC0 recordings on Freesound (found and heard with find.py, briefs in
# roles.json): cuts, filters, levels, then one file (src/sounds/sfx.ogg Opus, sfx.m4a AAC for
# Safari) with a map of where each variant sits (sfx.json), and CREDITS.md.
#   python3 tools/sounds/build.py     needs numpy, scipy and ffmpeg
import html, json, os, re, subprocess, sys, time, urllib.request
import numpy as np
from scipy.signal import butter, sosfilt, resample_poly
HERE = os.path.dirname(os.path.abspath(__file__)); FS = os.path.join(HERE, '.cache', 'fs'); OUT = os.path.join(HERE, '..', '..', 'src', 'sounds'); SR = 48000
os.makedirs(OUT, exist_ok=True); os.makedirs(FS, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (sound build)'}
used = {}
def raw(i, c={}):
    if i not in c:
        f, meta = os.path.join(FS, f'{i}.mp3'), os.path.join(FS, f'{i}.json')
        if not os.path.exists(meta) or not os.path.exists(f):
            page = urllib.request.urlopen(urllib.request.Request(f'https://freesound.org/s/{i}/', headers=UA), timeout=60).read().decode('utf8', 'replace'); time.sleep(1.5)
            if not re.search(r'creativecommons\.org/publicdomain/zero/1\.0', page): sys.exit(f'{i}: not CC0, refusing')
            json.dump({'title': html.unescape(re.search(r'<meta property="og:title" content="([^"]*)"', page).group(1))}, open(meta, 'w'))
            if not os.path.exists(f): open(f, 'wb').write(urllib.request.urlopen(urllib.request.Request(re.search(r'(https://cdn\.freesound\.org/previews/\d+/%d_\d+-hq\.mp3)' % i, page).group(1), headers=UA), timeout=60).read())
        used[i] = json.load(open(meta))['title']
        c[i] = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout, np.float32).astype(float)
    return c[i]
def cut(i, at, dur, rate=1.0, hp=60, lp=None, fade=0.06, db=0, snap=True):
    x = raw(i)[int(at * SR):int((at + dur * rate + 0.4) * SR)]
    if snap and len(x):   # start on the sound, not on the silence before it
        e = np.convolve(np.abs(x), np.ones(96) / 96, 'same'); k = np.argmax(e > e.max() * 0.12); x = x[max(0, k - 144):]
    if rate != 1: x = np.interp(np.arange(0, len(x) - 1, rate), np.arange(len(x)), x)
    x = x[:int(dur * SR)].copy()
    x = sosfilt(butter(2, hp, 'hp', fs=SR, output='sos'), x)
    if lp: x = sosfilt(butter(2, lp, 'lp', fs=SR, output='sos'), x)
    n = min(len(x), int(fade * SR)); x[len(x) - n:] *= np.linspace(1, 0, n) ** 2; x[:48] *= np.linspace(0, 1, 48)
    return x * 10 ** (db / 20)
def mix(*parts):   # (sound, seconds later)
    out = np.zeros(max(len(p) + int(w * SR) for p, w in parts))
    for p, w in parts: out[int(w * SR):int(w * SR) + len(p)] += p
    return out
def level(x, db):   # to one loudness (the loudest 80 ms), with a soft ceiling
    w = min(len(x), int(0.08 * SR)); r = np.sqrt(np.convolve(x ** 2, np.ones(w) / w, 'valid').max()); x = x * 10 ** (db / 20) / r
    return np.tanh(x / 0.85) * 0.85
norm = lambda x: level(x, -18)
def note(semi, wait=0, dur=1.1, db=0): return cut(88269, 0, dur, rate=2 ** (semi / 12), fade=0.5, db=db), wait
def kal(semi, wait=0, dur=1.3, db=0): return norm(cut(331047, 0.17, dur, rate=2 ** (semi / 12), fade=0.6)) * 10 ** (db / 20), wait
S = {
    # a bird lands on a card: a soft chirp, an octave-ish below the recording, and a tap of card under it
    'chirp': [level(mix((norm(cut(812036, 0, .3, rate=.72, hp=500, lp=5200, fade=.12)) * .7, .02), (norm(cut(502658, 0, .16, hp=120, lp=4000)), 0)), -26), level(mix((norm(cut(233254, .25, .32, rate=.7, hp=500, lp=5200, fade=.12)) * .7, .02), (norm(cut(502658, .5, .16, hp=120, lp=4000)), 0)), -26), level(mix((norm(cut(85403, .62, .3, rate=.75, hp=500, lp=5200, fade=.12)) * .7, .02), (norm(cut(502658, 0, .16, rate=.9, hp=120, lp=4000)), 0)), -26)],
    'lift': [level(cut(502659, 0, .45, hp=150, lp=7000), -26), level(cut(502659, 0, .45, rate=.88, hp=150, lp=7000), -26)],
    'flip': [level(cut(507214, t, .42, hp=70), -17) for t in (1.6, 2.9, 4.2)],
    'yes': [level(mix(kal(0), kal(7, .07), kal(12, .14), (norm(cut(812036, 0, .28, hp=700)) * .5, .2)), -19), level(mix(kal(2), kal(9, .07), kal(14, .14), (norm(cut(233254, .25, .3, hp=700)) * .5, .2)), -19)],
    'coo': [level(cut(607224, 0, .95, hp=140, lp=3500, fade=.3), -20), level(cut(735366, 0, 1.0, hp=140, lp=3500, fade=.3), -20), level(cut(593598, 1.35, .95, hp=140, lp=3500, fade=.3), -20)],
    'quack': [level(mix((cut(792532, 0, .3, rate=1.0, hp=120, lp=4500, fade=.16), 0), (cut(792532, 0, .6, rate=.92, hp=120, lp=4200, fade=.3), .24)), -21), level(mix((cut(792532, 0, .28, rate=1.08, hp=120, lp=4500, fade=.15), 0), (cut(792532, 0, .28, rate=1.02, hp=120, lp=4500, fade=.15), .19), (cut(792532, 0, .6, rate=.94, hp=120, lp=4200, fade=.3), .4)), -21)],
    # the card slams down, a beat, and one slow low meow
    'cat': [level(mix((norm(cut(507214, 1.6, .5, rate=.55, hp=40, lp=1800, fade=.3)), 0), (norm(cut(759416, 0, 1.25, rate=.56, hp=80, lp=3800, fade=.3)) * 1.1, .32)), -15)],
    'clue': [level(mix((norm(cut(507214, 1.6, .3, hp=90, lp=5000)) * .9, 0), (norm(cut(502659, 0, .3, hp=150, lp=6000)) * .5, .13), kal(-12, .1, dur=.7, db=-2), kal(-5, .2, dur=.9, db=-2)), -21)],
    'turn': [level(mix((norm(cut(164477, 0, 1.0, hp=120, fade=.3)), 0), kal(7, .25, db=-5), kal(12, .37, db=-5)), -20)],
    'pass': [level(cut(701283, 0, .9, hp=120, fade=.3), -25)],
    'throw': [level(cut(877976, 0, .4, hp=200), -29), level(cut(389690, .2, .4, hp=200), -29)], 'splat': [level(cut(460876, 0, .4), -22)], 'land': [level(cut(502658, 0, .3, hp=120), -27)],
    'tick': [level(cut(668355, 0, .12, hp=200), -27)],
    'win': [level(mix((norm(cut(616623, 0, 3.6, hp=140, fade=1.4)) * .9, 0), kal(0, .15), kal(4, .28), kal(7, .41), kal(12, .54), kal(16, .78, db=-2), kal(19, .9, db=-2), kal(24, 1.02, db=-3)), -16)],
    'lose': [level(mix(kal(7), kal(3, .2), kal(0, .4, dur=1.6)), -22)],
}
out, at, where = [], 0.05, {}
out.append(np.zeros(int(.05 * SR)))
for name, list_ in S.items():
    where[name] = []
    for x in list_: where[name].append([round(at, 4), round(len(x) / SR, 4)]); pad = np.zeros(int(.08 * SR)); out += [x, pad]; at += (len(x) + len(pad)) / SR
pcm = np.concatenate(out).astype(np.float32).tobytes()
for name, args in (('sfx.ogg', ['-c:a', 'libopus', '-b:a', '72k']), ('sfx.m4a', ['-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart'])):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', *args, os.path.join(OUT, name)], input=pcm, check=True); print(name, os.path.getsize(os.path.join(OUT, name)))
json.dump(where, open(os.path.join(OUT, 'sfx.json'), 'w'))
open(os.path.join(OUT, 'CREDITS.md'), 'w').write('# Sounds\n\nAll from Freesound, all CC0 1.0.\n\n' + ''.join(f'- [{t}](https://freesound.org/s/{i}/)\n' for i, t in sorted(used.items())))
print(round(at, 1), 's', {k: len(v) for k, v in where.items()})
