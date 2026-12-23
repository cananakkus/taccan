// Bot clue givers and guessers. Both know the same associations (lexicon/<lang>.json), but no two heads are
// alike: every bot bends the table by an opinion of its own that stays the same through the round. Where
// everybody agrees (CROWN for KING) it hardly differs; where a link is debatable it can differ a lot. So a
// stretched clue goes wrong the way it does between two people: the guesser sees another card that fits it.
// A bot clue giver sees what a person in its seat would (the key) and judges a clue by its own head, never by
// the guesser's. A bot guesser never reads the key.
import { other, UNLIMITED } from '../src/rules.js';
import { clash } from '../src/words.js';

// own: how far this head may stray from the table. dare: what a wrong card costs in the giver's eyes, against 1 for
// a right one (less = bolder); join: how much it likes to join one card more; reach: the loosest link it
// still counts on for a second or third card; slip: how many of the others' cards it overlooks
// in a turn; most: the highest number it says; blur: how unsure it is that others think alike.
// stop: a link weaker than this is not worth a guess once one has been made; recall: how well earlier clues are
// remembered; extra: how clear a leftover must be to use the guess beyond the number; beware: how much a card
// that the other side's clues pointed at is avoided.
export const SKILL = {
  easy: { own: 1.4, dare: 0.5, join: 0.6, broad: 0.3, slip: 1, catSlip: 0.2, reach: 0.15, most: 3, blur: 0.12, stop: 0.02, recall: 0.3, extra: 9, beware: 0 },
  normal: { own: 0.7, dare: 0.75, join: 0.9, broad: 0.035, slip: 0.62, catSlip: 0.22, reach: 0.15, most: 3, blur: 0.12, stop: 0.12, recall: 0.6, extra: 0.7, beware: 0.1 },
  hard: { own: 0.45, dare: 0.7, join: 0.8, broad: 0, slip: 0.4, catSlip: 0.1, reach: 0.15, most: 4, blur: 0.1, stop: 0.15, recall: 0.8, extra: 0.7, beware: 0.3 },
};
export const profile = skill => SKILL[skill] || SKILL.normal;
const WORTH = { neutral: 0.6, other: 1.25, cat: 3.2 };   // what turning each kind over costs, before `dare`

// ---------- A head of one's own ----------
const mix = h => { h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); return (h ^ (h >>> 16)) >>> 0; };
const hash = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };
// How strongly this head links a clue to each word: word index -> 0..1. A word the table does not link at all
// stays at 0, so no head ever sees something nobody would.
export function mind(lex, head, own) {
  const seed = hash(String(head)), known = new Map();
  return clue => {
    let feel = known.get(clue); if (feel) return feel;
    const base = mix(seed ^ hash(clue)), links = lex.links.get(clue); feel = word => {
      const s = links?.get(word) || 0; if (!s) return 0;
      const a = mix(base ^ Math.imul(word + 1, 0x9e3779b1)), b = mix(a + 0x6d2b79f5), opinion = (a + b) / 2 ** 32 - 1;   // -1..1, mostly near 0
      const room = 0.12 + 3.5 * s * (1 - s);   // a stretch stays a stretch in every head: it can be forgotten, not become obvious
      return Math.max(0.02, Math.min(1, s + own * opinion * (opinion > 0 ? Math.min(room, 2 * s) : room)));
    };
    known.set(clue, feel); return feel;
  };
}

// ---------- Giving a clue ----------
// The clue a bot gives for `team`: { word, count, targets } or null when it has none.
export function chooseClue(game, lex, team, skill, random = Math.random, head = `${team} giver`) {
  const p = profile(skill), think = mind(lex, head, p.own * 0.6);
  const open = game.words.map((w, i) => i).filter(i => !game.revealed[i]), own = open.filter(i => game.key[i] === team);
  if (!own.length) return null;
  const used = game.log.filter(e => e.word).map(e => e.word), showing = open.map(i => game.words[i]);
  const theirs = open.filter(i => game.key[i] === other(team)).length;
  // Behind, or with the other side about to finish, a bold clue is worth more.
  const behind = Math.max(0, own.length - theirs), dare = p.dare * (theirs <= 2 && own.length > 2 ? 0.5 : 1) / (1 + 0.14 * behind);
  const candidates = new Set(); for (const i of own) for (const clue of lex.byWord[game.words[i]]) candidates.add(clue);
  // Like a person, it does not keep every card in mind: this turn some of the others slip past it, the cat least.
  const slips = new Set(open.filter(i => game.key[i] !== team && random() < (game.key[i] === 'cat' ? p.catSlip : p.slip)));
  let best = null;
  for (const clue of candidates) {
    if (lex.clashes(clue, showing, true) || used.some(u => clash(u, clue, game.lang))) continue;
    const feel = think(clue), mine = own.map(i => [i, feel(game.words[i])]).filter(x => x[1] >= p.reach).sort((a, b) => b[1] - a[1]); if (!mine.length || mine[0][1] < 0.4) continue;
    const risks = []; let cat = 0, broad = 0;
    for (const i of open) { const k = game.key[i]; if (k === team) continue; const s = feel(game.words[i]); if (k !== 'cat' && s >= 0.35) broad++; if (slips.has(i)) continue; if (k === 'cat') cat = s; if (s) risks.push([s, k === 'cat' ? WORTH.cat : k === 'neutral' ? WORTH.neutral : WORTH.other]); }
    if (cat >= 0.4) continue;
    // Card by card: how likely the team gets that far, what it wins, what it stands to lose.
    let far = 1, value = 0;
    for (let n = 0; n < Math.min(p.most, mine.length); n++) {
      const s = mine[n][1]; let miss = Math.max(0, 0.5 - s) * 0.8, cost = miss * WORTH.neutral;
      for (const [r, w] of risks) { const q = 1 / (1 + Math.exp((s - r) / p.blur)); if (q > 0.02) { miss += q; cost += q * w; } }
      miss = Math.min(0.97, miss); value += far * ((1 - miss) - dare * cost); far *= 1 - miss;
      if (!n && s < 0.5) continue;   // one card alone deserves a clear clue
      const score = value + 0.1 * random() + p.join * Math.min(n, 2) + p.broad * Math.min(broad, 3);   // a card alone only when nothing joins
      if (!best || score > best.score) best = { word: clue, count: n + 1, targets: mine.slice(0, n + 1).map(x => x[0]), score };
    }
  }
  if (best) return { word: best.word, count: best.count, targets: best.targets };
  return null;
}

// ---------- Reading a clue ----------
// How strongly the team's clues so far point at each open card, by this head: this clue in full, earlier ones
// whose cards are not all found at `recall`. After a 0 clue the cards it points at are the ones to avoid.
export function readings(game, lex, team, skill, head = `${team} guesser`) {
  const p = profile(skill), c = game.clue, clue = c ? (c.bot ? c.word : lex.understand(c.word)) : null;
  // A person's clue is read with more care: it was not made from this table.
  const think = mind(lex, head, p.own * (c && !c.bot ? 0.6 : 1)), zero = c?.count === 0, wide = zero || c?.count === UNLIMITED;
  const past = side => game.log.filter(e => e.team === side && e.word && e !== game.log.at(-1)), word = e => (e.bot ? e.word : lex.understand(e.word));
  const left = past(team).filter(e => wide || typeof e.count !== 'number' || e.picks.filter(i => game.key[i] === team).length < e.count).map(word).filter(Boolean);
  const theirs = p.beware ? past(other(team)).map(word).filter(Boolean) : [], recall = wide ? 0.9 : p.recall, out = [];
  game.words.forEach((w, i) => {
    if (game.revealed[i]) return;
    const now = clue ? think(clue)(w) : 0; let s = zero ? -now : now, old = 0;
    for (const e of left) old = Math.max(old, think(e)(w));
    if (wide) s = Math.max(s, old * recall - (zero ? now : 0));
    let foe = 0; for (const e of theirs) foe = Math.max(foe, think(e)(w)); if (foe > 0.6) s -= p.beware * foe;
    out.push([i, s, old * recall]);
  });
  return { clue, list: out.sort((a, b) => b[1] - a[1]) };
}

// A bot guesser's next move: { tile, sure, second } or { pass: true, unsure }. It always guesses at least once.
// `sure` is 0..1; `second` is the card it hesitates over, if there is one.
export function chooseGuess(game, lex, team, skill, head) {
  const p = profile(skill), { clue, list } = readings(game, lex, team, skill, head); if (!list.length) return { pass: true };
  // It trusts a bot's number down to thin links; for a person's, whose thoughts it can only guess at, it stops sooner.
  const stop = game.clue && !game.clue.bot ? Math.max(p.stop, 0.3) : p.stop;
  const [tile, score] = list[0], count = game.clue?.count, next = list[1], close = next && next[1] >= stop && score - next[1] < 0.14;
  const move = { tile, sure: Math.max(0, Math.min(1, score - (close ? 0.25 : 0))), second: close ? next[0] : undefined };
  if (game.picks === 0) {   // it has to turn one card: with nothing to go on, a leftover of an earlier clue, or any card at all
    if (score > 0 || count === 0) return move;
    const old = [...list].sort((a, b) => b[2] - a[2])[0]; return { tile: old[2] > 0 ? old[0] : list[hash(`${head}:${game.turnNo}`) % list.length][0], sure: 0, lost: true };
  }
  if (!clue && count !== 0) return { pass: true, unsure: true };
  if (count === 0 || count === UNLIMITED) return score >= 0.5 ? move : { pass: true };
  // Two that look alike do not stop it while cards are owed: that is the bet. A link too thin does.
  if (game.picks < count) return score >= stop ? move : { pass: true, unsure: true, about: score > 0 ? tile : undefined };
  // The guess beyond the number: only for a leftover of an earlier clue that is plain to see, with no rival.
  const rest = [...list].sort((a, b) => b[2] - a[2]);
  return rest[0][2] >= p.extra * p.recall && rest[0][2] - (rest[1]?.[2] || 0) >= 0.15 ? { tile: rest[0][0], sure: rest[0][2], extra: true } : { pass: true };
}
