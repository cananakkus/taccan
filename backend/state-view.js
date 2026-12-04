const { getSortedPlayers } = require('./room-utils');

module.exports = function createStateView(ctx) {
  const { io } = ctx;

  function buildMarksForCard(room, game, cardIndex) {
    const marksForCard = game.marksByCard?.[cardIndex] || new Set();
    const confidenceForCard = game.confidenceByCard?.[cardIndex] || {};
    return [...marksForCard]
      .map((sessionId) => room.players.get(sessionId))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((player) => ({
        sessionId: player.sessionId,
        name: player.name,
        team: player.team,
        confidence: confidenceForCard[player.sessionId] || 'firm',
      }));
  }

  function emitStateToRoom(room) {
    for (const player of room.players.values()) {
      if (!player.connected || !player.socketId) continue;
      const socket = io.sockets.sockets.get(player.socketId);
      if (!socket) continue;
      // The chat history goes out once per socket binding; after that the
      // client appends chat:message events. Re-sending up to 200 messages
      // with every move made each state ~60 KB.
      const includeChat = socket.data.chatSyncedRoom !== room.code;
      socket.emit('state:full', buildStateForPlayer(room, player, { includeChat }));
      socket.data.chatSyncedRoom = room.code;
    }
  }

  function buildStateForPlayer(room, viewer, { includeChat = true } = {}) {
    const { deriveRoomStatus, getRoomMode, getModeConfig } = ctx.helpers;
    const game = room.game ? buildGameView(room, room.game, viewer) : null;
    return {
      now: Date.now(),
      room: {
        code: room.code,
        tournament: Boolean(room.party),
        status: deriveRoomStatus(room),
        hostSessionId: room.hostSessionId,
        createdAt: room.createdAt,
        mode: getRoomMode(room),
        modeConfig: getModeConfig(getRoomMode(room), room),
        botSkill: room.botSkill || null,
        tally: room.tally || null,
        match: room.match ? { id: room.match.id, roundNumber: room.match.roundNumber } : null,
        ...(includeChat ? { chatMessages: room.chatMessages } : {}),
      },
      me: {
        sessionId: viewer.sessionId, name: viewer.name, color:viewer.color,
        reconnectToken: viewer.reconnectToken,
        team: viewer.team, role: viewer.role,
        connected: viewer.connected,
        isHost: room.hostSessionId === viewer.sessionId,
      },
      players: getSortedPlayers(room).map((player) => ({
        sessionId: player.sessionId, name: player.name, color:player.color,
        team: player.team, role: player.role,
        bot: Boolean(player.bot), skill: player.bot ? player.skill || 'normal' : undefined,
        connected: player.connected, joinedAt: player.joinedAt,
        isHost: room.hostSessionId === player.sessionId,
        inVoice: Boolean(room.voicePeers?.has(player.sessionId)),
        voiceMuted: Boolean(room.voiceMuted?.has(player.sessionId)),
        speaking: Boolean(room.voiceSpeaking?.has(player.sessionId)),
      })),
      game,
    };
  }

  function buildGameView(room, game, viewer) {
    const { getRoomMode, getModeConfig } = ctx.helpers;
    const showKeycard = viewer.role === 'spymaster' || game.phase === 'finished';
    const history = game.history.filter(
      (e) => e.type === 'hint' || e.type === 'guess' || e.type === 'turn_end' || e.type === 'game_end'
    );
    return {
      id: game.id,
      matchId: game.matchId || null,
      roundNumber: Number.isInteger(game.roundNumber) ? game.roundNumber : null,
      phase: game.phase, currentTeam: game.currentTeam,
      startingTeam: game.startingTeam, turnNumber: game.turnNumber,
      mode: game.mode || getRoomMode(room),
      // The seed reconstructs the keycard, even when board colors are hidden.
      seed: showKeycard ? (game.seed ?? null) : null,
      maxHintCount: game.maxHintCount ?? getModeConfig(game.mode || getRoomMode(room), room).maxHintCount,
      phaseTimer: game.phaseTimer
        ? { phase: game.phaseTimer.phase, startedAt: game.phaseTimer.startedAt, endsAt: game.phaseTimer.endsAt, durationMs: game.phaseTimer.durationMs }
        : null,
      hint: game.hint, guessesRemaining: game.guessesRemaining,
      remaining: game.remaining,
      winner: game.winner, loser: game.loser, reason: game.reason,
      showKeycard, history,
      board: game.board.map((card) => {
        const marksForCard = game.marksByCard?.[card.index] || new Set();
        const confidenceForCard = game.confidenceByCard?.[card.index] || {};
        return {
          index: card.index, word: card.word,
          revealed: card.revealed,
          revealedBy: card.revealed ? card.revealedBy : null,
          color: card.revealed || showKeycard ? card.color : null,
          marks: card.revealed ? [] : [...marksForCard]
            .map((sessionId) => room.players.get(sessionId))
            .filter(Boolean)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((player) => ({
              sessionId: player.sessionId, name: player.name, color:player.color,
              team: player.team, bot: Boolean(player.bot),
              confidence: confidenceForCard[player.sessionId] || 'firm',
            })),
        };
      }),
    };
  }

  return { buildMarksForCard, emitStateToRoom, buildStateForPlayer, buildGameView };
};
