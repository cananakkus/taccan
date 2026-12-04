// Quick play, auto-seating, filling empty seats with bots, the bot skill
// switch, rounds won, the watchdog ping and Turkish names on bot clues.
const test = require('node:test'), assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { createApp } = require('../backend/server');
const { restoreRooms } = require('../backend/state-persistence');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function boot(options = {}) {
  const app = createApp({ restoreState: false, corsOrigin: '*', botDelayScale: 0.01, ...options });
  await new Promise((r) => app.httpServer.listen(0, '127.0.0.1', r));
  app.base = 'http://127.0.0.1:' + app.httpServer.address().port;
  app.clients = [];
  app.connect = async () => { const s = io(app.base, { transports: ['websocket'], forceNew: true, reconnection: false }); app.clients.push(s); s.on('state:full', (st) => { s.state = st; }); await new Promise((r) => s.once('connect', r)); return s; };
  app.stop = async () => { app.clients.forEach((c) => c.disconnect()); app.bots.close(); for (const t of app.phaseTimers.values()) clearTimeout(t); await new Promise((r) => app.io.close(r)); clearInterval(app.cleanupInterval); };
  return app;
}
const ack = (s, event, payload) => new Promise((resolve) => s.timeout(3000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'timeout' } : res)));
async function until(fn, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (fn()) return true; return false; }

test('quick play deals a board at once: the person is an operative on the side that starts, bots fill the rest', async () => {
  const app = await boot();
  try {
    for (const skill of ['easy', 'hard']) {
      const me = await app.connect();
      const res = await ack(me, 'room:create', { name: 'Ada', bots: skill });
      assert.equal(res.ok, true);
      const room = app.rooms.get(res.roomCode);
      assert.ok(room.game, 'the board is dealt');
      const people = [...room.players.values()];
      const ada = people.find((p) => !p.bot);
      assert.equal(ada.role, 'operative');
      assert.equal(ada.team, room.game.startingTeam, "the person's side moves first");
      const bots = people.filter((p) => p.bot);
      assert.deepEqual(bots.map((p) => `${p.team === ada.team ? 'mine' : 'theirs'}:${p.role}`).sort(), ['mine:spymaster', 'theirs:operative', 'theirs:spymaster']);
      assert.ok(bots.every((p) => p.skill === skill));
      assert.equal(room.botSkill, skill);
      await until(() => me.state?.game?.phase === 'guess');
      // A bot clue carries its Turkish name for Turkish screens.
      assert.equal(room.game.hint.bot, true);
      assert.equal(typeof room.game.hint.tr, 'string');
      assert.ok(room.game.hint.tr.length > 1);
    }
    const bad = await app.connect();
    assert.equal((await ack(bad, 'room:create', { bots: 'impossible' })).ok, false);
  } finally { await app.stop(); }
});

test('people joining a friends room are seated on the smaller side; start fills every empty seat with bots', async () => {
  const app = await boot();
  try {
    const host = await app.connect(), b = await app.connect(), c = await app.connect();
    const { roomCode } = await ack(host, 'room:create', { name: 'Ada' });
    const room = app.rooms.get(roomCode);
    assert.deepEqual([room.players.get(host.state.me.sessionId).team, room.players.get(host.state.me.sessionId).role], ['red', 'operative']);
    assert.equal(room.game, null, 'a friends room waits in the lobby');
    await ack(b, 'room:join', { code: roomCode, name: 'Bo' });
    await ack(c, 'room:join', { code: roomCode, name: 'Cy' });
    const team = (s) => room.players.get(s.state.me.sessionId).team;
    await until(() => b.state && c.state);
    assert.equal(team(b), 'blue');
    assert.equal(team(c), 'red');
    // Cy becomes red spymaster: only blue's spymaster is missing.
    assert.equal((await ack(c, 'role:set', { role: 'spymaster', team: 'red' })).ok, true);
    assert.equal((await ack(b, 'game:start', {})).ok, false, 'only the host starts');
    assert.equal((await ack(host, 'game:start', {})).ok, true);
    const bots = [...room.players.values()].filter((p) => p.bot);
    assert.deepEqual(bots.map((p) => `${p.team}:${p.role}`), ['blue:spymaster']);
    // A rematch after a round refills a seat someone left.
    room.game.phase = 'finished';
    room.game.winner = 'red';
    assert.equal((await ack(b, 'room:leave', {})).ok, true);
    assert.equal((await ack(host, 'game:rematch', { mode: 'same_teams' })).ok, true);
    assert.deepEqual([...room.players.values()].filter((p) => p.bot).map((p) => `${p.team}:${p.role}`).sort(), ['blue:operative', 'blue:spymaster']);
  } finally { await app.stop(); }
});

test('the host sets every bot to one skill between rounds; it is kept with the room', async () => {
  const app = await boot();
  try {
    const host = await app.connect(), guest = await app.connect();
    const res = await ack(host, 'room:create', { name: 'Ada', bots: 'normal' });
    const room = app.rooms.get(res.roomCode);
    await ack(guest, 'room:join', { code: res.roomCode, name: 'Bo' });
    assert.equal((await ack(host, 'room:bot_skill', { skill: 'hard' })).error, 'Change bots between rounds.');
    room.game.phase = 'finished';
    assert.equal((await ack(guest, 'room:bot_skill', { skill: 'hard' })).ok, false, 'only the host');
    assert.equal((await ack(host, 'room:bot_skill', { skill: 'nightmare' })).ok, false);
    assert.equal((await ack(host, 'room:bot_skill', { skill: 'hard' })).ok, true);
    assert.ok([...room.players.values()].filter((p) => p.bot).every((p) => p.skill === 'hard'));
    await until(() => host.state?.room.botSkill === 'hard');
    // Saved and restored with the room.
    const saved = JSON.parse(JSON.stringify([{ ...room, players: [...room.players.values()], game: null }]));
    assert.equal(restoreRooms(saved).get(res.roomCode).botSkill, 'hard');
  } finally { await app.stop(); }
});

test('rounds won are counted per colour, follow a team swap, and reach every client', async () => {
  const app = await boot();
  try {
    const host = await app.connect();
    const res = await ack(host, 'room:create', { name: 'Ada', bots: 'normal' });
    const room = app.rooms.get(res.roomCode);
    const ada = [...room.players.values()].find((p) => !p.bot);
    // Ada guesses the assassin: her side loses.
    await until(() => room.game.phase === 'guess' && room.game.currentTeam === ada.team, 8000);
    const assassin = room.game.board.find((card) => card.color === 'assassin');
    assert.equal((await ack(host, 'turn:guess', { index: assassin.index })).ok, true);
    const mine = ada.team, other = mine === 'red' ? 'blue' : 'red';
    assert.deepEqual(room.tally, { red: other === 'red' ? 1 : 0, blue: other === 'blue' ? 1 : 0 });
    await until(() => host.state?.room.tally?.[other] === 1);
    assert.equal((await ack(host, 'game:rematch', { mode: 'swap_teams' })).ok, true);
    assert.equal(ada.team, other, 'Ada changed colour');
    assert.deepEqual([room.tally[mine], room.tally[other]], [1, 0], 'the win follows the bots that won it to their new colour');
  } finally { await app.stop(); }
});

test('the watchdog ping is answered, also before joining a room', async () => {
  const app = await boot();
  try {
    const s = await app.connect();
    const res = await ack(s, 'net:ping', {});
    assert.equal(res.ok, true);
    assert.equal(typeof res.now, 'number');
  } finally { await app.stop(); }
});
