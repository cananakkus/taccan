// Offline bot-vs-bot balance check: node test/tools/bot-sim.js [rounds per cell]
// Prints each skill pair's win rate (row vs column, colours alternated), agents
// found per turn, clue sizes (first clue and all clues), assassin losses,
// repeated clues and the time a clue takes.
const { createGameState, mulberry32, resolveGuess, advanceTurn } = require('../../backend/game-engine');
const { chooseClue, chooseGuess } = require('../../backend/bots');

const ROUNDS = Number(process.argv[2]) || 200;
const SKILLS = ['easy', 'normal', 'hard'];

function play(skills, seed) {
  const game = createGameState({ seed });
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const seat = (team, role) => ({ sessionId: `${team}-${role}-${seed}`, team, role, skill: skills[team] });
  const seats = { red: [seat('red', 'spymaster'), seat('red', 'operative')], blue: [seat('blue', 'spymaster'), seat('blue', 'operative')] };
  const stats = { clues: [], first: {}, turns: { red: 0, blue: 0 }, found: { red: 0, blue: 0 }, ms: 0, repeats: 0 };
  const said = { red: new Set(), blue: new Set() };
  for (let step = 0; step < 400 && game.phase !== 'finished'; step += 1) {
    const team = game.currentTeam;
    const [spymaster, operative] = seats[team];
    if (game.phase === 'hint') {
      const t0 = performance.now();
      const clue = chooseClue(game, spymaster, rng);
      stats.ms += performance.now() - t0;
      if (said[team].has(clue.word)) stats.repeats += 1;
      said[team].add(clue.word);
      stats.clues.push({ team, count: clue.count });
      if (!stats.first[team]) stats.first[team] = clue.count;
      stats.turns[team] += 1;
      game.hint = { word: clue.word, count: clue.count, team };
      game.phase = 'guess'; game.guessesRemaining = clue.count + 1;
      game.history.push({ type: 'hint', team, word: clue.word, count: clue.count });
    } else {
      const decision = chooseGuess(game, operative, rng);
      if (decision.type === 'guess') {
        const card = game.board[decision.index];
        if (card.color === team) stats.found[team] += 1;
        resolveGuess(game, operative, card);
      } else advanceTurn(game, 'player_ended');
    }
  }
  return { game, stats };
}

const table = {}; const per = {};
for (const a of SKILLS) for (const b of SKILLS) {
  let wins = 0;
  for (let i = 0; i < ROUNDS; i += 1) {
    const seed = 1000 + i * 7919 + SKILLS.indexOf(a) * 31 + SKILLS.indexOf(b) * 131;
    const aRed = i % 2 === 0;
    const { game, stats } = play(aRed ? { red: a, blue: b } : { red: b, blue: a }, seed);
    const aTeam = aRed ? 'red' : 'blue';
    if (game.winner === aTeam) wins += 1; else if (!game.winner) wins += 0.5;
    for (const [team, skill] of [[aTeam, a], [aTeam === 'red' ? 'blue' : 'red', b]]) {
      const p = per[skill] ||= { turns: 0, found: 0, sizes: [0, 0, 0, 0, 0], first: [0, 0, 0, 0, 0], assassin: 0, rounds: 0, ms: 0, clues: 0, repeats: 0 };
      p.rounds += 1;
      p.turns += stats.turns[team]; p.found += stats.found[team];
      for (const c of stats.clues) if (c.team === team) { p.sizes[Math.min(4, c.count)] += 1; p.clues += 1; }
      if (stats.first[team]) p.first[Math.min(4, stats.first[team])] += 1;
      if (game.reason === 'assassin' && game.loser === team) p.assassin += 1;
    }
    per[a].ms += stats.ms; per[a].repeats += stats.repeats / 2;
  }
  table[`${a}|${b}`] = Math.round((wins / ROUNDS) * 100);
}
console.log(`win % (row vs column), ${ROUNDS} rounds per cell`);
console.log(['', ...SKILLS].map((s) => s.padEnd(8)).join(''));
for (const a of SKILLS) console.log([a, ...SKILLS.map((b) => `${table[`${a}|${b}`]}%`)].map((s) => String(s).padEnd(8)).join(''));
const pct = (row, i) => `${Math.round((row[i] / row.reduce((x, y) => x + y, 0)) * 100)}%`;
for (const s of SKILLS) {
  const p = per[s];
  console.log(`${s}: agents/turn ${(p.found / p.turns).toFixed(2)}, clue size avg ${(p.sizes.reduce((x, n, i) => x + n * i, 0) / p.clues).toFixed(2)}`
    + ` (1:${pct(p.sizes, 1)} 2:${pct(p.sizes, 2)} 3:${pct(p.sizes, 3)} 4:${pct(p.sizes, 4)}),`
    + ` first clue 1:${pct(p.first, 1)} 2:${pct(p.first, 2)} 3:${pct(p.first, 3)} 4:${pct(p.first, 4)},`
    + ` assassin losses ${Math.round((p.assassin / p.rounds) * 100)}%, turns/round ${(p.turns / p.rounds).toFixed(1)}, repeats ${(p.repeats / (p.rounds / 2)).toFixed(2)}/round`);
}
