// The association tables (lexicon/<lang>.json, built by tools/lexicon/build.mjs): the
// board words, and for every known clue how strongly it points at each board word.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fold, bases, clash, upper } from '../src/words.js';

// Words that never go on the board: the game's own names for teams and cards, and a few that
// hardly any clue points at.
const EXCLUDE = { tr: ['turuncu', 'mavi', 'tarafsız', 'bin', 'köşe', 'diz', 'kara'], en: ['orange', 'blue', 'neutral'] };
// Clues bots never give: spy-game vocabulary that belongs to another game's identity, English
// words that slipped into the Turkish table, and words so vague that they point at half the list
// (EŞYA for CROWN) or that nobody says.
const UNSAID = { tr: ['casus', 'ajan', 'suikastçı', 'suikast', 'tetikçi', 'kod', 'şifre', 'zoo', 'popcorn', 'postal', 'browni', 'eşya', 'eğlence', 'taze', 'eski', 'mutluluk', 'muhtar', 'moda', 'laktoz', 'muhabir', 'ezme', 'kırılgan', 'konservatuar', 'memeli', 'dilim', 'sabah', 'masal'], en: ['spy', 'spymaster', 'agent', 'operative', 'assassin', 'codename', 'codenames', 'hitman', 'dr', 'ai', 'et', 'attire', 'agrarian', 'anatomy', 'invertebrate', 'passenger'] };

export class Lexicon {
  constructor(data) {
    this.lang = data.lang;
    this.words = data.words.map(w => fold(w, this.lang));
    this.display = data.words.map(w => upper(w, this.lang));
    this.pool = this.words.map((w, i) => i).filter(i => !EXCLUDE[this.lang].includes(this.words[i]));
    this.links = new Map();       // clue -> Map(word index -> strength 0..1)
    this.byWord = this.words.map(() => []); // word index -> sayable clues that point at it clearly
    for (const [clue, list] of Object.entries(data.clues)) this.links.set(clue, new Map(list.map(([w, s]) => [w, s / 100])));
    this.say = new Set(data.say.filter(c => !UNSAID[this.lang].includes(c)));
    for (const clue of this.say) for (const [w, s] of this.links.get(clue) || []) if (s >= 0.5) this.byWord[w].push(clue);
    this.wordIndex = new Map(this.words.map((w, i) => [w, i]));
  }
  strength(clue, word) { return this.links.get(clue)?.get(word) || 0; }
  // The known clue a typed word stands for (its own form, else a base form), or null.
  understand(typed) {
    const word = fold(typed, this.lang);
    for (const form of bases(word, this.lang)) if (this.links.has(form)) return form;
    return null;
  }
  // Whether a clue is a word on this board or a form of one.
  clashes(clue, board, strict = false) { return board.some(w => clash(clue, this.words[w], this.lang, strict)); }
}

const cache = new Map();
export function lexicon(lang) {
  if (!cache.has(lang)) {
    const file = fileURLToPath(new URL(`../lexicon/${lang}.json`, import.meta.url));
    cache.set(lang, new Lexicon(JSON.parse(readFileSync(file, 'utf8'))));
  }
  return cache.get(lang);
}
