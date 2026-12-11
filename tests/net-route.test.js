// Route choice for game sockets (src/net-route.js, shared by the hub and every game).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChoice, routeFor, socketUrlFor, originFor, pickRoute, guardDirect, gameSocketUrl, readChoice, currentRoute, ROUTE_KEY, FRESH_MS, preopenGameSocket, openGameSocket, warmLive } from '../src/net-route.js';

const PLAY = { hostname: 'play.wleeaf.dev', host: 'play.wleeaf.dev', protocol: 'https:' };
const LAN = { hostname: '192.168.1.5', host: '192.168.1.5:3008', protocol: 'http:' };

test('a stored choice is used for under 6 hours, and nothing malformed is', () => {
  const now = 1_000_000_000;
  assert.equal(parseChoice(JSON.stringify({ route: 'live', at: now - 1000 }), now).route, 'live');
  assert.equal(parseChoice({ route: 'cf', at: now - FRESH_MS + 1 }, now).route, 'cf');
  assert.equal(parseChoice({ route: 'live', at: now - FRESH_MS }, now), null);
  assert.equal(parseChoice({ route: 'live', at: now + 3600e3 }, now), null, 'a clock far in the future is not fresh');
  for (const bad of [null, '', '{', '"live"', JSON.stringify({ route: 'udp', at: now }), JSON.stringify({ route: 'live' })]) assert.equal(parseChoice(bad, now), null);
});

test('only pages on play.wleeaf.dev use the direct route; local and LAN keep their own host', () => {
  assert.equal(routeFor(PLAY, { route: 'live' }), 'live');
  assert.equal(routeFor(PLAY, { route: 'cf' }), 'cf');
  assert.equal(routeFor(PLAY, null), 'cf', 'no choice yet: Cloudflare');
  assert.equal(routeFor(LAN, { route: 'live' }), null);
  assert.equal(routeFor({ hostname: 'localhost', host: 'localhost:5173', protocol: 'http:' }, { route: 'live' }), null);
  assert.equal(socketUrlFor('/kickivo/ws', PLAY, 'live'), 'wss://live.wleeaf.dev/kickivo/ws');
  assert.equal(socketUrlFor('/kickivo/ws', PLAY, 'cf'), 'wss://play.wleeaf.dev/kickivo/ws');
  assert.equal(socketUrlFor('/ws', LAN, null), 'ws://192.168.1.5:3008/ws');
  assert.equal(socketUrlFor('ws', LAN, null), 'ws://192.168.1.5:3008/ws');
  assert.equal(originFor(PLAY, 'live'), 'https://live.wleeaf.dev');
  assert.equal(originFor(LAN, null), 'http://192.168.1.5:3008');
});

test('the route pick drops each first sample and wants direct at least 3 ms quicker', () => {
  // The first sample (connection setup) is ignored even when it is the quickest.
  assert.deepEqual(pickRoute([5, 80, 76, 79, 90], [300, 95, 90, 99, 92]), { route: 'live', live: 76, cf: 90 });
  assert.equal(pickRoute([1, 88, 88], [500, 90, 90]).route, 'cf', 'only 2 ms quicker');
  assert.equal(pickRoute([1, 87, 87], [500, 90, 90]).route, 'live', 'exactly 3 ms quicker');
  assert.equal(pickRoute([NaN, NaN, NaN], [400, 90, 91]).route, 'cf', 'direct unreachable');
  assert.deepEqual(pickRoute([200, 70, NaN], [NaN, NaN, NaN]), { route: 'live', live: 70, cf: null });
  assert.deepEqual(pickRoute([], []), { route: 'cf', live: null, cf: null });
});

// A socket with the browser's event semantics: `on…` handlers are listeners
// added when first set, after any listener added before them.
class FakeSocket extends EventTarget {
  constructor(url) { super(); this.url = url; this.closed = 0; this.readyState = 0; FakeSocket.last = this; FakeSocket.made = (FakeSocket.made || 0) + 1; }
  close() { this.closed++; }
  emit(type, data) {
    if (type === 'open') this.readyState = 1; else if (type === 'close') this.readyState = 3;
    this.dispatchEvent(type === 'message' ? new MessageEvent('message', { data }) : new Event(type));
  }
}
for (const type of ['open', 'error', 'close', 'message']) {
  Object.defineProperty(FakeSocket.prototype, `on${type}`, {
    set(fn) { if (!this[`_${type}`]) this.addEventListener(type, e => this[`_${type}`]?.(e)); this[`_${type}`] = fn; },
    get() { return this[`_${type}`] ?? null; },
  });
}
const tick = ms => new Promise(r => setTimeout(r, ms));
function withStorage(run) {
  const data = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) } });
  return Promise.resolve(run(data)).finally(() => { if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage; });
}

test('a direct socket that fails before opening is hidden from the page, stores Cloudflare and retries at once', () => withStorage(async data => {
  const ws = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => retries++, 4000);
  let retries = 0, pageSaw = [];
  ws.onerror = () => pageSaw.push('error'); ws.onclose = () => pageSaw.push('close');
  ws.emit('error'); ws.emit('close');
  await tick(5);
  assert.deepEqual(pageSaw, [], 'the page never sees the failed attempt');
  assert.equal(retries, 1, 'one immediate retry');
  assert.equal(JSON.parse(data.get(ROUTE_KEY)).route, 'cf');
  assert.equal(readChoice().route, 'cf', 'stored as a fresh choice');
}));

test('a direct socket that has not opened in time falls back too', () => withStorage(async data => {
  let retries = 0, pageSaw = 0;
  const ws = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => retries++, 30);
  ws.onclose = () => pageSaw++;
  await tick(60);
  assert.equal(ws.closed, 1); ws.emit('close'); await tick(5);
  assert.equal(retries, 1); assert.equal(pageSaw, 0); assert.equal(JSON.parse(data.get(ROUTE_KEY)).route, 'cf');
}));

test('once open, or when the page closes it itself, the guard stays out of the way', () => withStorage(async data => {
  let retries = 0, closes = 0;
  const ws = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => retries++, 30);
  ws.onclose = () => closes++;
  ws.emit('open'); ws.emit('error'); ws.emit('close'); await tick(60);
  assert.equal(retries, 0); assert.equal(closes, 1); assert.equal(data.has(ROUTE_KEY), false);
  const other = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => retries++, 30);
  other.onclose = () => closes++;
  other.close(); other.emit('close'); await tick(60);
  assert.equal(retries, 0, 'a page closing its own connecting socket is not a failure'); assert.equal(closes, 2);
}));

test('gameSocketUrl follows the stored choice and storage that throws never breaks it', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: PLAY });
  try {
    await withStorage(data => {
      data.set(ROUTE_KEY, JSON.stringify({ route: 'live', at: Date.now() }));
      assert.equal(gameSocketUrl('/bikey/socket'), 'wss://live.wleeaf.dev/bikey/socket'); assert.equal(currentRoute(), 'live');
      data.set(ROUTE_KEY, JSON.stringify({ route: 'live', at: Date.now() - FRESH_MS - 1 }));
      assert.equal(gameSocketUrl('/bikey/socket'), 'wss://play.wleeaf.dev/bikey/socket'); assert.equal(currentRoute(), 'cf');
    });
    const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
    try { assert.equal(gameSocketUrl('/bikey/socket'), 'wss://play.wleeaf.dev/bikey/socket'); }
    finally { if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else delete globalThis.localStorage; }
  } finally { if (before) Object.defineProperty(globalThis, 'location', before); else delete globalThis.location; }
});

// The early socket: opened while the page builds its world, taken over by the page's own connect.
function onPlay(run) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: PLAY });
  return withStorage(run).finally(() => { if (before) Object.defineProperty(globalThis, 'location', before); else delete globalThis.location; });
}
const listen = ws => { const seen = []; ws.onopen = () => seen.push('open'); ws.onmessage = e => seen.push(e.data); ws.onclose = () => seen.push('close'); return seen; };

test('an early socket still connecting is simply handed to the page', () => onPlay(async data => {
  data.set(ROUTE_KEY, JSON.stringify({ route: 'live', at: Date.now() }));
  const early = preopenGameSocket('/bobbivo/ws', { Socket: FakeSocket });
  assert.equal(early.url, 'wss://live.wleeaf.dev/bobbivo/ws');
  const made = FakeSocket.made, ws = openGameSocket('/bobbivo/ws', () => {}, FakeSocket);
  assert.equal(ws, early, 'the same socket'); assert.equal(FakeSocket.made, made, 'no second socket');
  const seen = listen(ws);
  ws.emit('open'); ws.emit('message', 'hello'); await tick(5);
  assert.deepEqual(seen, ['open', 'hello']);
  assert.equal(currentRoute(), 'live');
}));

test('an early socket that opened already announces the open and replays what came, in order', () => onPlay(async data => {
  data.set(ROUTE_KEY, JSON.stringify({ route: 'cf', at: Date.now() }));
  const early = preopenGameSocket('/bobbivo/ws', { Socket: FakeSocket });
  early.emit('open'); early.emit('message', 'a'); early.emit('message', 'b');
  const ws = openGameSocket('/bobbivo/ws', () => {}, FakeSocket);
  assert.equal(ws, early);
  const seen = listen(ws);
  ws.emit('message', 'c'); // after the take-over, before the hand-over: still in order
  assert.deepEqual(seen, [], 'nothing before the page could have listened');
  await tick(5);
  assert.deepEqual(seen, ['open', 'a', 'b', 'c']);
  ws.emit('message', 'd'); assert.deepEqual(seen.at(-1), 'd', 'later messages go straight to the page');
  assert.equal(seen.filter(x => x === 'open').length, 1);
}));

test('an early socket for another path, or one that closed, is not used', () => onPlay(async data => {
  data.set(ROUTE_KEY, JSON.stringify({ route: 'cf', at: Date.now() }));
  const early = preopenGameSocket('/bobbivo/ws', { Socket: FakeSocket });
  const other = openGameSocket('/other/ws', () => {}, FakeSocket);
  assert.notEqual(other, early); assert.equal(early.closed, 1, 'the unused one is closed');
  const second = preopenGameSocket('/bobbivo/ws', { Socket: FakeSocket });
  second.emit('open'); second.emit('close');
  const fresh = openGameSocket('/bobbivo/ws', () => {}, FakeSocket);
  assert.notEqual(fresh, second, 'a socket that closed before the page took it is replaced');
}));

test('an early direct socket that fails before opening stores Cloudflare, and the page connects there', () => onPlay(async data => {
  data.set(ROUTE_KEY, JSON.stringify({ route: 'live', at: Date.now() }));
  const early = preopenGameSocket('/bobbivo/ws', { Socket: FakeSocket });
  early.emit('error'); early.emit('close');
  assert.equal(JSON.parse(data.get(ROUTE_KEY)).route, 'cf');
  const ws = openGameSocket('/bobbivo/ws', () => {}, FakeSocket);
  assert.notEqual(ws, early); assert.equal(ws.url, 'wss://play.wleeaf.dev/bobbivo/ws');
}));

test('once a direct socket has opened in the page, later failures are left to the page (the route stays)', () => withStorage(async data => {
  const first = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => {}, 30);
  first.emit('open');
  let retries = 0, pageSaw = 0;
  const later = guardDirect(new FakeSocket('wss://live.wleeaf.dev/x/ws'), () => retries++, 30);
  later.onclose = () => pageSaw++;
  later.emit('error'); later.emit('close'); await tick(60);
  assert.equal(retries, 0); assert.equal(pageSaw, 1, 'the page sees the failure and reconnects itself');
  assert.equal(data.has(ROUTE_KEY), false, 'the direct choice is not dropped');
}));

test('the direct route keeps a credentialed connection warm; Cloudflare and other hosts do not', () => onPlay(async data => {
  const calls = [], before = globalThis.fetch;
  globalThis.fetch = (url, options) => { calls.push([String(url), options]); return Promise.resolve({}); };
  try {
    data.set(ROUTE_KEY, JSON.stringify({ route: 'cf', at: Date.now() }));
    assert.equal(warmLive(), false); assert.equal(calls.length, 0);
    data.set(ROUTE_KEY, JSON.stringify({ route: 'live', at: Date.now() }));
    assert.equal(warmLive(), true);
    assert.deepEqual(calls.map(c => c[0]), ['https://live.wleeaf.dev/_ping']);
    assert.equal(calls[0][1].credentials, 'include', 'a credentialed connection, the pool sockets use');
    assert.equal(warmLive(), true); assert.equal(calls.length, 1, 'not twice within 30 s');
  } finally { globalThis.fetch = before; }
}));
