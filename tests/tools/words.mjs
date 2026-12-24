// Puts every word of a list on the board, 25 at a time, in every size and state, and measures the
// clear air on both sides of each word and its height. Needs a server on PORT.
//   PLAYWRIGHT=.../index.mjs node tests/tools/words.mjs [desk,phone,...]
import { readFileSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const PORT = process.env.PORT || 3961, b = await chromium.launch({ headless: true });
const SIZES = { desk: [1440, 900], big: [1920, 1080], laptop: [1280, 640], tablet: [820, 1180], phone: [390, 844], narrow: [360, 640], land: [844, 390], landsmall: [667, 375] };
for (const k of Object.keys(SIZES)) if (process.argv[2] && !process.argv[2].split(",").includes(k)) delete SIZES[k];
let bad = 0;
for (const lang of ['en', 'tr']) for (const [name, [width, height]] of Object.entries(SIZES)) {
  const c = await b.newContext({ viewport: { width, height }, hasTouch: width < 900, isMobile: width < 900 }), p = await c.newPage();
  await p.goto(`http://127.0.0.1:${PORT}/?lang=${lang}`); await p.click('#playNow'); await p.waitForSelector('#board .card'); await p.waitForTimeout(1800);
  const words = readFileSync(new URL(`../../tools/lexicon/${lang}.txt`, import.meta.url), 'utf8').split('\n').filter(Boolean).map(w => w.toLocaleUpperCase(lang));
  const out = await p.evaluate(words => {
    const css = document.createElement('style'); css.textContent = '*{transition:none!important;animation:none!important}'; document.head.append(css);
    const cards = [...document.querySelectorAll('#board .card')], g = globalThis.__murmur.state().game, r = { key: 99, keyWord: '', air: 99, word: '', small: 99, tiny: '', sx: 1, over: 0, card: '' };
    r.card = `${cards[0].offsetWidth}x${cards[0].offsetHeight}`;
    // How far a word's ink reaches above its middle, and the room left under the small bird of the key.
    const pen = document.createElement('canvas').getContext('2d'); pen.font = '400 100px "Murmur Poster"';
    const top = (w, x) => { const m = pen.measureText(x), fs = parseFloat(getComputedStyle(w).fontSize), b = w.getBoundingClientRect(); return (b.top + b.bottom) / 2 + ((m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 - m.actualBoundingBoxAscent) / 100 * fs; };
    // The longest words are measured together too, which is the hardest board there can be.
    const long = [...words].sort((a, b) => b.length - a.length), order = [...long.slice(0, 25), ...words, ...words.slice(0, (25 - words.length % 25) % 25)];
    for (let k = 0; k < order.length; k += 25) {
      const set = order.slice(k, k + 25); g.words = set; cards.forEach((c, i) => c.querySelectorAll('.w').forEach(w => { w.textContent = set[i]; })); dispatchEvent(new Event('resize'));
      for (const state of ['', 'can marked', 'plan marked', 'lifted can', 'k-cat', 'shown']) cards.forEach((c, i) => {
        c.className = `card ${state}`; const box = c.querySelector(state === 'shown' ? '.back' : '.front').getBoundingClientRect(), w = c.querySelector(state === 'shown' ? '.back .w' : '.front .w').getBoundingClientRect();
        const air = Math.min(w.left - box.left, box.right - w.right) / box.width * c.offsetWidth; if (air < r.air) { r.air = +air.toFixed(1); r.word = `${set[i]} ${state}`; }
        if (w.top < box.top || w.bottom > box.bottom) r.over++;
        const fs = parseFloat(getComputedStyle(c.querySelector('.front .w')).fontSize), sx = Number(c.style.getPropertyValue('--sx')); if (fs < r.small) { r.small = fs; r.tiny = set[i]; } r.sx = Math.min(r.sx, sx);
      });
      document.getElementById('board').classList.add('keyed');
      cards.forEach((c, i) => { c.className = 'card k-cat'; const w = c.querySelector('.front .w'), k = c.querySelector('.key').getBoundingClientRect(), wr = w.getBoundingClientRect(); if (wr.left > k.right + 1) return; const gap = top(w, set[i]) - k.bottom; if (gap < r.key) { r.key = +gap.toFixed(1); r.keyWord = set[i]; } });
      document.getElementById('board').classList.remove('keyed');
    }
    return r;
  }, words);
  if (out.air < 6 || out.over || out.key < -2) bad++;
  console.log(lang, name.padEnd(9), 'card', out.card.padEnd(8), 'least air', out.air, `px (${out.word.trim()})`, 'smallest letters', out.small, `px (${out.tiny})`, 'narrowest', out.sx, 'too tall', out.over, 'key above the word by', out.key, `px (${out.keyWord})`); await c.close();
}
console.log(bad ? `BAD ${bad}` : 'all words clear'); await b.close(); process.exit(bad ? 1 : 0);
