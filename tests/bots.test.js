import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/game.js';
import { chooseClue, chooseGuess, mind } from '../server/bots.js';
import { measure, WANTED } from './tools/rounds.mjs';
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
      for (const i of c.targets) { assert.equal(g.key[i], 'orange'); assert.ok(lex.strength(c.word, g.words[i]) > 0.1, `${c.word} has nothing to do with ${lex.words[g.words[i]]}`); }
      assert.ok(lex.understand(c.word), `${c.word} must be readable by bot guessers`);
    }
    assert.ok(missing / (total + missing) < 0.01, `bots found no clue on ${missing} boards`);
    assert.ok(counts / total > 1.9, `bots give too timid clues: ${(counts / total).toFixed(2)}`);
  });
  test(`${lang}: rounds of bots have mistakes in them, more at easy and fewer at hard`, () => {
    const easy = measure(lang, 200, 'easy'), normal = measure(lang, 300, 'normal'), hard = measure(lang, 200, 'hard'), match = measure(lang, 200, 'hard', 'easy');
    for (const m of [easy, normal, hard, match]) assert.equal(m.stuck, 0);
    const within = (name, x, [a, b]) => assert.ok(x >= a && x <= b, `${name} is ${x.toFixed(2)}, wanted ${a} to ${b}`);
    within('wrong cards a round', normal.wrong, WANTED.wrong); within('rounds that gave the others a card', normal.gave, WANTED.gave); within('rounds the cat ended', normal.cat, WANTED.cat);
    within('rounds without a mistake', normal.clean, WANTED.clean); within('turns', normal.turns[1], WANTED.middle);
    assert.ok(easy.wrong > normal.wrong * 1.25 && hard.wrong < normal.wrong * 0.75, `wrong cards: easy ${easy.wrong}, normal ${normal.wrong}, hard ${hard.wrong}`);
    within('a 1 while five or more cards are left', normal.earlyOnes, [0, 0.2]); within('hard against easy', match.orange, [0.72, 0.92]); within('the starting team', normal.first, [0.38, 0.62]);
  });
  test(`${lang}: every wrong card fits the clue, and each bot has a steady head of its own`, () => {
    for (let seed = 1; seed <= 150; seed++) {
      const g = G.deal({ lex, seed, now }), c = chooseClue(g, lex, 'orange', 'easy', seeded(seed)); if (!c) continue;
      G.giveClue(g, { team: 'orange', word: c.word, count: c.count, bot: true, now });
      const m = chooseGuess(g, lex, 'orange', 'easy', `bot${seed}`); assert.ok(lex.strength(c.word, g.words[m.tile]) > 0, `${c.word} was read as ${lex.words[g.words[m.tile]]}`);
      assert.deepEqual(m, chooseGuess(g, lex, 'orange', 'easy', `bot${seed}`));
    }
    const clue = [...lex.say].find(c => lex.links.get(c).size > 5), of = head => [...lex.links.get(clue).keys()].map(mind(lex, head, 0.7)(clue));
    assert.deepEqual(of('a'), of('a')); assert.notDeepEqual(of('a'), of('b'));
  });
  test(`${lang}: a person's clear clue is found, and a thin one stops a bot early`, () => {
    let found = 0, want = 0, wrong = 0, n = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const g = G.deal({ lex, seed, now }), c = chooseClue(g, lex, 'orange', 'hard', seeded(seed), 'a person'); if (!c || c.count < 2) continue;
      n++; want += c.count; G.giveClue(g, { team: 'orange', word: c.word, count: c.count, by: 'p', now });
      while (g.phase === 'guess' && g.turn === 'orange') { const m = chooseGuess(g, lex, 'orange', 'normal', `bot${seed}`); if (m.pass) break; if (G.pick(g, { team: 'orange', tile: m.tile, now }) === 'orange') found++; else wrong++; }
    }
    assert.ok(found / want > 0.65, `${(found / want).toFixed(2)} of the cards found`); assert.ok(wrong / n < 0.35, `${(wrong / n).toFixed(2)} wrong cards a clue`);
  });
  test(`${lang}: a bot guesser never reads the key, and always guesses at least once`, () => {
    const g = G.deal({ lex, seed: 5, now });
    const c = chooseClue(g, lex, 'orange', 'normal', seeded(1));
    G.giveClue(g, { team: 'orange', word: c.word, count: c.count, bot: true, now });
    const a = chooseGuess(g, lex, 'orange', 'hard', 'a head');
    const blind = { ...g, key: g.key.map(() => 'neutral') };
    const b = chooseGuess(blind, lex, 'orange', 'hard', 'a head');
    assert.deepEqual(a, b);
    for (const count of [0, UNLIMITED]) {
      const h = G.deal({ lex, seed: 6, now });
      G.giveClue(h, { team: 'orange', word: 'qqqq', count, now });
      assert.ok(chooseGuess(h, lex, 'orange', 'normal', 'a head').tile !== undefined);
    }
  });
}
