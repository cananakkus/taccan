// Whole rounds played by bots alone, by the hundred, at 2 to 10 seats, on a clock that runs as fast as the
// machine does: how long they last, who wins, whether any gets stuck. No network.
//   node tests/tools/matches.mjs [rounds per size] [skill]
import { RoomHub } from '../../server/rooms.js';
import { rng, left } from '../../server/game.js';
const ROUNDS = Number(process.argv[2] || 100), skill = process.argv[3] || 'normal', id = (a, b) => `${String(a).padStart(8, '0')}-aaaa-4aaa-8aaa-${String(b).padStart(12, '0')}`;
const mid = list => [...list].sort((a, b) => a - b)[list.length >> 1];
let stuck = 0;
for (const lang of ['tr', 'en']) for (let n = 2; n <= 10; n++) {
  let t = 1e6; const wins = { orange: 0, blue: 0 }, why = {}, turns = [], secs = [], perClue = []; let first = 0, close = 0;
  const hub = new RoomHub({ random: rng(n * 7919 + (lang === 'tr' ? 1 : 2)), now: () => t });
  for (let r = 0; r < ROUNDS; r++) {
    const room = hub.createParty({ id: id(r + 1, n), options: { lang }, players: Array.from({ length: n }, (_, i) => ({ id: id(i, r), name: `B${i}`, color: '#ffd23f', bot: true, skill })) });
    room.settings.skill = skill; if (room.phase !== 'playing') hub.start(room);
    const g = room.game, t0 = t; while (g.phase !== 'over' && t - t0 < 3600e3) { t += 500; hub.step(); }
    if (g.phase !== 'over') { stuck++; console.log('STUCK', lang, n, r); }
    else { if (g.winner) wins[g.winner]++; if (g.winner === g.first) first++; why[g.reason] = (why[g.reason] || 0) + 1; turns.push(g.turnNo); secs.push((t - t0) / 1000); if (Math.min(9, left(g, g.winner === 'orange' ? 'blue' : 'orange')) <= 2) close++; for (const e of g.log) if (e.word) perClue.push(e.picks.filter(i => g.key[i] === e.team).length); }
    hub.rooms.delete(room.code);
  }
  console.log(`${lang} ${String(n).padStart(2)} seats: orange ${wins.orange}, blue ${wins.blue}, the starting team won ${first}; ${mid(turns)} turns, ${(mid(secs) / 60).toFixed(1)} min in the middle (longest ${(Math.max(...secs) / 60).toFixed(1)}); right cards a clue ${(perClue.reduce((a, b) => a + b, 0) / perClue.length).toFixed(2)}; two cards or fewer apart ${close}; ${Object.entries(why).map(x => x.join(' ')).join(', ')}`);
}
console.log(stuck ? `${stuck} STUCK` : 'none stuck'); process.exit(stuck ? 1 : 0);
