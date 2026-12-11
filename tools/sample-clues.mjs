#!/usr/bin/env node
// Prints bot whispers on random boards, for reading: node tools/sample-clues.mjs tr 30 [skill]
import { lexicon } from '../server/lexicon.js';
import { deal, rng } from '../server/game.js';
import { chooseWhisper } from '../server/bots.js';
import { upper } from '../src/words.js';
const [lang = 'tr', n = '30', skill = 'normal', size = 'quick'] = process.argv.slice(2);
const lex = lexicon(lang), random = rng(12345);
for (let i = 0; i < Number(n); i++) {
  const game = deal({ lex, size, first: 'sun', seed: 1000 + i });
  const w = chooseWhisper(game, lex, 'sun', skill, random);
  const own = game.words.map((x, j) => j).filter(j => game.key[j] === 'sun');
  const word = j => lex.display[game.words[j]];
  const bad = game.words.map((x, j) => j).filter(j => game.key[j] !== 'sun').map(j => `${word(j)}${game.key[j] === 'eclipse' ? '☠' : game.key[j] === 'cloud' ? '·' : ''}`);
  if (!w) { console.log(`${i + 1}. (no whisper)  own: ${own.map(word).join(', ')}`); continue; }
  console.log(`${String(i + 1).padStart(2)}. ${upper(w.word, lang)} ${w.count} -> ${w.targets.map(word).join(', ')}   [own: ${own.map(word).join(', ')} | others: ${bad.join(', ')}]`);
}
