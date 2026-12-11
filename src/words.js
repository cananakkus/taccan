// Word forms shared by the server, the lexicon tools and the page: one way to
// write a word for comparisons (fold), the rule that a whisper may not be a
// word on the board or a form of one (clash), and the forms a typed Turkish or
// English word may come back to (bases), so "kediler" finds KEDİ and "wolves"
// finds WOLF.
export const LANGS = ['tr', 'en'];

// Lower case in the word's language (Turkish İ/I and i/ı differ), letters only,
// circumflexes dropped (rüzgâr = rüzgar).
export function fold(word, lang) {
  const lower = String(word ?? '').trim().toLocaleLowerCase(lang === 'tr' ? 'tr' : 'en');
  return lower.normalize('NFC').replace(/[âàá]/g, 'a').replace(/[îíì]/g, 'i').replace(/[ûúù]/g, 'u').replace(/[’'`´]/g, '');
}
export const upper = (word, lang) => String(word).toLocaleUpperCase(lang === 'tr' ? 'tr' : 'en');

const LETTERS = { tr: /^[a-zçğıöşü]+$/, en: /^[a-z]+$/ };
// A single word of plain letters (no spaces, digits or hyphens), 2-20 letters.
export function isWord(word, lang) {
  return typeof word === 'string' && word.length >= 2 && word.length <= 20 && LETTERS[lang === 'tr' ? 'tr' : 'en'].test(word);
}

// Turkish softens a final p, ç, t, k before a vowel (kitap -> kitabı, ağaç -> ağacı).
const SOFT = { b: 'p', c: 'ç', d: 't', ğ: 'k', g: 'k' };
const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

// Two folded words that are forms of each other (or share a root closely enough
// to give the answer away): the longer one starts with the shorter (allowing a
// softened last letter) and adds at most a suffix's worth, or they share a long
// start. Short words are only matched as a start, so AT does not rule out SATIR.
// strict (for bots, and between board words): any word that starts with the other clashes.
export function clash(a, b, lang, strict = false) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  const stem = lang === 'tr' && SOFT[l[s.length - 1]] === s[s.length - 1] ? s.slice(0, -1) + l[s.length - 1] : s;
  if (l.startsWith(stem)) return strict || s.length >= 4 || l.length - s.length <= 4;
  if (s.length >= 4 && l.includes(s)) return true;
  const p = commonPrefix(s, l);
  return p >= 5 || (p >= 4 && p >= s.length - 1);
}

// Possible base forms of a typed word, most likely first (the word itself first).
const TR_SUFFIXES = ['lerinden', 'larından', 'lerinde', 'larında', 'lerini', 'larını', 'leri', 'ları', 'lerde', 'larda', 'lerden', 'lardan', 'lere', 'lara', 'ler', 'lar',
  'sının', 'sinin', 'sunun', 'sünün', 'nın', 'nin', 'nun', 'nün', 'ın', 'in', 'un', 'ün', 'yla', 'yle', 'la', 'le', 'ca', 'ce', 'cı', 'ci', 'cu', 'cü', 'çı', 'çi', 'çu', 'çü',
  'lık', 'lik', 'luk', 'lük', 'lı', 'li', 'lu', 'lü', 'sız', 'siz', 'suz', 'süz', 'dan', 'den', 'tan', 'ten', 'da', 'de', 'ta', 'te', 'sı', 'si', 'su', 'sü', 'yı', 'yi', 'yu', 'yü', 'ya', 'ye', 'ı', 'i', 'u', 'ü', 'a', 'e'];
const HARDEN = { b: 'p', c: 'ç', d: 't', ğ: 'k' };
export function bases(word, lang) {
  const out = [word];
  const add = w => { if (w.length >= 2 && !out.includes(w)) out.push(w); };
  if (lang === 'tr') {
    let frontier = [word];
    for (let depth = 0; depth < 2; depth++) {
      const next = [];
      for (const w of frontier) for (const suffix of TR_SUFFIXES) {
        if (w.length - suffix.length < 2 || !w.endsWith(suffix)) continue;
        const stem = w.slice(0, -suffix.length);
        add(stem); next.push(stem);
        if (HARDEN[stem.at(-1)]) { const hard = stem.slice(0, -1) + HARDEN[stem.at(-1)]; add(hard); next.push(hard); }
      }
      frontier = next;
    }
  } else {
    if (word.endsWith('ies')) add(word.slice(0, -3) + 'y');
    if (word.endsWith('ves')) { add(word.slice(0, -3) + 'f'); add(word.slice(0, -3) + 'fe'); }
    if (word.endsWith('es')) add(word.slice(0, -2));
    if (word.endsWith('s') && !word.endsWith('ss')) add(word.slice(0, -1));
    if (word.endsWith('ing')) { add(word.slice(0, -3)); add(word.slice(0, -3) + 'e'); }
    if (word.endsWith('ed')) { add(word.slice(0, -2)); add(word.slice(0, -1)); }
    if (word.endsWith('er')) add(word.slice(0, -2));
    if (word.endsWith('y')) add(word.slice(0, -1));
  }
  return out;
}
