// The hold, with real touch events on a phone: a tap marks, letting go early or sliding off puts the
// card down, holding to the end turns it over. Alone against bots. PORT, PLAYWRIGHT as in look.mjs.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const b = await chromium.launch(), c = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), p = await c.newPage(), errors = [];
p.on('pageerror', e => errors.push(e.message)); const sleep = ms => new Promise(r => setTimeout(r, ms)), st = () => p.evaluate(() => globalThis.__murmur.state());
await p.goto(`http://127.0.0.1:${process.env.PORT || 3961}/?lang=en`); await p.tap('#playNow');
const mine = s => s?.game?.phase === 'guess' && s.game.turn === 'orange'; for (let i = 0; i < 300 && !mine(await st()); i++) await sleep(200);
let s = await st(); assert.ok(mine(s)); await sleep(2000);
const cdp = await c.newCDPSession(p), open = s.game.revealed.map((r, i) => (r ? -1 : i)).filter(i => i >= 0), [i, j] = open;
const at = async k => { const r = await p.locator('#board .card').nth(k).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts }), cls = k => p.locator('#board .card').nth(k).getAttribute('class');
let q = await at(i); await touch('touchStart', [q]); await sleep(60); await touch('touchEnd', []); await sleep(400); assert.deepEqual((await st()).marks[i], [s.you]); console.log('tap marks');
await touch('touchStart', [q]); await sleep(520); assert.match(await cls(i), /lifted/); await touch('touchEnd', []); await sleep(900); assert.doesNotMatch(await cls(i), /lifted/); assert.equal((await st()).game.revealed[i], null); assert.ok((await st()).marks[i]); console.log('letting go early puts it down, the mark stays');
q = await at(j); await touch('touchStart', [q]); await sleep(420); await touch('touchMove', [{ x: q.x + 45, y: q.y }]); await sleep(1500); await touch('touchEnd', []); assert.equal((await st()).game.revealed[j], null); console.log('sliding off puts it down');
q = await at(i); await touch('touchStart', [q]); await sleep(1500); await touch('touchEnd', []); await sleep(300); assert.ok((await st()).game.revealed[i]); console.log('holding turns it over');
assert.deepEqual(errors, []); await b.close(); process.exit(0);
