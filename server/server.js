import http from 'node:http';
import { readFile, stat, writeFile, rm, rename, mkdir } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomHub } from './rooms.js';
import { TokenBucket } from './transport.js';
import { PartyAdapter } from './party-adapter.js';
import { createVoice } from './voice.js';
import { verifyAccountToken, accountActive } from './account.js';
import { lexicon } from './lexicon.js';
import { cleanName, MAX_PLAYERS } from '../src/rules.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 3000);
const stateFile = process.env.STATE_FILE || resolve(root, 'data/rooms.json');
const hub = new RoomHub();
hub.voice = createVoice(hub);
lexicon('tr'); lexicon('en'); // load both tables before the first player arrives

// Rooms saved at the last shutdown come back once, then the file goes: nothing is kept.
if (existsSync(stateFile)) {
  try { for (const saved of JSON.parse(readFileSync(stateFile, 'utf8'))) hub.restore(saved); console.log(`Restored ${hub.rooms.size} rooms`); }
  catch (error) { console.error('Could not restore rooms:', error.message); }
  await rm(stateFile, { force: true });
}

let party;
if (process.env.PARTY_SECRET) {
  party = new PartyAdapter({ maxPlayers: MAX_PLAYERS, secret: process.env.PARTY_SECRET, file: process.env.PARTY_DATA_FILE || resolve(root, 'data/party.sqlite'),
    create: p => hub.createParty(p), restore: s => hub.restoreParty(s), capture: r => hub.captureParty(r), result: r => hub.partyResult(r),
    connected: r => hub.partyConnected(r), drop: r => hub.rooms.delete(r.code),
    join: (r, id) => { const p = r.players.find(q => q.id === id && !q.bot); if (!p || p.out) throw Error('This seat was forfeited'); return { room: r.code, token: p.token }; },
    forfeit: (r, id) => hub.forfeitParty(r, id) });
  hub.onChange = room => { if (room.party) party.save(room.party.match); };
}

let vite;
if (!production) { const { createServer } = await import('vite'); vite = await createServer({ root, server: { middlewareMode: true, hmr: false }, appType: 'spa' }); }
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = http.createServer((req, res) => serve(req, res).catch(error => {
  console.error('Request failed:', error?.message);
  if (!res.headersSent) { try { res.writeHead(400); } catch {} }
  try { res.end(); } catch {}
}));
async function serve(req, res) {
  if (party && await party.handle(req, res)) return;
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/health' || path === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ status: 'ok', rooms: hub.rooms.size, rss: Math.round(process.memoryUsage().rss / 1048576) }));
    return;
  }
  if (vite) { vite.middlewares(req, res); return; }
  const base = resolve(root, 'dist');
  let file = resolve(base, path === '/' ? 'index.html' : `.${decodeURIComponent(path)}`);
  if (!file.startsWith(base + '/')) { res.writeHead(403); res.end(); return; }
  let data, info;
  try { [data, info] = await Promise.all([readFile(file), stat(file)]); }
  catch {
    if (extname(path)) { res.writeHead(404); res.end('Not found'); return; }
    file = resolve(base, 'index.html'); [data, info] = await Promise.all([readFile(file), stat(file)]);
  }
  // Hashed build files never change; the page is checked every time; anything else for a day.
  const tag = `W/"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  const headers = { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : /\.html$/.test(file) ? 'no-cache' : 'public, max-age=86400, stale-while-revalidate=604800', ETag: tag, 'X-Content-Type-Options': 'nosniff' };
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, headers); res.end(); return; }
  res.writeHead(200, headers); res.end(data);
}

const accountSecret = process.env.PLAY_ACCOUNT_SECRET;
function account(ws, msg) {
  const reply = (ok, data = {}) => hub.send(ws, { type: 'ack', id: msg.id, ok, ...data });
  const proof = verifyAccountToken(msg.token, accountSecret);
  if (!proof) { reply(false, { code: 'ACCOUNT' }); return; }
  accountActive(proof, accountSecret).then(active => {
    if (!active || ws.readyState !== 1) { reply(false, { code: 'ACCOUNT' }); return; }
    if (ws.account && ws.account.id !== proof.id) { reply(false, { code: 'ACCOUNT' }); return; }
    ws.account = proof;
    clearTimeout(ws.accountTimer);
    ws.accountTimer = setTimeout(() => ws.close(4002, 'Account expired'), Math.max(1000, proof.expires * 1000 - Date.now()));
    const ctx = hub.context(ws);
    if (ctx) {
      if (ctx.player.account && ctx.player.account.id !== proof.id) { reply(false, { code: 'ACCOUNT' }); return; }
      ctx.player.account = { id: proof.id };
      ctx.player.name = cleanName(proof.name, ctx.player.name);
      hub.changed(ctx.room);
    }
    reply(true, { name: proof.name, expiresAt: proof.expires * 1000 });
  });
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32768, perMessageDeflate: { threshold: 256, zlibDeflateOptions: { level: 3, memLevel: 7 }, serverMaxWindowBits: 13, concurrencyLimit: 16 } });
wss.on('connection', (ws, req) => {
  ws.on('error', () => ws.terminate());
  if (wss.clients.size > 2000) { ws.close(1013, 'Server busy'); return; }
  // Same-origin browsers only; test clients omit Origin.
  if (req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) { ws.close(1008, 'Origin not allowed'); return; } } catch { ws.close(1008); return; } }
  ws.alive = true; ws.openedAt = Date.now(); ws.on('pong', () => { ws.alive = true; });
  const messages = new TokenBucket(120, 40), actions = new TokenBucket(30, 8);
  ws.on('message', (raw, binary) => {
    if (!messages.take()) { ws.close(1008, 'Too many messages'); return; }
    if (binary) { hub.error(ws, 'UNKNOWN'); return; }
    let msg; try { msg = JSON.parse(raw); } catch { hub.error(ws, 'UNKNOWN'); return; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') return;
    const light = msg.type === 'ping' || msg.type === 'look' || msg.type === 'lift' || msg.type.startsWith('voice:');
    if (!light && !actions.take()) { hub.send(ws, { type: 'ack', id: msg.id, ok: false, code: 'RATE' }); return; }
    try { if (msg.type === 'account') account(ws, msg); else hub.handle(ws, msg); hub.flush(); }
    catch (error) { console.error('Message failed:', error?.message); hub.error(ws, 'UNKNOWN'); }
  });
  ws.on('close', (code, reason) => { clearTimeout(ws.accountTimer); try { hub.detach(ws, code === 1000 && reason.toString() === 'Left'); hub.flush(); } catch (error) { console.error('Close failed:', error?.message); } });
});

// Bots, clocks and state pushes every 100 ms; a sweep for abandoned rooms every 30 s.
const stepper = setInterval(() => { hub.step(); hub.flush(); }, 100);
const sweeper = setInterval(() => { hub.sweep(); party?.prune(); }, 30000);
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive || (!ws.seat && Date.now() - ws.openedAt > 60000)) { ws.terminate(); continue; }
    ws.alive = false; ws.ping(error => { if (error) ws.terminate(); });
  }
}, 15000);
// A logout anywhere ends the account on the open sockets within 15 s.
const accounts = accountSecret ? setInterval(async () => {
  for (const ws of wss.clients) if (ws.account && !await accountActive(ws.account, accountSecret)) ws.close(4002, 'Account ended');
}, 15000) : null;

server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Murmur is ready at http://localhost:${server.address().port}`));

// A restart keeps live rooms: they are written once on the way down and read once on the way up.
let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  clearInterval(stepper); clearInterval(sweeper); clearInterval(heartbeat); clearInterval(accounts);
  try {
    const rooms = hub.saveAll();
    if (rooms.length) { await mkdir(dirname(stateFile), { recursive: true }); await writeFile(`${stateFile}.tmp`, JSON.stringify(rooms)); await rename(`${stateFile}.tmp`, stateFile); }
  } catch (error) { console.error('Could not save rooms:', error.message); }
  party?.close();
  for (const ws of wss.clients) ws.close(1012, 'Restarting');
  wss.close(); server.close(); vite?.close();
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { shutdown().finally(() => process.exit(0)); });
process.on('unhandledRejection', error => console.error('Unhandled:', error?.message));
