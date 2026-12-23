// How smooth the page is on this machine's own graphics chip: a table of ten on real sockets, everybody marking,
// talking and throwing, and the longest moments of a round (deal, a card turning, the end). Prints the time between
// frames at native size. Start it through the laptop's browser lock (games/shutshuut/scripts/laptop-gpu.sh).
//   CHROMIUM_PATH=... PLAYWRIGHT=... node tests/tools/smooth.mjs [1440x900@2] [seconds]
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { Person, reading, plan, myTurn, sleep } from './people.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const [size, dpr = '1'] = (process.argv[2] || '1440x900').split('@'), [width, height] = size.split('x').map(Number), SECS = Number(process.argv[3] || 45), PORT = 3977, save = '/tmp/murmur-smooth.json';
const server = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1', PARTY_SECRET: '', STATE_FILE: save }, stdio: ['ignore', 'pipe', 'ignore'] });
for await (const line of server.stdout) if (String(line).includes('ready')) break;
const b = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const c = await b.newContext({ viewport: { width, height }, deviceScaleFactor: Number(dpr), isMobile: width < 900, hasTouch: width < 900 }), p = await c.newPage();
await p.goto(`http://127.0.0.1:${PORT}/?lang=en`); await p.click('#playFriends'); await p.waitForSelector('#inviteUrl');
const gpu = await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl'), e = g?.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'none'; });
const room = new URL(await p.inputValue('#inviteUrl')).searchParams.get('room'), people = [];
for (let i = 0; i < 9; i++) { const q = new Person(`ws://127.0.0.1:${PORT}/ws`, `Person ${i + 2}`); await q.open({ room }); people.push(q); }
await p.evaluate(() => { const f = globalThis.__f = []; let last = performance.now(); const tick = t => { f.push(t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
// TRACE=file keeps a performance trace; the longest pieces of work on the page's thread are printed from it.
const cdp = process.env.TRACE ? await c.newCDPSession(p) : null, events = [];
if (cdp) { cdp.on('Tracing.dataCollected', e => events.push(...e.value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'gpu', 'viz'] } }); }
if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
await p.click('#startButton');
const end = Date.now() + SECS * 1000, pick = l => l[Math.floor(Math.random() * l.length)]; let turned = 0;
while (Date.now() < end) {
  for (const q of people) {
    const s = q.s, g = s?.game, me = q.me; if (!g || !me || g.phase === 'over' || q.busy) continue; const open = g.words.map((_, i) => i).filter(i => !g.revealed[i]), k = Math.random(), mine = myTurn(s), go = (t, d) => { q.busy = true; q.req(t, d).catch(() => {}).finally(() => { q.busy = false; }); };
    if (me.role === 'giver') { if (mine && k < 0.2) { const w = plan(s); go('clue', { word: w.word, count: w.count, targets: w.targets }); } }
    else if (mine && g.clue && k < 0.05) { if (g.picks >= g.clue.count) go('pass', { turn: g.turnNo }); else { turned++; go('pick', { tile: reading(s)[0][0], turn: g.turnNo }); } }
    else if (k < 0.12) go('mark', { tile: pick(open), on: true }); else if (k < 0.2) q.ws.send(JSON.stringify({ type: 'look', tile: pick(open) })); else if (k < 0.24) go('say', { line: 'this', tile: pick(open) }); else if (k < 0.28) go('throw', { what: 'tomato', tile: pick(open) });
  }
  if ((await p.evaluate(() => globalThis.__murmur.state()?.game?.turn === 'orange' && globalThis.__murmur.state().game.phase === 'clue' && !document.querySelector('#clueForm')?.closest('[hidden]'))) && Math.random() < 0.3) { const s = await p.evaluate(() => globalThis.__murmur.state()); if (myTurn(s)) { const w = plan(s); await p.fill('#clueInput', w.word); await p.click(`#counts button[data-n="${Math.min(5, w.count)}"]`); await p.click('#clueSend'); } }
  await sleep(300);
}
const f = (await p.evaluate(() => globalThis.__f)).slice(5).sort((a, x) => a - x), at = q => f[Math.floor(f.length * q)].toFixed(1);
console.log(`${size}@${dpr} on ${gpu}\n  ${f.length} frames in ${SECS} s, ${turned} cards turned; between frames: middle ${at(0.5)} ms, 95th ${at(0.95)}, 99th ${at(0.99)}, worst ${f.at(-1).toFixed(0)}; over 34 ms: ${f.filter(x => x > 34).length}`);
if (cdp) {
  const { profile } = await cdp.send('Profiler.stop'), byId = new Map(profile.nodes.map(n => [n.id, n])), up = new Map(), self = {}, total = {};
  for (const n of profile.nodes) for (const k of n.children || []) up.set(k, n.id);
  profile.samples.forEach((id, i) => { const d = profile.timeDeltas[i] / 1000, seen = new Set(); for (let n = id, first = true; n; n = up.get(n), first = false) { const f = byId.get(n).callFrame, k = `${f.functionName || '(anonymous)'}:${f.lineNumber + 1}:${f.columnNumber}`; if (first) self[k] = (self[k] || 0) + d; if (!seen.has(k)) { seen.add(k); total[k] = (total[k] || 0) + d; } } });
  for (const [t, o] of [['itself', self], ['with what it calls', total]]) console.log(`  ms ${t}: ` + Object.entries(o).filter(([k]) => !/^\((root|idle|program)/.test(k)).sort((a, x) => x[1] - a[1]).slice(0, 22).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' | '));
  const done = new Promise(r => cdp.once('Tracing.tracingComplete', r)); await cdp.send('Tracing.end'); await done;
  const names = {}; for (const e of events) if (e.ph === 'X' && e.dur > 12000) { const n = names[e.name] ||= { n: 0, max: 0, sum: 0 }; n.n++; n.max = Math.max(n.max, e.dur); n.sum += e.dur; }
  for (const [k, n] of Object.entries(names).sort((a, x) => x[1].sum - a[1].sum).slice(0, 22)) console.log(`  ${k.padEnd(44)} ${String(n.n).padStart(4)} over 12 ms, longest ${(n.max / 1000).toFixed(0)} ms, together ${(n.sum / 1000).toFixed(0)} ms`);
}
await b.close(); for (const q of people) q.ws.terminate(); server.kill('SIGTERM'); await sleep(400); rmSync(save, { force: true }); process.exit(0);
