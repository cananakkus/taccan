// Plays a whole round in real browsers of three sizes beside people on sockets, and takes a
// picture at every kind of moment. Needs a server on PORT (production build).
// CAT=1 ends it on the black cat.
//   PLAYWRIGHT=.../index.mjs OUT=dir node tests/tools/look.mjs <people> <tr|en> <desk,phone,land> [speed]
import { mkdirSync } from 'node:fs';
import { watchCover } from './cover.js';
import { Person, reading, plan, myTurn, sleep } from './people.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const [N, LANG, SIZES, SPEED] = [Number(process.argv[2] || 10), process.argv[3] || 'en', (process.argv[4] || 'desk,phone,land').split(','), Number(process.argv[5] || 4)];
const PORT = process.env.PORT || 3961, OUT = process.env.OUT || 'shots', url = `http://127.0.0.1:${PORT}/`, wsu = `ws://127.0.0.1:${PORT}/ws`;
mkdirSync(OUT, { recursive: true });
const DEV = { desk: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, small: { viewport: { width: 375, height: 620 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, land: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const NAMES = { en: ['Alexandra', 'Mehmet Ali', 'Bo', 'Christopher', 'Zoë', 'Deniz', 'Ioana', 'Sam', 'Wilhelmina', 'Kerem'], tr: ['Şeyma', 'Mehmet Ali', 'Işıl', 'Abdülkadir', 'Ece', 'Çağrı', 'Gülizar', 'Can', 'Büşra Nur', 'Kerem'] }[LANG];
const COL = ['#ffd23f', '#ff5fa2', '#5b8cff', '#4be38a', '#9d8cff', '#ff5252', '#3ee0d0', '#b8f34a', '#f4f1ff', '#ff8c42'];
const b = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const errors = [], pages = {};
const st = p => p.evaluate(() => globalThis.__murmur?.state() || null);
const shot = async (p, name) => { for (const [k, q] of Object.entries(pages)) if (!p || q === p) await q.screenshot({ path: `${OUT}/${N}-${LANG}-${name}-${k}.png` }); };
async function open(size, i, path) {
  const c = await b.newContext({ ...DEV[size], locale: LANG === 'tr' ? 'tr-TR' : 'en-US' }), p = await c.newPage();
  p.on('pageerror', e => errors.push(`${size}: ${e.message}`)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load/.test(m.text())) errors.push(`${size}: ${m.text()}`); });
  await p.addInitScript(([n, c]) => { if (!localStorage.getItem('murmur.name')) { localStorage.setItem('murmur.name', JSON.stringify(n)); localStorage.setItem('murmur.color2', JSON.stringify(c)); } }, [NAMES[i], COL[i]]);
  await p.addInitScript(watchCover);
  await p.goto(url + path); pages[size] = p; await sleep(500); return p;
}
const host = await open(SIZES[0], 0, `?lang=${LANG}`);
await shot(host, '01-home'); for (const [k, d] of Object.entries(DEV)) if (k !== SIZES[0]) { const c = await b.newContext(d), p = await c.newPage(); await p.goto(`${url}?lang=${LANG}`); await sleep(500); await p.screenshot({ path: `${OUT}/${N}-${LANG}-01-home-${k}.png` }); await c.close(); } await host.click('#playFriends'); await sleep(900);
const code = (await st(host)).room.code, seats = [{ page: host }];
for (let i = 1; i < Math.min(N, SIZES.length); i++) seats.push({ page: await open(SIZES[i], i, `?lang=${LANG}&room=${code}`) });
for (let i = seats.length; i < N; i++) { const q = new Person(wsu, NAMES[i], { lang: LANG, color: COL[i] }); await q.open({ room: code }); seats.push({ q }); }
await sleep(500); await shot(null, '02-lobby');
await host.click('#startButton'); await sleep(700); await shot(null, '03-deal'); await sleep(2200); await shot(null, '04-start');
const state = async x => (x.page ? st(x.page) : x.q.s), rnd = (a, z) => a + Math.random() * (z - a);
const done = new Set(), once = async (name, p) => { if (!done.has(name)) { done.add(name); await shot(p, name); } };
const tap = async (x, i) => { if (x.page) await x.page.locator('#board .card').nth(i).click(); else await x.q.req('mark', { tile: i, on: true }).catch(() => {}); };
async function turnCard(x, i, g, name, doomed) {
  if (!x.page) { x.q.ws.send(JSON.stringify({ type: 'lift', tile: i, ms: 800 })); await sleep(450); if (name) await shot(null, `${name}-lift`); await sleep(400); await x.q.req('pick', { tile: i, turn: g.turnNo }).catch(e => console.log('pick', e.code)); }
  else { const box = await x.page.locator('#board .card').nth(i).boundingBox(); await x.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await x.page.mouse.down(); await sleep(650); if (name && !doomed) await shot(null, `${name}-lift`); await sleep(doomed ? 850 : 1100); await x.page.mouse.up(); }
  if (doomed) { await Promise.all(Object.entries(pages).map(async ([k, q]) => { await q.locator('#catastrophe').waitFor({ state: 'visible', timeout: 4000 }); await sleep(700); await q.screenshot({ path: `${OUT}/${N}-${LANG}-20-cat-${k}.png` }); })); return; }
  if (name) { await sleep(60); await shot(null, `${name}-turning`); await sleep(120); await shot(null, `${name}-moment`); await sleep(420); await shot(null, `${name}-turned`); }
}
async function giveClue(x, s, ready) {
  const c = plan(s), ok = { word: c.word, count: c.count, targets: c.targets };
  if (!x.page) return x.q.req(ready ? 'ready' : 'clue', ok).catch(e => console.log('clue', e.code, c.word));
  if (await x.page.locator('#clueForm').isHidden()) return;
  await x.page.evaluate(() => {}); for (const i of c.targets) await x.page.locator('#board .card').nth(i).click();
  await x.page.fill('#clueInput', c.word); const chip = x.page.locator(`#counts [data-n="${c.count}"]`); if (await chip.count()) await chip.click();
  await sleep(150); await once(ready ? '06-ahead' : '05-giving', x.page); await x.page.click('#clueSend'); await sleep(300); if (ready) await once('06-ready', x.page);
}
const t0 = Date.now(); let turnSeen = 0, turns = 0, seen = {}, last = null, idle = 0;
while (Date.now() - t0 < 600000) {
  const list = []; for (const x of seats) list.push([x, await state(x)]);
  const s = list[0][1], g = s?.game; if (!g) { await sleep(200); continue; } if (g.phase === 'over') break;
  const key = `${g.turnNo}:${g.phase}:${g.picks}`; if (key === last) { idle += 150; } else { idle = 0; last = key; }
  // The resting side: its giver writes the next clue, its guessers plan.
  if (!seen[g.turnNo]) {
    seen[g.turnNo] = true; const resting = list.filter(([, v]) => v.players.find(p => p.id === v.you).team !== g.turn);
    const giver = resting.find(([, v]) => v.players.find(p => p.id === v.you).role === 'giver'); if (giver && g.turnNo > 0) await giveClue(...giver, true);
    for (const [x, v] of resting) if (v.players.find(p => p.id === v.you).role === 'guesser') { const open = v.game.words.map((_, i) => i).filter(i => !v.game.revealed[i]); await tap(x, open[Math.floor(Math.random() * open.length)]); }
    await sleep(300); await once('07-planning');
  }
  const acting = list.filter(([, v]) => myTurn(v));
  if (acting.length && g.phase === 'clue') { if (!list.some(([, v]) => v.ready?.[g.turn])) { await sleep(rnd(9000, 16000) / SPEED); await giveClue(...acting[0], false); } else await sleep(400); }
  else if (acting.length && acting[0][1].game.clue) {
    if (g.picks === 0) { await sleep(900); await once('08-clue'); }
    const n = typeof g.clue.count === 'number' ? g.clue.count : 1, best = reading(acting[0][1]);
    if (g.picks >= Math.max(1, n)) { const [x] = acting[0]; if (x.page) await x.page.click('#endTurn'); else await x.q.req('pass', { turn: g.turnNo }).catch(() => {}); }
    else {
      for (let k = 0; k < acting.length; k++) { const [x, v] = acting[k], want = k === acting.length - 1 && best[1] ? best[1][0] : best[0][0]; const mine = v.marks[want]?.includes(v.you); if (x.q) x.q.ws.send(JSON.stringify({ type: 'look', tile: best[Math.min(2, best.length - 1)][0] })); await sleep(rnd(400, 1200) / SPEED); if (!mine) await tap(x, want); }
      const talkers = acting.filter(([x]) => x.q); for (const [k, [x]] of talkers.entries()) await x.q.req('say', { ...(k % 2 ? { text: ['bence bu, ipucuna en yakın olan', 'no way, that is the black cat'][turns % 2] } : { line: ['trust', 'sure', 'risky', 'this'][turns % 4] }), tile: best[Math.min(k, best.length - 1)][0] }).catch(() => {});
      const thrower = list.find(([x, v]) => x.q && v.players.find(p => p.id === v.you).team !== g.turn); if (thrower) await thrower[0].q.req('throw', { what: ['tomato', 'ha', 'eyes', 'what', 'zzz', 'rose'][turns % 6], tile: best[0][0] }).catch(() => {});
      await sleep(750); if (turns < 3) await shot(null, `09-argue${turns}`);
      const doom = process.env.CAT && turns >= 3 ? list.find(([, v]) => v.game.key)?.[1].game.key.indexOf('cat') : -1;   // CAT=1: someone turns the black cat
      await sleep(rnd(1500, 4000) / SPEED); await turnCard(acting[turns % acting.length][0], doom >= 0 ? doom : best[0][0], g, turns < 4 ? `1${turns}` : null, doom >= 0); turns++;
    }
  }
  await sleep(150); if (idle > 90000) { console.log('STALL', key); break; }
}
const end = await st(host); console.log(N, LANG, 'over', end.game.winner, end.game.reason, 'turns', end.game.turnNo, `${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (end.game.reason === 'cat') await sleep(1600); else await sleep(1500);
await sleep(1100); await shot(null, '21-flock'); await sleep(1200); await shot(null, '22-flock2'); await sleep(4200); await shot(null, '23-result');
for (const [k, p] of Object.entries(pages)) { const c = await p.evaluate(() => window.__cover), list = Object.entries(c.hits).sort((a, b) => b[1].n - a[1].n); console.log(` cover ${k}: ${c.looks} looks, least side air ${c.air} px (${c.tight}), over a word for half a second or more: ${list.filter(([, h]) => h.n >= 5).map(([x, h]) => `${x} ${h.n}x ${h.px}px [${h.at}]`).join('; ') || 'nothing'}; shorter: ${list.filter(([, h]) => h.n < 5).map(([x, h]) => `${x} ${h.n}x ${h.px}px`).slice(0, 12).join('; ') || 'nothing'}`); }
console.log('errors', errors.length, [...new Set(errors)].slice(0, 6)); await b.close(); process.exit(0);
