#!/usr/bin/env node
// Prints bot clues on random boards, for reading: node tools/sample-clues.mjs tr 30 [skill]
import { lexicon } from '../server/lexicon.js';
import { deal, rng } from '../server/game.js';
import { chooseClue } from '../server/bots.js';
import { upper } from '../src/words.js';
const [lang = 'tr', n = '30', skill = 'normal'] = process.argv.slice(2);
const lex = lexicon(lang), random = rng(12345);
for (let i = 0; i < Number(n); i++) {
  const game = deal({ lex, first: 'orange', seed: 1000 + i });
  const c = chooseClue(game, lex, 'orange', skill, random);
  const own = game.words.map((x, j) => j).filter(j => game.key[j] === 'orange');
  const word = j => lex.display[game.words[j]];
  const bad = game.words.map((x, j) => j).filter(j => game.key[j] !== 'orange').map(j => `${word(j)}${game.key[j] === 'bomb' ? '☠' : game.key[j] === 'neutral' ? '·' : ''}`);
  if (!c) { console.log(`${i + 1}. (no clue)  own: ${own.map(word).join(', ')}`); continue; }
  console.log(`${String(i + 1).padStart(2)}. ${upper(c.word, lang)} ${c.count} -> ${c.targets.map(word).join(', ')}   [own: ${own.map(word).join(', ')} | others: ${bad.join(', ')}]`);
}
