const { test, expect } = require('@playwright/test');
const { createApp } = require('../../backend/server');
const { io } = require('socket.io-client');

let ctx;
let origin;
const clients = [];
test.beforeAll(async () => {
  // These flows seat every role by hand; redo.spec.js covers the start filling seats with bots.
  ctx = createApp({ corsOrigin: '*', restoreState: false, fillBots: false });
  await new Promise(resolve => ctx.httpServer.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${ctx.httpServer.address().port}`;
});
test.afterAll(async () => {
  for (const client of clients) client.disconnect();
  for (const timer of ctx.phaseTimers.values()) clearTimeout(timer);
  for (const timer of ctx.mvpTimers.values()) clearTimeout(timer);
  clearInterval(ctx.cleanupInterval);
  await new Promise(resolve => ctx.io.close(resolve));
});

async function openPlayer(browser, code) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.testSoundTones = [];
    const OriginalAudio = window.AudioContext;
    window.AudioContext = class extends OriginalAudio {
      createOscillator() {
        const oscillator = super.createOscillator();
        const originalStart = oscillator.start.bind(oscillator);
        oscillator.start = (...args) => { window.testSoundTones.push(oscillator.frequency.value); return originalStart(...args); };
        return oscillator;
      }
    };
    window.voiceConnections = [];
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Original {
      constructor(config) { super(config); window.voiceConnections.push(this); }
    };
  });
  await page.goto(`${origin}/murmur/`);
  await page.locator('#join-panel input').first().fill(code ? 'Guest' : 'Host');
  if (code) {
    await page.locator('.code-field').fill(code);
    await page.locator('#room-action-btn').click();
  } else {
    await page.locator('#room-action-btn').click();
  }
  await expect(page.locator('#room-panel')).toBeVisible();
  return page;
}

// On phones the rosters live in the players & chat sheet during a game.
async function openRoster(page) {
  const button = page.locator('#people-btn');
  if (await button.isVisible() && !(await page.locator('#room-panel.people-open').count())) await button.click();
}

async function session(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('murmur.session.v1')));
}

async function receivedAudio(page) {
  return page.evaluate(async () => {
    let bytes = 0;
    for (const pc of window.voiceConnections) {
      const stats = await pc.getStats();
      stats.forEach(row => {
        if (row.type === 'inbound-rtp' && row.kind === 'audio') bytes += row.bytesReceived;
      });
    }
    return bytes;
  });
}

test('voice sends audio both ways, respects mute, and can rejoin after disconnect', async ({ browser }) => {
  const host = await openPlayer(browser);
  await host.setViewportSize({ width: 390, height: 844 });
  const hostSession = await session(host);
  const guest = await openPlayer(browser, hostSession.code);
  const errors = [];
  for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message));
  try {
    const headerHeight = await host.locator('.bottom-bar').evaluate(el => el.getBoundingClientRect().height);
    await host.locator('#voice-join-btn').click();
    await expect(host.locator('#voice-join-btn')).toHaveClass(/in-voice/);
    expect(await host.locator('.bottom-bar').evaluate(el => el.getBoundingClientRect().height)).toBe(headerHeight);
    await expect(host.locator('#voice-noise-btn')).toBeVisible();
    await expect(host.locator('#voice-controls-btn')).toHaveCount(0);
    await expect(host.locator('#voice-peer-list')).toHaveCount(0);
    await expect(guest.locator('#red-team-list .player-voice')).toHaveCount(1);
    await expect(host.locator('.navbar-brand')).toHaveText('MURMUR');
    await guest.locator('#voice-join-btn').click();
    for (const page of [host, guest]) {
      for (const [width, height] of [[1280, 720], [390, 844], [844, 390]]) {
        await page.setViewportSize({ width, height });
        expect(await page.locator('.bottom-bar button:visible').evaluateAll(buttons => buttons.every(button => button.getBoundingClientRect().height === 36))).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await expect(page.locator('#score-bar')).toHaveCount(0);
      }
    }
    await expect.poll(() => receivedAudio(host), { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => receivedAudio(guest), { timeout: 15000 }).toBeGreaterThan(0);
    for (const page of [host, guest]) {
      await expect.poll(() => page.evaluate(async () => {
        let energy = 0;
        for (const pc of window.voiceConnections) {
          const stats = await pc.getStats();
          stats.forEach(row => { if (row.type === 'inbound-rtp') energy += row.totalAudioEnergy || 0; });
        }
        return energy;
      }), { timeout: 15000 }).toBeGreaterThan(0);
      await expect.poll(() => page.locator('#voice-audio-container audio').evaluateAll(elements => elements.length > 0 && elements.every(audio => !audio.paused))).toBe(true);
    }
    await expect(host.locator('#voice-mute-btn')).toBeVisible();
    await host.locator('#voice-mute-btn').click();
    await expect.poll(() => host.evaluate(() => {
      const connected = window.voiceConnections.filter(pc => pc.connectionState === 'connected');
      return connected.length > 0 && connected.every(pc => pc.getSenders().every(sender => !sender.track || !sender.track.enabled));
    })).toBe(true);
    const player = ctx.rooms.get(hostSession.code).players.get(hostSession.sessionId);
    ctx.io.sockets.sockets.get(player.socketId).conn.close();
    await expect(host.locator('#voice-join-btn')).not.toHaveClass(/in-voice/);
    await expect.poll(() => player.connected).toBe(true);
    await host.locator('#voice-join-btn').click();
    await expect.poll(() => host.evaluate(() => window.voiceConnections.filter(pc => pc.connectionState === 'connected').length), { timeout: 15000 }).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await host.close();
    await guest.close();
  }
});

async function emit(client, event, payload) {
  const response = await client.timeout(5000).emitWithAck(event, payload);
  expect(response.ok, response.error).toBe(true);
  return response;
}

for (const width of [390, 1280]) {
  test(`both spymasters see only the active turn clue at width ${width}`, async ({ browser }) => {
    const host = await openPlayer(browser);
    await host.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
    const hostSession = await session(host);
    const guest = await openPlayer(browser, hostSession.code);
    await guest.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
    const room = ctx.rooms.get(hostSession.code);
    // Assign roles through the visible team controls.
    async function role(page, team) {
      await page.locator(`.lobby-spymaster[data-team="${team}"] .spymaster-vacancy`).first().click();
    }
    try {
      await host.locator('[data-panel="settings"]').click();
      await expect(host.locator('#sheet-settings')).toBeVisible();
      await host.locator('#sheet-settings .panel-close').click();
      await expect(host.locator('#sheet-settings')).not.toBeVisible();
      await expect(host.locator('#start-game-btn')).toBeVisible();
      await expect(host.locator('#sheet-feed')).toBeVisible();
      await expect(host.locator('#board')).toHaveCount(0);
      await expect(host.locator('#score-bar')).toHaveCount(0);
      await host.locator('#chat-input').fill('Ready to play');
      await host.locator('#chat-form button').click();
      await expect(guest.locator('#feed-entries')).toContainText('Ready to play');
      expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await role(host, 'red');
      await role(guest, 'blue');
      for (const page of [host, guest]) {
        await expect(page.locator('.team-red .is-spymaster .team-player-name')).toHaveText('Host');
        await expect(page.locator('.team-blue .is-spymaster .team-player-name')).toHaveText('Guest');
      }
      const chatHeight = await host.locator('#sheet-feed').evaluate(el => el.getBoundingClientRect().height);
      for (let i = 0; i < 8; i++) {
        await host.locator('#chat-input').fill(`Message ${i}: ${'A longer message to exercise scrolling. '.repeat(3)}`);
        await host.locator('#chat-form button').click();
      }
      await expect(guest.locator('#feed-entries .feed-name.red').last()).toHaveText('Host:');
      expect(await host.locator('#sheet-feed').evaluate(el => el.getBoundingClientRect().height)).toBe(chatHeight);
      for (const page of [host, guest]) await page.locator('#feed-entries').evaluate(el => { el.scrollTop = 0; });
      await host.locator('#chat-input').fill('Newest message must be visible');
      await host.locator('#chat-form button').click();
      for (const page of [host, guest]) {
        await expect(page.locator('#feed-entries .feed-text').last()).toHaveText('Newest message must be visible');
        await expect.poll(() => page.locator('#feed-entries').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
      }


      await host.locator('#start-game-btn').click();
      await expect.poll(() => room.game?.phase).toBe('hint');
      await expect(host.locator('#score-bar')).toBeVisible();
      const scoreLayout = await host.evaluate(() => ({
        navbarBottom: document.querySelector('.bottom-bar').getBoundingClientRect().bottom,
        markerTop: document.querySelector('.score-battle').getBoundingClientRect().top,
        markerBottom: document.querySelector('.score-battle').getBoundingClientRect().bottom,
        stripBottom: document.querySelector('.top-bar').getBoundingClientRect().bottom,
      }));
      expect(scoreLayout.markerTop).toBeGreaterThanOrEqual(scoreLayout.navbarBottom);
      expect(scoreLayout.markerBottom).toBeLessThanOrEqual(scoreLayout.stripBottom);
      const boardHeights = await Promise.all([host, guest].map(page => page.locator('#board').evaluate(el => el.getBoundingClientRect().height)));
      if (width === 1280) {
        const layout = await host.evaluate(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const left = rect('#sheet-teams'), board = rect('#board'), right = rect('#sheet-feed');
          return { left: left.x, leftEnd: left.right, boardStart: board.x, boardEnd: board.right, rightStart: right.x, rightEnd: right.right, topDifference: Math.abs(left.top - right.top), heightDifference: Math.abs(left.height - right.height), height: left.height, viewport: innerWidth };
        });
        expect(layout.left).toBeGreaterThanOrEqual(8);
        expect(layout.leftEnd).toBeLessThan(layout.boardStart);
        expect(layout.boardEnd).toBeLessThan(layout.rightStart);
        expect(layout.rightEnd).toBeLessThanOrEqual(layout.viewport - 8);
        expect(layout.topDifference).toBeLessThanOrEqual(1);
        expect(layout.heightDifference).toBeLessThanOrEqual(1);
        expect(layout.height).toBeGreaterThan(500);
      }


      for (const page of [host, guest]) {
        await expect(page.locator('.spymaster-roster')).toContainText(['Host', 'Guest']);
        await expect(page.locator('#sheet-teams .team-player-name')).toHaveCount(2);
        await expect(page.locator('.team-red .is-spymaster .team-player-name')).toHaveText('Host');
        await expect(page.locator('.team-blue .is-spymaster .team-player-name')).toHaveText('Guest');
      }
      const first = room.game.currentTeam === 'red' ? host : guest;
      const second = first === host ? guest : host;
      expect(await first.locator('.controls-strip').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      expect(await first.locator('#hint-section').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      expect(await first.locator('#hint-count-input').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(22);
      await first.locator('#hint-word-input').fill('galactic');
      await first.locator('#hint-form button[type="submit"]').click();
      await expect(second.locator('#hint-display')).toBeVisible();
      await expect(second.locator('#hint-display')).toContainText('GALACTIC');
      await expect(second.locator('#hint-display')).toContainText('guesses left');
      expect(await second.locator('.clue-word').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
      expect(await second.locator('.card-front .card-word').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);

      const operative = io(origin, { transports: ['websocket'], reconnection: false });
      clients.push(operative);
      await new Promise(resolve => operative.on('connect', resolve));
      await emit(operative, 'room:join', { code: room.code, name: 'Operative' });
      await emit(operative, 'team:set', { team: room.game.currentTeam });
      const endingTeam = room.game.currentTeam;
      await openRoster(first);
      await first.locator(`.team-${endingTeam} .operative-join-target`).click();
      await first.locator('#end-turn-btn').click();
      await expect(first.locator('#confirm-overlay')).toBeHidden();
      await expect(second.locator('#hint-word-input')).toBeVisible();
      await first.locator(`.clue-slot[data-team="${endingTeam}"] .spymaster-vacancy`).click();
      await expect(second.locator('#hint-display')).not.toContainText('GALACTIC');
      await expect(second.locator('#feed-entries')).toContainText('GALACTIC');
      await second.locator('#hint-word-input').fill('oceanic');
      await second.locator('#hint-form button[type="submit"]').click();
      for (const page of [host, guest]) {
        await expect(page.locator('#hint-display')).not.toContainText('GALACTIC');
        await expect(page.locator('#hint-display')).toContainText('OCEANIC');
        expect(Math.abs(await page.locator('#board').evaluate(el => el.getBoundingClientRect().height) - boardHeights[page === host ? 0 : 1])).toBeLessThanOrEqual(1);

        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(page.locator('#board')).toBeInViewport({ ratio: 1 });
        if (width === 1280) {
          expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
          await expect(page.locator('#chat-input')).toBeInViewport({ ratio: 1 });
        }

        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        // Phones: the game needs no scrolling; chat is one tap away in the players sheet.
        if (width !== 1280) expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
        await expect(page.locator('#voice-join-btn')).toBeInViewport();
      }
      // Team changes must work during an active guessing turn without resetting it.
      const switchingSession = await session(second);
      const otherTeam = room.game.currentTeam === 'red' ? 'blue' : 'red';
      const beforeSwitch = JSON.stringify(room.game);
      await expect(second.locator('#manage-roles-btn')).toHaveCount(0);
      await openRoster(second);
      await expect(second.locator(`.team-${otherTeam} .team-head h3`)).toContainText(otherTeam === 'red' ? 'Red' : 'Blue');
      await openRoster(second);
      await second.locator(`.team-${otherTeam} .team-player-name`).first().click();
      await expect.poll(() => room.players.get(switchingSession.sessionId).team).toBe(otherTeam);
      await expect.poll(() => room.players.get(switchingSession.sessionId).role).toBe('operative');
      await expect(second.locator('.team-player-item.is-spymaster').filter({ hasText: second === host ? 'Host' : 'Guest' })).toHaveCount(0);
      await expect(second.locator(`.team-${otherTeam} .team-player-name`).filter({ hasText: second === host ? 'Host' : 'Guest' })).toHaveText(second === host ? 'Host' : 'Guest');
      expect(JSON.stringify(room.game)).toBe(beforeSwitch);
      const vacantTeam = room.game.currentTeam;
      await second.locator(`.clue-slot[data-team="${vacantTeam}"] .spymaster-vacancy`).click();
      await expect.poll(() => room.players.get(switchingSession.sessionId).role).toBe('spymaster');
      await openRoster(second);
      await expect(second.locator(`.team-${vacantTeam} .team-player-item.is-spymaster`).filter({ hasText: second === host ? 'Host' : 'Guest' })).toBeVisible();
      await expect(second.locator(`.clue-slot[data-team="${vacantTeam}"] .spymaster-vacancy`)).toHaveCount(0);

      await openRoster(second);
      await second.locator(`.team-${room.game.currentTeam} .operative-join-target`).last().click();
      await openRoster(second);
      await expect(second.locator(`.team-${room.game.currentTeam} .operative-join-target`)).toHaveAttribute('aria-pressed', 'true');
      await second.keyboard.press('Escape');
      await second.evaluate(() => window.scrollTo(0, 0));
      await expect(second.locator('#submit-guess-btn')).toBeInViewport({ ratio: 1 });
      await expect(second.locator('#guess-section')).not.toContainText('Click a card to mark');
      const team = room.game.currentTeam;
      const remaining = room.game.remaining[team];
      const card = room.game.board.find(card => card.color === team && !card.revealed);
      const tile = second.locator('#board > button').nth(card.index);
      await tile.click();
      await second.locator('#submit-guess-btn').click();
      await expect(tile).toHaveClass(/revealed/);
      await expect(second.locator('.feed-guess').last()).toHaveClass(new RegExp(team));
      await expect(tile.locator('.card-word')).toHaveCount(1);
      await expect(tile.locator('.card-inner')).toHaveCSS('transform', 'none');
      await expect(second.locator(`.status-score.${team}`)).toHaveText(`${remaining - 1} words left`);
      await expect(second.locator('.spectator-btn')).toHaveCount(0);
      await openRoster(second);
      await second.locator('.spectator-roster .operative-join-target').click();
      await expect.poll(() => room.players.get(switchingSession.sessionId).role).toBe('spectator');
      await expect.poll(() => room.players.get(switchingSession.sessionId).team).toBe('none');
      await openRoster(second);
      await expect(second.locator('.spectator-roster .operative-join-target')).toHaveAttribute('aria-pressed', 'true');



    } finally {
      await host.close();
      await guest.close();
    }
  });
}

test('small phone keeps Turkish labels, lobby actions, and voice controls accessible', async ({ browser }) => {
  const page = await openPlayer(browser);
  try {
    await page.locator('[data-panel="settings"]').click();
    await page.locator('#sheet-settings .language-switch button').last().click();
    await page.locator('#sheet-settings .panel-close').click();
    for (const viewport of [{ width: 1280, height: 600 }, { width: 1366, height: 768 }, { width: 390, height: 664 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(viewport);
      const rolesFit = await page.locator('.lobby-team-actions button').evaluateAll(buttons => buttons.every(button => {
        const role = button.getBoundingClientRect();
        const card = button.closest('.team-panel').getBoundingClientRect();
        return role.top >= card.top && role.bottom <= card.bottom && role.left >= card.left && role.right <= card.right;
      }));
      expect(rolesFit, `Role controls fit at ${viewport.width} × ${viewport.height}`).toBe(true);
      await expect(page.locator('.lobby-intro')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
      for (const selector of ['#start-game-btn', '#chat-input', '#red-team-list .team-player-item']) {
        await expect(page.locator(selector)).toBeInViewport({ ratio: 1 });
      }
    }
    await page.setViewportSize({ width: 320, height: 740 });
    expect(await page.locator('.bottom-bar').evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(90);
    await expect(page.locator('#start-game-btn')).toBeVisible();
    await expect(page.locator('[data-panel="settings"]')).toBeInViewport({ ratio: 1 });
    await page.locator('#voice-join-btn').click();
    await expect(page.locator('#voice-mute-btn')).toBeVisible();
    await page.locator('#voice-mute-btn').click();
    await expect(page.locator('#voice-mute-btn')).toHaveClass(/muted/);
    await page.locator('#chat-input').scrollIntoViewIfNeeded();
    await expect(page.locator('#voice-mute-btn')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await page.close();
  }
});

test('crowded and uneven teams keep headings, actions and spectators accessible', async ({ browser }) => {
  const host = await openPlayer(browser);
  const { code } = await session(host);
  const crowd = [];
  try {
    // Everyone joins on a team now; the host and the last two watch.
    await host.locator('.spectator-roster .operative-join-target').click({ force: true });
    await expect(host.locator('.spectator-roster .operative-join-target')).toHaveAttribute('aria-pressed', 'true');
    for (let i = 0; i < 16; i++) {
      const client = io(origin, { transports: ['websocket'], reconnection: false });
      crowd.push(client); clients.push(client);
      await new Promise(resolve => client.on('connect', resolve));
      await emit(client, 'room:join', { code, name: `Alexandria Longname ${i}` });
      if (i < 14) {
        await emit(client, 'team:set', { team: i < 10 ? 'red' : 'blue' });
        await emit(client, 'role:set', { role: i === 0 || i === 10 ? 'spymaster' : 'operative' });
      } else await emit(client, 'role:set', { role: 'spectator' });
    }
    await expect(host.locator('.spectator-roster .team-head h3')).toHaveText('Spectators');
    await expect(host.locator('.spectator-roster .roster-count')).toHaveText('3');
    for (const width of [1280, 390]) {
      await host.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
      await host.locator('#start-game-btn').scrollIntoViewIfNeeded();
      await expect(host.locator('#start-game-btn')).toBeInViewport({ ratio: 1 });
      const fits = await host.locator('#start-game-btn').evaluate(el => {
        const action = el.getBoundingClientRect();
        const panel = document.querySelector('#sheet-teams').getBoundingClientRect();
        return action.bottom <= panel.bottom && action.top >= panel.top;
      });
      expect(fits).toBe(true);
      expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await host.locator('#red-team-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
      await expect(host.locator('#red-team-list li').last()).toBeInViewport();
      await host.locator('#red-team-list li').last().focus();
      await expect(host.locator('#red-team-list li').last().locator('.team-player-name')).toHaveCSS('white-space', 'normal');
    }
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.locator('#start-game-btn').click();
    await expect(host.locator('#manage-roles-btn')).toHaveCount(0);
    await expect(host.locator('#chat-input')).toBeInViewport({ ratio: 1 });
    await expect(host.locator('.team-red .roster-count')).toHaveText('10');
    await expect(host.locator('.team-blue .roster-count')).toHaveText('4');
    await expect(host.locator('.team-red .team-head h3')).toHaveText('Red Team');
    await expect(host.locator('.team-blue .team-head h3')).toHaveText('Blue Team');
    await expect(host.locator('.roster-title')).toHaveCount(0);
    const rosterSizes = () => host.locator('#sheet-teams .team-panel, #sheet-teams .spectator-roster').evaluateAll(els => els.map(el => el.getBoundingClientRect().height));
    const beforeSpectators = await rosterSizes();
    for (const client of crowd.slice(1, 9)) await emit(client, 'role:set', { role: 'spectator' });
    await expect(host.locator('.spectator-roster .roster-count')).toHaveText('11');
    expect(await rosterSizes()).toEqual(beforeSpectators);
    expect(await host.locator('.spectator-roster ul').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await host.locator('.spectator-roster ul').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(host.locator('.spectator-roster li').last()).toBeInViewport();

    await host.locator('[data-panel="settings"]').click();
    await host.locator('#sheet-settings .language-switch button').last().click();
    await host.locator('#sheet-settings .panel-close').click();
    for (const width of [1280, 390, 320]) {
      await host.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
      await host.evaluate(() => window.scrollTo(0, 0));
      await expect(host.locator('#manage-roles-btn')).toHaveCount(0);
      await expect(host.locator('[data-panel="settings"]')).toBeInViewport({ ratio: 1 });
      await expect(host.locator('#leave-room-btn')).toBeInViewport({ ratio: 1 });
      expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Viewport width: ${width}`).toBe(true);
      await expect(host.locator('.words-remaining').first()).toContainText('kelime kaldı');
      const size = await host.locator('.words-remaining').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      expect(size).toBeGreaterThanOrEqual(18);
      expect(await host.locator('.words-remaining').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
    }
    await host.locator('#voice-join-btn').click();
    await expect(host.locator('#voice-join-btn')).toHaveClass(/in-voice/);

    await expect(host.locator('#voice-noise-btn')).toBeInViewport({ ratio: 1 });
    await expect(host.locator('#voice-mute-btn')).toBeInViewport({ ratio: 1 });
    await expect(host.locator('#voice-controls-btn')).toHaveCount(0);
    expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    for (const client of crowd) { if (client.connected) await emit(client, 'room:leave', {}); client.disconnect(); }
    await host.close();
  }
});

test('revealed words use their card colours and finished turns clear the summary', async ({ browser }) => {
  const page = await openPlayer(browser);
  const { code } = await session(page);
  const room = ctx.rooms.get(code);
  const peers = [];
  try {
    for (const [name, team, role] of [['Clue giver', 'red', 'spymaster'], ['Guesser', 'blue', 'operative']]) {
      const peer = io(origin, { transports: ['websocket'], reconnection: false });
      peers.push(peer); clients.push(peer);
      await new Promise(resolve => peer.on('connect', resolve));
      await emit(peer, 'room:join', { code, name });
      await emit(peer, 'team:set', { team });
      await emit(peer, 'role:set', { role });
    }
    await page.locator('#start-game-btn').click();
    await expect.poll(() => room.game?.phase).toBe('hint');
    for (const color of ['red', 'blue', 'neutral', 'assassin']) {
      if (room.game.phase === 'guess') await emit(peers[1], 'turn:end', {});
      for (const peer of peers) await emit(peer, 'team:set', { team: room.game.currentTeam });
      await emit(peers[0], 'turn:hint_submit', { word: 'testclueabcd', count: 3 });
      await expect(page.locator('#hint-display')).toContainText('TESTCLUEABCD');
      const card = room.game.board.find(card => card.color === color && !card.revealed);
      const previousRedShare = await page.locator('#score-bar-red').evaluate(el => parseFloat(el.style.width));
      await emit(peers[1], 'turn:guess', { index: card.index });
      const entry = page.locator('.feed-guess').last();
      await expect(entry).toHaveClass(new RegExp(`\\b${color}\\b`));
      const redShare = await page.locator('#score-bar-red').evaluate(el => parseFloat(el.style.width));
      const blueShare = await page.locator('#score-bar-blue').evaluate(el => parseFloat(el.style.width));
      expect(redShare + blueShare).toBeCloseTo(100);
      if (color === 'red') expect(redShare).toBeGreaterThan(previousRedShare);
      else if (color === 'blue') expect(redShare).toBeLessThan(previousRedShare);
      else expect(redShare).toBe(previousRedShare);

      if (color === 'red' || color === 'blue') {
        const expected = await page.locator(`.clue-slot[data-team="${color}"]`).evaluate(el => getComputedStyle(el).color);
        await expect(entry.locator('.feed-text')).toHaveCSS('color', expected);
      }
      if (room.game.phase !== 'guess') await expect(page.locator('#hint-display')).not.toContainText('TESTCLUEABCD');
    }
    await expect.poll(() => room.game.phase).toBe('finished');
    await expect(page.locator('#feed-entries')).toContainText('TESTCLUEABCD');
  } finally {
    for (const peer of peers) peer.disconnect();
    await page.close();
  }
});

test('new invites preserve unrelated sessions and refresh rejoins the chosen room', async ({ browser }) => {
  const first = await openPlayer(browser);
  const second = await openPlayer(browser);
  try {
    const original = await session(first);
    const target = await session(second);
    await first.goto(`${origin}/murmur/room/${target.code}/`);
    await expect(first.locator('#join-panel')).toBeVisible();
    await expect(first.locator('.code-field')).toHaveValue(target.code);
    expect(await session(first)).toEqual(original);
    await first.locator('#room-action-btn').click();
    await expect(first.locator('#room-code strong')).toHaveText(target.code);
    const joined = await session(first);
    expect(joined.code).toBe(target.code);
    expect(joined.sessionId).not.toBe(original.sessionId);
    await first.reload();
    await expect(first.locator('#room-panel')).toBeVisible();
    expect(await session(first)).toEqual(joined);
    await expect(second.locator('#sheet-teams .team-player-name', { hasText: 'Host' })).toHaveCount(2);
  } finally {
    await first.close();
    await second.close();
  }
});

test('one room action switches between creation and joining, including Enter', async ({ browser }) => {
  const host = await openPlayer(browser);
  const hostSession = await session(host);
  const guest = await browser.newPage();
  try {
    await guest.goto(`${origin}/murmur/`);
    await expect(guest).toHaveTitle(/Murmur/);
    const action = guest.locator('#room-action-btn');
    // One quick-play button (bots) and one room action that creates or joins.
    await expect(guest.locator('.join-form button')).toHaveCount(2);
    await expect(guest.locator('#quick-play-btn')).toContainText('Play now');
    await expect(action).toHaveText('Create Room');
    await guest.locator('.code-field').fill('    ');
    await expect(action).toHaveText('Create Room');
    const missingCode = ['AAAA', 'BBBB', 'CCCC'].find(code => !ctx.rooms.has(code));
    await guest.locator('.code-field').fill(missingCode);
    await expect(action).toHaveText('Join Room');
    const roomCount = ctx.rooms.size;
    await guest.locator('.code-field').press('Enter');
    await expect(guest.locator('.toast')).toContainText('Room not found');
    expect(ctx.rooms.size).toBe(roomCount);
    await guest.locator('.code-field').fill('');
    await expect(action).toHaveText('Create Room');
    await guest.locator('.code-field').fill(hostSession.code.toLowerCase());
    await guest.locator('.code-field').press('Enter');
    await expect(guest.locator('#room-panel')).toBeVisible();
    expect((await session(guest)).code).toBe(hostSession.code);
  } finally {
    await host.close();
    await guest.close();
  }
});

test('positive hints, synchronized guesses, refresh and rematch work through the UI', async ({ browser }) => {
  const host = await openPlayer(browser);
  const hostSession = await session(host);
  const guest = await openPlayer(browser, hostSession.code);
  const room = ctx.rooms.get(hostSession.code);
  try {
    await host.locator('.lobby-spymaster[data-team="red"] .spymaster-vacancy').click();
    await guest.locator('.team-red .operative-join-target').click();
    await host.locator('#start-game-btn').click();
    await expect.poll(() => room.game?.phase).toBe('hint');
    const team = room.game.currentTeam;
    if (team === 'blue') {
      await host.locator('.clue-slot[data-team="blue"] .spymaster-vacancy').click();
      await guest.locator('.team-blue .operative-join-target').click();
    }
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.screenshot({ path: '/tmp/murmur-patterns-desktop.png' });
    await host.setViewportSize({ width: 390, height: 844 });
    await host.screenshot({ path: '/tmp/murmur-patterns-phone.png' });
    await host.setViewportSize({ width: 844, height: 390 });
    await host.screenshot({ path: '/tmp/murmur-patterns-landscape.png' });
    await expect(host.locator('#board')).toBeInViewport({ ratio: 1 });
    await expect(host.locator('#hint-word-input')).toBeInViewport({ ratio: 1 });
    await host.locator('.stepper-btn-down').click();
    await expect(host.locator('#hint-count-input')).toHaveValue('1');
    await host.locator('#hint-word-input').fill('linkedclue');
    await host.locator('#hint-count-input').fill('0');
    await host.locator('#hint-form button[type="submit"]').click();
    expect(room.game.phase).toBe('hint');
    await host.locator('#hint-count-input').fill('1');
    await host.locator('#hint-form button[type="submit"]').click();
    await expect(guest.locator('#hint-display .has-hint')).toContainText('LINKEDCLUE');
    for (const page of [host, guest]) await expect.poll(() => page.evaluate(() => window.testSoundTones.filter(frequency => frequency === 784).length)).toBe(1);
    await guest.setViewportSize({ width: 844, height: 390 });
    await expect(guest.locator('#board')).toBeInViewport({ ratio: 1 });
    await expect(guest.locator('#submit-guess-btn')).toBeInViewport({ ratio: 1 });
    await expect(guest.locator('#end-turn-btn')).toBeInViewport({ ratio: 1 });
    const ownCard = room.game.board.find(card => card.color === team);
    const ownButton = guest.locator('#board > button').nth(ownCard.index);
    const guestId = (await session(guest)).sessionId;
    // A tap selects and marks the card for the team; Escape lets go of it; the mark follows the selection.
    await ownButton.click();
    await expect.poll(() => room.game.marksByCard[ownCard.index].has(guestId)).toBe(true);
    await expect(ownButton).toHaveClass(/selected-for-guess/);
    await expect(ownButton).toHaveAttribute('aria-pressed', 'true');
    await expect(ownButton.locator('.card-guess-badge')).toBeVisible();
    await guest.keyboard.press('Escape');
    await expect.poll(() => room.game.marksByCard[ownCard.index].has(guestId)).toBe(false);
    await expect(ownButton).not.toHaveClass(/selected-for-guess/);
    await expect(guest.locator('#submit-guess-btn')).toBeDisabled();
    const otherCard = room.game.board.find(card => card.index !== ownCard.index);
    await guest.locator('#board > button').nth(otherCard.index).click();
    await ownButton.click();
    await expect.poll(() => room.game.marksByCard[ownCard.index].has(guestId)).toBe(true);
    await expect.poll(() => room.game.marksByCard[otherCard.index].has(guestId)).toBe(false);
    expect(room.game.board[ownCard.index].revealed).toBe(false);
    await expect(ownButton).toHaveClass(/selected-for-guess/);
    await guest.locator('#submit-guess-btn').click();
    for (const page of [host, guest]) await expect(page.locator('#board > button').nth(ownCard.index)).toHaveClass(/revealed/);
    expect(room.game.guessesRemaining).toBe(1);
    await expect(host.locator('#board > button').nth(ownCard.index).locator('.card-opened-mark')).toHaveText('◆');
    await expect(guest.locator('.card-opened-mark')).toHaveCount(0);
    for (const page of [host, guest]) {
      expect(await page.evaluate(() => window.testSoundTones.filter(frequency => frequency === 784).length)).toBe(1);
    }
    const guestSession = await session(guest);
    await guest.reload();
    await expect(guest.locator('#hint-display')).toContainText('LINKEDCLUE');
    expect(await session(guest)).toEqual(guestSession);
    await expect(guest.locator('#board > button').nth(ownCard.index)).toHaveClass(/revealed/);
    const assassin = room.game.board.find(card => card.color === 'assassin');
    await guest.locator('#board > button').nth(assassin.index).click();
    await guest.locator('#submit-guess-btn').click();
    await expect(host.locator('#rematch-btn')).toBeVisible();
    await expect(guest.locator('#rematch-btn')).not.toBeVisible();
    const oldGameId = room.game.id;
    const matchId = room.game.matchId;
    await host.locator('#rematch-btn').click();
    await expect.poll(() => room.game.id).not.toBe(oldGameId);
    expect(room.game.matchId).toBe(matchId);
    expect(room.game.roundNumber).toBe(2);
    await expect(guest.locator('#board > button.revealed')).toHaveCount(0);
    await expect(guest.locator('#board > button.keycard')).toHaveCount(0);
    for (const [width, height] of [[1280, 720], [390, 844], [844, 390]]) {
      await guest.setViewportSize({ width, height });
      expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await guest.locator('#board').scrollIntoViewIfNeeded();
      await expect(guest.locator('#board')).toBeInViewport();
    }
  } finally {
    await host.close();
    await guest.close();
  }
});
