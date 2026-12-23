// Is there anything to plan while the other team plays, and is it right? Bots play whole rounds; at every
// rest this asks what a guesser could mark from the own team's earlier clues, and checks it against the key.
//   node tests/tools/planning.mjs [rounds] [skill]
import { RoomHub } from '../../server/rooms.js';
import { readings } from '../../server/bots.js';
import { lexicon } from '../../server/lexicon.js';
import { rng, left } from '../../server/game.js';
const ROUNDS = Number(process.argv[2] || 200), skill = process.argv[3] || 'normal', id = (a, b) => `${String(a).padStart(8, '0')}-aaaa-4aaa-8aaa-${String(b).padStart(12, '0')}`;
for (const lang of ['tr', 'en']) {
  let t = 1e6, rests = 0, open = 0, right = 0, blind = 0; const random = rng(5), hub = new RoomHub({ random, now: () => t });
  for (let r = 0; r < ROUNDS; r++) {
    const room = hub.createParty({ id: id(r + 1, 4), options: { lang }, players: Array.from({ length: 4 }, (_, i) => ({ id: id(i, r), name: `B${i}`, color: '#ffd23f', bot: true, skill })) });
    if (room.phase !== 'playing') hub.start(room);
    const g = room.game, t0 = t; let seen = 0;
    while (g.phase !== 'over' && t - t0 < 3600e3) {
      t += 500; hub.step(); if (g.phase !== 'guess' || seen === g.turnNo) continue; seen = g.turnNo;
      const team = g.turn === 'orange' ? 'blue' : 'orange', e = g.log.filter(x => x.team === team && x.word && typeof x.count === 'number' && x.picks.filter(i => g.key[i] === team).length < x.count).at(-1);
      rests++; if (!e) continue; open++;
      const { list } = readings({ ...g, clue: e, log: [] }, lexicon(lang), team, skill, `${team}`); if (!list.length) continue;
      if (g.key[list[0][0]] === team) right++; blind += left(g, team) / g.revealed.filter(x => !x).length;
    }
    hub.rooms.delete(room.code);
  }
  console.log(`${lang}: ${rests} rests; an own clue still had cards out in ${Math.round(open / rests * 100)}% of them; the likeliest leftover was the own team's in ${Math.round(right / open * 100)}% (a blind mark: ${Math.round(blind / open * 100)}%)`);
}
