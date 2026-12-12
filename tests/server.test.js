// The real server in a child process: the socket protocol, the private party contract,
// voice signalling, and a restart that keeps a live room.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import WebSocket from 'ws';
import { verifyAccountToken } from '../server/account.js';

const SECRET = 'x'.repeat(40), dir = mkdtempSync(join(tmpdir(), 'murmur-test-'));
let child, port = 0;
async function boot() {
  child = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, NODE_ENV: 'production', PORT: '0', HOST: '127.0.0.1', PARTY_SECRET: SECRET, STATE_FILE: join(dir, 'rooms.json'), PARTY_DATA_FILE: join(dir, 'party.sqlite'), MURMUR_TIME_SCALE: '0.05', TURN_HOST: 'turn.example', TURN_SHARED_SECRET: 'y'.repeat(32) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stderr.on('data', d => { out += d; });
  for await (const chunk of child.stdout) { out += chunk; const m = out.match(/localhost:(\d+)/); if (m) { port = Number(m[1]); return; } }
  throw Error(`server did not start: ${out}`);
}
async function stop() { child.kill('SIGTERM'); await once(child, 'exit'); }
test.after(async () => { if (child.exitCode === null) await stop(); rmSync(dir, { recursive: true, force: true }); });

class Client {
  constructor(headers = {}) { this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers }); this.msgs = []; this.waiters = []; this.n = 0;
    this.ws.on('message', d => { const m = JSON.parse(d); this.msgs.push(m); this.waiters = this.waiters.filter(w => !w(m)); }); }
  open() { return this.ws.readyState === 1 ? null : once(this.ws, 'open'); }
  wait(pred, ms = 8000) {
    const found = this.msgs.find(pred); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('timed out')), ms); this.waiters.push(m => { if (pred(m)) { clearTimeout(timer); resolve(m); return true; } return false; }); });
  }
  async ask(msg) { await this.open(); const id = ++this.n + 1000; this.ws.send(JSON.stringify({ ...msg, id })); return this.wait(m => m.type === 'ack' && m.id === id); }
  state() { return this.msgs.filter(m => m.type === 'state').at(-1); }
  close() { this.ws.close(1000, 'Left'); }
}
const party = (path, body, secret = SECRET) => fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));

test('server', async t => {
  await boot();
  await t.test('health', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/health`).then(r => r.json());
    assert.equal(r.status, 'ok');
  });
  await t.test('a foreign origin is refused', async () => {
    const c = new Client({ Origin: 'https://evil.example' });
    const [code] = await once(c.ws, 'close');
    assert.equal(code, 1008);
  });
  await t.test('solo game over the socket, played to the end', async () => {
    const c = new Client();
    const hello = await c.ask({ type: 'hello', v: 3, create: 'solo', role: 'guesser', settings: { lang: 'tr' }, lang: 'tr', name: 'Deniz' });
    assert.ok(hello.ok);
    for (let n = 0; n < 300; n++) {
      const s = await c.wait(m => m.type === 'state' && m === c.state());
      if (s.game.phase === 'over') break;
      if (s.game.turn === 'orange' && s.game.phase === 'guess') {
        const r = s.game.picks >= 2 ? await c.ask({ type: 'pass', turn: s.game.turnNo }) : await c.ask({ type: 'pick', tile: s.game.revealed.findIndex(x => !x), turn: s.game.turnNo });
        if (!r.ok) assert.ok(['STALE', 'TAKEN', 'NOT_NOW'].includes(r.code), r.code);
      } else await c.wait(m => m.type === 'state' && m.rev > s.rev);
    }
    assert.equal(c.state().game.phase, 'over');
    const pong = await (async () => { c.ws.send(JSON.stringify({ type: 'ping', t: 5 })); return c.wait(m => m.type === 'pong'); })();
    assert.equal(pong.t, 5);
    c.close();
  });
  await t.test('voice: join, signal and leave between two people in a room', async () => {
    const a = new Client(), b = new Client();
    const r = await a.ask({ type: 'hello', v: 3, create: 'room', settings: {}, name: 'A' });
    await b.ask({ type: 'hello', v: 3, room: r.room, name: 'B' });
    const ja = await a.ask({ type: 'voice:join' });
    assert.ok(ja.ok); assert.deepEqual(ja.peers, []);
    assert.ok(ja.iceServers.some(s => JSON.stringify(s.urls).includes('turn.example')));
    const jb = await b.ask({ type: 'voice:join' });
    assert.deepEqual(jb.peers, [hello(a)]);
    await a.wait(m => m.type === 'voice:peer_joined');
    assert.ok((await b.ask({ type: 'voice:signal', target: hello(a), kind: 'offer', sdp: 'v=0' })).ok);
    const sig = await a.wait(m => m.type === 'voice:signal');
    assert.equal(sig.from, hello(b)); assert.equal(sig.sdp, 'v=0');
    assert.equal((await b.ask({ type: 'voice:signal', target: 'nobody', kind: 'offer', sdp: 'x' })).code, 'NOT_IN_VOICE');
    b.close();
    await a.wait(m => m.type === 'voice:peer_left');
    a.close();
    function hello(c) { return c.msgs.find(m => m.type === 'ack' && m.you).you; }
  });
  await t.test('party contract: create, join, play state, forfeit, result', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', p1 = '11111111-1111-4111-8111-111111111112', p2 = '22222222-2222-4222-8222-222222222223';
    const players = [{ id: p1, name: 'Ana', color: '#ff0000' }, { id: p2, name: 'Bo', color: '#00ff00' }];
    assert.equal((await party('/_party/matches', { id, players }, 'wrong'.repeat(8))).status, 403);
    assert.equal((await party('/_party/matches', { id, players: players.map(p => ({ ...p, bot: true })) })).status, 400);
    const created = await party('/_party/matches', { id, players });
    assert.equal(created.status, 200);
    assert.equal((await party('/_party/matches', { id, players })).body.room, created.body.room, 'creating twice is the same match');
    const seat1 = (await party(`/_party/matches/${id}/join`, { player: p1 })).body, seat2 = (await party(`/_party/matches/${id}/join`, { player: p2 })).body;
    assert.ok(seat1.token && seat2.token);
    const a = new Client(), b = new Client();
    assert.ok((await a.ask({ type: 'hello', v: 3, room: seat1.room, token: seat1.token, lang: 'en' })).ok);
    assert.ok((await b.ask({ type: 'hello', v: 3, room: seat2.room, token: seat2.token, lang: 'en' })).ok);
    const s = await a.wait(m => m.type === 'state' && m.game);
    assert.equal(s.game.lang, 'en'); assert.equal(s.room.code, null); assert.equal(s.players.length, 4);
    assert.equal((await a.ask({ type: 'voice:join' })).code, 'PARTY');
    let g = await party(`/_party/matches/${id}`);
    assert.equal(g.body.status, 'active'); assert.equal(g.body.connected.length, 2);
    await party(`/_party/matches/${id}/forfeit`, { player: p2 });
    const [code] = await once(b.ws, 'close'); assert.equal(code, 4001);
    await party(`/_party/matches/${id}/forfeit`, { player: p1 });
    g = await party(`/_party/matches/${id}`);
    assert.equal(g.body.status, 'completed'); assert.equal(g.body.result.reason, 'forfeit'); assert.deepEqual(g.body.result.winners, []);
    assert.equal((await party(`/_party/matches/${id}/join`, { player: p1 })).status, 400);
  });
  await t.test('a restart keeps a live room and its seat', async () => {
    const c = new Client();
    const r = await c.ask({ type: 'hello', v: 3, create: 'solo', settings: { timer: 'relaxed' } });
    await stop();
    assert.ok(existsSync(join(dir, 'rooms.json')));
    await boot();
    assert.ok(!existsSync(join(dir, 'rooms.json')), 'the saved rooms are read once and deleted');
    const d = new Client();
    assert.ok((await d.ask({ type: 'hello', v: 3, room: r.room, token: r.token })).ok);
    d.close();
  });
});

test('account proofs: only a valid, fresh, Murmur-bound token passes', () => {
  const secret = 'z'.repeat(40), now = Date.now(), exp = Math.floor(now / 1000) + 300;
  const sign = (payload, s = secret) => { const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), b = Buffer.from(JSON.stringify(payload)).toString('base64url'); return `${h}.${b}.${createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`; };
  const good = { iss: 'wleeaf-play', aud: 'murmur', exp, sub: 'u1', name: 'Ada', gatewaySid: 'a'.repeat(64) };
  assert.equal(verifyAccountToken(sign(good), secret, 'murmur', now).id, 'u1');
  assert.equal(verifyAccountToken(sign(good, 'w'.repeat(40)), secret, 'murmur', now), null);
  assert.equal(verifyAccountToken(sign({ ...good, aud: 'bikey' }), secret, 'murmur', now), null);
  assert.equal(verifyAccountToken(sign({ ...good, exp: exp + 1000 }), secret, 'murmur', now), null);
  assert.equal(verifyAccountToken(sign({ ...good, exp: Math.floor(now / 1000) - 1 }), secret, 'murmur', now), null);
  assert.equal(verifyAccountToken(sign(good), undefined, 'murmur', now), null);
});
