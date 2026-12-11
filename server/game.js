// One round of Murmur, as pure state: the deal, whispers, picks, turns and the end.
// Nothing here knows about sockets, bots or clocks beyond the `now` it is given.
import { SIZES, TEAMS, MAX_COUNT, other } from '../src/rules.js';
import { fold, isWord } from '../src/words.js';

export class RuleError extends Error { constructor(code) { super(code); this.code = code; } }
const rule = (ok, code) => { if (!ok) throw new RuleError(code); };

// A small seeded generator, so a deal can be replayed in tests.
export function rng(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
const shuffle = (list, random) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };

// lex: the language's Lexicon. first: the team that starts (it has one tile more).
export function deal({ lex, size = 'quick', first = 'sun', seed = Date.now(), timer = 0, maxTurns = 0, now = Date.now() }) {
  const shape = SIZES[size], random = rng(seed), count = shape.cols * shape.rows;
  // Draw words that do not clash with each other (no KEDİ next to KEDİLER).
  const picks = [];
  for (const w of shuffle(lex.pool.slice(), random)) {
    if (picks.length === count) break;
    if (lex.clashes(lex.words[w], picks, true)) continue;
    picks.push(w);
  }
  const key = [...Array(shape.first).fill(first), ...Array(shape.second).fill(other(first)), ...Array(shape.cloud).fill('cloud'), ...Array(shape.eclipse).fill('eclipse')];
  shuffle(key, random);
  return {
    lang: lex.lang, size, cols: shape.cols, words: picks, key, first, turn: first, phase: 'whisper',
    revealed: key.map(() => null), whisper: null, guessesLeft: 0, picks: 0, turnNo: 1,
    log: [], winner: null, reason: null, timer, maxTurns, startedAt: now, phaseAt: now, deadline: timer ? now + timer * 1000 : null,
  };
}

export const left = (game, team) => game.key.filter((k, i) => k === team && !game.revealed[i]).length;
export const total = (game, team) => game.key.filter(k => k === team).length;
export const found = (game, team) => total(game, team) - left(game, team);

function setPhase(game, phase, now) {
  game.phase = phase; game.phaseAt = now;
  game.deadline = game.timer && phase !== 'over' ? now + game.timer * 1000 : null;
}
function finish(game, winner, reason, now) {
  game.winner = winner; game.reason = reason; game.whisper = null; setPhase(game, 'over', now);
}
// The turn passes to the other team (after a pass, a miss, a cloud, running out of guesses or time).
export function endTurn(game, now, why = 'pass') {
  if (game.phase === 'over') return;
  const entry = game.log.at(-1);
  if (entry && entry.turnNo === game.turnNo) entry.end = why;
  game.turn = other(game.turn); game.whisper = null; game.guessesLeft = 0; game.picks = 0; game.turnNo++;
  setPhase(game, 'whisper', now);
  // A party round has a length: after maxTurns turns the team that found more wins (a tie is a draw).
  if (game.maxTurns && game.turnNo > game.maxTurns) settleByStanding(game, 'turns', now);
}
export function settleByStanding(game, reason, now) {
  const sun = found(game, 'sun'), moon = found(game, 'moon');
  finish(game, sun === moon ? null : sun > moon ? 'sun' : 'moon', reason, now);
}

// The whisper: a single word that is not a board word (or a form of one), and a count.
export function checkWhisper(game, lex, rawWord, count) {
  const word = fold(rawWord, game.lang);
  rule(isWord(word, game.lang), 'ONE_WORD');
  rule(Number.isInteger(count) && count >= 1 && count <= MAX_COUNT, 'COUNT');
  rule(!lex.clashes(word, game.words), 'ON_BOARD');
  return word;
}
export function whisper(game, { team, word, count, by, bot = false, now }) {
  rule(game.phase === 'whisper', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  game.whisper = { word, count, by, bot };
  game.guessesLeft = count + 1; game.picks = 0;
  game.log.push({ team, word, count, by, bot, turnNo: game.turnNo, picks: [] });
  setPhase(game, 'guess', now);
}
export function skipWhisper(game, now) {
  // Out of time before a whisper: the turn passes with nothing said.
  game.log.push({ team: game.turn, word: null, count: 0, by: null, turnNo: game.turnNo, picks: [], end: 'time' });
  endTurn(game, now, 'time');
}

// A listener picks a tile. Returns what it was.
export function pick(game, { team, tile, by, now }) {
  rule(game.phase === 'guess', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  rule(Number.isInteger(tile) && tile >= 0 && tile < game.key.length, 'NO_TILE');
  rule(!game.revealed[tile], 'TAKEN');
  const kind = game.key[tile];
  game.revealed[tile] = { by, team, turnNo: game.turnNo };
  game.log.at(-1)?.picks.push(tile);
  game.picks++; game.guessesLeft--;
  if (kind === 'eclipse') { finish(game, other(team), 'eclipse', now); return kind; }
  if (TEAMS.includes(kind) && left(game, kind) === 0) { finish(game, kind, 'found', now); return kind; }
  if (kind !== team) endTurn(game, now, kind === 'cloud' ? 'cloud' : 'miss');
  else if (game.guessesLeft <= 0) endTurn(game, now, 'done');
  return kind;
}
export function pass(game, { team, now, force = false }) {
  rule(game.phase === 'guess', 'NOT_NOW');
  rule(game.turn === team, 'NOT_YOUR_TURN');
  rule(force || game.picks > 0, 'PICK_FIRST');
  endTurn(game, now, 'pass');
}
// The clock: a whisper or a guessing turn that runs out passes the turn.
export function tick(game, now) {
  if (game.phase === 'over' || !game.deadline || now < game.deadline) return false;
  if (game.phase === 'whisper') skipWhisper(game, now); else endTurn(game, now, 'time');
  return true;
}
export function concede(game, team, now, reason = 'forfeit') { if (game.phase !== 'over') finish(game, other(team), reason, now); }
