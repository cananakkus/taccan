const { BOT_NAMES, MAX_BOTS, SKILLS, seatBot } = require('../bot-seats');

// Hosts can seat computer players in normal rooms, so a short table (or a
// single person) can still play. Party rooms take their bots from the hub.
module.exports = function register(socket, deps) {
  const { helpers, constants } = deps;
  const { preflightAction, getContext, ackOk, ackError, emitStateToRoom, clearMarksForSession } = helpers;
  const { getConnectedPlayerCount } = require('../room-utils');

  function hostContext(action, callback) {
    const context = getContext(socket, action);
    if (!context) { ackError(callback, 'You are not in a room.'); return null; }
    if (context.room.hostSessionId !== context.player.sessionId) { ackError(callback, 'Only the host can seat or remove bots.'); return null; }
    return context;
  }

  socket.on('room:bot_add', (payload = {}, callback) => {
    const action = 'room:bot_add';
    const body = preflightAction(socket, action, payload, callback);
    if (!body) return;
    const context = hostContext(action, callback);
    if (!context) return;
    const { room } = context;
    const players = [...room.players.values()];
    if (players.filter((p) => p.bot).length >= MAX_BOTS) { ackError(callback, `A room can seat at most ${MAX_BOTS} bots.`); return; }
    if (getConnectedPlayerCount(room) >= constants.ROOM_CONNECTED_LIMIT) { ackError(callback, 'Room is full.'); return; }
    const bot = seatBot(room, body.team, body.skill || 'normal');
    emitStateToRoom(room);
    ackOk(callback, { sessionId: bot.sessionId, name: bot.name, role: bot.role });
  });

  socket.on('room:bot_remove', (payload = {}, callback) => {
    const action = 'room:bot_remove';
    const body = preflightAction(socket, action, payload, callback);
    if (!body) return;
    const context = hostContext(action, callback);
    if (!context) return;
    const { room } = context;
    const bot = room.players.get(body.sessionId);
    if (!bot?.bot) { ackError(callback, 'That bot is not in this room.'); return; }
    clearMarksForSession(room, bot.sessionId);
    room.players.delete(bot.sessionId);
    room.lastActiveAt = Date.now();
    emitStateToRoom(room);
    ackOk(callback, { removed: true });
  });

  // One skill for every bot at the table (between rounds).
  socket.on('room:bot_skill', (payload = {}, callback) => {
    const action = 'room:bot_skill';
    const body = preflightAction(socket, action, payload, callback);
    if (!body) return;
    const context = hostContext(action, callback);
    if (!context) return;
    const { room } = context;
    if (room.party) { ackError(callback, 'The party sets its own bots.'); return; }
    if (room.game && room.game.phase !== 'finished') { ackError(callback, 'Change bots between rounds.'); return; }
    room.botSkill = body.skill;
    for (const player of room.players.values()) if (player.bot) player.skill = body.skill;
    room.lastActiveAt = Date.now();
    emitStateToRoom(room);
    ackOk(callback, { skill: body.skill });
  });
};

module.exports.SKILLS = SKILLS;
module.exports.MAX_BOTS = MAX_BOTS;
module.exports.BOT_NAMES = BOT_NAMES;
