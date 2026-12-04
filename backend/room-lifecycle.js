const { randomUUID, randomBytes } = require('crypto');
const { createGameState } = require('./game-engine');
const { getRoomReadinessError } = require('./room-utils');
const { cleanText } = require('./text');
module.exports = function createRoomLifecycle(ctx) {
  const { rooms, io, metrics } = ctx;

  function sanitizeName(value) {
    const normalized = cleanText(value, ctx.constants.PLAYER_NAME_MAX);
    return normalized || `Player-${Math.floor(Math.random() * 900 + 100)}`;
  }

  function createPlayer(name, socketId) {
    return {
      sessionId: randomUUID(),
      reconnectToken: randomBytes(32).toString('base64url'),
      socketId,
      name: sanitizeName(name),
      team: 'none',
      role: 'spectator',
      connected: true,
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
    };
  }

  function createRoomCode() {
    const { ROOM_CODE_ALPHABET, MAX_ROOM_CODE_ATTEMPTS } = ctx.constants;
    for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    throw new Error(`Failed to generate unique room code after ${MAX_ROOM_CODE_ATTEMPTS} attempts.`);
  }

  function getNormalizedMode(value) {
    const normalized = String(value || '').toLowerCase().trim();
    return ctx.constants.ROOM_MODE_VALUES.has(normalized) ? normalized : 'casual';
  }

  function getRoomMode(room) {
    if (!room) return 'casual';
    const normalized = getNormalizedMode(room.mode);
    if (room.mode !== normalized) room.mode = normalized;
    return normalized;
  }

  function getModeConfig(mode, room) {
    const normalizedMode = getNormalizedMode(mode);
    const config = { ...(ctx.constants.MODE_CONFIG[normalizedMode] || ctx.constants.MODE_CONFIG.casual) };
    if (normalizedMode === 'blitz' && room && room.blitzConfig) {
      if (Number.isInteger(room.blitzConfig.hintTimerMs) && room.blitzConfig.hintTimerMs > 0) {
        config.hintTimerMs = room.blitzConfig.hintTimerMs;
      }
      if (Number.isInteger(room.blitzConfig.guessTimerMs) && room.blitzConfig.guessTimerMs > 0) {
        config.guessTimerMs = room.blitzConfig.guessTimerMs;
      }
    }
    return config;
  }

  function isGameActive(room) {
    return Boolean(room.game && room.game.phase !== 'finished');
  }

  function validateRoomReadiness(room) {
    return getRoomReadinessError(room);
  }

  function deriveRoomStatus(room) {
    if (!room.game) return 'lobby';
    if (room.game.phase === 'finished') return 'finished';
    return 'in_game';
  }

  function startNewRound(room, trigger = 'manual') {
    const { clearPhaseTimerState, clearMvpTimer, syncPhaseTimerForCurrentPhase, emitStateToRoom, logEvent } = ctx.helpers;
    clearPhaseTimerState(room);
    clearMvpTimer(room.code);
    const match = getNextMatch(room);
    const roomMode = getRoomMode(room);
    const modeConfig = getModeConfig(roomMode, room);
    room.match = match;
    room.game = createGameState({
      matchId: match.id,
      roundNumber: match.roundNumber,
      mode: roomMode,
      maxHintCount: modeConfig.maxHintCount,
    });
    room.lastActiveAt = Date.now();

    io.to(room.code).emit('game:started', {
      roomCode: room.code,
      startingTeam: room.game.startingTeam,
      matchId: room.game.matchId,
      roundNumber: room.game.roundNumber,
      mode: room.game.mode,
      maxHintCount: room.game.maxHintCount,
      trigger,
    });

    syncPhaseTimerForCurrentPhase(room, room.game.phase, `round_started:${trigger}`);
    emitStateToRoom(room);
    metrics.gameStart += 1;
    logEvent('game_started', {
      roomCode: room.code, trigger,
      startingTeam: room.game.startingTeam,
      matchId: room.game.matchId,
      roundNumber: room.game.roundNumber,
      mode: room.game.mode,
      maxHintCount: room.game.maxHintCount,
    });

    return room.game;
  }

  function getNextMatch(room) {
    if (room.match && room.match.id && Number.isInteger(room.match.roundNumber)) {
      return { id: room.match.id, roundNumber: room.match.roundNumber + 1 };
    }
    return { id: randomUUID(), roundNumber: 1 };
  }

  function swapRoomTeams(room) {
    if (room.tally) room.tally = { red: room.tally.blue, blue: room.tally.red };
    for (const player of room.players.values()) {
      if (player.team === 'red') { player.team = 'blue'; continue; }
      if (player.team === 'blue') { player.team = 'red'; }
    }
  }

  return {
    sanitizeName, createPlayer, createRoomCode,
    getNormalizedMode, getRoomMode, getModeConfig,
    isGameActive, validateRoomReadiness, deriveRoomStatus,
    startNewRound, getNextMatch, swapRoomTeams,
  };
};
