import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/game.js';
import { chooseWhisper, chooseGuess } from '../server/bots.js';
import { lexicon } from '../server/lexicon.js';
import { clash } from '../src/words.js';

const now = 0;
const seeded = seed => G.rng(seed);

for (const lang of ['tr', 'en']) {
  const lex = lexicon(lang);
  test(`${lang}: bot whispers are legal and aim at their own tiles`, () => {
    let total = 0, counts = 0, missing = 0;
    for (let seed = 1; seed <= 300; seed++) for (const skill of ['easy', 'normal', 'hard']) {
      const g = G.deal({ lex, seed, size: seed % 3 ? 'quick' : 'classic', now });
      const w = chooseWhisper(g, lex, 'sun', skill, seeded(seed));
      if (!w) { missing++; continue; }
      total++; counts += w.count;
      assert.equal(G.checkWhisper(g, lex, w.word, w.count), w.word);
      for (const i of g.words) assert.ok(!clash(w.word, lex.words[i], lang, true), `${w.word} ~ ${lex.words[i]}`);
      assert.equal(w.targets.length, w.count);
      for (const i of w.targets) assert.equal(g.key[i], 'sun');
      const eclipse = g.key.indexOf('eclipse');
      assert.ok(lex.strength(w.word, g.words[eclipse]) < 0.3, `${w.word} points at the eclipse`);
      assert.ok(lex.understand(w.word), `${w.word} must be readable by bot listeners`);
    }
    assert.ok(missing / (total + missing) < 0.01, `bots found no whisper on ${missing} boards`);
    assert.ok(counts / total > 1.3, `bots whisper too timidly: ${(counts / total).toFixed(2)}`);
  });
  test(`${lang}: bot against bot games end, rarely by the eclipse, and the whisper helps`, () => {
    const results = { found: 0, eclipse: 0 }; let right = 0, picks = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const random = seeded(seed * 7);
      const g = G.deal({ lex, seed, first: seed % 2 ? 'sun' : 'moon', now });
      for (let step = 0; g.phase !== 'over' && step < 400; step++) {
        const team = g.turn;
        if (g.phase === 'whisper') {
          const w = chooseWhisper(g, lex, team, 'normal', random);
          if (w) G.whisper(g, { team, word: w.word, count: w.count, now }); else G.skipWhisper(g, now);
        } else {
          const move = chooseGuess(g, lex, team, 'normal', random);
          if (move.tile === undefined) { G.pass(g, { team, now, force: true }); continue; }
          if (g.picks < g.whisper.count) { picks++; if (g.key[move.tile] === team) right++; }
          G.pick(g, { team, tile: move.tile, now });
        }
      }
      assert.equal(g.phase, 'over');
      results[g.reason]++;
    }
    assert.ok(results.eclipse <= 20, `eclipse ended ${results.eclipse} of 200 games`);
    assert.ok(right / picks > 0.75, `listeners read only ${(100 * right / picks).toFixed(0)}% of whispers right`);
  });
  test(`${lang}: a bot listener never reads the key`, () => {
    const g = G.deal({ lex, seed: 5, now });
    const w = chooseWhisper(g, lex, 'sun', 'normal', seeded(1));
    G.whisper(g, { team: 'sun', word: w.word, count: w.count, now });
    const a = chooseGuess(g, lex, 'sun', 'hard', seeded(2));
    const blind = { ...g, key: g.key.map(() => 'cloud') };
    const b = chooseGuess(blind, lex, 'sun', 'hard', seeded(2));
    assert.deepEqual(a, b);
  });
}
