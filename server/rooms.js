// Rooms: who sits where, the round being played, bots, timers, and what each
// browser may see. Three kinds of room:
//  - solo: one person and three bots, dealt at once;
//  - room: friends through a link (2-10 people), a lobby, bots in empty seats;
//  - party: a Play party match, seated by the party service.
// Besides the round itself, everybody's hands are on the table: marks, the card a finger is on,
// a card being lifted, one-line remarks and things thrown. All but the marks are passed on at
// once and never kept.
import { randomBytes, randomUUID } from 'node:crypto';
import { TEAMS, MAX_PLAYERS, MAX_TEAM, PROTOCOL_VERSION, STICKERS, LINES, MAX_SAY, cleanSettings, cleanName, cleanColor, COLORS, other } from '../src/rules.js';
import { upper } from '../src/words.js';
import * as G from './game.js';
import { lexicon } from './lexicon.js';
import { chooseClue, chooseGuess, readings } from './bots.js';

// Saved rooms from an older build of the game are not restored.
const SAVE_VERSION = 4;
const ROLES = ['giver', 'guesser'];

const SCALE = Number(process.env.MURMUR_TIME_SCALE || 1);
const ms = n => n * SCALE;
export const LIMITS = {
  seatGraceMs: 12000,      // a person away this long during their part of a turn gets a bot stand-in
  emptyRoomMs: 10 * 60000, // a room nobody is connected to is deleted after this
  overIdleMs: 30 * 60000,  // a finished round nobody restarts
  partyStartMs: 25000,     // a party match starts without a member who has not come by then
};
const BOT_NAMES = { tr: ['Fındık', 'Cıvıl', 'Bıcır', 'Tarçın', 'Pıtır', 'Zeytin', 'Kıpır', 'Susam', 'Leblebi', 'Nohut'], en: ['Pip', 'Biscuit', 'Twig', 'Pepper', 'Olive', 'Crumb', 'Sprout', 'Beaky', 'Mango', 'Dot'] };
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class Fail extends Error { constructor(code) { super(code); this.code = code; } }
const need = (ok, code) => { if (!ok) throw new Fail(code); };

export class RoomHub {
  constructor({ random = Math.random, now = () => Date.now(), onChange = null } = {}) {
    this.rooms = new Map(); this.random = random; this.now = now; this.onChange = onChange;
    this.voice = null; // set by the server: voice signalling for rooms
  }

  // ---------- Rooms and seats ----------
  code() { let c; do { c = Array.from(randomBytes(5), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join(''); } while (this.rooms.has(c)); return c; }
  newRoom(mode, settings) {
    const room = { v: SAVE_VERSION, code: this.code(), mode, settings: cleanSettings(settings), players: [], host: null, phase: 'lobby', game: null, round: 0,
      tally: { orange: 0, blue: 0 }, rematch: new Set(), marks: new Map(), ready: {}, plan: null, rev: 0, createdAt: this.now(), idleSince: this.now(), party: null, seed: null };
    this.rooms.set(room.code, room);
    return room;
  }
  person({ name, color, lang }) {
    return { id: randomUUID(), token: randomBytes(18).toString('base64url'), name: cleanName(name, lang === 'en' ? 'Player' : 'Oyuncu'), color: cleanColor(color),
      team: null, role: null, auto: true, bot: false, connected: false, ws: null, awaySince: this.now(), account: null };
  }
  bot(room, team, role, { skill, house = true, id = randomUUID(), name, color } = {}) {
    const names = BOT_NAMES[room.settings.lang], taken = new Set(room.players.map(p => p.name));
    const bot = { id, token: null, name: name || names.find(n => !taken.has(n)) || `Bot ${room.players.length + 1}`, color: this.freeColor(room, null, color),
      team, role, bot: true, house, skill: skill || room.settings.skill, connected: true, ws: null };
    room.players.push(bot);
    return bot;
  }
  humans(room) { return room.players.filter(p => !p.bot); }
  // Two people never share a name in a room: the second "Player" becomes "Player 2".
  unique(room, player, name) {
    const taken = new Set(room.players.filter(p => p !== player).map(p => p.name.toLocaleLowerCase()));
    if (!taken.has(name.toLocaleLowerCase())) return name;
    for (let n = 2; ; n++) { const next = `${[...name].slice(0, 13).join('')} ${n}`; if (!taken.has(next.toLocaleLowerCase())) return next; }
  }
  // Nor a colour: a taken one becomes the first free one, and a bot gives way to a person.
  freeColor(room, player, wanted) {
    const used = c => room.players.some(p => p !== player && !p.out && p.color === c);
    if (wanted && !used(wanted)) return wanted;
    if (wanted && player && !player.bot) {
      const holder = room.players.find(p => p !== player && !p.out && p.color === wanted);
      if (holder.bot && holder.house) { holder.color = COLORS.find(c => c !== wanted && !used(c)) || holder.color; return wanted; }
    }
    return COLORS.find(c => !used(c)) || wanted || COLORS[0];
  }
  seat(room, team, role) { return room.players.find(p => p.team === team && p.role === role && !p.out); }
  giver(room, team) { return room.players.find(p => p.team === team && p.role === 'giver' && !p.out); }
  guessers(room, team) { return room.players.filter(p => p.team === team && p.role === 'guesser' && !p.out); }
  smallerTeam(room) {
    const n = t => this.humans(room).filter(p => p.team === t).length;
    return n('orange') <= n('blue') ? 'orange' : 'blue';
  }
  // Until people choose seats themselves the lobby seats them: two or three together against
  // bots, from four on two sides. The first of each side gives the clues.
  autoSeat(room) {
    const people = this.humans(room);
    if (room.mode !== 'room' || room.phase !== 'lobby' || people.some(p => !p.auto)) return;
    people.forEach((p, i) => { p.team = people.length < 4 ? 'orange' : TEAMS[i % 2]; p.role = 'guesser'; });
    this.autoGivers(room);
  }
  autoGivers(room) {
    for (const team of TEAMS) { const side = this.humans(room).filter(p => p.team === team && !p.out); if (side.length >= 2 && !side.some(p => p.role === 'giver')) side[0].role = 'giver'; }
  }
  // Every person who has a teammate gives the clues in turn, round by round.
  rotate(room) {
    for (const team of TEAMS) {
      const side = this.humans(room).filter(p => p.team === team && !p.out); if (side.length < 2) continue;
      const i = side.findIndex(p => p.role === 'giver');
      side.forEach(p => { p.role = 'guesser'; }); side[(i + 1) % side.length].role = 'giver';
    }
  }

  // Seats a new person: a lobby or a round in progress makes them a guesser on the team with
  // fewer people (a bot guesser there gives up its seat).
  admit(room, player) {
    need(this.humans(room).length < MAX_PLAYERS, 'ROOM_FULL');
    const team = this.smallerTeam(room);
    if (room.phase === 'lobby') {
      player.team = team; player.role = 'guesser';
    } else {
      const bot = this.guessers(room, team).find(p => p.bot && p.house) || this.guessers(room, other(team)).find(p => p.bot && p.house);
      if (bot) { player.team = bot.team; room.players.splice(room.players.indexOf(bot), 1); } else player.team = team;
      player.role = 'guesser';
    }
    player.name = this.unique(room, player, player.name);
    player.color = this.freeColor(room, player, player.color);
    room.players.push(player);
    room.host ??= player.id;
    this.autoSeat(room);
    return player;
  }

  // A solo room: you and three bots, dealt at once. `role` is what you want to be.
  createSolo({ name, color, settings, role }) {
    const room = this.newRoom('solo', settings), me = this.person({ name, color, lang: room.settings.lang });
    me.team = 'orange'; me.role = role === 'giver' ? 'giver' : 'guesser';
    room.players.push(me); room.host = me.id;
    this.start(room);
    return { room, player: me };
  }
  createRoom({ name, color, settings }) {
    const room = this.newRoom('room', settings), me = this.person({ name, color, lang: room.settings.lang });
    me.team = 'orange'; me.role = 'guesser';
    room.players.push(me); room.host = me.id;
    return { room, player: me };
  }

  // Fills the empty seats with bots: each team needs a clue giver and at least one guesser.
  fill(room) {
    room.players = room.players.filter(p => !(p.bot && p.house) || room.mode === 'party' && p.standIn);
    for (const team of TEAMS) {
      if (!this.giver(room, team)) {
        // A team of people only: the first guesser gives the clues rather than leaving it to a bot.
        const people = this.guessers(room, team).filter(p => !p.bot);
        if (people.length >= 2) people[0].role = 'giver'; else this.bot(room, team, 'giver');
      }
      if (!this.guessers(room, team).length) this.bot(room, team, 'guesser');
    }
  }
  start(room) {
    const now = this.now();
    if (room.mode !== 'party') this.fill(room);
    room.round++;
    // The starting team is drawn at random every round; the key shows it.
    const first = this.random() < 0.5 ? 'orange' : 'blue';
    room.game = G.deal({ lex: lexicon(room.settings.lang), first, seed: room.seed ?? Math.floor(this.random() * 2 ** 32), timer: room.settings.timer, people: this.humans(room).filter(p => !p.out).length, now });
    room.seed = null;
    room.headSeed = null; room.phase = 'playing'; room.rematch.clear(); room.marks.clear(); room.marksTurn = 1; room.ready = {}; room.plan = null; room.planned = {}; room.rest = null; room.counted = false;
    this.changed(room);
  }
  // Shuffles the people in a lobby into two teams; on a team of two or more the first gives the clues.
  shuffle(room) {
    const people = this.humans(room).filter(p => !p.out);
    for (let i = people.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [people[i], people[j]] = [people[j], people[i]]; }
    const start = this.random() < 0.5 ? 0 : 1;
    people.forEach((p, i) => { p.team = TEAMS[(i + start) % 2]; p.role = 'guesser'; p.auto = false; });
    for (const team of TEAMS) { const side = people.filter(p => p.team === team); if (side.length >= 2) side[0].role = 'giver'; }
    room.players = room.players.filter(p => !p.bot);
  }

  // ---------- Messages ----------
  // hello: a socket introduces itself; it creates a room, joins one by code, or resumes a seat.
  hello(ws, msg) {
    need(msg.v === PROTOCOL_VERSION, 'CLIENT_VERSION');
    const identity = { name: msg.name, color: msg.color, lang: msg.lang === 'en' || msg.lang === 'tr' ? msg.lang : msg.settings?.lang };
    let room, player;
    if (msg.token && msg.room) {
      room = this.rooms.get(String(msg.room).toUpperCase());
      need(room, 'ROOM_GONE');
      player = room.players.find(p => p.token && p.token === msg.token);
      need(player, 'SEAT_EXPIRED');
      need(!player.out, 'SEAT_EXPIRED');
      if (player.account && player.account.id !== ws.account?.id) throw new Fail('ACCOUNT');
    } else if (msg.create === 'solo' || msg.create === 'room') {
      ({ room, player } = msg.create === 'solo' ? this.createSolo({ ...identity, settings: msg.settings, role: msg.role }) : this.createRoom({ ...identity, settings: msg.settings }));
    } else {
      room = this.rooms.get(String(msg.room || '').toUpperCase());
      need(room && room.mode !== 'party', 'ROOM_GONE');
      need(room.mode === 'room', 'ROOM_GONE');
      player = this.admit(room, this.person(identity));
    }
    if (msg.lang === 'en' || msg.lang === 'tr') player.lang = msg.lang;
    if (ws.account && !player.account) { player.account = { id: ws.account.id }; player.name = this.unique(room, player, cleanName(ws.account.name, player.name)); }
    this.bind(room, player, ws);
    return { room, player };
  }
  bind(room, player, ws) {
    if (player.ws && player.ws !== ws) { try { player.ws.send(JSON.stringify({ type: 'replaced' })); player.ws.close(4000, 'Replaced'); } catch {} player.ws.seat = null; }
    player.ws = ws; player.connected = true; player.awaySince = null;
    ws.seat = { room: room.code, player: player.id };
    room.idleSince = null;
    this.changed(room);
  }
  detach(ws, left = false) {
    const ctx = this.context(ws); if (!ctx) return;
    const { room, player } = ctx;
    ws.seat = null;
    if (player.ws !== ws) return;
    player.ws = null; player.connected = false; player.awaySince = this.now();
    this.voice?.leave(room, player);
    if (left && room.mode !== 'party') this.remove(room, player);
    if (!this.humans(room).some(p => p.connected)) room.idleSince = this.now();
    this.maybeRematch(room);
    this.changed(room);
  }
  // A finished friends room deals again once every connected person has asked for a rematch.
  // Someone away keeps their seat (a stand-in bot plays it after 12 s) and doesn't hold it up;
  // this runs on every accept and on every disconnect or departure.
  maybeRematch(room) {
    if (room.mode !== 'room' || room.phase !== 'over' || !this.rooms.has(room.code)) return false;
    const here = this.humans(room).filter(p => p.connected);
    if (!here.length || !here.every(p => room.rematch.has(p.id))) return false;
    this.start(room);
    return true;
  }
  // Leaving for good: in a round, a bot takes the seat; in the lobby the seat goes.
  remove(room, player) {
    const i = room.players.indexOf(player); if (i < 0) return;
    if (room.phase === 'playing') Object.assign(player, { bot: true, house: true, skill: room.settings.skill, token: null, connected: true, ws: null, account: null });
    else { room.players.splice(i, 1); this.autoSeat(room); }
    if (room.host === player.id) room.host = this.humans(room).find(p => p.connected)?.id || this.humans(room)[0]?.id || null;
    if (!this.humans(room).length) this.rooms.delete(room.code);
  }
  context(ws) {
    const seat = ws.seat; if (!seat) return null;
    const room = this.rooms.get(seat.room), player = room?.players.find(p => p.id === seat.player);
    return room && player && player.ws === ws ? { room, player } : null;
  }

  handle(ws, msg) {
    const reply = (ok, data = {}) => { if (msg.id !== undefined) this.send(ws, { type: 'ack', id: msg.id, ok, ...data }); };
    try {
      if (msg.type === 'ping') { this.send(ws, { type: 'pong', id: msg.id, t: msg.t }); return; }
      if (msg.type === 'hello') { const { room, player } = this.hello(ws, msg); reply(true, { room: room.code, token: player.token, you: player.id, mode: room.mode }); this.push(room, player); return; }
      const ctx = this.context(ws);
      need(ctx, 'NO_SEAT');
      if (msg.type.startsWith('voice:')) { this.voice?.handle(ctx.room, ctx.player, ws, msg, reply); return; }
      const data = this.act(ctx.room, ctx.player, msg);
      reply(true, data || {});
    } catch (error) {
      if (!(error instanceof Fail) && !(error instanceof G.RuleError)) { console.error('Action failed:', msg?.type, error?.message); reply(false, { code: 'UNKNOWN' }); return; }
      reply(false, { code: error.code });
      if (msg.id === undefined) this.send(ws, { type: 'error', code: error.code });
    }
  }

  act(room, player, msg) {
    const now = this.now(), game = room.game, host = room.host === player.id;
    switch (msg.type) {
      case 'identity': {
        if (msg.name !== undefined && !player.account) player.name = this.unique(room, player, cleanName(msg.name, player.name, room.mode === 'party' ? 18 : 16));
        if (msg.color !== undefined) player.color = this.freeColor(room, player, cleanColor(msg.color));
        break;
      }
      case 'settings': {
        need(room.mode !== 'party', 'PARTY');
        need(host, 'NOT_HOST');
        room.settings = cleanSettings(msg.settings, room.settings);
        for (const p of room.players) if (p.bot && p.house) p.skill = room.settings.skill;
        break;
      }
      case 'seat': {
        need(room.mode === 'room', 'PARTY');
        need(room.phase !== 'playing', 'NOT_NOW');
        if (msg.player) {
          // The clue giver of a side (or the host) hands the clues to somebody else on it.
          const next = this.humans(room).find(p => p.id === msg.player), now = next && this.giver(room, next.team);
          need(next, 'UNKNOWN'); need(host || now === player || next === player && !now, 'NOT_HOST');
          if (now && !now.bot) now.role = 'guesser'; else if (now) room.players.splice(room.players.indexOf(now), 1);
          next.role = 'giver';
          for (const p of this.humans(room)) p.auto = false;
          break;
        }
        need(TEAMS.includes(msg.team) && ROLES.includes(msg.role), 'UNKNOWN');
        const there = this.seat(room, msg.team, 'giver');
        if (msg.role === 'giver' && there && there !== player) {
          need(there.bot, 'TAKEN');
          room.players.splice(room.players.indexOf(there), 1);
        }
        if (msg.team !== player.team) need(this.humans(room).filter(p => p.team === msg.team).length < MAX_TEAM, 'TEAM_FULL');
        player.team = msg.team; player.role = msg.role;
        // One choice ends the automatic seating for everybody.
        for (const p of this.humans(room)) p.auto = false;
        break;
      }
      case 'shuffle': {
        need(room.mode === 'room' && room.phase !== 'playing', 'NOT_NOW');
        need(host, 'NOT_HOST');
        this.shuffle(room);
        break;
      }
      case 'start': {
        need(room.mode !== 'party', 'PARTY');
        need(room.phase !== 'playing', 'NOT_NOW');
        need(host || room.mode === 'solo', 'NOT_HOST');
        if (room.mode === 'solo' && ROLES.includes(msg.role) && msg.role !== player.role) {
          // Alone, switching seats: you take the other seat on your team.
          player.role = msg.role;
          room.players = room.players.filter(p => !(p.bot && p.house));
        }
        if (msg.rotate === true && room.mode === 'room') this.rotate(room);
        this.start(room);
        return {};
      }
      case 'rematch': {
        need(room.mode === 'room' && room.phase === 'over', 'NOT_NOW');
        room.rematch.add(player.id);
        if (this.maybeRematch(room)) return {};
        break;
      }
      case 'lobby': {
        need(room.mode === 'room' && room.phase === 'over' && host, 'NOT_NOW');
        room.phase = 'lobby'; room.rematch.clear();
        room.players = room.players.filter(p => !p.bot);
        break;
      }
      case 'clue': {
        need(game && room.phase === 'playing', 'NOT_NOW');
        need(player.role === 'giver' && !player.bot, 'NOT_GIVER');
        need(game.turn === player.team && game.phase === 'clue', 'NOT_YOUR_TURN');
        const word = this.clueWord(room, player, msg);
        G.giveClue(game, { team: player.team, word, count: msg.count, targets: this.targets(game, msg.targets), by: player.id, now });
        room.ready[player.team] = null; room.plan = null; this.keepPlans(room);
        break;
      }
      case 'ready': {
        // The next clue, written while others play: it is said by itself when the turn comes.
        need(game && room.phase === 'playing', 'NOT_NOW');
        need(player.role === 'giver' && !player.bot, 'NOT_GIVER');
        if (msg.word === null) { room.ready[player.team] = null; break; }
        need(!(game.turn === player.team && game.phase === 'clue'), 'NOT_NOW');
        room.ready[player.team] = { word: this.clueWord(room, player, msg), count: msg.count, targets: this.targets(game, msg.targets) };
        break;
      }
      case 'mark': {
        // A guesser marks (or unmarks) a card. On the team's own turn everyone sees the marks;
        // before it they are the team's plan, and only the team sees them.
        need(game && room.phase === 'playing', 'NOT_NOW');
        need(player.role === 'guesser', 'NOT_GUESSER');
        const tile = msg.tile;
        need(Number.isInteger(tile) && tile >= 0 && tile < game.key.length && !game.revealed[tile], 'NO_TILE');
        const mine = this.marksOf(room, player.id);
        if (msg.on === false || (msg.on === undefined && mine.has(tile))) mine.delete(tile); else mine.add(tile);
        break;
      }
      case 'pick': {
        need(game && room.phase === 'playing', 'STALE');
        need(player.role === 'guesser', 'NOT_GUESSER');
        need(msg.turn === undefined || msg.turn === game.turnNo, 'STALE');
        need(game.turn === player.team, 'NOT_YOUR_TURN');
        this.credit(room, msg.tile, G.pick(game, { team: player.team, tile: msg.tile, by: player.id, now }));
        room.plan = null;
        this.settle(room);
        break;
      }
      case 'pass': {
        need(game && room.phase === 'playing', 'STALE');
        need(player.role === 'guesser', 'NOT_GUESSER');
        need(msg.turn === undefined || msg.turn === game.turnNo, 'STALE');
        G.pass(game, { team: player.team, now });
        room.plan = null;
        break;
      }
      // The hands on the table: passed on at once, never kept.
      case 'look': {
        // The card a finger is on. A clue giver's never shows.
        if (!game || room.phase !== 'playing' || player.role !== 'guesser') return {};
        const tile = Number.isInteger(msg.tile) && msg.tile >= 0 && msg.tile < game.key.length ? msg.tile : null;
        this.tell(room, player, { type: 'look', from: player.id, tile }, this.open(room, player));
        return {};
      }
      case 'lift': {
        // A guesser holds a card, about to turn it over (tile: null puts it down again).
        need(game && room.phase === 'playing' && game.phase === 'guess', 'NOT_NOW');
        need(player.role === 'guesser' && game.turn === player.team, 'NOT_YOUR_TURN');
        const tile = Number.isInteger(msg.tile) && game.key[msg.tile] && !game.revealed[msg.tile] ? msg.tile : null;
        this.tell(room, player, { type: 'lift', from: player.id, tile, ms: Math.min(3000, Math.max(200, Number(msg.ms) || 800)) }, true);
        return {};
      }
      case 'say': {
        this.mayTalk(room, player, true);
        const line = LINES.includes(msg.line) ? msg.line : null, text = line ? null : cleanName(msg.text, '', MAX_SAY);
        need(line || text, 'UNKNOWN');
        need(now - (player.saidAt || 0) > 700, 'RATE'); player.saidAt = now;
        const tile = Number.isInteger(msg.tile) && game?.key[msg.tile] && !game.revealed[msg.tile] ? msg.tile : null;
        const out = { type: 'say', from: player.id, line, text, tile, team: !this.open(room, player) };
        this.tell(room, null, out, !out.team, player.team);
        return {};
      }
      case 'throw': {
        this.mayTalk(room, player, false);
        need(STICKERS.includes(msg.what), 'UNKNOWN');
        need(now - (player.threwAt || 0) > 500, 'RATE'); player.threwAt = now;
        const at = Number.isInteger(msg.tile) && msg.tile >= 0 && msg.tile < 25 ? { tile: msg.tile } : room.players.some(p => p.id === msg.player) ? { player: msg.player } : { clue: true };
        this.broadcast(room, { type: 'throw', from: player.id, what: msg.what, ...at });
        return {};
      }
      case 'leave': {
        const ws = player.ws;
        this.detach(ws, true);
        return {};
      }
      default: throw new Fail('UNKNOWN');
    }
    this.changed(room);
    return {};
  }

  // A clue must be a word the rules allow, and one the guessers can read when they are all bots.
  clueWord(room, player, msg) {
    const game = room.game, lex = lexicon(game.lang), word = G.checkClue(game, lex, msg.word, msg.count);
    if (!this.guessers(room, player.team).some(p => !p.bot && p.connected)) need(lex.understand(word), 'UNKNOWN_WORD');
    return word;
  }
  targets(game, list) { return Array.isArray(list) ? [...new Set(list)].filter(i => Number.isInteger(i) && game.key[i] && !game.revealed[i]).slice(0, 9) : []; }
  // Whether everyone sees and hears what this player's side does now: on its own turn, or when
  // no round is on. While the others play, planning stays in the team.
  open(room, player) { return room.phase !== 'playing' || room.game.turn === player.team && room.game.phase === 'guess'; }
  tell(room, except, msg, all, team = except?.team) { for (const p of room.players) if (p.ws && p !== except && (all || p.team === team)) this.send(p.ws, msg); }
  // The table rule: a clue giver says nothing but the clue, and shows nothing while the team guesses.
  mayTalk(room, player, words) {
    if (room.phase !== 'playing' || player.role !== 'giver') return;
    need(!words && room.game.turn !== player.team, 'POKER_FACE');
  }

  // A round that has just ended: count it once. The room's tally (rounds won per team) is its
  // series score: kept across rematches, shown in the bar, gone with the room.
  settle(room) {
    const game = room.game;
    if (!game || game.phase !== 'over' || room.counted) return;
    room.counted = true; room.phase = 'over';
    if (game.winner) room.tally[game.winner]++;
    room.idleSince = this.now();
  }

  // ---------- Bots and clocks (every 100 ms) ----------
  step() {
    const now = this.now();
    for (const room of this.rooms.values()) {
      try { this.stepRoom(room, now); } catch (error) { console.error('Room step failed:', error?.message); }
    }
  }
  sweep() {
    const now = this.now();
    for (const room of [...this.rooms.values()]) {
      if (room.mode === 'party') continue; // the party adapter owns party rooms
      const idle = room.idleSince !== null && room.idleSince !== undefined;
      const nobody = !this.humans(room).some(p => p.connected);
      if (nobody && idle && now - room.idleSince > LIMITS.emptyRoomMs) this.rooms.delete(room.code);
      else if (room.phase === 'over' && idle && now - room.idleSince > LIMITS.overIdleMs) this.rooms.delete(room.code);
    }
  }
  stepRoom(room, now) {
    if (room.mode === 'party' && room.phase === 'lobby') return this.partyStart(room, now);
    const game = room.game;
    if (!game || room.phase !== 'playing') return;
    if (G.tick(game, now)) { room.plan = null; this.settle(room); this.changed(room); return; }
    if (game.phase === 'over') { this.settle(room); this.changed(room); return; }
    const team = game.turn;
    this.botRest(room, other(team), now);
    if (game.phase === 'clue' && this.sayReady(room, team, now)) return;
    const actor = game.phase === 'clue' ? this.giverActor(room, team, now) : this.guessActor(room, team, now);
    if (!actor) { if (game.phase === 'guess') this.botHelp(room, team, now); return; }
    const key = `${game.turnNo}:${game.phase}:${game.picks}`;
    if (room.plan?.key !== key) { room.plan = { key, steps: game.phase === 'clue' ? this.cluePlan(room, team, actor, now) : this.guessPlan(room, team, actor, now) }; return; }
    while (room.plan?.key === key && room.plan.steps.length && now >= room.plan.steps[0].at) room.plan.steps.shift().run(this.now());
  }
  // A clue written ahead is said a moment after the turn comes, if the board still allows it.
  sayReady(room, team, now) {
    const game = room.game, ready = room.ready[team], giver = this.giver(room, team);
    if (!ready || !giver || giver.bot) return false;
    if (now - game.phaseAt < ms(900)) return true;
    room.ready[team] = null; room.plan = null;
    // One of its cards has been turned over since: the giver decides again.
    if (ready.targets.some(i => game.revealed[i])) { this.send(giver.ws, { type: 'unready', word: ready.word, count: ready.count }); this.changed(room); return false; }
    try { G.giveClue(game, { team, word: ready.word, count: ready.count, targets: ready.targets, by: giver.id, now }); this.keepPlans(room); } catch { this.send(giver.ws, { type: 'unready', word: ready.word, count: ready.count }); }
    this.changed(room);
    return true;
  }
  cluePlan(room, team, actor, now) {
    const game = room.game, lex = lexicon(game.lang), skill = actor.skill || room.settings.skill;
    return [{ at: now + ms(3000 + this.random() * 2400), run: at => {
      const choice = chooseClue(game, lex, team, skill, this.random, this.head(room, actor));
      room.plan = null;
      if (choice) G.giveClue(game, { team, word: choice.word, count: choice.count, targets: choice.targets, by: actor.id, bot: true, now: at }), this.keepPlans(room);
      else G.skipClue(game, at);
      this.changed(room);
    } }];
  }
  // Every bot has a head of its own, the same all round long (server/bots.js). It never leaves the server.
  head(room, actor) { room.headSeed ||= Math.floor(this.random() * 2 ** 32); return `${room.headSeed}:${actor.id || 'stand-in'}`; }
  // How a bot guesses, so that people can see it think. Sure of its card: a look, and it turns it. Torn between two:
  // it picks up one, puts it down, picks up the other, and says so. Not sure enough: it puts the card back and stops.
  guessPlan(room, team, actor, now) {
    const game = room.game, lex = lexicon(game.lang), skill = actor.skill || room.settings.skill, random = this.random;
    const move = chooseGuess(game, lex, team, skill, this.head(room, actor)), by = actor.id, steps = [];
    let at = now + ms(game.picks === 0 ? 1500 + random() * 900 : 1300 + random() * 700);
    const add = (wait, run) => { steps.push({ at, run }); at += ms(wait); };
    const show = msg => { for (const p of room.players) if (p.ws) this.send(p.ws, { from: by, ...msg }); };
    const lift = (tile, hold) => { add(hold, () => show({ type: 'lift', tile, ms: hold + 250 })); add(350, () => show({ type: 'lift', tile: null })); };
    const say = (line, tile) => { if (by) show({ type: 'say', line, text: null, tile, team: false }); };
    if (move.tile === undefined) {
      if (move.unsure) { if (move.about !== undefined) lift(move.about, 900); add(1100, () => say(random() < 0.6 ? 'stop' : 'risky', move.about ?? null)); }
      add(0, t => { room.plan = null; G.pass(game, { team, now: t, force: true }); this.changed(room); }); return steps;
    }
    // Another bot of the team has its own opinion, and marks it.
    const helper = this.guessers(room, team).find(p => p.bot && p.id !== by);
    const theirs = helper && readings(game, lex, team, helper.skill || skill, this.head(room, helper)).list[0];
    const other = move.second ?? (theirs && theirs[1] >= 0.4 && theirs[0] !== move.tile && move.sure < 0.75 ? theirs[0] : undefined), mark = theirs && theirs[1] > 0.3 ? theirs[0] : move.tile;
    if (other !== undefined) add(450 + random() * 300, () => show({ type: 'look', tile: other }));
    add(600, () => { if (by) this.marksOf(room, by).add(move.tile); if (helper) this.marksOf(room, helper.id).add(mark); this.changed(room); });
    if (other !== undefined) {
      if (random() < 0.5) lift(move.tile, 800);
      lift(other, 950);
      if (random() < 0.6) add(500, () => say(random() < 0.5 ? 'wait' : 'risky', move.tile));
    } else if (move.lost || move.sure < 0.3) add(700, () => say(move.lost ? 'lost' : 'risky', move.lost ? null : move.tile));
    add(750, () => show({ type: 'lift', tile: move.tile, ms: 750 }));
    add(0, t => { room.plan = null; const kind = G.pick(game, { team, tile: move.tile, by, now: t }); this.credit(room, move.tile, kind); this.settle(room); this.jeer(room, team, kind); this.changed(room); });
    return steps;
  }
  // The other side's bots enjoy a mistake.
  jeer(room, team, kind) {
    if (kind === team || kind === 'neutral' || this.random() > 0.5) return;
    const bots = room.players.filter(p => p.bot && !p.out && p.team !== team), bot = bots[Math.floor(this.random() * bots.length)];
    if (bot) this.broadcast(room, { type: 'throw', from: bot.id, what: kind === 'cat' ? 'ha' : 'rose', clue: true });
  }
  // Who gives this team's clue now, if a bot does: the bot clue giver, or a stand-in for
  // a person who has been away a while (or forfeited).
  giverActor(room, team, now) {
    const w = this.giver(room, team) || room.players.find(p => p.team === team && p.role === 'giver');
    if (!w) return null;
    if (w.bot) return w;
    return !w.connected && now - (w.awaySince || now) > LIMITS.seatGraceMs ? { id: w.id, skill: room.settings.skill } : null;
  }
  // Bots guess when no person on the team can (none there, or all away for a while).
  guessActor(room, team, now) {
    const all = room.players.filter(p => p.team === team && p.role === 'guesser' && !p.out);
    const people = all.filter(p => !p.bot);
    if (people.some(p => p.connected)) return null;
    const bot = all.find(p => p.bot);
    if (!people.length) return bot || { id: null, skill: room.settings.skill };
    const away = Math.min(...people.map(p => now - (p.awaySince || now)));
    return away > LIMITS.seatGraceMs ? (bot || { id: people[0].id, skill: room.settings.skill }) : null;
  }
  // A clue that has more cards out than were found gives the resting side something to look for:
  // its bots mark the likeliest leftover too, in their own time.
  botRest(room, team, now) {
    const game = room.game; if (room.rest?.turn !== game.turnNo) room.rest = { turn: game.turnNo, at: now + ms(5000 + this.random() * 6000) };
    if (room.rest.at === null || now < room.rest.at) return; room.rest.at = null;
    const bots = this.guessers(room, team).filter(p => p.bot); if (!bots.length || this.guessers(room, team).length === bots.length) return;
    const open = game.log.filter(e => e.team === team && e.word && typeof e.count === 'number' && e.picks.filter(i => game.key[i] === team).length < e.count).at(-1); if (!open) return;
    const { list } = readings({ ...game, clue: open, log: [] }, lexicon(game.lang), team, bots[0].skill, this.head(room, bots[0]));
    if (list[0]?.[1] >= 0.35) { this.marksOf(room, bots[0].id).add(list[0][0]); this.changed(room); }
  }
  // Marks made while the others played: remembered when the clue comes, and credited if one is right.
  keepPlans(room) { room.planned = {}; for (const [id, set] of room.marks) if (room.players.find(p => p.id === id)?.team === room.game.turn) for (const tile of set) (room.planned[tile] ||= []).push(id); }
  credit(room, tile, kind) { const r = room.game.revealed[tile]; if (kind === r.team && room.planned?.[tile]) r.planned = room.planned[tile]; }
  // The cards each guesser has marked. A team's marks go when its turn ends.
  marksOf(room, id) { if (!room.marks.has(id)) room.marks.set(id, new Set()); return room.marks.get(id); }
  tidyMarks(room) {
    const game = room.game; if (!game) return;
    for (const [id, set] of room.marks) {
      if (room.marksTurn !== game.turnNo && room.players.find(p => p.id === id)?.team !== game.turn) { room.marks.delete(id); continue; }
      for (const tile of set) if (game.revealed[tile]) set.delete(tile);
    }
    room.marksTurn = game.turnNo;
  }
  // Bot guessers beside people: each marks its reading in its own time and says a word now and
  // then, but turning cards over is for the people.
  botHelp(room, team, now) {
    const game = room.game, bots = room.players.filter(p => p.team === team && p.role === 'guesser' && p.bot && !p.out);
    if (!bots.length) return;
    const key = `${game.turnNo}:${game.picks}`;
    if (room.help?.key !== key) room.help = { key, at: bots.map((_, i) => now + ms(2200 + i * 1700 + this.random() * 2200)) };
    bots.forEach((bot, i) => {
      if (room.help.at[i] === null || now < room.help.at[i]) return;
      room.help.at[i] = null;
      const { list } = readings(game, lexicon(game.lang), team, bot.skill, this.head(room, bot)), marks = this.marksOf(room, bot.id);
      marks.clear();
      const need = typeof game.clue.count === 'number' && game.clue.count > 0 ? game.clue.count - game.picks : 1;
      if (need > 0) for (const [tile, score] of list.slice(0, Math.min(need, 3))) if (score >= 0.3) marks.add(tile);
      const top = list[0];
      if (top && marks.size && this.random() < (top[1] > 0.45 ? 0.35 : 0.7)) this.tell(room, null, { type: 'say', from: bot.id, line: top[1] > 0.75 ? 'sure' : top[1] > 0.5 ? 'this' : 'risky', text: null, tile: top[0], team: false }, true);
      this.changed(room);
    });
  }

  // ---------- Play party matches ----------
  // Two people play on one side against house bots; more alternate teams in roster order. On a team with two or more people the first person
  // gives the clues; a person alone on a team guesses and a house bot gives clues for them.
  createParty(payload) {
    const room = this.newRoom('party', { timer: 'normal', lang: payload.options?.lang === 'en' ? 'en' : 'tr', skill: 'normal' });
    room.party = { match: payload.id, members: payload.players.map(p => p.id), forfeits: [], createdAt: this.now() };
    const pair = payload.players.length === 2 && payload.players.every(m => !m.bot);
    payload.players.forEach((m, i) => {
      const team = pair && !m.bot ? 'orange' : TEAMS[i % 2];
      const p = m.bot ? this.bot(room, team, 'guesser', { skill: m.skill, house: false, id: m.id, name: m.name, color: m.color })
        : Object.assign(this.person({ name: m.name, color: m.color }), { id: m.id, team, role: 'guesser', name: cleanName(m.name, 'Player', 18) });
      if (!m.bot) { p.color = this.freeColor(room, p, p.color); room.players.push(p); }
    });
    for (const team of TEAMS) {
      const side = room.players.filter(p => p.team === team);
      const people = side.filter(p => !p.bot);
      const giver = people.length >= 2 ? people[0] : side.find(p => p.bot);
      if (giver) giver.role = 'giver'; else this.bot(room, team, 'giver');
      if (!this.guessers(room, team).length) this.bot(room, team, 'guesser');
    }
    room.host = null;
    this.changed(room);
    return room;
  }
  partyStart(room, now) {
    const people = this.humans(room).filter(p => !p.out);
    if (!(people.every(p => p.connected) || now - room.party.createdAt > LIMITS.partyStartMs)) return;
    // A party carries no language: the board takes the language most of its players use.
    const votes = { tr: 0, en: 0 };
    for (const p of people) if (p.lang) votes[p.lang]++;
    if (votes.en > votes.tr || (votes.en === votes.tr && room.settings.lang === 'en')) room.settings.lang = 'en';
    else if (votes.tr) room.settings.lang = 'tr';
    for (const p of room.players) if (p.bot && p.house) { const i = BOT_NAMES.tr.indexOf(p.name), j = BOT_NAMES.en.indexOf(p.name); if (i >= 0 || j >= 0) p.name = BOT_NAMES[room.settings.lang][Math.max(i, j)] || p.name; }
    this.start(room);
  }
  partyResult(room) {
    const game = room.game;
    if (!game || game.phase !== 'over') return null;
    const forfeits = new Set(room.party.forfeits);
    const winners = game.winner ? room.players.filter(p => p.team === game.winner && room.party.members.includes(p.id) && !forfeits.has(p.id)).map(p => p.id) : [];
    const reason = game.reason === 'forfeit' || game.reason === 'abandoned' ? 'forfeit' : 'played';
    // Play takes winners or a draw: when only bots won (two people side by side who lost to them, or
    // a side whose people all left), nobody in the party beat anybody, so it is a draw.
    return { winners, draw: !winners.length, reason, found: { orange: G.found(game, 'orange'), blue: G.found(game, 'blue') } };
  }
  // A member who leaves the party: a house bot plays their seat and they cannot win.
  forfeitParty(room, id) {
    if (room.party.forfeits.includes(id)) return;
    const player = room.players.find(p => p.id === id); if (!player || player.bot) return;
    room.party.forfeits.push(id);
    if (player.ws) { try { player.ws.close(4001, 'Forfeited'); } catch {} player.ws.seat = null; }
    Object.assign(player, { out: true, connected: false, ws: null });
    // Their seat is played by a stand-in bot from now on.
    const stand = this.bot(room, player.team, player.role, { name: player.name, color: player.color });
    stand.standIn = true;
    const now = this.now();
    if (!this.humans(room).some(p => !p.out)) {
      // Nobody left to play: the team with more cards found wins (its party bots score), a tie is a draw.
      if (!room.game) this.start(room);
      G.settleByStanding(room.game, 'abandoned', now);
      this.settle(room);
    }
    this.changed(room);
  }
  captureParty(room) { return this.capture(room); }
  restoreParty(saved) { return this.restore(saved); }
  partyConnected(room) {
    const members = new Set(room.party.members), forfeits = new Set(room.party.forfeits);
    return room.players.filter(p => members.has(p.id) && !forfeits.has(p.id) && (p.bot || p.connected)).map(p => p.id);
  }

  // ---------- Saving (only while live) ----------
  capture(room) {
    return { ...room, v: SAVE_VERSION, rematch: [...room.rematch], marks: [], ready: {}, plan: null, help: null, voice: null, dirty: false,
      players: room.players.map(({ ws, ...p }) => ({ ...p, connected: Boolean(p.bot), awaySince: p.bot ? null : this.now() })) };
  }
  // A room saved by an older build of the game is dropped (returns null).
  restore(saved) {
    if (!saved || saved.v !== SAVE_VERSION) return null;
    const room = { ...saved, rematch: new Set(saved.rematch), marks: new Map(), plan: null, players: saved.players.map(p => ({ ...p, ws: null })) };
    // Clocks resume where they were: whatever time a turn had left when saved, it has now.
    const game = room.game, now = this.now();
    if (game?.deadline && saved.savedAt) game.deadline = now + Math.max(5000, game.deadline - saved.savedAt);
    if (room.idleSince !== null && room.idleSince !== undefined) room.idleSince = now;
    this.rooms.set(room.code, room);
    return room;
  }
  saveAll() { const at = this.now(); return [...this.rooms.values()].filter(r => r.mode !== 'party').map(r => ({ ...this.capture(r), savedAt: at })); }

  // ---------- What each browser sees ----------
  changed(room) { this.tidyMarks(room); room.rev++; room.dirty = true; this.onChange?.(room); }
  flush() { for (const room of this.rooms.values()) if (room.dirty) { room.dirty = false; for (const p of room.players) if (p.ws) this.push(room, p); } }
  push(room, player) { this.send(player.ws, this.view(room, player)); }
  send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
  broadcast(room, msg) { for (const p of room.players) if (p.ws) this.send(p.ws, msg); }
  error(ws, code) { this.send(ws, { type: 'error', code }); }

  view(room, me) {
    const game = room.game, now = this.now();
    // Clue givers see the key; at the end of a round everyone does.
    const showKey = game && (game.phase === 'over' || (me.role === 'giver' && room.phase === 'playing'));
    const lex = game ? lexicon(game.lang) : null;
    const marks = {}, playing = game && room.phase === 'playing';
    if (playing) for (const [id, tiles] of room.marks) {
      const owner = room.players.find(p => p.id === id);
      if (!owner || !(owner.team === me.team || this.open(room, owner))) continue;
      for (const tile of tiles) if (!game.revealed[tile]) (marks[tile] ||= []).push(id);
    }
    return {
      type: 'state', rev: room.rev, you: me.id,
      room: { code: room.mode === 'party' ? null : room.code, mode: room.mode, host: room.host, settings: room.settings, phase: room.phase, round: room.round, tally: room.tally, rematch: [...room.rematch] },
      players: room.players.filter(p => !p.out).map(p => ({ id: p.id, name: p.name, color: p.color, team: p.team, role: p.role, bot: p.bot, house: Boolean(p.house), skill: p.bot ? p.skill : undefined, connected: p.connected, account: Boolean(p.account), standIn: Boolean(p.standIn) })),
      game: game && {
        cols: game.cols, lang: game.lang, words: game.words.map(w => lex.display[w]),
        revealed: game.revealed.map((r, i) => (r ? { kind: game.key[i], by: r.by, team: r.team, turnNo: r.turnNo, planned: r.planned } : null)),
        key: showKey ? game.key : null, first: game.first, turn: game.turn, phase: game.phase, turnNo: game.turnNo,
        clue: game.clue && { word: upper(game.clue.word, game.lang), count: game.clue.count, by: game.clue.by, bot: game.clue.bot },
        guessesLeft: game.guessesLeft, picks: game.picks,
        log: game.log.map(e => ({ team: e.team, word: e.word ? upper(e.word, game.lang) : null, count: e.count, by: e.by, turnNo: e.turnNo, picks: e.picks, end: e.end || null, targets: game.phase === 'over' || (me.role === 'giver' && e.team === me.team) ? e.targets || [] : undefined })),
        winner: game.winner, reason: game.reason, timer: game.timer, clock: game.clock,
        remaining: game.deadline ? Math.max(0, game.deadline - now) : null,
        span: game.deadline ? game.span : null,
        left: { orange: G.left(game, 'orange'), blue: G.left(game, 'blue') }, total: { orange: G.total(game, 'orange'), blue: G.total(game, 'blue') },
      },
      marks,
      // Whose next clue is written already, and the giver's own.
      ready: playing ? { orange: Boolean(room.ready.orange), blue: Boolean(room.ready.blue), mine: me.role === 'giver' && room.ready[me.team] ? { ...room.ready[me.team], word: upper(room.ready[me.team].word, game.lang) } : null } : null,
      voice: this.voice?.view(room) || null,
    };
  }
}
