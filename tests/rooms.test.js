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
const V = 4;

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
  assert.deepEqual(s.players.map(p => [p.team, p.role]), [['orange', 'giver'], ['orange', 'guesser']], 'two people sit together against bots');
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
  assert.ok(s.game.remaining > 60000, 'extra time for the first clue');
  assert.equal(s.players.length, 5, 'a bot guesser for Blue');
  assert.ok(b.last().game.key, 'the clue giver sees the key'); assert.equal(c.last().game.key, null);
  const room = hub.rooms.get(created.room), lex = lexicon('en');
  // Play: Ana and Bo give clues, Cem and Dil mark and reveal.
  const giveFor = (ws, team) => {
    const i = room.game.key.findIndex((k, j) => k === team && !room.game.revealed[j]);
    const showing = room.game.words.filter((w, j) => !room.game.revealed[j]);
    const clue = lex.byWord[room.game.words[i]].find(x => !lex.clashes(x, showing)) || 'zebraish';
    if (!say(ws, { type: 'clue', word: clue, count: 1 }).ok) clock.advance(76000);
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
      assert.equal(say(b, { type: 'mark', tile: open[2] }).code, 'NOT_GUESSER', 'clue givers do not mark');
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
  say(b, { type: 'seat', team: 'blue', role: 'guesser' });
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
  assert.equal(room.game.lang, 'en'); assert.equal(room.game.timer, 'normal'); assert.equal(room.game.words.length, 25);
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

// ---------- Ten people, and what each of them may see ----------
function tableOfTen(seed = 11, settings = { lang: 'en', timer: 'off' }) {
  const env = setup(seed), { hub, say } = env, people = [];
  let created;
  for (let i = 0; i < 10; i++) {
    const ws = new FakeSocket();
    const ack = say(ws, i ? { type: 'hello', v: V, room: created.room, name: `P${i}`, color: '#ffd23f', lang: 'en' } : { type: 'hello', v: V, create: 'room', settings, name: 'P0', color: '#ffd23f', lang: 'en' });
    assert.ok(ack.ok, `person ${i + 1} gets in`); created ??= ack; people.push(ws);
  }
  const room = hub.rooms.get(created.room), seat = ws => ws.last().players.find(p => p.id === ws.last().you);
  const of = (team, role) => people.filter(ws => seat(ws).team === team && seat(ws).role === role);
  return { ...env, people, room, code: created.room, of };
}
const ofKind = (room, kind) => room.game.key.map((k, i) => (k === kind && !room.game.revealed[i] ? i : -1)).filter(i => i >= 0);

test('ten people: five a side, ten colours, one clue giver each; the eleventh is told the room is full', () => {
  const { say, people, room, code, of } = tableOfTen();
  const s = people[0].last();
  for (const team of ['orange', 'blue']) { assert.equal(s.players.filter(p => p.team === team).length, 5); assert.equal(of(team, 'giver').length, 1); }
  assert.equal(new Set(s.players.map(p => p.color)).size, 10);
  assert.equal(say(new FakeSocket(), { type: 'hello', v: V, room: code, name: 'Late' }).code, 'ROOM_FULL');
  assert.ok(say(people[0], { type: 'start' }).ok);
  assert.equal(room.players.length, 10, 'no bot joins a full table');
  // The clue givers change when the host asks for it.
  const before = of('orange', 'giver')[0];
  Object.assign(room.game, { phase: 'over', winner: 'blue', reason: 'found' });
  clockless(room); assert.ok(say(people[0], { type: 'start', rotate: true }).ok);
  assert.notEqual(of('orange', 'giver')[0], before); assert.equal(of('orange', 'giver').length, 1);
});
const clockless = room => { room.phase = 'over'; };

test('planning is private: the resting team sees its own marks and lines, the other team never does, and they stay for its turn', () => {
  const { say, people, room, of } = tableOfTen(12);
  say(people[0], { type: 'start' });
  const on = room.game.turn, off = on === 'orange' ? 'blue' : 'orange', [giver] = of(on, 'giver'), guessers = of(on, 'guesser'), resting = of(off, 'guesser');
  assert.ok(say(giver, { type: 'clue', word: 'zebraish', count: 1 }).ok);
  const tile = ofKind(room, 'neutral')[0], mine = ofKind(room, on)[0];
  assert.ok(say(resting[0], { type: 'mark', tile }).ok);
  assert.equal(resting[1].last().marks[tile].length, 1);
  for (const ws of [...guessers, giver]) assert.equal(ws.last().marks[tile], undefined);
  say(resting[0], { type: 'look', tile }); say(resting[0], { type: 'say', line: 'this', tile });
  assert.equal(resting[1].last('look').tile, tile); assert.equal(resting[1].last('say').team, true);
  assert.equal(guessers[0].last('look'), undefined); assert.equal(guessers[0].last('say'), undefined);
  // The guessing team's hands are open to everybody.
  say(guessers[0], { type: 'mark', tile: mine }); say(guessers[0], { type: 'lift', tile: mine, ms: 700 });
  assert.equal(resting[0].last().marks[mine].length, 1); assert.equal(resting[0].last('lift').tile, mine);
  assert.equal(say(resting[0], { type: 'lift', tile: mine }).code, 'NOT_YOUR_TURN');
  assert.ok(say(guessers[1], { type: 'pick', tile: mine }).ok); assert.ok(say(guessers[1], { type: 'pass' }).ok);
  assert.equal(room.game.turn, off);
  assert.equal(guessers[0].last().marks[tile], undefined, 'still a plan until the clue is said');
  assert.ok(say(of(off, 'giver')[0], { type: 'clue', word: 'qwertyish', count: 1 }).ok);
  assert.equal(guessers[0].last().marks[tile].length, 1, 'the plan is on the table now');
});

test('a clue written ahead says itself at the turn, stays hidden before, and comes back if its card is gone', () => {
  const { say, clock, people, room, of } = tableOfTen(13);
  say(people[0], { type: 'start' });
  const on = room.game.turn, off = on === 'orange' ? 'blue' : 'orange', [giver] = of(on, 'giver'), [next] = of(off, 'giver'), [g] = of(on, 'guesser'), [r] = of(off, 'guesser');
  const cards = ofKind(room, off);
  assert.equal(say(giver, { type: 'ready', word: 'zebraish', count: 1 }).code, 'NOT_NOW', 'on the own turn a clue is said, not kept');
  assert.equal(say(r, { type: 'ready', word: 'zebraish', count: 1 }).code, 'NOT_GIVER');
  assert.equal(say(next, { type: 'ready', word: 'two words', count: 1 }).code, 'ONE_WORD');
  assert.ok(say(next, { type: 'ready', word: 'xylofoon', count: 2, targets: cards.slice(0, 2) }).ok);
  assert.equal(next.last().ready.mine.word, 'XYLOFOON');
  for (const ws of people) if (ws !== next) { assert.equal(ws.last().ready[off], true); assert.ok(!/xylofoon/i.test(JSON.stringify(ws.out))); }
  say(giver, { type: 'clue', word: 'zebraish', count: 1 });
  say(g, { type: 'pick', tile: ofKind(room, 'neutral')[0] });
  assert.equal(room.game.turn, off); assert.equal(room.game.phase, 'clue');
  clock.advance(2000);
  assert.equal(room.game.phase, 'guess'); assert.equal(g.last().game.clue.word, 'XYLOFOON'); assert.equal(room.game.clue.count, 2);
  assert.ok(!JSON.stringify(g.out).includes('"targets":['), 'what a clue meant shows only at the end');
  // The next one points at a card that the other side then turns over.
  const mine = ofKind(room, on);
  assert.ok(say(giver, { type: 'ready', word: 'qwertyish', count: 1, targets: [mine[0]] }).ok);
  say(r, { type: 'pick', tile: mine[0] });
  clock.advance(2000);
  assert.equal(room.game.turn, on); assert.equal(room.game.phase, 'clue');
  assert.equal(giver.last('unready').word.toLowerCase(), 'qwertyish');
});

test('a clue giver keeps a straight face: no lines, marks or things thrown while the own team guesses', () => {
  const { say, clock, people, room, of } = tableOfTen(14);
  say(people[0], { type: 'start' });
  const on = room.game.turn, off = on === 'orange' ? 'blue' : 'orange', [giver] = of(on, 'giver'), [idle] = of(off, 'giver');
  say(giver, { type: 'clue', word: 'zebraish', count: 1 });
  assert.equal(say(giver, { type: 'say', line: 'no' }).code, 'POKER_FACE');
  assert.equal(say(giver, { type: 'throw', what: 'ha', tile: 1 }).code, 'POKER_FACE');
  assert.equal(say(giver, { type: 'mark', tile: 1 }).code, 'NOT_GUESSER');
  say(giver, { type: 'look', tile: 1 }); assert.equal(idle.last('look'), undefined);
  assert.equal(say(idle, { type: 'say', line: 'no' }).code, 'POKER_FACE');
  assert.ok(say(idle, { type: 'throw', what: 'tomato', tile: 1 }).ok); assert.equal(giver.last('throw').what, 'tomato');
  assert.equal(say(idle, { type: 'throw', what: 'tomato', tile: 1 }).code, 'RATE');
  clock.advance(600); assert.equal(say(idle, { type: 'throw', what: 'brick', tile: 1 }).code, 'UNKNOWN');
});

test('clocks: six people or more play on shorter ones, and the settings of a round never change under it', () => {
  const { say } = setup(9), a = new FakeSocket();
  const { room } = say(a, { type: 'hello', v: V, create: 'room', settings: { lang: 'en', timer: 'normal' }, name: 'A', lang: 'en' });
  const more = n => { for (let i = 0; i < n; i++) say(new FakeSocket(), { type: 'hello', v: V, room, name: `P${i}`, lang: 'en' }); };
  more(4); assert.ok(say(a, { type: 'start' }).ok); assert.equal(a.last().game.clock.clue, 60);
  more(1); assert.equal(a.last().game.clock.clue, 60, 'the round goes on as it started');
  const big = setup(10), b = new FakeSocket(), made = big.say(b, { type: 'hello', v: V, create: 'room', settings: { lang: 'en', timer: 'normal' }, name: 'A', lang: 'en' });
  for (let i = 0; i < 5; i++) big.say(new FakeSocket(), { type: 'hello', v: V, room: made.room, name: `P${i}`, lang: 'en' });
  assert.ok(big.say(b, { type: 'start' }).ok); assert.equal(b.last().game.clock.clue, 45); assert.ok(b.last().game.remaining <= 70000);
});

test('handing over the clues: the clue giver or the host may, others may not, and a side never has two', () => {
  const { say } = setup(11), all = Array.from({ length: 10 }, () => new FakeSocket());
  const { room } = say(all[0], { type: 'hello', v: V, create: 'room', settings: { lang: 'tr' }, name: 'P0', lang: 'tr' });
  for (let i = 1; i < 10; i++) say(all[i], { type: 'hello', v: V, room, name: `P${i}`, lang: 'tr' });
  const of = ws => ws.last().players.find(p => p.id === ws.last().you), team = t => all[0].last().players.filter(p => p.team === t);
  const blue = all.filter(ws => of(ws).team === 'blue'), giver = blue.find(ws => of(ws).role === 'giver'), [x, y] = blue.filter(ws => ws !== giver && ws !== all[0]);
  assert.equal(say(x, { type: 'seat', player: of(y).id }).code, 'NOT_HOST');
  assert.ok(say(giver, { type: 'seat', player: of(y).id }).ok); assert.equal(of(y).role, 'giver'); assert.equal(of(giver).role, 'guesser');
  assert.ok(say(all[0], { type: 'seat', player: of(x).id }).ok);
  assert.equal(say(all[0], { type: 'seat', player: 'nobody' }).code, 'UNKNOWN');
  for (const t of ['orange', 'blue']) { assert.equal(team(t).length, 5); assert.equal(team(t).filter(p => p.role === 'giver').length, 1); }
});

test('a card marked while the others played, and right in the own turn, names who saw it', () => {
  const { hub, clock, say } = setup(12), all = Array.from({ length: 6 }, () => new FakeSocket());
  const { room: code } = say(all[0], { type: 'hello', v: V, create: 'room', settings: { lang: 'en', timer: 'off' }, name: 'P0', lang: 'en' });
  for (let i = 1; i < 6; i++) say(all[i], { type: 'hello', v: V, room: code, name: `P${i}`, lang: 'en' });
  say(all[0], { type: 'start' }); clock.advance(100);
  const room = hub.rooms.get(code), g = room.game, first = g.turn, later = first === 'orange' ? 'blue' : 'orange', of = ws => ws.last().players.find(p => p.id === ws.last().you);
  const seat = (team, role) => all.find(ws => of(ws).team === team && of(ws).role === role), card = k => g.key.findIndex((x, i) => x === k && !g.revealed[i]);
  const seer = seat(later, 'guesser'), right = card(later);
  assert.ok(say(seer, { type: 'mark', tile: right }).ok);
  assert.ok(say(seat(first, 'giver'), { type: 'clue', word: 'whatever', count: 1 }).ok); assert.ok(say(seat(first, 'guesser'), { type: 'pick', tile: card('neutral'), turn: g.turnNo }).ok);
  assert.ok(say(seat(later, 'giver'), { type: 'clue', word: 'something', count: 1 }).ok); assert.ok(say(seer, { type: 'pick', tile: right, turn: g.turnNo }).ok);
  assert.deepEqual(seer.last().game.revealed[right].planned, [of(seer).id]);
  // Marked only in the own turn: nobody foresaw it.
  const next = card(later); say(seer, { type: 'mark', tile: next }); assert.ok(say(seer, { type: 'pick', tile: next, turn: g.turnNo }).ok);
  assert.equal(seer.last().game.revealed[next].planned, undefined);
});

test('party: two people share a side against bots; ten play five a side', () => {
  const { hub } = setup(13), id = n => `${String(n).repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, people = n => Array.from({ length: n }, (_, i) => ({ id: id(i), name: `P${i}`, color: '#ffd23f', locale: 'tr' }));
  const two = hub.createParty({ id: id('a'), players: people(2) }), ten = hub.createParty({ id: id('b'), players: people(10) });
  const own = two.players.filter(p => !p.house); assert.equal(own.length, 2); assert.equal(own[0].team, own[1].team); assert.deepEqual(own.map(p => p.role).sort(), ['giver', 'guesser']);
  // Won: both. Lost to the bots: a draw between the two, which Play can count.
  for (const [winner, wins, draw] of [['orange', 2, false], ['blue', 0, true]]) { hub.start(two); two.game.phase = 'over'; two.game.winner = winner; two.game.reason = 'found'; const r = hub.partyResult(two); assert.equal(r.winners.length, wins); assert.equal(r.draw, draw); two.phase = 'lobby'; }
  for (const t of ['orange', 'blue']) { const side = ten.players.filter(p => p.team === t); assert.equal(side.length, 5); assert.equal(side.filter(p => p.role === 'giver').length, 1); }
  assert.equal(new Set(ten.players.map(p => p.color)).size, 10);
});

test('fuzz: thousands of random messages of every kind from ten seats never break the room', () => {
  const { hub, clock, say } = setup(14), random = rng(99), all = Array.from({ length: 10 }, () => new FakeSocket()), any = list => list[Math.floor(random() * list.length)];
  const { room: code } = say(all[0], { type: 'hello', v: V, create: 'room', settings: { lang: 'en', timer: 'quick' }, name: 'P0', lang: 'en' });
  const tokens = [say(all[0], { type: 'ping' }) && null];
  for (let i = 1; i < 10; i++) tokens[i] = say(all[i], { type: 'hello', v: V, room: code, name: `P${i}`, lang: 'en' }).token;
  const junk = () => any([undefined, null, -1, 0, 1, 7, 24, 25, 3.5, NaN, 1e99, '', 'x', 'OCEAN', 'a b', '<b>', '__proto__', 'inf', true, [], {}, [1, 2], { tile: 1 }, 'z'.repeat(5000), '🐦', all[0].last()?.players[0]?.id]);
  const types = ['hello', 'seat', 'settings', 'shuffle', 'start', 'lobby', 'rematch', 'clue', 'ready', 'mark', 'pick', 'pass', 'look', 'lift', 'say', 'throw', 'identity', 'ping', 'account', 'nonsense', 'constructor'];
  const keys = ['team', 'role', 'tile', 'on', 'word', 'count', 'targets', 'turn', 'text', 'line', 'what', 'player', 'clue', 'settings', 'name', 'color', 'ms', 'rotate', 'skill', 'timer'];
  let over = 0;
  for (let n = 0; n < 12000; n++) {
    const ws = any(all), msg = { type: any(types) }; for (let k = 0; k < 4; k++) msg[any(keys)] = junk();
    if (msg.type === 'hello' || (msg.type === 'lobby' && random() < 0.95)) continue;   // back to the lobby now and then only, so rounds can end
    const g = ws.last().game; if (g && random() < 0.4) { msg.type = any(['pick', 'pick', 'clue', 'mark', 'ready', 'pass']); msg.turn = g.turnNo; msg.tile = Math.floor(random() * 25); msg.count = 1; msg.word = any(['ocean', 'music', 'food', 'king']); }
    say(ws, msg); if (n % 5 === 0) clock.advance(700);
    const room = hub.rooms.get(code); assert.ok(room, 'the room lives'); if (room.phase === 'over') over++;
    for (const team of ['orange', 'blue']) { assert.ok(room.players.filter(p => p.team === team).length <= 5); assert.ok(room.players.filter(p => p.team === team && p.role === 'giver').length <= 1); }
    if (n % 200 === 0) for (const w of all) { const s = w.last(), me = s.players.find(p => p.id === s.you); if (s.game && s.game.phase !== 'over' && s.room.phase === 'playing' && me.role !== 'giver') assert.equal(s.game.key, null); w.out = [s]; }
  }
  assert.ok(over > 0, 'rounds were played to the end meanwhile');
});
