import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/game.js';
import { lexicon } from '../server/lexicon.js';
import { BOARD, UNLIMITED, TIMERS } from '../src/rules.js';
import { clash } from '../src/words.js';

const now = 1_000_000;
for (const lang of ['tr', 'en']) {
  const lex = lexicon(lang);
  test(`${lang}: deals 25 words with 9 / 8 / 7 neutral / 1 black cat and no clashing words`, () => {
    for (let seed = 1; seed <= 200; seed++) {
      const first = seed % 2 ? 'orange' : 'blue';
      const g = G.deal({ lex, first, seed, now });
      assert.equal(g.words.length, 25); assert.equal(g.cols, 5);
      assert.equal(new Set(g.words).size, 25);
      assert.equal(g.first, first); assert.equal(g.turn, first); assert.equal(g.phase, 'clue');
      assert.equal(G.total(g, first), BOARD.first);
      assert.equal(G.total(g, first === 'orange' ? 'blue' : 'orange'), BOARD.second);
      assert.equal(g.key.filter(k => k === 'cat').length, 1);
      assert.equal(g.key.filter(k => k === 'neutral').length, 7);
      const words = g.words.map(w => lex.words[w]);
      for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) assert.ok(!clash(words[i], words[j], lang, true), `${words[i]} / ${words[j]}`);
      for (const w of words) assert.ok(!['turuncu', 'mavi', 'tarafsız', 'orange', 'blue', 'neutral'].includes(w));
    }
  });
  test(`${lang}: the same seed deals the same board`, () => {
    assert.deepEqual(G.deal({ lex, seed: 42, now }), G.deal({ lex, seed: 42, now }));
  });
}

test('clues: one word, a number 0-9 or unlimited, never a showing board word or a form or part of one', () => {
  const lex = lexicon('tr');
  const g = G.deal({ lex, seed: 7, now });
  const board = lex.words[g.words[0]];
  const err = (word, count) => { try { G.checkClue(g, lex, word, count); return null; } catch (e) { return e.code; } };
  assert.equal(err('iki kelime', 1), 'ONE_WORD');
  assert.equal(err('', 1), 'ONE_WORD');
  assert.equal(err('a1', 1), 'ONE_WORD');
  assert.equal(err('deniz', -1), 'COUNT');
  assert.equal(err('deniz', 10), 'COUNT');
  assert.equal(err('deniz', 1.5), 'COUNT');
  assert.equal(err('deniz', '2'), 'COUNT');
  for (const n of [0, 1, 9, UNLIMITED]) assert.notEqual(err('qwzx', n), 'COUNT');
  assert.equal(err(board, 1), 'ON_BOARD');
  assert.equal(err(board.toLocaleUpperCase('tr'), 1), 'ON_BOARD');
  assert.equal(err(`${board}lar`, 1), 'ON_BOARD');
  // A covered word is fair game again.
  g.revealed[0] = { by: 'x', team: 'orange' };
  const others = g.words.slice(1).map(w => lex.words[w]);
  if (!others.some(w => clash(board, w, 'tr'))) assert.equal(err(board, 1), null);
});
test('a part of a compound board word is not a clue', () => {
  const lex = lexicon('en');
  const g = G.deal({ lex, seed: 1, now });
  const i = lex.words.indexOf('horseshoe') >= 0 ? lex.words.indexOf('horseshoe') : lex.words.findIndex(w => w.length >= 9);
  g.words[0] = i;
  const word = lex.words[i];
  assert.throws(() => G.checkClue(g, lex, word.slice(0, 5), 1), { code: 'ON_BOARD' });
});

function game(first = 'orange') { return G.deal({ lex: lexicon('en'), seed: 99, first, now }); }
const tiles = (g, kind) => g.key.map((k, i) => (k === kind ? i : -1)).filter(i => i >= 0);

test('own card: keep guessing; guesses run out at the number plus one', () => {
  const g = game();
  G.giveClue(g, { team: 'orange', word: 'xyz', count: 1, by: 'a', now });
  assert.equal(g.phase, 'guess'); assert.equal(g.guessesLeft, 2);
  const [a, b] = tiles(g, 'orange');
  assert.equal(G.pick(g, { team: 'orange', tile: a, by: 'p', now }), 'orange');
  assert.equal(g.turn, 'orange');
  G.pick(g, { team: 'orange', tile: b, by: 'p', now });
  assert.equal(g.turn, 'blue'); assert.equal(g.phase, 'clue'); assert.equal(g.log[0].end, 'done');
});
test('0 and unlimited allow any number of guesses, but at least one', () => {
  for (const count of [0, UNLIMITED]) {
    const g = game();
    G.giveClue(g, { team: 'orange', word: 'xyz', count, by: 'a', now });
    assert.equal(g.guessesLeft, null);
    assert.throws(() => G.pass(g, { team: 'orange', now }), { code: 'PICK_FIRST' });
    for (const tile of tiles(g, 'orange').slice(0, 6)) G.pick(g, { team: 'orange', tile, now });
    assert.equal(g.turn, 'orange'); assert.equal(g.picks, 6);
    G.pass(g, { team: 'orange', now });
    assert.equal(g.turn, 'blue');
  }
});
test('a neutral card or the other team’s card ends the turn, and theirs counts for them', () => {
  const g = game();
  G.giveClue(g, { team: 'orange', word: 'xyz', count: 3, by: 'a', now });
  G.pick(g, { team: 'orange', tile: tiles(g, 'neutral')[0], by: 'p', now });
  assert.equal(g.turn, 'blue'); assert.equal(g.log[0].end, 'neutral');
  G.giveClue(g, { team: 'blue', word: 'abc', count: 2, by: 'b', now });
  G.pick(g, { team: 'blue', tile: tiles(g, 'orange')[0], by: 'q', now });
  assert.equal(g.turn, 'orange'); assert.equal(g.log[1].end, 'miss');
  assert.equal(G.found(g, 'orange'), 1); assert.equal(G.left(g, 'orange'), 8);
});
test('the black cat loses at once for the team that reveals it', () => {
  const g = game();
  G.giveClue(g, { team: 'orange', word: 'xyz', count: 2, by: 'a', now });
  G.pick(g, { team: 'orange', tile: tiles(g, 'cat')[0], by: 'p', now });
  assert.equal(g.phase, 'over'); assert.equal(g.winner, 'blue'); assert.equal(g.reason, 'cat'); assert.equal(g.log[0].end, 'cat');
});
test('a team wins when all its cards are revealed, even by the other team', () => {
  const g = game();
  const blue = tiles(g, 'blue');
  for (let i = 0; i < blue.length - 1; i++) g.revealed[blue[i]] = { by: 'x', team: 'blue' };
  G.giveClue(g, { team: 'orange', word: 'xyz', count: 1, by: 'a', now });
  G.pick(g, { team: 'orange', tile: blue.at(-1), by: 'p', now });
  assert.equal(g.winner, 'blue'); assert.equal(g.reason, 'gift');
  const h = game();
  const orange = tiles(h, 'orange');
  for (let i = 0; i < orange.length - 1; i++) h.revealed[orange[i]] = { by: 'x', team: 'orange' };
  G.giveClue(h, { team: 'orange', word: 'xyz', count: 1, by: 'a', now });
  G.pick(h, { team: 'orange', tile: orange.at(-1), by: 'p', now });
  assert.equal(h.winner, 'orange'); assert.equal(h.reason, 'found');
});
test('ending guessing needs a guess first; the wrong team cannot act', () => {
  const g = game();
  assert.throws(() => G.giveClue(g, { team: 'blue', word: 'x', count: 1, now }), { code: 'NOT_YOUR_TURN' });
  G.giveClue(g, { team: 'orange', word: 'xyz', count: 2, by: 'a', now });
  assert.throws(() => G.pass(g, { team: 'orange', now }), { code: 'PICK_FIRST' });
  assert.throws(() => G.pick(g, { team: 'blue', tile: 0, now }), { code: 'NOT_YOUR_TURN' });
  G.pick(g, { team: 'orange', tile: tiles(g, 'orange')[0], now });
  assert.throws(() => G.pick(g, { team: 'orange', tile: tiles(g, 'orange')[0], now }), { code: 'TAKEN' });
  G.pass(g, { team: 'orange', now });
  assert.equal(g.turn, 'blue');
});
test('the clock: extra time for the first clue, then the turn passes', () => {
  const lex = lexicon('tr');
  const g = G.deal({ lex, seed: 3, timer: 'quick', now });
  const { first, clue, guess, bonus } = TIMERS.quick, s = 1000;
  assert.equal(g.deadline, now + first * s);
  assert.equal(G.tick(g, now + first * s - 1000), false);
  assert.equal(G.tick(g, now + first * s), true);
  assert.equal(g.turn, 'blue'); assert.equal(g.log[0].end, 'time');
  // The other team's first clue has the longer time too; it has had the first turn to think.
  let at = now + first * s; assert.equal(g.deadline, at + first * s);
  at += 1000; G.giveClue(g, { team: 'blue', word: 'x', count: 2, now: at });
  assert.equal(g.deadline, at + guess * s);
  // Every right card adds time, never past the full time and one bonus.
  at += 20_000; G.pick(g, { team: 'blue', tile: tiles(g, 'blue')[0], by: 'p', now: at });
  assert.ok(g.deadline > at - 20_000 + guess * s && g.deadline <= at + (guess + bonus) * s);
  assert.equal(G.tick(g, g.deadline), true);
  assert.equal(g.turn, 'orange'); assert.equal(g.phase, 'clue');
  assert.equal(g.deadline - g.phaseAt, clue * s);
  const off = G.deal({ lex, seed: 3, now });
  assert.equal(off.deadline, null);
});

test('word clashes are symmetric and catch Turkish consonant softening', async () => {
  const pairs = [['kitap', 'kitabı', true], ['ok', 'ağ', false], ['kartal', 'kartalı', true], ['at', 'satır', false], ['el', 'elektrik', false], ['ağaç', 'ağacı', true], ['renk', 'rengi', true]];
  for (const [a, b, want] of pairs) {
    assert.equal(clash(a, b, 'tr'), want, `${a}/${b}`);
    assert.equal(clash(b, a, 'tr'), want, `${b}/${a}`);
  }
  assert.equal(clash('el', 'elektrik', 'tr', true), true);
  assert.equal(clash('horse', 'horseshoe', 'en'), true);
  assert.equal(clash('shoe', 'horseshoe', 'en'), true);
});
