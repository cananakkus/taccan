// The hold, with real touch events on a phone: a tap marks, letting go early or sliding off puts the
// card down, holding to the end turns it over; swiping over the cards and a second finger turn nothing.
// Then on a computer: the mouse held, the button, Enter held. Alone against bots. PORT, PLAYWRIGHT as in look.mjs.
import assert from 'node:assert/strict';
import { reading } from './people.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const b = await chromium.launch(), c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), p = await c.newPage(), errors = [];
p.on('pageerror', e => errors.push(e.message)); const sleep = ms => new Promise(r => setTimeout(r, ms)), st = () => p.evaluate(() => globalThis.__murmur.state());
await p.goto(`http://127.0.0.1:${process.env.PORT || 3961}/?lang=en`); await p.tap('#playNow');
const mine = s => s?.game?.phase === 'guess' && s.game.turn === 'orange'; for (let i = 0; i < 300 && !mine(await st()); i++) await sleep(200);
let s = await st(); assert.ok(mine(s)); await sleep(2000);
const cdp = await c.newCDPSession(p), [i, j] = reading(s).map(([n]) => n); // the likeliest card, so that the turn goes on
const at = async k => { const r = await p.locator('#board .card').nth(k).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts }), cls = k => p.locator('#board .card').nth(k).getAttribute('class');
let q = await at(i); await touch('touchStart', [q]); await sleep(60); await touch('touchEnd', []); await sleep(400); assert.deepEqual((await st()).marks[i], [s.you]); console.log('tap marks');
await touch('touchStart', [q]); await sleep(520); assert.match(await cls(i), /lifted/); await touch('touchEnd', []); await sleep(900); assert.doesNotMatch(await cls(i), /lifted/); assert.equal((await st()).game.revealed[i], null); assert.ok((await st()).marks[i]); console.log('letting go early puts it down, the mark stays');
q = await at(j); await touch('touchStart', [q]); await sleep(420); await touch('touchMove', [{ x: q.x + 45, y: q.y }]); await sleep(1500); await touch('touchEnd', []); assert.equal((await st()).game.revealed[j], null); console.log('sliding off puts it down');
q = await at(i); await touch('touchStart', [q]); await sleep(1500); await touch('touchEnd', []); await sleep(300); assert.ok((await st()).game.revealed[i]); console.log('holding turns it over');
s = await st(); const count = async q => (await q.evaluate(() => globalThis.__murmur.state().game.revealed.filter(Boolean).length));
if (mine(s)) {
  const before = await count(p);
  // A slow swipe down the whole board, and a thumb resting while another finger taps.
  for (const x of [60, 200, 330]) { await touch('touchStart', [{ x, y: 260 }]); for (let y = 260; y < 640; y += 20) { await touch('touchMove', [{ x, y }]); await sleep(90); } await touch('touchEnd', []); await sleep(200); }
  const k = (await st()).game.revealed.map((r, n) => (r ? -1 : n)).filter(n => n >= 0), t1 = await at(k[0]), t2 = await at(k.at(-1));
  await touch('touchStart', [t1]); await sleep(120); await touch('touchStart', [t1, t2]); await sleep(1700); await touch('touchEnd', []); await sleep(300);
  if (mine(await st())) { assert.equal(await count(p), before); console.log('swiping and two fingers turn nothing'); }
}
await c.close();
const d = await b.newContext({ viewport: { width: 1280, height: 800 } }), m = await d.newPage(); m.on('pageerror', e => errors.push(e.message));
const sm = () => m.evaluate(() => globalThis.__murmur.state()), turn = async () => { for (let n = 0; n < 400; n++) { const v = await sm(); if (mine(v) && !(await m.locator('#banner .flag').count())) { await sleep(700); return sm(); } if (v?.game?.phase === 'over') { await sleep(6500); await m.click('[data-act="again"]'); } await sleep(200); } throw Error('no turn'); };
await m.goto(`http://127.0.0.1:${process.env.PORT || 3961}/?lang=tr`); await m.click('#playNow');
const free = v => v.game.revealed.findIndex(r => !r), done = async (v, n, what) => { await sleep(500); const w = await sm(); assert.ok(w.game.revealed[n] || w.room.round !== v.room.round, what); console.log(what); };
let v = await turn(), n = free(v), box = await m.locator('#board .card').nth(n).boundingBox();
await m.mouse.move(box.x + 20, box.y + 20); await m.mouse.down(); await sleep(500); await m.mouse.up(); await sleep(1300); assert.equal((await sm()).game.revealed[n], null); await m.mouse.down(); await sleep(1500); await m.mouse.up(); await done(v, n, 'the mouse held turns it over');
v = await turn(); n = free(v); if (!v.marks[n]?.includes(v.you)) await m.locator('#board .card').nth(n).click(); await sleep(200); await m.click('#turnOver'); await sleep(400); await m.click('#turnOver'); await sleep(1300); assert.equal((await sm()).game.revealed[n], null, 'pressing again puts it down'); await m.click('#turnOver'); await sleep(1200); await done(v, n, 'mark and button turn it over');
v = await turn(); await m.mouse.move(5, 5); await m.keyboard.press('ArrowRight'); if (!(await m.evaluate(() => document.activeElement?.dataset?.i))) { await m.locator('#board .card').nth(free(v)).focus(); await m.keyboard.press('ArrowRight'); }
n = Number(await m.evaluate(() => document.activeElement.dataset.i)); await m.keyboard.down('Enter'); await sleep(350); await m.keyboard.up('Enter'); await sleep(1300); assert.equal((await sm()).game.revealed[n], null, 'a short Enter turns nothing'); await m.keyboard.down('Enter'); await sleep(1500); await m.keyboard.up('Enter'); await done(v, n, 'Enter held turns it over');
assert.deepEqual(errors, []); await b.close(); process.exit(0);
