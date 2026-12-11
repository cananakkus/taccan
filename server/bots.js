// Bot whisperers and listeners. They read the same association table both ways: a
// whisperer looks for a word that points clearly at some of its team's tiles and at
// nothing dangerous; a listener picks the tiles the whisper points at most.
// A bot whisperer only sees what a person in its seat would (the key); a bot
// listener never reads the key.
import { other } from '../src/rules.js';
import { clash } from '../src/words.js';

// easy: one word at a time, wide safety margins, sloppy listening;
// hard: up to four words, tight but safe margins, careful listening that remembers.
const SKILL = {
  easy: { maxCount: 2, target: 0.74, margin: 0.3, noise: 0.16, spread: 0.6, listen: 0.12, recall: 0 },
  normal: { maxCount: 3, target: 0.67, margin: 0.22, noise: 0.08, spread: 0.35, listen: 0.06, recall: 0.25 },
  hard: { maxCount: 4, target: 0.6, margin: 0.17, noise: 0.03, spread: 0.2, listen: 0.03, recall: 0.5 },
};
const profile = skill => SKILL[skill] || SKILL.normal;
const gauss = random => { let s = 0; for (let i = 0; i < 4; i++) s += random(); return (s - 2) / 1.15; };

// The whisper a bot gives for `team`: { word, count, targets } or null when it has none.
export function chooseWhisper(game, lex, team, skill, random = Math.random) {
  const p = profile(skill);
  const open = game.words.map((w, i) => i).filter(i => !game.revealed[i]);
  const own = open.filter(i => game.key[i] === team);
  if (!own.length) return null;
  const used = game.log.filter(e => e.word).map(e => e.word);
  const danger = { [other(team)]: 1, cloud: 0.75, eclipse: 1.6 };
  const candidates = new Set();
  for (const i of own) for (const clue of lex.byWord[game.words[i]]) candidates.add(clue);
  let best = null;
  for (const clue of candidates) {
    if (lex.clashes(clue, game.words, true) || used.some(u => clash(u, clue, game.lang))) continue;
    let threat = 0, eclipse = 0;
    for (const i of open) {
      if (game.key[i] === team) continue;
      const s = lex.strength(clue, game.words[i]) * danger[game.key[i]];
      if (game.key[i] === 'eclipse') eclipse = s;
      if (s > threat) threat = s;
    }
    if (eclipse >= 0.3) continue;
    const scores = own.map(i => [i, lex.strength(clue, game.words[i])]).sort((a, b) => b[1] - a[1]);
    let count = 0;
    while (count < p.maxCount && count < scores.length && scores[count][1] >= p.target && scores[count][1] - threat >= p.margin) count++;
    if (!count) continue;
    const targets = scores.slice(0, count);
    const mean = targets.reduce((a, t) => a + t[1], 0) / count;
    // More words is better, but a crisp single beats a muddy pair at the lower levels.
    const value = count + 0.8 * mean - 0.9 * threat + gauss(random) * p.spread;
    if (!best || value > best.value) best = { word: clue, count, targets: targets.map(t => t[0]), value };
  }
  if (best) return { word: best.word, count: best.count, targets: best.targets };
  // Nothing clears the margins: the safest clue for any single tile.
  let fallback = null;
  for (const i of own) for (const clue of lex.byWord[game.words[i]]) {
    if (lex.clashes(clue, game.words, true) || used.includes(clue)) continue;
    const s = lex.strength(clue, game.words[i]);
    let threat = 0;
    for (const j of open) if (game.key[j] !== team) threat = Math.max(threat, lex.strength(clue, game.words[j]) * danger[game.key[j]]);
    if (threat >= 0.45) continue;
    const value = s - threat;
    if (!fallback || value > fallback.value) fallback = { word: clue, count: 1, targets: [i], value };
  }
  return fallback && { word: fallback.word, count: 1, targets: fallback.targets };
}

// How strongly the team's whispers so far point at each open tile: this whisper in full,
// earlier ones (whose words are not all found) at `recall`.
export function readings(game, lex, team, skill, random = Math.random) {
  const p = profile(skill), w = game.whisper;
  const clue = w ? (w.bot ? w.word : lex.understand(w.word)) : null;
  const earlier = game.log.filter(e => e.team === team && e.word && e !== game.log.at(-1)).map(e => (e.bot ? e.word : lex.understand(e.word))).filter(Boolean);
  const out = [];
  game.words.forEach((word, i) => {
    if (game.revealed[i]) return;
    let s = clue ? lex.strength(clue, word) : 0;
    if (p.recall) for (const e of earlier) s = Math.max(s, lex.strength(e, word) * p.recall);
    out.push([i, s + gauss(random) * p.listen]);
  });
  return { clue, list: out.sort((a, b) => b[1] - a[1]) };
}

// A bot listener's next move: { tile } or { pass: true }.
export function chooseGuess(game, lex, team, skill, random = Math.random) {
  const { clue, list } = readings(game, lex, team, skill, random);
  if (!list.length) return { pass: true };
  const [tile, score] = list[0];
  const wanted = game.whisper?.count || 0;
  if (!clue) return game.picks ? { pass: true } : { pass: true, puzzled: true };
  if (game.picks < wanted) return score >= 0.22 || game.picks === 0 ? { tile } : { pass: true };
  // The extra guess: only for a clear leftover from an earlier whisper.
  return score >= 0.62 && profile(skill).recall >= 0.5 ? { tile } : { pass: true };
}
