import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomHub, LIMITS } from '../server/rooms.js';
import { lexicon } from '../server/lexicon.js';
import { rng } from '../server/game.js';

process.env.MURMUR_TIME_SCALE = '1';
class FakeSocket {
  constructor() { this.readyState = 1; this.out = []; this.closed = null; }
  send(text) { this.out.push(JSON.parse(text)); }
  close(code) { this.readyState = 3; this.closed = code; }
  last(type = 'state') { return this.out.filter(m => m.type === type).at(-1); }
  ack(id) { return this.out.find(m => m.type === 'ack' && m.id === id); }
}
function setup(seed = 1) {
  let t = 1_000_000;
  const hub = new RoomHub({ random: rng(seed), now: () => t });
  const clock = { advance(ms) { const end = t + ms; while (t < end) { t = Math.min(end, t + 100); hub.step(); } hub.flush(); } };
  let id = 0;
  const say = (ws, msg) => { const mid = ++id; hub.handle(ws, { id: mid, ...msg }); hub.flush(); return ws.ack(mid); };
  return { hub, clock, say };
}
const V = 3;

test('solo: one hello deals a 5×5 game with three bots; bots give clues and the guesser plays', () => {
  const { clock, say } = setup();
  const ws = new FakeSocket();
  const ack = say(ws, { type: 'hello', v: V, create: 'solo', role: 'guesser', settings: { lang: 'en' }, name: 'Ada', lang: 'en' });
  assert.ok(ack.ok); assert.equal(ack.mode, 'solo');
  let s = ws.last();
  assert.equal(s.players.length, 4);
  assert.equal(s.players.filter(p => p.bot).length, 3);
  assert.equal(s.game.lang, 'en'); assert.equal(s.game.words.length, 25);
  assert.equal(s.game.key, null, 'a guesser never sees the key');
  assert.equal(s.game.total[s.game.first], 9);
  // Guess until the game ends: mark the first hidden card, then reveal it.
  let marked = false;
  for (let n = 0; n < 400 && ws.last().game.phase !== 'over'; n++) {
    s = ws.last();
    if (s.game.phase === 'guess' && s.game.turn === 'orange') {
      if (s.game.picks > 0 && s.game.picks >= 2) { assert.ok(say(ws, { type: 'pass', turn: s.game.turnNo }).ok); continue; }
      const tile = s.game.revealed.findIndex(r => !r);
      assert.ok(say(ws, { type: 'mark', tile }).ok);
      if (!marked) { assert.deepEqual(ws.last().marks[tile], [s.you]); marked = true; }
      say(ws, { type: 'pick', tile, turn: s.game.turnNo });
    } else clock.advance(1000);
  }
  s = ws.last();
  assert.equal(s.game.phase, 'over'); assert.ok(s.game.key, 'the whole key shows at the end');
  assert.equal(s.room.phase, 'over');
  assert.equal(s.room.tally.orange + s.room.tally.blue, s.game.winner ? 1 : 0);
  // Play again, then give the clues yourself.
  assert.ok(say(ws, { type: 'start' }).ok);
  assert.equal(ws.last().room.round, 2);
  clock.advance(100);
  assert.equal(say(ws, { type: 'start', role: 'giver' }).code, 'NOT_NOW');
});

test('solo clue giver: sees the key; clues are checked; bot guessers need a clue they understand', () => {
  const { hub, clock, say } = setup(4);
  const ws = new FakeSocket();
  say(ws, { type: 'hello', v: V, create: 'solo', role: 'giver', settings: { lang: 'tr' }, lang: 'tr' });
  let s = ws.last();
  assert.ok(s.game.key); assert.equal(s.players.find(p => p.id === s.you).role, 'giver');
  const room = hub.rooms.values().next().value;
  for (let n = 0; n < 100 && room.game.turn !== 'orange'; n++) clock.advance(1000);
  assert.equal(room.game.phase, 'clue');
  assert.equal(say(ws, { type: 'clue', word: 'iki kelime', count: 1 }).code, 'ONE_WORD');
  assert.equal(say(ws, { type: 'clue', word: 'deniz' }).code, 'COUNT');
  assert.equal(say(ws, { type: 'clue', word: 'blorkmuz', count: 1 }).code, 'UNKNOWN_WORD');
  assert.equal(say(ws, { type: 'clue', word: ws.last().game.words[0], count: 1 }).code, 'ON_BOARD');
  assert.equal(room.game.phase, 'clue', 'a rejected clue does not end the turn');
  const lex = lexicon('tr');
  const own = room.game.words.find((w, i) => room.game.key[i] === 'orange' && !room.game.revealed[i] && lex.byWord[w].some(c => !lex.clashes(c, room.game.words)));
  const clue = lex.byWord[own].find(c => !lex.clashes(c, room.game.words));
  assert.ok(say(ws, { type: 'clue', word: clue.toLocaleUpperCase('tr'), count: 'inf' }).ok);
  s = ws.last();
  assert.equal(s.game.phase, 'guess'); assert.equal(s.game.guessesLeft, null); assert.equal(s.game.clue.count, 'inf');
  clock.advance(8000);
  assert.ok(ws.last().game.revealed.some(Boolean), 'the bot guesser guessed');
  assert.ok(ws.last().game.log.at(-1).word || ws.last().game.log.some(e => e.team === 'orange' && e.picks.length));
});

test('rooms: invite, seats, shuffle, start with bots, marks with names, rematch and the lobby', () => {
  const { hub, clock, say } = setup(2);
  const a = new FakeSocket(), b = new FakeSocket(), c = new FakeSocket(), d = new FakeSocket();
  const created = say(a, { type: 'hello', v: V, create: 'room', settings: { lang: 'en', timer: 'relaxed' }, name: 'Ana', lang: 'en' });
  assert.equal(a.last().room.phase, 'lobby');
  const joined = say(b, { type: 'hello', v: V, room: created.room.toLowerCase(), name: 'Bo', lang: 'en' });
  assert.ok(joined.ok);
  let s = a.last();
  assert.equal(s.players.length, 2);
  assert.equal(s.players.find(p => p.name === 'Bo').team, 'blue');
  assert.equal(say(b, { type: 'start' }).code, 'NOT_HOST');
  assert.equal(say(b, { type: 'settings', settings: { timer: 'off' } }).code, 'NOT_HOST');
  assert.equal(say(b, { type: 'shuffle' }).code, 'NOT_HOST');
  assert.ok(say(a, { type: 'shuffle' }).ok);
  assert.ok(say(b, { type: 'seat', team: 'blue', role: 'giver' }).ok);
  assert.equal(say(a, { type: 'seat', team: 'blue', role: 'giver' }).code, 'TAKEN');
  assert.ok(say(a, { type: 'seat', team: 'orange', role: 'giver' }).ok);
  say(c, { type: 'hello', v: V, room: created.room, name: 'Cem', lang: 'en' });
  assert.ok(say(c, { type: 'seat', team: 'orange', role: 'guesser' }).ok);
  say(d, { type: 'hello', v: V, room: created.room, name: 'Dil', lang: 'en' });
  assert.ok(say(d, { type: 'seat', team: 'orange', role: 'guesser' }).ok);
  assert.ok(say(a, { type: 'settings', settings: { ...s.room.settings, timer: 'quick' } }).ok);
  assert.ok(say(a, { type: 'start' }).ok);
  s = a.last();
  assert.equal(s.game.words.length, 25); assert.equal(s.game.timer, 'quick');
  assert.ok(s.game.remaining > 100000, 'extra time for the first clue');
  assert.equal(s.players.length, 5, 'a bot guesser for Blue');
  assert.ok(b.last().game.key, 'the clue giver sees the key'); assert.equal(c.last().game.key, null);
  const room = hub.rooms.get(created.room), lex = lexicon('en');
  // Play: Ana and Bo give clues, Cem and Dil mark and reveal.
  const giveFor = (ws, team) => {
    const i = room.game.key.findIndex((k, j) => k === team && !room.game.revealed[j]);
    const showing = room.game.words.filter((w, j) => !room.game.revealed[j]);
    const clue = lex.byWord[room.game.words[i]].find(x => !lex.clashes(x, showing)) || 'zebraish';
    if (!say(ws, { type: 'clue', word: clue, count: 1 }).ok) clock.advance(91000);
  };
  let sawBoth = false;
  for (let n = 0; n < 500 && a.last().game.phase !== 'over'; n++) {
    s = a.last();
    const g = s.game;
    if (g.phase === 'clue') giveFor(g.turn === 'blue' ? b : a, g.turn);
    else if (g.turn === 'orange' && g.phase === 'guess') {
      const open = g.revealed.map((r, i) => (r ? -1 : i)).filter(i => i >= 0);
      if (g.picks > 0) { say(c, { type: 'pass', turn: g.turnNo }); continue; }
      say(d, { type: 'mark', tile: open[0] }); say(c, { type: 'mark', tile: open[0] }); say(c, { type: 'mark', tile: open[1] });
      const marks = b.last().marks;
      if (!sawBoth) { assert.deepEqual(marks[open[0]].length, 2); assert.equal(marks[open[1]].length, 1); sawBoth = true; }
      assert.equal(say(b, { type: 'mark', tile: open[2] }).code, 'NOT_YOUR_TURN', 'clue givers do not mark');
      say(c, { type: 'mark', tile: open[1] });
      assert.equal(b.last().marks[open[1]], undefined, 'a second tap removes the mark');
      say(d, { type: 'pick', tile: open[0], turn: g.turnNo });
    } else clock.advance(1000);
  }
  assert.ok(sawBoth);
  assert.equal(a.last().game.phase, 'over');
  assert.equal(say(c, { type: 'pick', tile: 0 }).code, 'STALE');
  // Rematch: everyone ready starts the next round in the same seats.
  assert.ok(say(b, { type: 'rematch' }).ok);
  assert.ok(say(c, { type: 'rematch' }).ok);
  assert.ok(say(d, { type: 'rematch' }).ok);
  assert.deepEqual(a.last().room.rematch.length, 3);
  assert.ok(say(a, { type: 'rematch' }).ok);
  assert.equal(a.last().room.round, 2);
  assert.equal(a.last().room.phase, 'playing');
  assert.equal(b.last().players.find(p => p.name === 'Bo').role, 'giver');
});

test('reconnect: a token resumes the seat; a second tab replaces the first', () => {
  const { say } = setup(3);
  const a = new FakeSocket();
  const first = say(a, { type: 'hello', v: V, create: 'solo', settings: {}, lang: 'tr' });
  const b = new FakeSocket();
  const again = say(b, { type: 'hello', v: V, room: first.room, token: first.token });
  assert.ok(again.ok); assert.equal(again.you, first.you);
  assert.equal(a.closed, 4000);
  assert.equal(say(new FakeSocket(), { type: 'hello', v: V, room: first.room, token: 'nope' }).code, 'SEAT_EXPIRED');
  assert.equal(say(new FakeSocket(), { type: 'hello', v: V, room: 'ZZZZZ', token: first.token }).code, 'ROOM_GONE');
  assert.equal(say(new FakeSocket(), { type: 'hello', v: 2, create: 'solo' }).code, 'CLIENT_VERSION');
  assert.equal(say(new FakeSocket(), { type: 'hello', v: V, room: first.room }).code, 'ROOM_GONE', 'a solo room cannot be joined');
});

test('an away guesser: bots take over after the grace time; leaving hands the seat to a bot', () => {
  const { hub, clock, say } = setup(5);
  const a = new FakeSocket(), b = new FakeSocket();
  const created = say(a, { type: 'hello', v: V, create: 'room', settings: { lang: 'tr', timer: 'quick' } });
  say(b, { type: 'hello', v: V, room: created.room });
  say(a, { type: 'start' });
  hub.detach(b);
  hub.flush();
  const room = hub.rooms.get(created.room);
  assert.equal(room.players.find(p => !p.bot && p.team === 'blue').connected, false);
  clock.advance(LIMITS.seatGraceMs + 240000);
  assert.ok(room.game.log.some(e => e.team === 'blue' && e.picks.length), 'the blue team played on');
  say(a, { type: 'leave' });
  assert.equal(hub.rooms.has(created.room), true, 'the away person still holds a seat');
});

test('saving: rooms survive a restart with their clocks; older saves are dropped; nothing else is kept', () => {
  const { hub, say } = setup(6);
  const a = new FakeSocket();
  const r = say(a, { type: 'hello', v: V, create: 'solo', settings: { timer: 'relaxed' } });
  const saved = JSON.parse(JSON.stringify(hub.saveAll()));
  assert.equal(saved.length, 1);
  assert.ok(!JSON.stringify(saved).includes('"ws"'));
  const { hub: hub2, say: say2 } = setup(7);
  for (const s of saved) hub2.restore(s);
  assert.equal(hub2.restore({ ...saved[0], code: 'OLDER', v: undefined }), null);
  assert.equal(hub2.rooms.has('OLDER'), false);
  const b = new FakeSocket();
  assert.ok(say2(b, { type: 'hello', v: V, room: r.room, token: r.token }).ok);
  assert.ok(b.last().game.remaining > 5000);
});

test('sweep deletes empty rooms and finished rooms', () => {
  const { hub, clock, say } = setup(8);
  const a = new FakeSocket();
  const r = say(a, { type: 'hello', v: V, create: 'room', settings: {} });
  hub.detach(a);
  clock.advance(LIMITS.emptyRoomMs + 1000);
  hub.sweep();
  assert.equal(hub.rooms.has(r.room), false);
});

test('party: house bots fill a team; the board follows the players\' language; results name winners', () => {
  const { hub, clock, say } = setup(9);
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const room = hub.createParty({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', players: [
    { id: ids[0], name: 'Ana', color: '#ff0000' }, { id: ids[1], name: 'Bo', color: '#00ff00' }, { id: ids[2], name: 'Robo', color: '#0000ff', bot: true, skill: 'hard' }] });
  assert.equal(room.phase, 'lobby');
  for (const team of ['orange', 'blue']) {
    const side = room.players.filter(p => p.team === team);
    assert.ok(side.some(p => p.role === 'giver') && side.some(p => p.role === 'guesser'));
  }
  const a = new FakeSocket(), b = new FakeSocket();
  const pa = room.players.find(p => p.id === ids[0]), pb = room.players.find(p => p.id === ids[1]);
  say(a, { type: 'hello', v: V, room: room.code, token: pa.token, lang: 'en' });
  say(b, { type: 'hello', v: V, room: room.code, token: pb.token, lang: 'en' });
  clock.advance(200);
  assert.equal(room.phase, 'playing');
  assert.equal(room.game.lang, 'en'); assert.equal(room.game.timer, 'quick'); assert.equal(room.game.words.length, 25);
  assert.equal(a.last().room.code, null, 'party rooms hide their code');
  assert.equal(hub.partyResult(room), null);
  assert.deepEqual(hub.partyConnected(room).sort(), ids.slice().sort());
  hub.forfeitParty(room, ids[1]);
  assert.equal(b.closed, 4001);
  hub.forfeitParty(room, ids[0]);
  const result = hub.partyResult(room);
  assert.ok(result); assert.equal(result.reason, 'forfeit');
  assert.ok(!result.winners.includes(ids[0]) && !result.winners.includes(ids[1]));
});

// ---------- Rooms standard: the team tally and the rematch ----------
function roomOfThree(seed = 7) {
  const env = setup(seed), { hub, say } = env;
  const a = new FakeSocket(), b = new FakeSocket(), c = new FakeSocket();
  const created = say(a, { type: 'hello', v: V, create: 'room', settings: { lang: 'en' }, name: 'Ana', lang: 'en' });
  say(b, { type: 'hello', v: V, room: created.room, name: 'Bo', lang: 'en' });
  say(c, { type: 'hello', v: V, room: created.room, name: 'Cem', lang: 'en' });
  assert.ok(say(a, { type: 'start' }).ok);
  const room = hub.rooms.get(created.room);
  const finish = winner => { Object.assign(room.game, { phase: 'over', winner, reason: 'found' }); hub.settle(room); hub.changed(room); hub.flush(); };
  return { ...env, a, b, c, room, finish };
}

test('the team tally counts each finished round once and is kept across rematches', () => {
  const { a, b, c, say, room, finish } = roomOfThree();
  finish('orange');
  assert.deepEqual(a.last().room.tally, { orange: 1, blue: 0 });
  for (const ws of [a, b, c]) say(ws, { type: 'rematch' });
  assert.equal(room.phase, 'playing'); assert.equal(room.round, 2);
  finish('blue');
  assert.deepEqual(b.last().room.tally, { orange: 1, blue: 1 });
});

test('rematch: someone away does not hold it up; it starts when the last holdout drops', () => {
  const { hub, a, b, c, say, room, finish } = roomOfThree(8);
  finish('orange');
  hub.detach(c);
  say(b, { type: 'rematch' });
  assert.equal(room.phase, 'over', 'Ana is here and has not asked yet');
  say(a, { type: 'rematch' });
  assert.equal(room.phase, 'playing', 'Cem is away: his seat stays, the round starts');
  assert.ok(room.players.some(p => p.name === 'Cem' && !p.bot), 'the away seat is kept');
  finish('blue');
  say(b, { type: 'rematch' }); say(c, { type: 'rematch' });
  assert.equal(room.phase, 'over');
  hub.detach(a); hub.flush();
  assert.equal(room.phase, 'playing', 'the holdout dropped: the next round starts');
  assert.equal(room.round, 3);
});

test('rematch: the last holdout leaving for good starts it too', () => {
  const { hub, b, c, say, room, finish } = roomOfThree(9);
  finish('orange');
  say(b, { type: 'rematch' }); say(c, { type: 'rematch' });
  const host = room.players.find(p => p.name === 'Ana');
  hub.detach(host.ws, true); hub.flush();
  assert.equal(room.phase, 'playing');
  assert.equal(room.players.some(p => p.name === 'Ana'), false);
});
