#!/usr/bin/env python3
# Finds recordings for the game's sounds: searches Freesound (CC0 only) for each role in roles.json,
# fetches the previews and has a model that hears audio judge each one against the role's brief.
# Writes .cache/find/<role>.json, best first; needs OPENROUTER_API_KEY and ffmpeg.
#   python3 scripts/sounds/find.py [role ...]
import base64, concurrent.futures as cf, html, json, os, re, subprocess, sys, time, urllib.parse, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); CACHE = os.path.join(HERE, '.cache'); FS = os.path.join(CACHE, 'fs'); OUT = os.path.join(CACHE, 'find')
UA = {'User-Agent': 'Mozilla/5.0 (sound build)'}; MODEL = os.environ.get('EAR', 'google/gemini-3.7-flash'); KEY = os.environ['OPENROUTER_API_KEY']
os.makedirs(FS, exist_ok=True); os.makedirs(OUT, exist_ok=True)
STYLE = 'A party word game on a table: thick printed cards, a flock of birds, pigeons and one black cat. Every sound is a real recording: close, dry, clean, short and pleasant to hear fifty times in an evening, funny where it can be, never cheap, 8-bit or slapstick-library.'

def get(url, tries=6):
    for i in range(tries):
        try: return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read()
        except Exception as e:
            if i == tries - 1: raise
            time.sleep(int(e.headers.get('Retry-After') or 20) if getattr(e, 'code', 0) == 429 else 2 + 3 * i)
# Freesound's pages, one at a time and spaced out: it refuses a flood.
import threading
GATE, PACE = threading.Lock(), 1.6
def page(url):
    with GATE: t = time.time(); r = get(url); time.sleep(max(0, PACE - (time.time() - t))); return r

def search(q, lo, hi, sort='Rating (highest first)'):
    f = f'license:"Creative Commons 0" duration:[{lo} TO {hi}]'
    p = page('https://freesound.org/search/?' + urllib.parse.urlencode({'q': q, 'f': f, 's': sort})).decode('utf8', 'replace'); out = []
    for m in re.finditer(r'data-sound-id="(\d+)"(.*?)data-num-downloads="(\d+)"', p, re.S):
        a = dict(re.findall(r'data-([a-z0-9-]+)="([^"]*)"', m.group(2)))
        out.append({'id': int(m.group(1)), 'title': html.unescape(a.get('title', '')), 'dur': float(a.get('duration', 0)), 'mp3': a['mp3'].replace('-lq.', '-hq.'), 'downloads': int(m.group(3)), 'user': a.get('username'), 'q': q})
    return out

def ask(parts, tokens=700):
    body = {'model': MODEL, 'max_tokens': tokens, 'temperature': 0.2, 'reasoning': {'effort': 'low'}, 'response_format': {'type': 'json_object'}, 'messages': [{'role': 'user', 'content': parts}]}
    r = urllib.request.Request('https://openrouter.ai/api/v1/chat/completions', json.dumps(body).encode(), {'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'})
    for i in range(4):
        try:
            d = json.loads(urllib.request.urlopen(r, timeout=90).read()); t = d['choices'][0]['message']['content']; return json.loads(re.search(r'\{.*\}', t, re.S).group(0)), d.get('usage', {}).get('cost', 0)
        except Exception as e:
            err = e; time.sleep(2 + 4 * i)
    raise err

def clip(path, secs=12, ch=1):
    return base64.b64encode(subprocess.run(['ffmpeg', '-v', 'error', '-t', str(secs), '-i', path, '-ac', str(ch), '-ar', '32000' if ch == 1 else '48000', '-b:a', '96k' if ch == 1 else '192k', '-f', 'mp3', '-'], capture_output=True, check=True).stdout).decode()
audio = lambda path, secs=12, ch=1: {'type': 'input_audio', 'input_audio': {'data': clip(path, secs, ch), 'format': 'mp3'}}

def judge(role, brief, c):
    f = os.path.join(FS, f"{c['id']}.mp3")
    if not os.path.exists(f): open(f, 'wb').write(get(c['mp3']))
    r, cost = ask([{'type': 'text', 'text': f'{STYLE}\n\nWe need this sound: "{role}": {brief}\n\nListen to the recording (only its first 12 s are given; its uploader titled it "{c["title"]}"). Judge what you HEAR, not the title. Be strict: most recordings are a 3 to 6. Reply as JSON: {{"heard": "what it really sounds like, max 20 words", "fit": 0-10 for this role once cut out, "quality": 0-10 (clean, close, dry, no hiss, hum, clipping, voices or other noise), "synthetic": true if it is a synth or 8-bit sound, "cuts": [up to 8 [start, end] in seconds of the best separate usable hits]}}'}, audio(f)])
    return {**c, **r, 'cost': cost}

def run(role, spec):
    seen = {}
    for q in spec['q']:
        for c in search(q, *spec.get('dur', [0.05, 20]))[:spec.get('n', 7)]: seen.setdefault(c['id'], c)
    old = os.path.join(OUT, role + '.json'); res = json.load(open(old))['found'] if os.path.exists(old) else []; cost = 0   # (what was heard before is kept)
    for r in res: seen.pop(r['id'], None)
    with cf.ThreadPoolExecutor(6) as ex:
        for f in cf.as_completed([ex.submit(judge, role, spec['brief'], c) for c in seen.values()]):
            try: r = f.result(); res.append(r); cost += r['cost'] or 0
            except Exception as e: print('  skipped', str(e)[:90])
    res.sort(key=lambda r: -(r.get('fit', 0) * 1.5 + r.get('quality', 0) - (3 if r.get('synthetic') else 0)))
    if not res: print(f'== {role}: nothing'); return 0
    json.dump({'brief': spec['brief'], 'found': res}, open(os.path.join(OUT, role + '.json'), 'w'), indent=1)
    print(f'== {role} ({len(res)} heard, ${cost:.3f})'); [print(f"  {r['id']} fit {r.get('fit')} q {r.get('quality')} {r['dur']:.1f}s | {r['title'][:38]} | {str(r.get('heard'))[:110]}") for r in res[:5]]; return cost

if __name__ == '__main__':
    R = json.load(open(os.path.join(HERE, 'roles.json'))); want = sys.argv[1:] or [r for r in R if not os.path.exists(os.path.join(OUT, r + '.json'))]; total = 0
    with cf.ThreadPoolExecutor(5) as ex: total = sum(ex.map(lambda r: run(r, R[r]), want))
    print(f'total ${total:.2f}')
