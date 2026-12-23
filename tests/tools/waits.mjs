// How long people wait. A room of people on sockets who think as long as people do (a clue 25-50 s,
// the first card of a turn 12-25 s, the next ones 6-14 s), run faster than life. The clue giver who
// rests writes the next clue ahead, unless AHEAD=0. CLOCK=quick|normal|relaxed|off (normal, as in
// a new room): what the clock for this many people cuts short is cut short here too. Times are printed as they would be in life.
//   PORT=3961 SPEED=12 node tests/tools/waits.mjs <people> <tr|en> [rounds]
import { clockOf } from '../../src/rules.js';
import { Person, reading, plan, myTurn, sleep } from './people.mjs';
const N = Number(process.argv[2] || 10), lang = process.argv[3] || 'en', rounds = Number(process.argv[4] || 1), SPEED = Number(process.env.SPEED || 12), ahead = process.env.AHEAD !== '0', clock = clockOf(process.env.CLOCK || 'normal', N), life = s => s * 1000 / SPEED;
const url = `ws://127.0.0.1:${process.env.PORT || 3961}/ws`, rnd = (a, z) => (a + Math.random() * (z - a)) * 1000 / SPEED;
const people = []; let code;
for (let i = 0; i < N; i++) { const p = new Person(url, `Person ${i + 1}`, { lang }); const r = await p.open(i ? { room: code } : { create: 'room', settings: { lang, timer: 'off' } }); code ??= r.room; people.push(p); }
const all = { round: [], clue: [], guess: [], gap: [], turns: 0 };
for (let r = 0; r < rounds; r++) {
  await people[0].req('start', r ? { rotate: true } : {}); await sleep(100);
  const t0 = Date.now(), thinks = {}, last = {}; let key = '', since = t0, act = 0, phase = 'clue', phaseAt = t0;
  while (true) {
    const g = people[0].s.game; if (g.phase === 'over') break;
    if (g.phase !== phase) { all[phase].push(Date.now() - phaseAt); phase = g.phase; phaseAt = Date.now(); if (phase === 'guess') { if (last[g.turn]) all.gap.push(Date.now() - last[g.turn]); } else last[g.turn === 'orange' ? 'blue' : 'orange'] = Date.now(); }
    const cut = !clock ? Infinity : phaseAt + life(phase === 'clue' ? (g.turnNo <= 2 ? clock.first : clock.clue) : clock.guess + clock.bonus * g.picks) - 60;
    for (const p of people) {
      const me = p.me; if (me.role !== 'giver') continue;
      if (p.s.game.turn === me.team && p.s.game.phase === 'guess') { thinks[me.team] = null; continue; }
      if (p.s.ready[me.team]) continue;
      if (!thinks[me.team]) { if (!ahead && p.s.game.turn !== me.team) continue; thinks[me.team] = Date.now() + rnd(25, 50); }
      if (Date.now() < (p.s.game.turn === me.team && g.phase === 'clue' ? Math.min(cut, thinks[me.team]) : thinks[me.team])) continue;
      const c = plan(p.s), own = myTurn(p.s); await p.req(own ? 'clue' : 'ready', { word: c.word, count: c.count, targets: c.targets }).catch(() => { thinks[me.team] = Date.now() + 200; });
    }
    const k = `${g.turnNo}:${g.phase}:${g.picks}`; if (k !== key) { key = k; act = Date.now() + (g.picks === 0 ? rnd(12, 25) : rnd(6, 14)); }
    const guesser = people.find(p => p.s.game.phase === 'guess' && myTurn(p.s));
    if (guesser && Date.now() >= Math.min(act, cut)) { const gg = guesser.s.game, n = typeof gg.clue.count === 'number' ? Math.max(1, gg.clue.count) : 1; await guesser.req(...(gg.picks >= n || (gg.picks && Date.now() >= cut) ? ['pass', { turn: gg.turnNo }] : ['pick', { tile: reading(guesser.s)[0][0], turn: gg.turnNo }])).catch(() => {}); act = Date.now() + rnd(6, 14); }
    await sleep(15);
  }
  all.round.push(Date.now() - t0); all.turns += people[0].s.game.turnNo; await sleep(100);
}
const s = list => { const v = list.map(x => x * SPEED / 1000).sort((a, b) => a - b); return v.length ? `middle ${v[v.length >> 1].toFixed(0)} s, longest ${v.at(-1).toFixed(0)} s` : '-'; };
console.log(`${N} people, ${lang}, clues ${ahead ? 'written ahead' : 'only on the own turn'}, ${rounds} rounds, clock ${process.env.CLOCK || 'normal'}, ${(all.turns / rounds).toFixed(1)} turns each`);
console.log(`  a round: ${s(all.round)}\n  waiting for a clue: ${s(all.clue)}\n  a team guessing: ${s(all.guess)}\n  a guesser between two own turns: ${s(all.gap)}`);
process.exit(0);
