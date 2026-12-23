import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/game.js';
import { chooseClue, chooseGuess } from '../server/bots.js';
import { lexicon } from '../server/lexicon.js';
import { clash } from '../src/words.js';
import { UNLIMITED } from '../src/rules.js';

const now = 0;
const seeded = seed => G.rng(seed);

for (const lang of ['tr', 'en']) {
  const lex = lexicon(lang);
  test(`${lang}: bot clues are legal and aim at their own cards`, () => {
    let total = 0, counts = 0, missing = 0;
    for (let seed = 1; seed <= 250; seed++) for (const skill of ['easy', 'normal', 'hard']) {
      const g = G.deal({ lex, seed, now });
      const c = chooseClue(g, lex, 'orange', skill, seeded(seed));
      if (!c) { missing++; continue; }
      total++; counts += c.count;
      assert.equal(G.checkClue(g, lex, c.word, c.count), c.word);
      for (const i of g.words) assert.ok(!clash(c.word, lex.words[i], lang, true), `${c.word} ~ ${lex.words[i]}`);
      assert.equal(c.targets.length, c.count);
      for (const i of c.targets) assert.equal(g.key[i], 'orange');
      const cat = g.key.indexOf('cat');
      assert.ok(lex.strength(c.word, g.words[cat]) < 0.3, `${c.word} points at the black cat`);
      assert.ok(lex.understand(c.word), `${c.word} must be readable by bot guessers`);
    }
    assert.ok(missing / (total + missing) < 0.01, `bots found no clue on ${missing} boards`);
    assert.ok(counts / total > 1.2, `bots give too timid clues: ${(counts / total).toFixed(2)}`);
  });
  test(`${lang}: bot against bot games end, rarely by the black cat, and the clue helps`, () => {
    const results = { found: 0, gift: 0, cat: 0 }; let right = 0, picks = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed * 7);
      const g = G.deal({ lex, seed, first: seed % 2 ? 'orange' : 'blue', now });
      for (let step = 0; g.phase !== 'over' && step < 400; step++) {
        const team = g.turn;
        if (g.phase === 'clue') {
          const c = chooseClue(g, lex, team, 'normal', random);
          if (c) G.giveClue(g, { team, word: c.word, count: c.count, bot: true, now }); else G.skipClue(g, now);
        } else {
          const move = chooseGuess(g, lex, team, 'normal', random);
          if (move.tile === undefined) { G.pass(g, { team, now }); continue; }
          if (g.picks < g.clue.count) { picks++; if (g.key[move.tile] === team) right++; }
          G.pick(g, { team, tile: move.tile, now });
        }
      }
      assert.equal(g.phase, 'over');
      results[g.reason]++;
    }
    assert.ok(results.cat <= 15, `the black cat ended ${results.cat} of 150 games`);
    assert.ok(right / picks > 0.75, `guessers read only ${(100 * right / picks).toFixed(0)}% of clues right`);
  });
  test(`${lang}: a bot guesser never reads the key, and always guesses at least once`, () => {
    const g = G.deal({ lex, seed: 5, now });
    const c = chooseClue(g, lex, 'orange', 'normal', seeded(1));
    G.giveClue(g, { team: 'orange', word: c.word, count: c.count, bot: true, now });
    const a = chooseGuess(g, lex, 'orange', 'hard', seeded(2));
    const blind = { ...g, key: g.key.map(() => 'neutral') };
    const b = chooseGuess(blind, lex, 'orange', 'hard', seeded(2));
    assert.deepEqual(a, b);
    for (const count of [0, UNLIMITED]) {
      const h = G.deal({ lex, seed: 6, now });
      G.giveClue(h, { team: 'orange', word: 'qqqq', count, now });
      assert.ok(chooseGuess(h, lex, 'orange', 'normal', seeded(3)).tile !== undefined);
    }
  });
}
