// One round of Murmur, as pure state: the deal, clues, guesses, turns and the end.
// Nothing here knows about sockets, bots or clocks beyond the `now` it is given.
//
// The rules: 25 words; the starting team has 9 cards, the other team 8, plus 7 neutral
// cards and 1 black cat. A clue giver says one word and a number (0-9 or unlimited). The
// guessers must guess at least once and may guess up to the number plus one (no limit
// after 0 or unlimited). Their own card: keep going. A neutral card or the other team's
// card ends the turn (the other team's card counts for that team). The black cat loses the
// round for the team that revealed it. A team wins when all its cards are revealed,
// whoever revealed them.
import { BOARD, TEAMS, TIMERS, clockOf, other, validCount, guessLimit } from '../src/rules.js';
import { fold, isWord } from '../src/words.js';

export class RuleError extends Error { constructor(code) { super(code); this.code = code; } }
const rule = (ok, code) => { if (!ok) throw new RuleError(code); };

// A small seeded generator, so a deal can be replayed in tests.
export function rng(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
const shuffle = (list, random) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

// lex: the language's Lexicon. first: the team that starts (it has one card more).
// timer: a key of TIMERS. people: how many play (the clocks depend on it).
export function deal({ lex, first = 'orange', seed = Date.now(), timer = 'off', people = 1, now = Date.now() }) {
  const random = rng(seed), count = BOARD.cols * BOARD.rows;
  // Draw words that do not clash with each other (no KEDİ next to KEDİLER).
  const picks = [];
  for (const w of shuffle(lex.pool.slice(), random)) {
    if (picks.length === count) break;
    if (lex.clashes(lex.words[w], picks, true)) continue;
    picks.push(w);
  }
  const key = [...Array(BOARD.first).fill(first), ...Array(BOARD.second).fill(other(first)), ...Array(BOARD.neutral).fill('neutral'), ...Array(BOARD.cat).fill('cat')];
  shuffle(key, random);
  const game = {
    lang: lex.lang, cols: BOARD.cols, words: picks, key, first, turn: first, phase: 'clue',
    revealed: key.map(() => null), clue: null, guessesLeft: null, picks: 0, turnNo: 1,
    log: [], winner: null, reason: null, span: null, timer: TIMERS[timer] ? timer : 'off', clock: clockOf(timer, people), startedAt: now, phaseAt: now, deadline: null,
  };
  setPhase(game, 'clue', now);
  return game;
}

export const left = (game, team) => game.key.filter((k, i) => k === team && !game.revealed[i]).length;
export const total = (game, team) => game.key.filter(k => k === team).length;
export const found = (game, team) => total(game, team) - left(game, team);

function setPhase(game, phase, now) {
  game.phase = phase; game.phaseAt = now;
  const t = game.clock;
  if (!t || phase === 'over') { game.deadline = null; return; }
  const secs = phase === 'clue' ? (game.turnNo <= 2 ? t.first : t.clue) : t.guess;
  game.span = secs * 1000; game.deadline = now + game.span;
}
function finish(game, winner, reason, now) {
  game.winner = winner; game.reason = reason; game.clue = null; game.guessesLeft = null; setPhase(game, 'over', now);
}
// The turn passes to the other team (after ending guessing, a wrong card, running out of guesses or time).
export function endTurn(game, now, why = 'pass') {
  if (game.phase === 'over') return;
  const entry = game.log.at(-1);
  if (entry && entry.turnNo === game.turnNo && !entry.end) entry.end = why;
  game.turn = other(game.turn); game.clue = null; game.guessesLeft = null; game.picks = 0; game.turnNo++;
  setPhase(game, 'clue', now);
}
// A round that cannot go on (everyone left): the team with more cards revealed wins, a tie is a draw.
export function settleByStanding(game, reason, now) {
  const a = found(game, 'orange'), b = found(game, 'blue');
  finish(game, a === b ? null : a > b ? 'orange' : 'blue', reason, now);
}

// The clue: a single word that is not a word still showing on the board, a form of one
// or a part of one (covered words are fair game again), and a number.
export function checkClue(game, lex, rawWord, count) {
  const word = fold(rawWord, game.lang);
  rule(isWord(word, game.lang), 'ONE_WORD');
  rule(validCount(count), 'COUNT');
  const showing = game.words.filter((w, i) => !game.revealed[i]);
  rule(!lex.clashes(word, showing), 'ON_BOARD');
  return word;
}
// `targets`: the cards the clue giver has in mind, shown to everyone once the round is over.
export function giveClue(game, { team, word, count, by, bot = false, targets = [], now }) {
  rule(game.phase === 'clue', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  rule(validCount(count), 'COUNT');
  game.clue = { word, count, by, bot };
  game.guessesLeft = guessLimit(count); game.picks = 0;
  game.log.push({ team, word, count, by, bot, turnNo: game.turnNo, picks: [], targets });
  setPhase(game, 'guess', now);
}
// Out of time before a clue: the turn passes with nothing said.
export function skipClue(game, now) {
  rule(game.phase === 'clue', 'NOT_NOW');
  game.log.push({ team: game.turn, word: null, count: null, by: null, turnNo: game.turnNo, picks: [], end: 'time' });
  endTurn(game, now, 'time');
}

// A guesser reveals a card. Returns what it was.
export function pick(game, { team, tile, by, now }) {
  rule(game.phase === 'guess', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  rule(Number.isInteger(tile) && tile >= 0 && tile < game.key.length, 'NO_TILE');
  rule(!game.revealed[tile], 'TAKEN');
  const kind = game.key[tile];
  game.revealed[tile] = { by, team, turnNo: game.turnNo };
  game.log.at(-1)?.picks.push(tile);
  game.picks++;
  if (game.guessesLeft !== null) game.guessesLeft--;
  if (kind === 'cat') { endEntry(game, 'cat'); finish(game, other(team), 'cat', now); return kind; }
  // A team wins when its last card is revealed, even by the other team.
  if (TEAMS.includes(kind) && left(game, kind) === 0) { endEntry(game, kind === team ? 'won' : 'gift'); finish(game, kind, kind === team ? 'found' : 'gift', now); return kind; }
  if (kind !== team) endTurn(game, now, kind === 'neutral' ? 'neutral' : 'miss');
  else if (game.guessesLeft === 0) endTurn(game, now, 'done');
  else if (game.deadline) { const more = (game.clock?.bonus || 0) * 1000; game.deadline += more; game.span = Math.max(game.span, game.deadline - now); }
  return kind;
}
const endEntry = (game, why) => { const e = game.log.at(-1); if (e && e.turnNo === game.turnNo) e.end = why; };
// Ending guessing: only after at least one guess (force: the clock or a stand-in ran out).
export function pass(game, { team, now, force = false }) {
  rule(game.phase === 'guess', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  rule(force || game.picks > 0, 'PICK_FIRST');
  endTurn(game, now, 'pass');
}
// The clock: a clue or a guessing turn that runs out passes the turn.
export function tick(game, now) {
  if (game.phase === 'over' || !game.deadline || now < game.deadline) return false;
  if (game.phase === 'clue') skipClue(game, now); else endTurn(game, now, 'time');
  return true;
}
export function concede(game, team, now, reason = 'forfeit') { if (game.phase !== 'over') finish(game, other(team), reason, now); }
