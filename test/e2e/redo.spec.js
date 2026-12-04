// The 2026-12 redo: one-press play against bots, the turn line, guessing with a
// second tap, the verdict stamp, roles between solo rounds, layout at four
// sizes, and the connection on a dead or congested line.
const { test, expect } = require('@playwright/test');
const net = require('node:net');
const { createApp } = require('../../backend/server');
const { lagline } = require('./helpers/lagline');

let ctx;
let origin;
let port;
test.beforeAll(async () => {
  ctx = createApp({ corsOrigin: '*', restoreState: false, botDelayScale: 0.04 });
  await new Promise((resolve) => ctx.httpServer.listen(0, '127.0.0.1', resolve));
  port = ctx.httpServer.address().port;
  origin = `http://127.0.0.1:${port}`;
});
test.afterAll(async () => {
  ctx.bots.close();
  for (const timer of ctx.phaseTimers.values()) clearTimeout(timer);
  for (const timer of ctx.mvpTimers.values()) clearTimeout(timer);
  clearInterval(ctx.cleanupInterval);
  await new Promise((resolve) => ctx.io.close(resolve));
});

const VIEWS = [[1440, 900], [844, 390], [390, 844], [320, 568]];

// Every visible button, field and label must be whole inside the viewport, with
// its text not cut, and must not overlap another one (outside its own subtree).
async function layoutProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const vw = innerWidth, vh = innerHeight;
    const selector = 'button, a[href], input, select, label, h1, h2, h3, .bot-tag, .clue-word, #turn-banner, .words-remaining, .card-word, .readiness-note, .result-text, .stamp-title, .join-subtitle, .people-badge';
    const visible = (el) => {
      if (el.closest('.sr-only, .sheet-panel:not(.sheet-open), [aria-hidden="true"]')) return false;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const items = [...document.querySelectorAll(selector)].filter(visible);
    // Elements inside a scrolling list are checked against that list instead.
    const clipper = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && p.scrollHeight > p.clientHeight + 1) return p; } return null; };
    const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''} "${(el.textContent || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0, 24)}"`;
    const rects = [];
    for (const el of items) {
      const r = el.getBoundingClientRect();
      const box = clipper(el);
      const frame = box ? box.getBoundingClientRect() : { left: 0, top: 0, right: vw, bottom: vh };
      if (box) {
        const outside = r.bottom <= frame.top || r.top >= frame.bottom;
        if (outside) continue; // scrolled out of its list
      } else if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        problems.push(`off screen: ${name(el)} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`);
        continue;
      }
      if (['BUTTON', 'A', 'LABEL'].includes(el.tagName) || el.matches('.bot-tag, .stamp-title, .people-badge')) {
        if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow !== 'visible') problems.push(`text cut: ${name(el)} ${el.scrollWidth}>${el.clientWidth}`);
      }
      rects.push({ el, r });
    }
    const controls = rects.filter(({ el }) => el.matches('button, a[href], input, select'));
    for (let i = 0; i < controls.length; i += 1) for (let j = i + 1; j < controls.length; j += 1) {
      const a = controls[i], b = controls[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // The board's cards sit under the verdict stamp by design.
      if ([a.el, b.el].some((el) => el.id === 'result-stamp')) continue;
      // A transparent join target covering a whole team panel is a design choice.
      if ([a.el, b.el].some((el) => el.classList.contains('operative-join-target') && !el.textContent.trim())) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2) problems.push(`overlap: ${name(a.el)} / ${name(b.el)}`);
    }
    return problems;
  });
}

async function checkAllSizes(page, label) {
  const found = [];
  for (const [width, height] of VIEWS) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    for (const problem of await layoutProblems(page)) found.push(`${label} ${width}x${height}: ${problem}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return found;
}

async function playUntilFinished(page, deadlineMs = 90_000) {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    if (await page.locator('body.scene-finished').count()) return true;
    if (await page.locator('#submit-guess-btn').count()) {
      const index = await page.evaluate(() => [...document.querySelectorAll('.board .card')].findIndex((card) => !card.classList.contains('revealed')));
      const card = page.locator('.board .card').nth(index);
      await card.click();
      await card.click().catch(() => {});
    }
    await page.waitForTimeout(150);
  }
  return false;
}

test('Play now: one press to a dealt board against bots, then a full round, the verdict and a role swap', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${origin}/murmur/`);
    const homeProblems = await checkAllSizes(page, 'home');
    await page.locator('#quick-play-btn').click();
    await expect(page.locator('.board .card:not(.placeholder)')).toHaveCount(25);
    const code = await page.evaluate(() => JSON.parse(localStorage.getItem('murmur.session.v1')).code);
    const room = ctx.rooms.get(code);
    const people = [...room.players.values()];
    expect(people.filter((p) => p.bot)).toHaveLength(3);
    const me = people.find((p) => !p.bot);
    expect(me.role).toBe('operative');
    expect(me.team).toBe(room.game.startingTeam);
    expect(room.game.phase).not.toBe('finished');

    // The turn line names who is acting; when the clue comes it tells this player what to find.
    await expect(page.locator('#turn-banner')).not.toBeEmpty();
    const gameProblems = await checkAllSizes(page, 'game');

    // First tap selects (and shows the badge), the second guesses.
    await expect(page.locator('#submit-guess-btn')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#turn-banner')).toContainText('Your turn');
    const index = await page.evaluate(() => [...document.querySelectorAll('.board .card')].findIndex((card) => !card.classList.contains('revealed')));
    const card = page.locator('.board .card').nth(index);
    await card.click();
    await expect(card.locator('.card-guess-badge')).toBeVisible();
    await expect(page.locator('#turn-banner')).toContainText('again');
    const guessProblems = await checkAllSizes(page, 'guess');
    await card.click();
    await expect.poll(() => room.game.board[index].revealed).toBe(true);

    expect(await playUntilFinished(page)).toBe(true);
    await expect(page.locator('#result-stamp')).toBeVisible();
    const won = room.game.winner === me.team;
    await expect(page.locator('#result-stamp .stamp-title')).toHaveText(won ? 'Mission accomplished' : 'Mission failed');
    await expect(page.locator('#result-stamp .stamp-tally')).toHaveText(room.game.winner === 'red' ? '1 – 0' : '0 – 1');
    const finishedProblems = await checkAllSizes(page, 'finished');
    await page.locator('#result-stamp').click();
    await expect(page.locator('#result-stamp')).toHaveCount(0);
    await expect(page.locator('#rematch-btn')).toHaveText('Play again');

    // Harder bots for the next round, then play it as the spymaster.
    await page.locator('.result-skill button', { hasText: 'hard' }).click();
    await expect.poll(() => [...room.players.values()].filter((p) => p.bot).every((p) => p.skill === 'hard')).toBe(true);
    await page.locator('#role-rematch-btn').click();
    await expect.poll(() => room.game.phase !== 'finished' && me.role).toBe('spymaster');
    expect([...room.players.values()].filter((p) => p.team === me.team && p.role === 'spymaster')).toHaveLength(1);
    await expect(page.locator('#hint-word-input')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#turn-banner')).toContainText('Your turn');
    const spymasterProblems = await checkAllSizes(page, 'spymaster');

    // Phones keep players and chat in a sheet instead of below the board.
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
    await page.locator('#people-btn').click();
    await expect(page.locator('#sheet-teams')).toBeVisible();
    await expect(page.locator('#chat-input')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sheet-teams')).toBeHidden();

    expect([...homeProblems, ...gameProblems, ...guessProblems, ...finishedProblems, ...spymasterProblems]).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test('a friends room seats people on teams at once and the start fills empty seats with bots', async ({ browser }) => {
  const host = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await host.goto(`${origin}/murmur/?lang=tr`);
    await expect(host.locator('#quick-play-btn')).toContainText('Hemen oyna');
    await host.goto(`${origin}/murmur/?lang=en`);
    await host.locator('#room-action-btn').click();
    await expect(host.locator('#room-panel')).toBeVisible();
    const code = await host.evaluate(() => JSON.parse(localStorage.getItem('murmur.session.v1')).code);
    await guest.goto(`${origin}/murmur/room/${code}`);
    await guest.locator('#room-action-btn').click();
    await expect(guest.locator('#room-panel')).toBeVisible();
    const room = ctx.rooms.get(code);
    await expect.poll(() => [...room.players.values()].map((p) => `${p.team}:${p.role}`).sort().join(',')).toBe('blue:operative,red:operative');
    await expect(host.locator('.readiness-note')).toContainText('Red spymaster');
    await expect(host.locator('.readiness-note')).toContainText('Blue spymaster');
    const lobbyProblems = [...await checkAllSizes(host, 'lobby host'), ...await checkAllSizes(guest, 'lobby guest')];
    await host.locator('#start-game-btn').click();
    await expect.poll(() => Boolean(room.game)).toBe(true);
    expect([...room.players.values()].filter((p) => p.bot).map((p) => `${p.team}:${p.role}`).sort()).toEqual(['blue:spymaster', 'red:spymaster']);
    await expect(guest.locator('.board .card:not(.placeholder)')).toHaveCount(25);
    expect(lobbyProblems).toEqual([]);
  } finally {
    await host.close();
    await guest.close();
  }
});

// A line that can go dead without closing (a NAT that forgot the connection, a
// Wi-Fi hiccup): bytes simply stop, both ways, until it comes back.
async function deadline(target) {
  let dead = false;
  const sockets = new Set();
  const server = net.createServer((client) => {
    const up = net.connect(target, '127.0.0.1');
    for (const s of [client, up]) { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => { client.destroy(); up.destroy(); }); }
    client.on('data', (chunk) => { if (!dead) up.write(chunk); });
    up.on('data', (chunk) => { if (!dead) client.write(chunk); });
    client.on('end', () => up.end()); up.on('end', () => client.end());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, set(value) { dead = value; }, close() { for (const s of sockets) s.destroy(); server.close(); } };
}

test('a dead line shows Reconnecting and the seat comes back by itself', async ({ browser }) => {
  const line = await deadline(port);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`http://127.0.0.1:${line.port}/murmur/`);
    await page.locator('#quick-play-btn').click();
    await expect(page.locator('.board .card:not(.placeholder)')).toHaveCount(25);
    const code = await page.evaluate(() => JSON.parse(localStorage.getItem('murmur.session.v1')).code);
    line.set(true);
    const lostAt = Date.now();
    await expect(page.locator('#net-banner')).toContainText('Reconnecting', { timeout: 15_000 });
    const noticedMs = Date.now() - lostAt;
    expect(noticedMs).toBeLessThan(12_000);
    line.set(false);
    await expect(page.locator('#net-banner')).toHaveCount(0, { timeout: 20_000 });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('murmur.session.v1')).code)).toBe(code);
    await expect(page.locator('#connection-dot')).toHaveClass(/online/);
    test.info().annotations.push({ type: 'dead line', description: `noticed after ${noticedMs} ms` });
  } finally {
    await page.close();
    line.close();
  }
});

test('a congested line (1.2-2.4 s round trips) connects, plays and does not drop the connection', async ({ browser }) => {
  test.setTimeout(150_000);
  const linePort = 20000 + Math.floor(Math.random() * 20000);
  const line = await lagline({ port: linePort, target: port, oneWay: [600, 1200], loss: 0.01 });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  let sockets = 0;
  page.on('websocket', () => { sockets += 1; });
  try {
    const started = Date.now();
    await page.goto(`http://127.0.0.1:${linePort}/murmur/`, { timeout: 90_000 });
    await page.locator('#quick-play-btn').click({ timeout: 60_000 });
    await expect(page.locator('.board .card:not(.placeholder)')).toHaveCount(25, { timeout: 60_000 });
    const dealtMs = Date.now() - started;
    await expect(page.locator('#submit-guess-btn')).toBeVisible({ timeout: 60_000 });
    const index = await page.evaluate(() => [...document.querySelectorAll('.board .card')].findIndex((card) => !card.classList.contains('revealed')));
    await page.locator('.board .card').nth(index).click();
    await page.locator('.board .card').nth(index).click();
    await expect(page.locator('.board .card').nth(index)).toHaveClass(/revealed/, { timeout: 30_000 });
    // Quiet for a while on the slow line: the watchdog must not tear the connection down.
    const before = sockets;
    await page.waitForTimeout(20_000);
    expect(sockets - before).toBe(0);
    await expect(page.locator('#net-banner')).toHaveCount(0);
    test.info().annotations.push({ type: 'congested line', description: `board after ${dealtMs} ms` });
  } finally {
    await page.close();
    line.close();
  }
});
