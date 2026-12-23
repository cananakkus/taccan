// Tables of ten on real sockets against the real server, which it starts itself: people join late, drop and
// come back, leave for good, the host leaves in mid-round, everyone talks, marks and throws. Checks that
// every round ends and that all ten see the same table; prints what the server used.
// All the people live in one thread, so with many rooms that thread is the slow part: a second thread asks the
// server for its health ten times a second, which is how quick the server itself is.
//   PACE=600 node tests/tools/crowd.mjs [rooms] [round trip in ms]      (PACE: ms between two looks at what to do)
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { readFileSync, rmSync } from 'node:fs';
import { lagline } from '../lagline.js';
import { Person, reading, plan, myTurn, sleep } from './people.mjs';
const ROOMS = Number(process.argv[2] || 1), RTT = Number(process.argv[3] || 0), PORT = 3975, PACE = Number(process.env.PACE || 180), save = '/tmp/murmur-crowd.json';
const server = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1', PARTY_SECRET: '', STATE_FILE: save, MURMUR_TIME_SCALE: '0.2' }, stdio: ['ignore', 'pipe', 'inherit'] });
for await (const line of server.stdout) if (String(line).includes('ready')) break;
const line = RTT ? await lagline({ port: PORT + 1, target: PORT, oneWay: [RTT * 0.4, RTT * 0.6], loss: 0.01, setupTrips: 1 }) : null, url = `ws://127.0.0.1:${line ? PORT + 1 : PORT}/ws`;
const probe = new Worker(`const { parentPort } = require('node:worker_threads'), t = []; let on = true; parentPort.on('message', () => { on = false; }); (async () => { while (on) { const a = performance.now(); try { await (await fetch('http://127.0.0.1:${PORT}/health')).text(); t.push(performance.now() - a); } catch { t.push(1e4); } await new Promise(r => setTimeout(r, 100)); } parentPort.postMessage(t.sort((x, y) => x - y)); parentPort.close(); })();`, { eval: true }), own = monitorEventLoopDelay({ resolution: 10 }); own.enable();
const cpu = () => { const f = readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(' '); return (Number(f[13]) + Number(f[14])) / 100; }, rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) / 1024;
const problems = [], waits = [], pick = list => list[Math.floor(Math.random() * list.length)], base = rss(), c0 = cpu(), t0 = Date.now(); let top = base, bytes = 0, ends = 0, returned = 0, left = 0;
async function table(n) {
  const lang = n % 2 ? 'tr' : 'en', people = [], count = p => p.ws.on('close', () => { bytes += p.ws._socket?.bytesRead || 0; });
  const add = async hello => { const p = new Person(url, `P${people.length + 1}`, { lang }); await p.open(hello); count(p); people.push(p); return p; };
  const { seat } = await add({ create: 'room', settings: { lang, timer: 'normal' } });
  for (let i = 1; i < 7; i++) await add({ room: seat.room });
  await people[0].req('start');
  const late = sleep(2500).then(async () => { for (let i = 0; i < 3; i++) await add({ room: seat.room }); });   // three walk in on a round
  for (let round = 1; round <= 2; round++) {
    let step = 0, dropped = null; const end = Date.now() + 200000;
    while (Date.now() < end) {
      const live = people.filter(p => p.ws.readyState === 1 && p.s?.game), g = live[0]?.s.game; if (!g || live[0].s.room.round < round) { await sleep(50); continue; } if (g.phase === 'over') break; step++;
      for (const p of live) {
        const me = p.me; if (!me) continue; const mine = myTurn(p.s), k = Math.random(), open = p.s.game.words.map((_, i) => i).filter(i => !p.s.game.revealed[i]);
        const go = (type, body) => { const t = Date.now(); return p.req(type, body).then(() => waits.push(Date.now() - t), () => {}); };
        if (p.busy) continue;
        if (me.role === 'giver') { if ((mine || p.s.game.turn !== me.team) && !p.s.ready?.[me.team] && k < 0.3) { const c = plan(p.s); p.busy = true; go(mine ? 'clue' : 'ready', { word: c.word, count: c.count, targets: c.targets }).finally(() => { p.busy = false; }); } }
        else if (mine && p.s.game.clue && k < 0.12) { const c = p.s.game.clue, done = p.s.game.picks >= Math.max(1, Number(c.count) || 1); p.busy = true; go(...(done ? ['pass', { turn: p.s.game.turnNo }] : ['pick', { tile: reading(p.s)[0][0], turn: p.s.game.turnNo }])).finally(() => { p.busy = false; }); }
        else if (k < 0.3) go('mark', { tile: pick(open), on: true }); else if (k < 0.4) p.ws.send(JSON.stringify({ type: 'look', tile: pick(open) })); else if (k < 0.45) go('say', { line: 'this', tile: pick(open) }); else if (k < 0.5) go('throw', { what: 'tomato', tile: pick(open) });
      }
      // One drops without a word and comes back to the same seat; in the second round the host goes for good.
      if (step === 12) { dropped = live.at(-1); dropped.ws.terminate(); }
      if (step === 40 && dropped) { const { you } = dropped.s; await dropped.open({ room: seat.room, token: dropped.seat.token }); count(dropped); for (let i = 0; i < 60 && dropped.s.rev < live[0].s.rev; i++) await sleep(50); if (dropped.s.you !== you) problems.push(`room ${n}: another seat after coming back`); else returned++; }
      if (step === 25 && round === 2) { const host = people.find(p => p.me?.id === p.s.room.host); host.ws.send(JSON.stringify({ type: 'leave' })); await sleep(80); host.ws.close(1000, 'Left'); people.splice(people.indexOf(host), 1); left++; }
      top = Math.max(top, rss()); await sleep(PACE);
    }
    for (const p of people) if (p.ws.readyState > 1) problems.push(`room ${n}: ${p.name} was cut off (${p.closed})`); await sleep(RTT * 2 + 400); const live = people.filter(p => p.ws.readyState === 1), a = live[0].s; if (a.game.phase !== 'over') { problems.push(`room ${n} round ${round}: did not end (${a.game.phase}, turn ${a.game.turnNo})`); break; } ends++;
    for (const p of live) if (JSON.stringify(p.s.game.revealed) !== JSON.stringify(a.game.revealed) || p.s.game.winner !== a.game.winner) problems.push(`room ${n} round ${round}: two people see different tables`);
    await late; if (round === 1) { if (live[0].s.players.filter(p => !p.bot).length !== 10) problems.push(`room ${n}: ${live[0].s.players.filter(p => !p.bot).length} people after late joins`); const host = people.find(p => p.me?.id === p.s.room.host); await host.req('start', { rotate: true }).catch(e => problems.push(`room ${n}: rematch ${e.code}`)); }
  }
  if (!people[0].s.players.some(p => p.id === people[0].s.room.host && p.connected && !p.bot)) problems.push(`room ${n}: no host after the host left`);
  for (const p of people) p.ws.close(); await sleep(300);
}
await Promise.all(Array.from({ length: ROOMS }, (_, n) => sleep(n * 150).then(() => table(n)).catch(e => problems.push(`room ${n}: ${e.message || e.code}`))));
const secs = (Date.now() - t0) / 1000, w = waits.sort((a, b) => a - b);
console.log(`${ROOMS} rooms of ten${RTT ? `, ${RTT} ms round trip` : ''}: ${ends} rounds ended, ${returned} came back to their seat, ${left} hosts left; ${secs.toFixed(0)} s; an answer takes ${w[w.length >> 1]} ms in the middle, ${w[Math.floor(w.length * 0.99)]} ms at the 99th`);
console.log(`server: ${base.toFixed(0)} MB at rest, ${top.toFixed(0)} MB at most, ${((cpu() - c0) / secs * 100).toFixed(0)}% of one core, ${(bytes / secs / 1024 / Math.max(1, ROOMS * 10)).toFixed(1)} KB/s a person`);
const asked = await new Promise(res => { probe.on('message', res); probe.postMessage('stop'); });
console.log(`the server alone answers in ${asked[asked.length >> 1].toFixed(1)} ms in the middle, ${asked[Math.floor(asked.length * 0.99)].toFixed(0)} ms at the 99th, ${asked.at(-1).toFixed(0)} ms at worst; this test's own thread was late by ${(own.percentile(50) / 1e6).toFixed(0)} ms in the middle, ${(own.max / 1e6).toFixed(0)} ms at worst`);
console.log(problems.length ? `PROBLEMS\n${problems.join('\n')}` : 'no problems');
line?.close(); server.kill('SIGTERM'); await sleep(500); rmSync(save, { force: true }); process.exit(problems.length ? 1 : 0);
