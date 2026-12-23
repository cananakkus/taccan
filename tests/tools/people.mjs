// People over plain sockets, for filling a table in the browser checks and the load tests. They
// play from the same word table the bots use, at a person's pace.
import WebSocket from 'ws';
import { chooseClue } from '../../server/bots.js';
import { lexicon } from '../../server/lexicon.js';
import { fold } from '../../src/words.js';
import { PROTOCOL_VERSION } from '../../src/rules.js';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
const indexes = {};
const index = lang => (indexes[lang] ||= new Map(lexicon(lang).words.map((x, i) => [x, i])));
export class Person {
  constructor(url, name, { lang = 'en', color = '#5b8cff' } = {}) { Object.assign(this, { url, name, lang, color, s: null, id: 1, acks: new Map(), heard: [] }); }
  open(hello) {
    return new Promise((res, rej) => {
      const ws = this.ws = new WebSocket(this.url); ws.on('error', rej); ws.on('close', (code, why) => { this.closed = `${code} ${why}`; for (const [, a] of this.acks) a[1]({ code: `CLOSED ${this.closed}` }); this.acks.clear(); });
      ws.on('open', async () => { try { this.seat = await this.req('hello', { v: PROTOCOL_VERSION, name: this.name, lang: this.lang, color: this.color, ...hello }); res(this.seat); } catch (e) { rej(e); } });
      ws.on('message', raw => { const m = JSON.parse(raw); if (m.type === 'state') this.s = m; else if (m.type === 'ack') { const a = this.acks.get(m.id); this.acks.delete(m.id); a && (m.ok ? a[0](m) : a[1](m)); } else this.heard.push(m); });
    });
  }
  req(type, p = {}) { const id = this.id++; return new Promise((a, b) => { if (this.ws.readyState !== 1) { b({ code: 'CLOSED' }); return; } this.acks.set(id, [a, b]); this.ws.send(JSON.stringify({ type, id, ...p })); }); }
  get me() { return this.s?.players.find(p => p.id === this.s.you); }
}
// The cards a clue points at, best first.
export function reading(s) {
  const g = s.game, lex = lexicon(g.lang), w = fold(g.clue.word, g.lang), known = lex.understand(w) || w;
  return g.words.map((x, i) => [i, lex.strength(known, index(g.lang).get(fold(x, g.lang))) + Math.random() * 0.05]).filter(([i]) => !g.revealed[i]).sort((a, b) => b[1] - a[1]);
}
export function plan(s, skill = 'hard') {
  const g = s.game, ix = index(g.lang), game = { words: g.words.map(w => ix.get(fold(w, g.lang))), key: g.key, revealed: g.revealed, log: g.log.map(e => ({ ...e, word: e.word && fold(e.word, g.lang) })), lang: g.lang };
  return chooseClue(game, lexicon(g.lang), s.players.find(p => p.id === s.you).team, skill, Math.random) || { word: g.lang === 'tr' ? 'şey' : 'thing', count: 1, targets: [] };
}
export const myTurn = s => { const p = s.players.find(q => q.id === s.you), g = s.game; return Boolean(p && g && g.phase !== 'over' && g.turn === p.team && ((g.phase === 'clue' && p.role === 'giver') || (g.phase === 'guess' && p.role === 'guesser'))); };
