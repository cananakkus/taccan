// Rooms: who sits where, the round being played, bots, timers, and what each
// browser may see. Three kinds of room:
//  - solo: one person and three bots, dealt at once;
//  - room: friends through a link (2-8 people), a lobby, bots in empty seats;
//  - party: a Play party match, seated by the party service.
import { randomBytes, randomUUID } from 'node:crypto';
import { TEAMS, MAX_PLAYERS, MAX_TEAM, SIZES, PROTOCOL_VERSION, REACTIONS, cleanSettings, cleanName, cleanColor, COLORS, other } from '../src/rules.js';
import { upper } from '../src/words.js';
import * as G from './game.js';
import { lexicon } from './lexicon.js';
import { chooseWhisper, chooseGuess, readings } from './bots.js';

const SCALE = Number(process.env.MURMUR_TIME_SCALE || 1);
const ms = n => n * SCALE;
export const LIMITS = {
  seatGraceMs: 12000,      // a person away this long during their part of a turn gets a bot stand-in
  emptyRoomMs: 10 * 60000, // a room nobody is connected to is deleted after this
  overIdleMs: 30 * 60000,  // a finished round nobody restarts
  partyStartMs: 25000,     // a party match starts without a member who has not come by then
};
const BOT_NAMES = { tr: ['Fısıltı', 'Mırıl', 'Esinti', 'Yankı', 'Pıtırcık', 'Sessiz', 'Tüy', 'Gölge', 'Şıpşak', 'Kıpır'], en: ['Hush', 'Echo', 'Breeze', 'Pip', 'Murmel', 'Wisp', 'Feather', 'Shade', 'Rustle', 'Whimsy'] };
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
    const room = { code: this.code(), mode, settings: cleanSettings(settings), players: [], host: null, phase: 'lobby', game: null, round: 0,
      tally: { sun: 0, moon: 0 }, rematch: new Set(), pointers: new Map(), plan: null, rev: 0, createdAt: this.now(), idleSince: this.now(), party: null, seed: null };
    this.rooms.set(room.code, room);
    return room;
  }
  person({ name, color, lang }) {
    return { id: randomUUID(), token: randomBytes(18).toString('base64url'), name: cleanName(name, lang === 'en' ? 'Player' : 'Oyuncu'), color: cleanColor(color),
      team: null, role: null, bot: false, connected: false, ws: null, awaySince: this.now(), account: null };
  }
  bot(room, team, role, { skill, house = true, id = randomUUID(), name, color } = {}) {
    const names = BOT_NAMES[room.settings.lang], taken = new Set(room.players.map(p => p.name));
    const bot = { id, token: null, name: name || names.find(n => !taken.has(n)) || `Bot ${room.players.length + 1}`, color: color || COLORS[(room.players.length * 3) % COLORS.length],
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
  seat(room, team, role) { return room.players.find(p => p.team === team && p.role === role && !p.out); }
  whisperer(room, team) { return room.players.find(p => p.team === team && p.role === 'whisperer' && !p.out); }
  listeners(room, team) { return room.players.filter(p => p.team === team && p.role === 'listener' && !p.out); }
  smallerTeam(room) {
    const n = t => this.humans(room).filter(p => p.team === t).length;
    return n('sun') <= n('moon') ? 'sun' : 'moon';
  }

  // Seats a new person: a lobby or a round in progress makes them a listener on the side with
  // fewer people (a bot listener there gives up its seat).
  admit(room, player) {
    need(this.humans(room).length < MAX_PLAYERS, 'ROOM_FULL');
    const team = this.smallerTeam(room);
    if (room.phase === 'lobby') {
      player.team = team; player.role = 'listener';
    } else {
      const bot = this.listeners(room, team).find(p => p.bot && p.house) || this.listeners(room, other(team)).find(p => p.bot && p.house);
      if (bot) { player.team = bot.team; room.players.splice(room.players.indexOf(bot), 1); } else player.team = team;
      player.role = 'listener';
    }
    player.name = this.unique(room, player, player.name);
    room.players.push(player);
    room.host ??= player.id;
    return player;
  }

  // A solo room: you and three bots, dealt at once. `role` is what you want to be.
  createSolo({ name, color, settings, role }) {
    const room = this.newRoom('solo', settings), me = this.person({ name, color, lang: room.settings.lang });
    me.team = 'sun'; me.role = role === 'whisperer' ? 'whisperer' : 'listener';
    room.players.push(me); room.host = me.id;
    this.start(room);
    return { room, player: me };
  }
  createRoom({ name, color, settings }) {
    const room = this.newRoom('room', settings), me = this.person({ name, color, lang: room.settings.lang });
    me.team = 'sun'; me.role = 'listener';
    room.players.push(me); room.host = me.id;
    return { room, player: me };
  }

  // Fills the empty seats with bots: each side needs a whisperer and at least one listener.
  fill(room) {
    room.players = room.players.filter(p => !(p.bot && p.house) || room.mode === 'party' && p.standIn);
    for (const team of TEAMS) {
      if (!this.whisperer(room, team)) {
        // A team of people only: the first listener whispers rather than leaving it to a bot.
        const people = this.listeners(room, team).filter(p => !p.bot);
        if (people.length >= 2) people[0].role = 'whisperer'; else this.bot(room, team, 'whisperer');
      }
      if (!this.listeners(room, team).length) this.bot(room, team, 'listener');
    }
  }
  start(room) {
    const now = this.now();
    if (room.mode !== 'party') this.fill(room);
    room.round++;
    // Who starts alternates; alone, your side starts the first round.
    const first = room.mode === 'solo' ? (room.round % 2 ? 'sun' : 'moon') : room.round === 1 ? (this.random() < 0.5 ? 'sun' : 'moon') : other(room.game?.first || 'moon');
    const party = room.mode === 'party';
    room.game = G.deal({ lex: lexicon(room.settings.lang), size: party ? 'quick' : room.settings.size, first, seed: room.seed ?? Math.floor(this.random() * 2 ** 32),
      timer: party ? 60 : room.settings.timer, maxTurns: party ? 16 : 0, now });
    room.seed = null;
    room.phase = 'playing'; room.rematch.clear(); room.pointers.clear(); room.plan = null; room.counted = false;
    this.changed(room);
  }
  // Next round: whisperers rotate among the people on each side.
  rotate(room) {
    for (const team of TEAMS) {
      const people = room.players.filter(p => p.team === team && !p.bot && !p.out);
      const w = people.findIndex(p => p.role === 'whisperer');
      if (people.length < 2 || w < 0) continue;
      people[w].role = 'listener'; people[(w + 1) % people.length].role = 'whisperer';
    }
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
      need(player, 'SEAT_GONE');
      need(!player.out, 'SEAT_GONE');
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
    if (ws.account && !player.account) { player.account = { id: ws.account.id }; player.name = cleanName(ws.account.name, player.name); }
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
    this.changed(room);
  }
  // Leaving for good: in a round, a bot takes the seat; in the lobby the seat goes.
  remove(room, player) {
    const i = room.players.indexOf(player); if (i < 0) return;
    if (room.phase === 'playing') Object.assign(player, { bot: true, house: true, skill: room.settings.skill, token: null, connected: true, ws: null, account: null });
    else room.players.splice(i, 1);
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
        if (msg.color !== undefined) player.color = cleanColor(msg.color);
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
        need(TEAMS.includes(msg.team) && ['whisperer', 'listener'].includes(msg.role), 'UNKNOWN');
        const there = this.seat(room, msg.team, 'whisperer');
        if (msg.role === 'whisperer' && there && there !== player) {
          need(there.bot, 'TAKEN');
          room.players.splice(room.players.indexOf(there), 1);
        }
        if (msg.team !== player.team) need(this.humans(room).filter(p => p.team === msg.team).length < MAX_TEAM, 'TEAM_FULL');
        player.team = msg.team; player.role = msg.role;
        break;
      }
      case 'start': {
        need(room.mode !== 'party', 'PARTY');
        need(room.phase !== 'playing', 'NOT_NOW');
        need(host || room.mode === 'solo', 'NOT_HOST');
        if (room.mode === 'solo' && (msg.role === 'whisperer' || msg.role === 'listener')) player.role = msg.role;
        else if (room.phase === 'over') this.rotate(room);
        this.start(room);
        return {};
      }
      case 'rematch': {
        need(room.mode === 'room' && room.phase === 'over', 'NOT_NOW');
        room.rematch.add(player.id);
        if (this.humans(room).filter(p => p.connected).every(p => room.rematch.has(p.id))) { this.rotate(room); this.start(room); return {}; }
        break;
      }
      case 'lobby': {
        need(room.mode === 'room' && room.phase === 'over' && host, 'NOT_NOW');
        room.phase = 'lobby'; room.rematch.clear();
        room.players = room.players.filter(p => !p.bot);
        break;
      }
      case 'whisper': {
        need(game && room.phase === 'playing', 'NOT_NOW');
        need(player.role === 'whisperer' && !player.bot, 'NOT_WHISPERER');
        need(game.turn === player.team, 'NOT_YOUR_TURN');
        const lex = lexicon(game.lang);
        const word = G.checkWhisper(game, lex, msg.word, msg.count);
        // Listeners that are all bots must be able to read the whisper.
        const people = this.listeners(room, player.team).filter(p => !p.bot && p.connected);
        if (!people.length) need(lex.understand(word), 'UNKNOWN_WORD');
        G.whisper(game, { team: player.team, word, count: msg.count, by: player.id, now });
        room.pointers.clear(); room.plan = null;
        break;
      }
      case 'point': {
        need(game && room.phase === 'playing' && game.phase === 'guess', 'NOT_NOW');
        need(player.role === 'listener' && player.team === game.turn, 'NOT_YOUR_TURN');
        const tile = msg.tile;
        if (tile === null || room.pointers.get(player.id) === tile) room.pointers.delete(player.id);
        else { need(Number.isInteger(tile) && tile >= 0 && tile < game.key.length && !game.revealed[tile], 'NO_TILE'); room.pointers.set(player.id, tile); }
        break;
      }
      case 'pick': {
        need(game && room.phase === 'playing', 'STALE');
        need(player.role === 'listener', 'NOT_LISTENER');
        need(msg.turn === undefined || msg.turn === game.turnNo, 'STALE');
        need(game.turn === player.team, 'NOT_YOUR_TURN');
        G.pick(game, { team: player.team, tile: msg.tile, by: player.id, now });
        room.pointers.clear(); room.plan = null;
        this.settle(room);
        break;
      }
      case 'pass': {
        need(game && room.phase === 'playing', 'STALE');
        need(player.role === 'listener', 'NOT_LISTENER');
        need(msg.turn === undefined || msg.turn === game.turnNo, 'STALE');
        G.pass(game, { team: player.team, now });
        room.pointers.clear(); room.plan = null;
        break;
      }
      case 'react': {
        need(REACTIONS.includes(msg.emoji), 'UNKNOWN');
        const last = player.reactedAt || 0; need(now - last > 700, 'RATE'); player.reactedAt = now;
        this.broadcast(room, { type: 'react', from: player.id, emoji: msg.emoji });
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

  // A round that has just ended: count it once.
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
    if (G.tick(game, now)) { room.pointers.clear(); room.plan = null; this.settle(room); this.changed(room); return; }
    if (game.phase === 'over') { this.settle(room); this.changed(room); return; }
    const team = game.turn;
    const actor = game.phase === 'whisper' ? this.whisperActor(room, team, now) : this.guessActor(room, team, now);
    if (!actor) { if (game.phase === 'guess') this.botPoint(room, team, now); return; }
    const key = `${game.turnNo}:${game.phase}:${game.picks}`;
    if (!room.plan || room.plan.key !== key) {
      const extra = game.phase === 'whisper' ? 2600 + this.random() * 1600 : game.picks === 0 ? 1900 + this.random() * 900 : 1300 + this.random() * 800;
      room.plan = { key, at: now + ms(extra) };
      return;
    }
    if (now < room.plan.at) return;
    room.plan = null;
    const lex = lexicon(game.lang), skill = actor.skill || room.settings.skill;
    if (game.phase === 'whisper') {
      const choice = chooseWhisper(game, lex, team, skill, this.random);
      if (choice) G.whisper(game, { team, word: choice.word, count: choice.count, by: actor.id, bot: true, now });
      else G.skipWhisper(game, now);
      room.pointers.clear();
    } else {
      const move = chooseGuess(game, lex, team, skill, this.random);
      if (move.tile !== undefined) G.pick(game, { team, tile: move.tile, by: actor.id, now });
      else { G.pass(game, { team, now, force: true }); if (move.puzzled) this.broadcast(room, { type: 'puzzled', by: actor.id }); }
      room.pointers.clear();
      this.settle(room);
    }
    this.changed(room);
  }
  // Who gives this team's whisper now, if a bot does: the bot whisperer, or a stand-in for
  // a person who has been away a while (or forfeited).
  whisperActor(room, team, now) {
    const w = this.whisperer(room, team) || room.players.find(p => p.team === team && p.role === 'whisperer');
    if (!w) return null;
    if (w.bot) return w;
    return !w.connected && now - (w.awaySince || now) > LIMITS.seatGraceMs ? { id: w.id, skill: room.settings.skill } : null;
  }
  // Bots guess when no person on the team can (none there, or all away for a while).
  guessActor(room, team, now) {
    const all = room.players.filter(p => p.team === team && p.role === 'listener' && !p.out);
    const people = all.filter(p => !p.bot);
    if (people.some(p => p.connected)) return null;
    const bot = all.find(p => p.bot);
    if (!people.length) return bot || { id: null, skill: room.settings.skill };
    const away = Math.min(...people.map(p => now - (p.awaySince || now)));
    return away > LIMITS.seatGraceMs ? (bot || { id: people[0].id, skill: room.settings.skill }) : null;
  }
  // A bot listener on a team of people leans towards its best reading: a hint, not a pick.
  botPoint(room, team, now) {
    const game = room.game, bots = room.players.filter(p => p.team === team && p.role === 'listener' && p.bot);
    if (!bots.length || room.pointers.has(bots[0].id) || now - game.phaseAt < ms(2500)) return;
    const { list } = readings(game, lexicon(game.lang), team, bots[0].skill, this.random);
    if (!list.length || list[0][1] < 0.3) { room.pointers.set(bots[0].id, null); return; }
    room.pointers.set(bots[0].id, list[0][0]);
    this.changed(room);
  }

  // ---------- Play party matches ----------
  // Members alternate sides in roster order. On a side with two or more people the first person
  // whispers; a person alone on a side listens and a house bot whispers for them.
  createParty(payload) {
    const room = this.newRoom('party', { size: 'quick', timer: 60, lang: payload.options?.lang === 'en' ? 'en' : 'tr', skill: 'normal' });
    room.party = { match: payload.id, members: payload.players.map(p => p.id), forfeits: [], createdAt: this.now() };
    payload.players.forEach((m, i) => {
      const team = TEAMS[i % 2];
      const p = m.bot ? this.bot(room, team, 'listener', { skill: m.skill, house: false, id: m.id, name: m.name, color: m.color })
        : Object.assign(this.person({ name: m.name, color: m.color }), { id: m.id, team, role: 'listener', name: cleanName(m.name, 'Player', 18) });
      if (!m.bot) room.players.push(p);
    });
    for (const team of TEAMS) {
      const side = room.players.filter(p => p.team === team);
      const people = side.filter(p => !p.bot);
      const whisperer = people.length >= 2 ? people[0] : side.find(p => p.bot);
      if (whisperer) whisperer.role = 'whisperer'; else this.bot(room, team, 'whisperer');
      if (!this.listeners(room, team).length) this.bot(room, team, 'listener');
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
    return { winners, draw: !game.winner, reason, found: { sun: G.found(game, 'sun'), moon: G.found(game, 'moon') } };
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
      // Nobody left to play: the side that found more wins (its party bots score), a tie is a draw.
      if (!room.game) this.start(room);
      G.settleByStanding(room.game, 'abandoned', now);
      this.settle(room);
    }
    this.changed(room);
  }
  captureParty(room) { return this.capture(room); }
  restoreParty(saved) { const room = this.restore(saved); return room; }
  partyConnected(room) {
    const members = new Set(room.party.members), forfeits = new Set(room.party.forfeits);
    return room.players.filter(p => members.has(p.id) && !forfeits.has(p.id) && (p.bot || p.connected)).map(p => p.id);
  }

  // ---------- Saving (only while live) ----------
  capture(room) {
    return { ...room, rematch: [...room.rematch], pointers: [], plan: null, voice: null, dirty: false,
      players: room.players.map(({ ws, ...p }) => ({ ...p, connected: Boolean(p.bot), awaySince: p.bot ? null : this.now() })) };
  }
  restore(saved) {
    const room = { ...saved, rematch: new Set(saved.rematch), pointers: new Map(), plan: null, players: saved.players.map(p => ({ ...p, ws: null })) };
    // Clocks resume where they were: whatever time a turn had left when saved, it has now.
    const game = room.game, now = this.now();
    if (game?.deadline && saved.savedAt) game.deadline = now + Math.max(5000, game.deadline - saved.savedAt);
    if (room.idleSince !== null && room.idleSince !== undefined) room.idleSince = now;
    this.rooms.set(room.code, room);
    return room;
  }
  saveAll() { const at = this.now(); return [...this.rooms.values()].filter(r => r.mode !== 'party').map(r => ({ ...this.capture(r), savedAt: at })); }

  // ---------- What each browser sees ----------
  changed(room) { room.rev++; room.dirty = true; this.onChange?.(room); }
  flush() { for (const room of this.rooms.values()) if (room.dirty) { room.dirty = false; for (const p of room.players) if (p.ws) this.push(room, p); } }
  push(room, player) { this.send(player.ws, this.view(room, player)); }
  send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
  broadcast(room, msg) { for (const p of room.players) if (p.ws) this.send(p.ws, msg); }
  error(ws, code) { this.send(ws, { type: 'error', code }); }

  view(room, me) {
    const game = room.game, now = this.now();
    const showKey = game && (game.phase === 'over' || (me.role === 'whisperer' && room.phase === 'playing'));
    const lex = game ? lexicon(game.lang) : null;
    const pointers = {};
    for (const [id, tile] of room.pointers) if (tile !== null) (pointers[tile] ||= []).push(id);
    return {
      type: 'state', rev: room.rev, you: me.id,
      room: { code: room.mode === 'party' ? null : room.code, mode: room.mode, host: room.host, settings: room.settings, phase: room.phase, round: room.round, tally: room.tally, rematch: [...room.rematch] },
      players: room.players.filter(p => !p.out).map(p => ({ id: p.id, name: p.name, color: p.color, team: p.team, role: p.role, bot: p.bot, house: Boolean(p.house), skill: p.bot ? p.skill : undefined, connected: p.connected, account: Boolean(p.account), standIn: Boolean(p.standIn) })),
      game: game && {
        size: game.size, cols: game.cols, lang: game.lang, words: game.words.map(w => lex.display[w]),
        revealed: game.revealed.map((r, i) => (r ? { kind: game.key[i], by: r.by, team: r.team } : null)),
        key: showKey ? game.key : null, first: game.first, turn: game.turn, phase: game.phase, turnNo: game.turnNo,
        whisper: game.whisper && { word: upper(game.whisper.word, game.lang), count: game.whisper.count, by: game.whisper.by, bot: game.whisper.bot },
        guessesLeft: game.guessesLeft, picks: game.picks,
        log: game.log.slice(-12).map(e => ({ team: e.team, word: e.word ? upper(e.word, game.lang) : null, count: e.count, by: e.by, picks: e.picks, end: e.end || null })),
        winner: game.winner, reason: game.reason, timer: game.timer, remaining: game.deadline ? Math.max(0, game.deadline - now) : null,
        found: { sun: G.found(game, 'sun'), moon: G.found(game, 'moon') }, total: { sun: G.total(game, 'sun'), moon: G.total(game, 'moon') },
      },
      pointers,
      voice: this.voice?.view(room) || null,
    };
  }
}
