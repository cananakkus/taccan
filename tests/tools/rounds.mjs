// Whole rounds between two bot teams, straight on the rules (no rooms, no clock), and what happened in them.
import * as G from '../../server/game.js';
import { chooseClue, chooseGuess } from '../../server/bots.js';
import { lexicon } from '../../server/lexicon.js';

export function playRound(lang, seed, skills, tell = () => {}) {
  const lex = lexicon(lang), random = G.rng(seed * 7919 + 1), g = G.deal({ lex, first: seed % 2 ? 'orange' : 'blue', seed: seed * 31, now: 0 });
  for (let step = 0; g.phase !== 'over' && step < 400; step++) {
    const team = g.turn, skill = skills[team];
    if (g.phase === 'clue') {
      const c = chooseClue(g, lex, team, skill, random, `${team}g${seed}`);
      if (c) { tell({ clue: c, team, game: g, lex }); G.giveClue(g, { team, word: c.word, count: c.count, targets: c.targets, bot: true, by: 'bot', now: 0 }); g.log.at(-1).left = G.left(g, team); } else G.skipClue(g, 0);
    } else {
      const m = chooseGuess(g, lex, team, skill, `${team}l${seed}`);
      if (m.pass) { tell({ stop: m, team, game: g, lex }); G.pass(g, { team, now: 0 }); } else tell({ card: m.tile, kind: G.pick(g, { team, tile: m.tile, by: 'bot', now: 0 }), extra: m.extra, team, game: g, lex });
    }
  }
  return g;
}
export function measure(lang, rounds, orange, blue = orange) {
  const sum = { wrong: 0, neutral: 0, theirs: 0, gave: 0, cat: 0, clean: 0, stuck: 0, orange: 0, first: 0, ones: 0, twos: 0, threes: 0, earlyOnes: 0, early: 0, clues: 0 }, turns = [];
  for (let seed = 1; seed <= rounds; seed++) {
    const g = playRound(lang, seed, { orange, blue }); if (g.phase !== 'over') { sum.stuck++; continue; }
    let wrong = 0, gave = 0;
    for (const e of g.log) { for (const i of e.picks) { const k = g.key[i]; if (k === e.team) continue; wrong++; if (k === 'neutral') sum.neutral++; else if (k !== 'cat') { sum.theirs++; gave = 1; } }
      if (e.word) { sum.clues++; if (e.count === 1) sum.ones++; else if (e.count === 2) sum.twos++; else sum.threes++; if (e.left >= 5) { sum.early++; if (e.count === 1) sum.earlyOnes++; } } }
    sum.wrong += wrong; sum.gave += gave; if (!wrong) sum.clean++; if (g.reason === 'cat') sum.cat++; if (g.winner === 'orange') sum.orange++; if (g.winner === g.first) sum.first++; turns.push(g.turnNo);
  }
  turns.sort((a, b) => a - b); const at = q => turns[Math.floor((turns.length - 1) * q)], share = n => n / rounds;
  return { wrong: share(sum.wrong), neutral: share(sum.neutral), theirs: share(sum.theirs), gave: share(sum.gave), cat: share(sum.cat), clean: share(sum.clean), orange: share(sum.orange), first: share(sum.first), stuck: sum.stuck,
    ones: sum.ones / sum.clues, twos: sum.twos / sum.clues, threes: sum.threes / sum.clues, earlyOnes: sum.earlyOnes / sum.early, turns: [at(0.1), at(0.5), at(0.9)] };
}
// What a round of bots should feel like at normal: read as ranges, for both languages.
export const WANTED = { wrong: [1.7, 4], gave: [0.4, 0.68], cat: [0.03, 0.1], clean: [0, 0.18], middle: [7, 10] };
