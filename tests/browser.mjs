// End-to-end checks in headless Chromium against a production build (run `npm run build` first):
// solo games as guesser and as clue giver in Turkish and English, a two-browser room, a Play
// party match (the hub's launch call is stubbed), and a reconnect on a 1.5 s round-trip line.
// Every step leaves a screenshot in OUT for review, and every screen is checked to fit without
// scrolling. Playwright is not a dependency: point PLAYWRIGHT at an install if it is elsewhere.
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs OUT=artifacts/shots node tests/browser.mjs [scenario...]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { lagline } from './lagline.js';
import { chooseClue } from '../server/bots.js';
import { lexicon } from '../server/lexicon.js';
import { fold } from '../src/words.js';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const OUT = process.env.OUT || 'artifacts/shots';
const PORT = Number(process.env.PORT || 3971), LAG_PORT = PORT + 1;
const SECRET = 'p'.repeat(40);
const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1', PARTY_SECRET: SECRET, STATE_FILE: `${OUT}/rooms.json`, PARTY_DATA_FILE: `${OUT}/party.sqlite`, MURMUR_TIME_SCALE: process.env.MURMUR_TIME_SCALE || '0.5' }, stdio: ['ignore', 'pipe', 'inherit'] });
for await (const line of server.stdout) if (String(line).includes('ready')) break;
const BASE = `http://127.0.0.1:${PORT}/`;
// A failure anywhere must not leave the server behind.
const stopServer = () => { try { server.kill('SIGTERM'); } catch {} };
process.on('uncaughtException', e => { console.log(`FAIL ${e.message}`); stopServer(); process.exit(1); });
process.on('unhandledRejection', e => { console.log(`FAIL ${e?.message || e}`); stopServer(); process.exit(1); });
const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_CHROMIUM || undefined, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const results = [];
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SMALL = { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const LAND = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1 };

async function open(device, url, lang) {
  const context = await browser.newContext({ ...device, locale: lang === 'en' ? 'en-US' : 'tr-TR' });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/account\/client\.js|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  await page.goto(url);
  return page;
}
const state = page => page.evaluate(() => globalThis.__murmur?.state() || null);
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(page, fn, ms = 30000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = await state(page); if (s && await fn(s)) return s; await sleep(150); }
  throw Error(`timed out waiting for ${what}`);
}
// Nothing scrolls, the board and the controls are on screen, no word runs out of its card.
async function fits(page, label) {
  const r = await page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight, bad = [];
    if (document.scrollingElement.scrollHeight > vh + 1) bad.push(`page scrolls ${document.scrollingElement.scrollHeight}>${vh}`);
    const visible = el => el && !el.closest('[hidden]') && el.getClientRects().length;
    for (const sel of ['#board', '#banner', '#dock', '#clueForm', '#guessRow', '#talkRow', '#resultRow', '#coach', '#sideOrange .score', '#sideBlue .score', '#sideOrange .folk', '#sideBlue .folk', '.home-mid', '.lobby-mid', '#startButton']) {
      const el = document.querySelector(sel); if (!visible(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.bottom > vh + 1 || b.right > vw + 1 || b.left < -1 || b.top < -1) {
        bad.push(`${sel} outside ${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.right)},${Math.round(b.bottom)}`);
      }
    }
    for (const c of document.querySelectorAll('#board .card')) {
      const w = c.querySelector('.front .w'); if (!w || !visible(c)) continue;
      const b = c.getBoundingClientRect(), t = c.querySelector(c.matches('.shown') ? '.back .w' : '.front .w').getBoundingClientRect();
      if (!c.matches('.turning, .lifted') && (t.left < b.left + 4 || t.right > b.right - 4)) bad.push(`word at the edge: ${w.textContent}`);
      if (b.height < 40) bad.push(`card too small: ${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    return bad;
  });
  if (r.length) throw Error(`${label}: ${r.join('; ')}`);
}

// A human guesser: picks the card the clue points at most (from the same table bots use,
// as a person who knows the language would), and stops after the number.
function bestTile(s) {
  const g = s.game, lex = lexicon(g.lang), w = fold(g.clue.word, g.lang);
  const index = new Map(lex.words.map((x, i) => [x, i]));
  let best = -1, score = -1;
  g.words.forEach((word, i) => {
    if (g.revealed[i]) return;
    const v = lex.strength(w, index.get(fold(word, g.lang))) + Math.random() * 0.05;
    if (v > score) { score = v; best = i; }
  });
  return best;
}
// Turns a card over, each time in another of the ways there are: holding it, marking it and pressing
// its button, or holding Enter on it.
let ways = 0;
async function tap(page, i) {
  const card = page.locator('#board .card').nth(i), way = ways++ % 3;
  if (way === 0) { const b = await card.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.8); await page.mouse.down(); await sleep(1750); await page.mouse.up(); return; }
  if (way === 1) { if (!(await state(page)).marks[i]?.includes((await state(page)).you)) await card.click(); await sleep(150); await page.click('#turnOver'); await sleep(1300); return; }
  await card.focus(); for (let k = 0; k < 25 && await page.evaluate(i => document.activeElement?.dataset.i !== String(i), i); k++) await card.focus();
  const at = await page.evaluate(() => Number(document.activeElement.dataset.i));
  if (at === i) { await page.evaluate(i => { const c = document.querySelectorAll('#board .card')[i]; c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true })); c.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })); }, i); await page.keyboard.down('Enter'); await sleep(1500); await page.keyboard.up('Enter'); }
}
async function guessTurn(page, s) {
  const g = s.game, n = g.clue.count;
  const enough = typeof n === 'number' && n > 0 ? g.picks >= n : g.picks >= 1;
  if (enough) { await page.click('#endTurn'); return; }
  await tap(page, bestTile(s));
}
// A clue giver: asks the same planner the bots use (it sees only what this player sees: the key).
async function clueTurn(page, s, skill = 'normal') {
  const g = s.game, lex = lexicon(g.lang);
  const index = new Map(lex.words.map((x, i) => [x, i]));
  const game = { words: g.words.map(w => index.get(fold(w, g.lang))), key: g.key, revealed: g.revealed, log: g.log.map(e => ({ ...e, word: e.word && fold(e.word, g.lang) })), lang: g.lang };
  const me = s.players.find(p => p.id === s.you);
  const choice = chooseClue(game, lex, me.team, skill, Math.random);
  for (const i of choice.targets) await page.locator('#board .card').nth(i).click();
  await page.fill('#clueInput', choice.word);
  if (!await page.locator(`#counts button[data-n="${choice.count}"]`).count()) await page.click('#counts [data-more]');
  await page.click(`#counts button[data-n="${choice.count}"]`);
  await page.click('#clueSend');
  return choice;
}
// Plays a page's seat until the round ends; `every` runs after each move (screenshots).
async function play(page, label, { every, limit = 240000 } = {}) {
  const end = Date.now() + limit;
  let moves = 0;
  while (Date.now() < end) {
    const s = await state(page);
    if (!s?.game) { await sleep(200); continue; }
    if (s.game.phase === 'over') return s;
    const me = s.players.find(p => p.id === s.you);
    const mine = me && s.game.turn === me.team;
    let moved = false;
    if (mine && s.game.phase === 'clue' && me.role === 'giver' && await page.isVisible('#clueForm')) { await clueTurn(page, s); moved = true; }
    else if (mine && s.game.phase === 'guess' && me.role === 'guesser' && !await page.evaluate(() => document.querySelector('#banner .flag'))) { await guessTurn(page, s); moved = true; }
    // After a move, wait for the server to take it (not just any update, such as a pointer).
    const g = s.game;
    if (moved) await until(page, n => n.game.turnNo !== g.turnNo || n.game.phase !== g.phase || n.game.picks !== g.picks || n.room.round !== s.room.round, 60000, `${label}: the move to land`);
    else await until(page, n => n.rev !== s.rev, 400).catch(() => {}); // or look again: the page may only have been showing an outcome
    if (moved) { moves++; if (process.env.TRACE) console.log(`  ${label} move ${moves}: turn ${g.turnNo} ${g.phase} ${g.clue?.word || ''}`); await every?.(moves, s); }
  }
  throw Error(`${label}: the round did not end`);
}
const summary = s => `${s.game.winner || 'draw'} by ${s.game.reason}, left orange ${s.game.left.orange}/${s.game.total.orange} blue ${s.game.left.blue}/${s.game.total.blue}, ${s.game.turnNo} turns`;
const myGuess = s => { const me = s.players.find(p => p.id === s.you); return s.game.phase === 'guess' && s.game.turn === me.team; };

const scenarios = {
  async soloGuesser(lang = 'tr', device = PHONE, tag = 'phone') {
    const page = await open(device, `${BASE}?lang=${lang}`, lang);
    await fits(page, 'home'); await shot(page, `solo-${lang}-${tag}-1-home`);
    await page.click('#playNow');
    let s = await until(page, s => s.game, 10000, 'a game');
    await sleep(500); await fits(page, 'game'); await shot(page, `solo-${lang}-${tag}-2-start`);
    s = await until(page, s => myGuess(s), 40000, 'our first clue');
    await sleep(700); await shot(page, `solo-${lang}-${tag}-3-clue`);
    if (!await page.isVisible('#coach')) throw Error('the hold is not shown at the first card');
    const marked = bestTile(s);
    await page.locator('#board .card').nth(marked).click(); await sleep(400);
    await fits(page, 'guess'); await shot(page, `solo-${lang}-${tag}-4-marked`);
    ways = 0; await tap(page, marked); await sleep(100); await shot(page, `solo-${lang}-${tag}-5-reveal`); await sleep(900);
    if (await page.isVisible('#coach')) throw Error('the hold is still explained after the first card');
    s = await play(page, `solo ${lang}`, { every: async n => { if (n === 6) { await sleep(400); await shot(page, `solo-${lang}-${tag}-6-midgame`); await page.click('#sideOrange .score'); await sleep(300); await shot(page, `solo-${lang}-${tag}-6b-clues`); await page.click('#closeClues'); } } });
    await sleep(6500); await fits(page, 'result'); await shot(page, `solo-${lang}-${tag}-7-result`);
    if ((await page.locator('#board.keyed').count()) !== 1) throw Error('the key is not shown at the end');
    await page.click('[data-act="again"]');
    const again = await until(page, n => n.room.round === 2 && n.game.phase !== 'over', 10000, 'a second round');
    results.push(`solo guesser ${lang} ${tag}: ${summary(s)}; round 2 dealt (${again.game.first} starts)`);
    return page;
  },
  async soloGiver(lang = 'en', device = PHONE, tag = 'phone') {
    const page = await open(device, `${BASE}?lang=${lang}`, lang);
    await page.click('#roleGive'); await page.click('#playNow');
    await until(page, s => s.game && s.game.key, 10000, 'the key');
    await sleep(400); await shot(page, `giver-${lang}-${tag}-0-start`);
    await until(page, s => s.game.phase === 'clue' && s.game.turn === 'orange', 60000, 'our turn to give a clue'); await sleep(1600);
    await fits(page, 'clue'); await shot(page, `giver-${lang}-${tag}-1-key`);
    await page.fill('#clueInput', 'two words');
    await page.click('#counts button[data-n="2"]');
    await page.click('#clueSend'); await sleep(300);
    await shot(page, `giver-${lang}-${tag}-2-error`);
    const s0 = await state(page);
    await page.fill('#clueInput', s0.game.words.find((w, i) => !s0.game.revealed[i])); if (!(await page.getAttribute('#clueInput', 'class'))?.includes('bad')) throw Error('a board word is not flagged while typing');
    await page.click('#clueSend'); await sleep(400);
    const err = await page.textContent('#toast');
    if (!(await state(page)).game || (await state(page)).game.phase !== 'clue') throw Error('a refused clue ended the turn');
    const s = await play(page, `giver ${lang}`, { every: async n => { if (n === 1) { await sleep(2500); await shot(page, `giver-${lang}-${tag}-3-bots-guess`); } } });
    await sleep(1800); await shot(page, `giver-${lang}-${tag}-4-result`);
    const log = s.game.log.filter(e => e.team === 'orange' && e.word).map(e => `${e.word} ${e.count}`);
    results.push(`solo clue giver ${lang} ${tag}: ${summary(s)}; clues ${log.join(', ')}; board-word clue refused with "${err}"`);
    return page;
  },
  // The share image (1200×630): a guessing turn a few turns in, one card marked.
  async og() {
    const page = await open({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 }, `${BASE}?lang=en`, 'en');
    await page.click('#playNow');
    for (let i = 0; i < 400; i++) {
      const s = await state(page);
      if (s?.game && myGuess(s) && s.game.turnNo >= 3 && s.game.picks === 0 && s.game.clue.count >= 2 && s.game.left.orange + s.game.left.blue <= 14) break;
      if (s?.game?.phase === 'over') { await sleep(6000); await page.click('[data-act="again"]'); await sleep(1500); continue; }
      if (s?.game && myGuess(s)) await guessTurn(page, s);
      await sleep(500);
    }
    const s = await until(page, s => myGuess(s) && s.game.picks === 0, 60000, 'a guessing turn');
    await sleep(1500); await page.locator('#board .card').nth(bestTile(s)).click();
    await sleep(900); await shot(page, 'og');
    results.push(`og: clue ${s.game.clue.word} ${s.game.clue.count}, turn ${s.game.turnNo}`);
    return page;
  },
  async room() {
    const a = await open(PHONE, `${BASE}?lang=en`, 'en'), b = await open(DESK, BASE, 'en');
    await a.click('#playFriends');
    await a.waitForSelector('#lobby:not([hidden])');
    const invite = await a.inputValue('#inviteUrl');
    await b.goto(invite);
    await until(a, s => s.players.length === 2, 10000, 'the friend');
    await b.click('button.seat[data-team="blue"][data-role="giver"]'); await sleep(300);
    await a.click('button.seat[data-team="orange"][data-role="guesser"]'); await sleep(300);
    await until(a, s => s.players.some(p => p.team === 'blue' && p.role === 'giver'), 5000, 'the seat');
    await a.click('.seg[data-key="timer"] button[data-v="quick"]');
    await sleep(400);
    await fits(a, 'lobby'); await shot(a, 'room-1-lobby-phone'); await shot(b, 'room-1-lobby-desktop');
    // Voice: both join the call; the WebRTC mesh connects and the fake microphone's tone shows as speaking.
    for (const p of [a, b]) { await p.context().grantPermissions(['microphone']); await p.click('#voiceButton'); }
    const voiceOf = p => p.evaluate(() => globalThis.__murmur.voice());
    let voice = null;
    for (let i = 0; i < 60; i++) { voice = [await voiceOf(a), await voiceOf(b)]; if (voice.every(v => v.active && v.peers[0] === 'connected')) break; await sleep(250); }
    if (!voice.every(v => v.active && v.peers[0] === 'connected')) throw Error(`voice did not connect: ${JSON.stringify(voice)}`);
    await sleep(1500);
    const heard = (await voiceOf(a)).speaking.length;
    await shot(a, 'room-1b-voice-phone');
    await a.click('#startButton');
    await until(b, s => s.game, 10000, 'the start');
    await sleep(600); await shot(a, 'room-2-start-phone'); await shot(b, 'room-2-start-desktop');
    await fits(b, 'desktop game');
    // A guesser's mark shows with their name to everyone before anyone reveals the card.
    // Blue may start: its clue giver (the desktop page) gives the first clue.
    for (let i = 0; i < 40; i++) {
      const sb = await state(b);
      if (myGuess(await state(a))) break;
      if (sb.game.turn === 'blue' && sb.game.phase === 'clue' && await b.isVisible('#clueForm')) { await clueTurn(b, sb); await sleep(1500); } else await sleep(1000);
    }
    const sm = await until(a, s => myGuess(s), 60000, 'our guessing turn');
    const mt = bestTile(sm);
    await sleep(1500); await a.locator('#board .card').nth(mt).click();
    await until(b, s => s.marks?.[mt]?.length, 10000, 'the mark to show');
    await sleep(400); await shot(a, 'room-2b-marked-phone'); await shot(b, 'room-2b-marked-desktop');
    const [sa] = await Promise.all([play(a, 'room A', { every: async n => { if (n === 3) { await shot(a, 'room-3-mid-phone'); await shot(b, 'room-3-mid-desktop'); } } }), play(b, 'room B')]);
    await sleep(1800); await shot(a, 'room-4-result-phone'); await shot(b, 'room-4-result-desktop');
    await sleep(5000); await a.click('[data-act="now"]');
    const r2 = await until(b, s => s.room.round === 2, 10000, 'the rematch');
    const w2 = r2.players.filter(p => !p.bot && p.role === 'giver').map(p => p.name);
    results.push(`room: voice connected both ways (${heard} speaking); marks show names; ${summary(sa)}; rematch in one tap, round 2 clue givers (people): ${w2.join(', ') || 'none'}`);
    for (const p of [a, b]) if (p.errors.length) throw Error(`room page errors: ${p.errors.join(' | ')}`);
    await a.context().close(); await b.context().close();
  },
  async party() {
    const id = crypto.randomUUID(), p1 = crypto.randomUUID(), p2 = crypto.randomUUID(), code = 'TESTCODE';
    const post = (path, body) => fetch(`${BASE}${path.slice(1)}`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    await post('/_party/matches', { id, players: [{ id: p1, name: 'Deniz', color: '#ff7a59' }, { id: p2, name: 'Ece', color: '#4cc9f0' }, { id: crypto.randomUUID(), name: 'Bot', color: '#c77dff', bot: true, skill: 'normal' }] });
    const pages = [];
    for (const [player, device] of [[p1, PHONE], [p2, LAND]]) {
      const seat = await post(`/_party/matches/${id}/join`, { player });
      const context = await browser.newContext({ ...device, locale: 'tr-TR' });
      await context.route('**/party-api/parties/*/launch*', route => route.fulfill({ json: { ...seat, name: player === p1 ? 'Deniz' : 'Ece', color: player === p1 ? '#ff7a59' : '#4cc9f0' } }));
      await context.route('**/party-api/me', route => route.fulfill({ json: { csrf: 'x' } }));
      await context.route('**/party-api/parties/*/identity', route => route.fulfill({ json: {} }));
      const page = await context.newPage(); page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
      await page.goto(`${BASE}?party=${code}&match=${id}`);
      pages.push(page);
    }
    const s = await until(pages[0], s => s.game, 15000, 'the party round');
    await sleep(800); await shot(pages[0], 'party-1-phone'); await shot(pages[1], 'party-1-landscape');
    await fits(pages[1], 'party landscape');
    const [end] = await Promise.all(pages.map((p, i) => play(p, `party ${i}`, { limit: 600000 })));
    await sleep(1500); await shot(pages[0], 'party-2-result-phone');
    const g = await fetch(`${BASE}_party/matches/${id}`, { headers: { Authorization: `Bearer ${SECRET}` } }).then(r => r.json());
    results.push(`party: board ${s.game.lang} ${s.game.cols}×${s.game.cols}, timer ${s.game.timer}, ${s.players.length} seats; ${summary(end)}; contract status ${g.status}, winners ${g.result?.winners.length}, reason ${g.result?.reason}`);
    for (const p of pages) await p.context().close();
  },
  async lag() {
    const line = await lagline({ port: LAG_PORT, target: PORT, oneWay: [600, 900], loss: 0.01, setupTrips: 1 });
    const context = await browser.newContext({ ...PHONE, locale: 'en-US' });
    const page = await context.newPage(); page.errors = [];
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${LAG_PORT}/?lang=en`, { timeout: 60000 });
    const loaded = Date.now() - t0;
    await page.click('#playNow');
    const t1 = Date.now();
    await page.waitForSelector('#net:not([hidden])', { timeout: 5000 }).then(() => shot(page, 'lag-1-connecting')).catch(() => {});
    const s = await until(page, s => s.game, 30000, 'a game on a slow line');
    const dealt = Date.now() - t1;
    await until(page, s => myGuess(s), 60000, 'our clue'); await sleep(1500);
    await guessTurn(page, await state(page));
    await sleep(2500);
    const room = s.room.code;
    line.drop();
    const t2 = Date.now();
    await page.waitForSelector('#net:not([hidden])', { timeout: 8000 });
    await shot(page, 'lag-2-reconnecting');
    const text = await page.textContent('#netText');
    await page.waitForFunction(() => document.getElementById('net').hidden, null, { timeout: 40000 });
    const back = Date.now() - t2;
    const after = await state(page);
    if (after.room.code !== room || after.you !== s.you) throw Error('reconnect lost the seat');
    await shot(page, 'lag-3-back');
    const end = await play(page, 'lag', { limit: 400000 });
    results.push(`lag (RTT 1.2-1.8 s): page ${loaded} ms, game dealt ${dealt} ms after the tap; after a dropped line "${text}" then back in the same seat in ${back} ms; played on: ${summary(end)}`);
    line.close(); await context.close();
  },
  async sizes() {
    for (const [device, tag] of [[SMALL, 'small'], [LAND, 'landscape'], [DESK, 'desktop']]) {
      const page = await open(device, `${BASE}?lang=tr`, 'tr');
      await fits(page, `${tag} home`); await shot(page, `size-${tag}-1-home`);
      await page.click('#playNow');
      await until(page, s => s.game && myGuess(s), 40000, 'our clue');
      await sleep(600); await fits(page, `${tag} game`); await shot(page, `size-${tag}-2-game`);
      await page.click('#menuButton'); await sleep(300); await shot(page, `size-${tag}-3-menu`);
      await page.click('#menuHelp'); await sleep(200); await shot(page, `size-${tag}-4-help`); await page.click('#gotIt');
      await play(page, `${tag}`);
      await sleep(6500); await fits(page, `${tag} result`); await shot(page, `size-${tag}-5-result`);
      await page.click('[data-act="swap"]');
      await until(page, s => s.room.round === 2 && s.game.key && s.players.find(p => p.id === s.you).role === 'giver', 30000, 'the clue giver seat');
      await sleep(600); await fits(page, `${tag} giver`); await shot(page, `size-${tag}-6-giver`);
      results.push(`${tag}: home, guessing, menu, help, result and the clue giver's key fit`);
      if (page.errors.length) throw Error(`${tag} page errors: ${page.errors.join(' | ')}`);
      await page.context().close();
    }
  },
};

let failed = 0;
const plan = [
  ['soloGuesser', () => scenarios.soloGuesser('tr')], ['soloGuesser-en', () => scenarios.soloGuesser('en', DESK, 'desktop')],
  ['soloGiver', () => scenarios.soloGiver('en')], ['soloGiver-tr', () => scenarios.soloGiver('tr', SMALL, 'small')], ['soloGiver-desk', () => scenarios.soloGiver('en', DESK, 'desktop')],
  ['room', () => scenarios.room()], ['party', () => scenarios.party()], ['sizes', () => scenarios.sizes()], ['lag', () => scenarios.lag()], ['og', () => scenarios.og()],
];
for (const [name, run] of plan) {
  if (only.length && !only.some(o => name.startsWith(o))) continue;
  const t = Date.now();
  try {
    const page = await run();
    if (page?.errors?.length) throw Error(`page errors: ${page.errors.join(' | ')}`);
    if (page) await page.context().close();
    console.log(`ok ${name} (${Math.round((Date.now() - t) / 1000)} s)`);
  } catch (error) { failed++; console.log(`FAIL ${name}: ${error.message}`); }
}
console.log(results.map(r => `- ${r}`).join('\n'));
await browser.close();
server.kill('SIGTERM'); await once(server, 'exit');
process.exit(failed ? 1 : 0);
