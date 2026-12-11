import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../server/game.js';
import { lexicon } from '../server/lexicon.js';
import { SIZES } from '../src/rules.js';
import { clash } from '../src/words.js';

const now = 1_000_000;
for (const lang of ['tr', 'en']) {
  const lex = lexicon(lang);
  test(`${lang}: deals boards of the right shape with no clashing words`, () => {
    for (const size of ['quick', 'classic']) for (let seed = 1; seed <= 150; seed++) {
      const g = G.deal({ lex, size, first: seed % 2 ? 'sun' : 'moon', seed, now });
      const s = SIZES[size];
      assert.equal(g.words.length, s.cols * s.rows);
      assert.equal(new Set(g.words).size, g.words.length);
      assert.equal(G.total(g, g.first), s.first);
      assert.equal(G.total(g, g.first === 'sun' ? 'moon' : 'sun'), s.second);
      assert.equal(g.key.filter(k => k === 'eclipse').length, 1);
      assert.equal(g.key.filter(k => k === 'cloud').length, s.cloud);
      const words = g.words.map(w => lex.words[w]);
      for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) assert.ok(!clash(words[i], words[j], lang, true), `${words[i]} / ${words[j]}`);
      for (const w of words) assert.ok(!['güneş', 'ay', 'bulut', 'tutulma', 'sun', 'moon', 'cloud', 'eclipse'].includes(w));
    }
  });
  test(`${lang}: the same seed deals the same board`, () => {
    assert.deepEqual(G.deal({ lex, seed: 42, now }), G.deal({ lex, seed: 42, now }));
  });
}

test('whispers: one word, a count of 1-4, never a board word or a form of one', () => {
  const lex = lexicon('tr');
  const g = G.deal({ lex, seed: 7, now });
  const board = lex.words[g.words[0]];
  const err = (word, count) => { try { G.checkWhisper(g, lex, word, count); return null; } catch (e) { return e.code; } };
  assert.equal(err('iki kelime', 1), 'ONE_WORD');
  assert.equal(err('', 1), 'ONE_WORD');
  assert.equal(err('a1', 1), 'ONE_WORD');
  assert.equal(err('deniz', 0), 'COUNT');
  assert.equal(err('deniz', 5), 'COUNT');
  assert.equal(err('deniz', 1.5), 'COUNT');
  assert.equal(err(board, 1), 'ON_BOARD');
  assert.equal(err(board.toLocaleUpperCase('tr'), 1), 'ON_BOARD');
  assert.equal(err(`${board}lar`, 1), 'ON_BOARD');
});

function game(first = 'sun') {
  const lex = lexicon('en');
  return G.deal({ lex, seed: 99, first, now });
}
const tiles = (g, kind) => g.key.map((k, i) => (k === kind ? i : -1)).filter(i => i >= 0);

test('a right pick keeps the turn; guesses run out after count + 1', () => {
  const g = game();
  G.whisper(g, { team: 'sun', word: 'xyz', count: 1, by: 'a', now });
  assert.equal(g.phase, 'guess'); assert.equal(g.guessesLeft, 2);
  const [a, b] = tiles(g, 'sun');
  assert.equal(G.pick(g, { team: 'sun', tile: a, by: 'p', now }), 'sun');
  assert.equal(g.turn, 'sun');
  G.pick(g, { team: 'sun', tile: b, by: 'p', now });
  assert.equal(g.turn, 'moon'); assert.equal(g.phase, 'whisper'); assert.equal(g.log[0].end, 'done');
});
test('a cloud or the other side ends the turn', () => {
  const g = game();
  G.whisper(g, { team: 'sun', word: 'xyz', count: 3, by: 'a', now });
  G.pick(g, { team: 'sun', tile: tiles(g, 'cloud')[0], by: 'p', now });
  assert.equal(g.turn, 'moon'); assert.equal(g.log[0].end, 'cloud');
  G.whisper(g, { team: 'moon', word: 'abc', count: 2, by: 'b', now });
  G.pick(g, { team: 'moon', tile: tiles(g, 'sun')[0], by: 'q', now });
  assert.equal(g.turn, 'sun'); assert.equal(g.log[1].end, 'miss');
  assert.equal(G.found(g, 'sun'), 1);
});
test('the eclipse loses at once', () => {
  const g = game();
  G.whisper(g, { team: 'sun', word: 'xyz', count: 2, by: 'a', now });
  G.pick(g, { team: 'sun', tile: tiles(g, 'eclipse')[0], by: 'p', now });
  assert.equal(g.phase, 'over'); assert.equal(g.winner, 'moon'); assert.equal(g.reason, 'eclipse');
});
test('finding every tile wins, even when the other side reveals the last one', () => {
  const g = game();
  const moon = tiles(g, 'moon');
  for (let i = 0; i < moon.length - 1; i++) g.revealed[moon[i]] = { by: 'x', team: 'moon' };
  G.whisper(g, { team: 'sun', word: 'xyz', count: 1, by: 'a', now });
  G.pick(g, { team: 'sun', tile: moon.at(-1), by: 'p', now });
  assert.equal(g.winner, 'moon'); assert.equal(g.reason, 'found');
});
test('passing needs a pick first; the wrong side cannot act', () => {
  const g = game();
  assert.throws(() => G.whisper(g, { team: 'moon', word: 'x', count: 1, now }), { code: 'NOT_YOUR_TURN' });
  G.whisper(g, { team: 'sun', word: 'xyz', count: 2, by: 'a', now });
  assert.throws(() => G.pass(g, { team: 'sun', now }), { code: 'PICK_FIRST' });
  assert.throws(() => G.pick(g, { team: 'moon', tile: 0, now }), { code: 'NOT_YOUR_TURN' });
  G.pick(g, { team: 'sun', tile: tiles(g, 'sun')[0], now });
  assert.throws(() => G.pick(g, { team: 'sun', tile: tiles(g, 'sun')[0], now }), { code: 'TAKEN' });
  G.pass(g, { team: 'sun', now });
  assert.equal(g.turn, 'moon');
});
test('the clock passes the turn; a party round settles by standing after its turns', () => {
  const lex = lexicon('tr');
  const g = G.deal({ lex, seed: 3, timer: 45, maxTurns: 2, now });
  assert.equal(G.tick(g, now + 44_000), false);
  assert.equal(G.tick(g, now + 45_000), true);
  assert.equal(g.turn, 'moon'); assert.equal(g.log[0].end, 'time');
  G.whisper(g, { team: 'moon', word: 'x', count: 1, now: now + 46_000 });
  G.pick(g, { team: 'moon', tile: tiles(g, 'moon')[0], now: now + 47_000 });
  assert.equal(G.tick(g, now + 47_000 + 45_000), true);
  assert.equal(g.phase, 'over'); assert.equal(g.winner, 'moon'); assert.equal(g.reason, 'turns');
});

test('word clashes are symmetric and catch Turkish consonant softening', async () => {
  const { clash } = await import('../src/words.js');
  const pairs = [['kitap', 'kitabı', true], ['ok', 'ağ', false], ['kartal', 'kartalı', true], ['at', 'satır', false], ['el', 'elektrik', false], ['ağaç', 'ağacı', true], ['renk', 'rengi', true]];
  for (const [a, b, want] of pairs) {
    assert.equal(clash(a, b, 'tr'), want, `${a}/${b}`);
    assert.equal(clash(b, a, 'tr'), want, `${b}/${a}`);
  }
  assert.equal(clash('el', 'elektrik', 'tr', true), true);
});
