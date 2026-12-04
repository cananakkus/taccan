const { randomUUID, randomBytes } = require('node:crypto');

// Computer players a host seats in a normal room (party rooms take theirs from
// the hub). Shared by the "+ Bot" pickers, quick play and the start button,
// which fills every empty seat so a round can always be played out.
const BOT_NAMES = ['Atlas', 'Cipher', 'Echo', 'Vesper', 'Quill', 'Orion', 'Juno', 'Nova', 'Sable', 'Rook', 'Wren', 'Onyx'];
const MAX_BOTS = 6;
const SKILLS = ['easy', 'normal', 'hard'];

function seatBot(room, team, skill = 'normal', role = null) {
  const players = [...room.players.values()];
  const used = new Set(players.map((p) => p.name));
  const name = BOT_NAMES.find((candidate) => !used.has(candidate)) || `Bot ${players.length + 1}`;
  const hasSpymaster = players.some((p) => p.team === team && p.role === 'spymaster');
  const now = Date.now();
  const bot = {
    sessionId: randomUUID(),
    reconnectToken: randomBytes(32).toString('base64url'),
    socketId: null,
    name,
    team,
    role: role || (hasSpymaster ? 'operative' : 'spymaster'),
    connected: true,
    joinedAt: now,
    lastSeenAt: now,
    bot: true,
    skill: SKILLS.includes(skill) ? skill : 'normal',
  };
  room.players.set(bot.sessionId, bot);
  room.lastActiveAt = now;
  return bot;
}

// The seats a round still needs: each team wants a spymaster (any, even one
// who dropped and may come back) and an operative who is here (or a bot).
function missingSeats(room) {
  const players = [...room.players.values()];
  const missing = [];
  for (const team of ['red', 'blue']) {
    const members = players.filter((p) => p.team === team);
    if (!members.some((p) => p.role === 'spymaster')) missing.push({ team, role: 'spymaster' });
    if (!members.some((p) => p.role === 'operative' && (p.bot || p.connected))) missing.push({ team, role: 'operative' });
  }
  return missing;
}

// Seats a bot in every missing seat. Uses `skill`, else the room's bots' skill
// when they agree, else normal. Returns the bots seated (none past MAX_BOTS).
function fillEmptySeats(room, skill = null) {
  // Only for a table someone plays at: spectators alone get no bots.
  if (![...room.players.values()].some((p) => !p.bot && p.connected && p.team !== 'none' && p.role !== 'spectator')) return [];
  const bots = [...room.players.values()].filter((p) => p.bot);
  const skills = new Set(bots.map((p) => p.skill || 'normal'));
  const chosen = skill || (skills.size === 1 ? [...skills][0] : 'normal');
  const seated = [];
  for (const seat of missingSeats(room)) {
    if (bots.length + seated.length >= MAX_BOTS) break;
    seated.push(seatBot(room, seat.team, chosen, seat.role));
  }
  return seated;
}

// A person joining a normal room plays at once: an operative on the side with
// fewer people (then fewer players, then red).
function balancedTeam(room, exceptSessionId = null) {
  const count = { red: [0, 0], blue: [0, 0] };
  for (const p of room.players.values()) {
    if (p.sessionId === exceptSessionId || !count[p.team]) continue;
    if (!p.bot && p.connected) count[p.team][0] += 1;
    count[p.team][1] += 1;
  }
  const [r, b] = [count.red, count.blue];
  if (r[0] !== b[0]) return r[0] < b[0] ? 'red' : 'blue';
  if (r[1] !== b[1]) return r[1] < b[1] ? 'red' : 'blue';
  return 'red';
}

module.exports = { BOT_NAMES, MAX_BOTS, SKILLS, seatBot, missingSeats, fillEmptySeats, balancedTeam };
