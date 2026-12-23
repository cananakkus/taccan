#!/usr/bin/env python3
# Has a model that hears audio judge the finished sounds (src/sounds/sfx.*), as they are heard in play:
# first what it takes each for, then how well it does its job. Needs OPENROUTER_API_KEY.
#   python3 tools/sounds/listen.py [sound ...]
import base64, json, os, subprocess, sys, tempfile, concurrent.futures as cf
os.environ.setdefault('EAR', 'google/gemini-4-neon')
import numpy as np, find
SR = 48000; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'sounds')
def wav(f, x): subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', f], input=x.astype(np.float32).tobytes(), check=True)
JOBS = {
 "chirp": "a teammate puts their bird on a card: heard many times a round",
 "lift": "a card is picked up off the table, held before everyone",
 "flip": "the card is turned over",
 "yes": "the card was right: a small reward, rising each time in a row",
 "coo": "the card was neutral: only a pigeon, the turn is over",
 "quack": "the card belongs to the other team: a duck chuckles at the mistake",
 "cat": "the black cat: your team loses at once, a shock that makes people laugh",
 "clue": "the clue is said: everyone look",
 "turn": "it is your team's turn",
 "pass": "the turn goes to the other team",
 "throw": "a tomato or a sticker is thrown",
 "splat": "the tomato hits",
 "land": "a sticker or a finger lands on a card: tiny",
 "tick": "the last five seconds",
 "win": "your team wins and a whole flock takes off",
 "lose": "your team loses: short and kind"
}
T = json.load(open(os.path.join(OUT, 'sfx.json')))
S = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', os.path.join(OUT, 'sfx.ogg'), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout, np.float32)
def row(name):
    v = [S[int(a * SR):int((a + d) * SR)] for a, d in T[name]]; rng = np.random.default_rng(3)
    step, n = (None, len(v) if len(v) > 1 else 2)
    out = np.zeros(int(SR * 12)); t = 0.3
    for i in range(n):
        x = v[i % len(v)]; r = 1 + rng.uniform(-0.05, 0.05); x = np.interp(np.arange(0, len(x) - 1, r), np.arange(len(x)), x); a = int(t * SR); out[a:a + len(x)] += x[:len(out) - a]; t += step or len(x) / SR + 0.45
    out = out[:int((t + 1.2) * SR)]; return out / (np.abs(out).max() + 1e-9) * 0.8
def one(name):
    with tempfile.TemporaryDirectory() as d:
        f = os.path.join(d, 'x.wav'); wav(f, row(name))
        r, c = find.ask([{'type': 'text', 'text': f'{find.STYLE}\n\nListen. First, without the context, say what it sounds like. Then judge it as a game sound designer, strictly, for its job: "{JOBS[name]}" (you hear its variants in a row, as fast as they come in play). Compare with what a good commercial game would ship. JSON: {{"blind": "max 15 words", "score": 0-10, "problem": "the one thing most worth changing, max 25 words, or empty", "annoying": 0-10 after hearing it hundreds of times}}'}, find.audio(f)], 2500)
    return name, r, c
if __name__ == '__main__':
    names = sys.argv[1:] or list(T); tot = 0
    with cf.ThreadPoolExecutor(6) as ex:
        res = [f.result() for f in cf.as_completed([ex.submit(one, n) for n in names])]
    for n, r, c in sorted(res, key=lambda q: q[1].get('score', 0)): tot += c or 0; print(f"{r.get('score')} (annoys {r.get('annoying')}) {n}: {r.get('blind')} -- {r.get('problem')}")
    print(f'${tot:.2f}')
