// Bot clue givers and guessers. They read the same association table both ways: a
// clue giver looks for a word that points clearly at some of its team's cards and at
// nothing dangerous; a guesser picks the cards the clue points at most.
// A bot clue giver only sees what a person in its seat would (the key); a bot
// guesser never reads the key.
import { other, UNLIMITED } from '../src/rules.js';
import { clash } from '../src/words.js';

// target: how clearly a clue must point at a card for it to count. The second card may be a looser
// link (`second`) when nothing else on the board competes: that is where the fun clues are
// (UNDERCOVER for DETECTIVE and MOLE).
// easy: one word at a time, wide safety margins, sloppy listening;
// hard: up to four words, tight but safe margins, careful listening that remembers.
const SKILL = {
  easy: { maxCount: 2, target: 0.67, second: 0.6, margin: 0.25, noise: 0.16, spread: 0.6, listen: 0.12, recall: 0 },
  normal: { maxCount: 3, target: 0.55, second: 0.44, margin: 0.15, noise: 0.08, spread: 0.35, listen: 0.06, recall: 0.25 },
  hard: { maxCount: 4, target: 0.5, second: 0.44, margin: 0.12, noise: 0.03, spread: 0.2, listen: 0.03, recall: 0.5 },
};
const profile = skill => SKILL[skill] || SKILL.normal;
const gauss = random => { let s = 0; for (let i = 0; i < 4; i++) s += random(); return (s - 2) / 1.15; };

// The clue a bot gives for `team`: { word, count, targets } or null when it has none.
export function chooseClue(game, lex, team, skill, random = Math.random) {
  const p = profile(skill);
  const open = game.words.map((w, i) => i).filter(i => !game.revealed[i]);
  const own = open.filter(i => game.key[i] === team);
  if (!own.length) return null;
  const used = game.log.filter(e => e.word).map(e => e.word);
  const showing = open.map(i => game.words[i]);
  const danger = { [other(team)]: 1, neutral: 0.65, cat: 1.6 };
  const candidates = new Set();
  for (const i of own) for (const clue of lex.byWord[game.words[i]]) candidates.add(clue);
  let best = null;
  for (const clue of candidates) {
    if (lex.clashes(clue, showing, true) || used.some(u => clash(u, clue, game.lang))) continue;
    let threat = 0, cat = 0;
    for (const i of open) {
      if (game.key[i] === team) continue;
      const s = lex.strength(clue, game.words[i]) * danger[game.key[i]];
      if (game.key[i] === 'cat') cat = s;
      if (s > threat) threat = s;
    }
    if (cat >= 0.3) continue;
    const scores = own.map(i => [i, lex.strength(clue, game.words[i])]).sort((a, b) => b[1] - a[1]);
    let count = 0;
    while (count < p.maxCount && count < scores.length && scores[count][1] >= (count === 1 ? p.second : p.target) && scores[count][1] - threat >= p.margin) count++;
    if (!count) continue;
    const targets = scores.slice(0, count);
    const mean = targets.reduce((a, t) => a + t[1], 0) / count;
    // More words is better, but a crisp single beats a muddy pair at the lower levels.
    const value = 1.15 * count + 0.8 * mean - 0.9 * threat + gauss(random) * p.spread;
    if (!best || value > best.value) best = { word: clue, count, targets: targets.map(t => t[0]), value };
  }
  if (best) return { word: best.word, count: best.count, targets: best.targets };
  // Nothing clears the margins: the safest clue for any single tile.
  let fallback = null;
  for (const i of own) for (const clue of lex.byWord[game.words[i]]) {
    if (lex.clashes(clue, showing, true) || used.includes(clue)) continue;
    const s = lex.strength(clue, game.words[i]);
    let threat = 0;
    for (const j of open) if (game.key[j] !== team) threat = Math.max(threat, lex.strength(clue, game.words[j]) * danger[game.key[j]]);
    if (threat >= 0.45) continue;
    const value = s - threat;
    if (!fallback || value > fallback.value) fallback = { word: clue, count: 1, targets: [i], value };
  }
  return fallback && { word: fallback.word, count: 1, targets: fallback.targets };
}

// How strongly the team's clues so far point at each open card: this clue in full,
// earlier ones (whose cards are not all found) at `recall`. After a 0 clue the cards it
// points at are the ones to avoid, and earlier clues count for more.
export function readings(game, lex, team, skill, random = Math.random) {
  const p = profile(skill), c = game.clue;
  const clue = c ? (c.bot ? c.word : lex.understand(c.word)) : null;
  const zero = c?.count === 0, open = c?.count === UNLIMITED;
  const recall = zero || open ? Math.max(0.85, p.recall) : p.recall;
  const earlier = game.log.filter(e => e.team === team && e.word && e !== game.log.at(-1)).map(e => (e.bot ? e.word : lex.understand(e.word))).filter(Boolean);
  const out = [];
  game.words.forEach((word, i) => {
    if (game.revealed[i]) return;
    const now = clue ? lex.strength(clue, word) : 0;
    let s = zero ? -now : now;
    if (recall) for (const e of earlier) s = Math.max(s, lex.strength(e, word) * recall - (zero ? now : 0));
    out.push([i, s + gauss(random) * p.listen]);
  });
  return { clue, list: out.sort((a, b) => b[1] - a[1]) };
}

// A bot guesser's next move: { tile } or { pass: true }. It always guesses at least once.
export function chooseGuess(game, lex, team, skill, random = Math.random) {
  const { clue, list } = readings(game, lex, team, skill, random);
  if (!list.length) return { pass: true };
  const [tile, score] = list[0];
  if (game.picks === 0) return { tile };
  const count = game.clue?.count;
  if (!clue && count !== 0) return { pass: true };
  // After 0 or unlimited: go on while a card stands out clearly.
  if (count === 0 || count === UNLIMITED) return score >= 0.55 ? { tile } : { pass: true };
  if (game.picks < count) return score >= 0.22 ? { tile } : { pass: true };
  // The extra guess: only for a clear leftover from an earlier clue.
  return score >= 0.62 && profile(skill).recall >= 0.5 ? { tile } : { pass: true };
}
