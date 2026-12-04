const { fillEmptySeats } = require('../bot-seats');

module.exports = function register(socket, deps) {
  const { metrics, helpers, fillBots } = deps;
  const {
    preflightAction, ackOk, ackError, sendViolation, logEvent,
    isGameActive, validateRoomReadiness, startNewRound, swapRoomTeams,
    withContextLock,
  } = helpers;

  socket.on('game:start', (payload = {}, callback) => {
    const action = 'game:start';
    const validatedPayload = preflightAction(socket, action, payload, callback);
    if (!validatedPayload) return;

    withContextLock(socket, action, callback, (context) => {
      if (context.room.hostSessionId !== context.player.sessionId) {
        sendViolation(socket, 'game:start', 'Only the host can start the game.');
        ackError(callback, 'Only the host can start the game.');
        return;
      }

      if (isGameActive(context.room)) {
        ackError(callback, 'A game is already running.');
        return;
      }

      // Bots take any empty seat, so a round can always be played out.
      if (!context.room.party && fillBots) fillEmptySeats(context.room, context.room.botSkill);
      const readinessError = validateRoomReadiness(context.room);
      if (readinessError) {
        sendViolation(socket, 'game:start', readinessError);
        ackError(callback, readinessError);
        return;
      }

      startNewRound(context.room, 'host');
      ackOk(callback, { started: true });
    });
  });

  socket.on('game:rematch', (payload = {}, callback) => {
    const action = 'game:rematch';
    const validatedPayload = preflightAction(socket, action, payload, callback);
    if (!validatedPayload) return;

    withContextLock(socket, action, callback, (context) => {
      if (context.room.hostSessionId !== context.player.sessionId) {
        sendViolation(socket, action, 'Only the host can start a rematch.');
        ackError(callback, 'Only the host can start a rematch.');
        return;
      }

      if (!context.room.game || context.room.game.phase !== 'finished') {
        ackError(callback, 'Rematch is only available after a game finishes.');
        return;
      }

      if (!context.room.party && fillBots) fillEmptySeats(context.room, context.room.botSkill);
      const readinessError = validateRoomReadiness(context.room);
      if (readinessError) {
        ackError(callback, readinessError);
        return;
      }

      const mode = String(validatedPayload.mode || '').trim();
      if (mode === 'swap_teams') {
        swapRoomTeams(context.room);
      }

      const startedGame = startNewRound(
        context.room,
        mode === 'swap_teams' ? 'rematch_swap' : 'rematch'
      );
      metrics.rematchStarted += 1;
      logEvent('rematch_started', {
        roomCode: context.room.code,
        mode,
        by: context.player.sessionId,
        roundNumber: startedGame.roundNumber,
        matchId: startedGame.matchId,
      });

      ackOk(callback, {
        started: true,
        mode,
        matchId: startedGame.matchId,
        roundNumber: startedGame.roundNumber,
      });
    });
  });
};
