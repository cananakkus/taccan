// Which road a game socket takes from a page on play.wleeaf.dev:
// - 'cf': the page's own host, through Cloudflare's edge (always works);
// - 'live': live.wleeaf.dev, DNS-only, straight to the server, one hop less.
// probeRoutes() times both with tiny /_ping requests at idle and remembers
// the quicker one for 6 h in localStorage (shared by the hub and every game,
// which all live on the same origin). A direct socket that fails before it
// opens falls back to Cloudflare at once and remembers that instead, so a
// player is never stuck on the direct route. Local and LAN pages are
// unchanged: they always use their own host.
// Shared module: an identical copy lives in each game's src/ and in the hub.
export const PLAY_HOST = 'play.wleeaf.dev';
export const LIVE_HOST = 'live.wleeaf.dev';
export const ROUTE_KEY = 'wleeaf:netRoute';
export const FRESH_MS = 6 * 3600 * 1000;
export const MARGIN_MS = 3;
export const OPEN_TIMEOUT_MS = 4000;
const SAMPLES = 5;

// ---------- Pure parts (unit-tested) ----------
// A stored choice, or null when missing, malformed or older than 6 h.
export function parseChoice(raw, now = Date.now()) {
  let c = raw;
  try { if (typeof raw === 'string') c = JSON.parse(raw); } catch { return null; }
  if (!c || (c.route !== 'live' && c.route !== 'cf') || !Number.isFinite(c.at)) return null;
  if (now - c.at >= FRESH_MS || c.at - now > 60000) return null;
  return c;
}
// The route for a page: only pages on play.wleeaf.dev have a choice.
export function routeFor(loc, choice) {
  if (loc?.hostname !== PLAY_HOST) return null;
  return choice?.route === 'live' ? 'live' : 'cf';
}
// http(s) origin a socket on `route` connects to (socket.io wants this form).
export function originFor(loc, route) {
  return route === 'live' ? `https://${LIVE_HOST}` : `${loc.protocol}//${loc.host}`;
}
export function socketUrlFor(path, loc, route) {
  const p = String(path).startsWith('/') ? path : `/${path}`;
  return route === 'live' ? `wss://${LIVE_HOST}${p}` : `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}${p}`;
}
// Timed pings (ms) per route, in the order taken. The first of each paid for
// connection setup, so it is dropped; the quickest of the rest is the route's
// round trip (queues and lost packets only ever add). Direct wins when it is
// at least `margin` ms quicker.
export function pickRoute(live, cf, margin = MARGIN_MS) {
  const best = list => { const kept = list.slice(1).filter(v => Number.isFinite(v) && v >= 0); return kept.length ? Math.min(...kept) : null; };
  const l = best(live), c = best(cf), round = v => v === null ? null : Math.round(v * 10) / 10;
  const route = l !== null && (c === null || l <= c - margin) ? 'live' : 'cf';
  return { route, live: round(l), cf: round(c) };
}

// ---------- Browser parts ----------
const store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
export function readChoice(now = Date.now()) {
  try { return parseChoice(store()?.getItem(ROUTE_KEY) ?? null, now); } catch { return null; }
}
export function writeChoice(choice) {
  try { store()?.setItem(ROUTE_KEY, JSON.stringify(choice)); } catch {}
}
const here = () => globalThis.location;
let active = null;
// The route of the socket opened last: 'live', 'cf', or null off Play.
export const currentRoute = () => active;
export const routeLabel = route => route === 'live' ? 'Direct' : route === 'cf' ? 'Cloudflare' : '';

export function gameSocketUrl(path) {
  const loc = here(); active = routeFor(loc, readChoice());
  return socketUrlFor(path, loc, active);
}
export function gameSocketOrigin() {
  const loc = here(); active = routeFor(loc, readChoice());
  return originFor(loc, active);
}
// Remember that the direct route failed: Cloudflare for the next 6 h.
export function directFailed() {
  const previous = readChoice();
  writeChoice({ route: 'cf', live: previous?.live ?? null, cf: previous?.cf ?? null, at: Date.now(), failed: true });
  active = 'cf';
}

// Opens a game socket on the chosen route. On the direct route, a socket that
// errors or closes before `open`, or has not opened within 4 s, is dropped
// silently (the page's own error and close handlers never see it), Cloudflare
// is stored, and `retry()` runs at once to reconnect on the page's host.
export function openGameSocket(path, retry, Socket = globalThis.WebSocket) {
  const early = takeEarly(path, retry);
  if (early) return early;
  const ws = new Socket(gameSocketUrl(path));
  if (active === 'live') guardDirect(ws, retry);
  return ws;
}

// ---------- Early socket ----------
// A party launch knows its room long before the page has built its world, and
// a socket takes about three round trips to open (TCP, TLS, upgrade). So the
// page calls preopenGameSocket(path) as soon as it knows it will connect, and
// its own openGameSocket(path) later takes that socket over. An open that
// already happened is announced again and messages that came meanwhile are
// replayed in order once the page's handlers are attached, so the page's
// connect code stays as it is. A socket nobody takes is closed after 15 s.
export const EARLY_MS = 15000;
let early = null;
export function preopenGameSocket(path, { binaryType, Socket = globalThis.WebSocket } = {}) {
  dropEarly();
  if (typeof Socket !== 'function') return null;
  const url = gameSocketUrl(path), route = active;
  let ws; try { ws = new Socket(url); } catch { return null; }
  if (binaryType) ws.binaryType = binaryType;
  const entry = { url, ws, route, opened: false, held: [] };
  // Added first, so it runs before any handler the page adds later: until the
  // hand-over, messages are held back from the page and kept for the replay.
  entry.keep = event => { entry.held.push(event); event.stopImmediatePropagation(); };
  entry.open = () => { entry.opened = true; };
  // Failing before the page takes it: forget it (a direct one stores Cloudflare).
  entry.end = () => { if (early !== entry) return; early = null; clearTimeout(entry.timer); if (route === 'live' && !entry.opened) directFailed(); };
  ws.addEventListener('message', entry.keep); ws.addEventListener('open', entry.open);
  ws.addEventListener('error', entry.end); ws.addEventListener('close', entry.end);
  entry.timer = setTimeout(() => dropEarly(entry), EARLY_MS);
  early = entry;
  return ws;
}
function dropEarly(entry = early) {
  if (!entry) return;
  if (early === entry) early = null;
  clearTimeout(entry.timer);
  for (const [type, fn] of [['message', entry.keep], ['error', entry.end], ['close', entry.end]]) entry.ws.removeEventListener(type, fn);
  try { entry.ws.close(); } catch {}
}
function takeEarly(path, retry) {
  const entry = early;
  if (!entry) return null;
  early = null; clearTimeout(entry.timer);
  const { ws } = entry;
  ws.removeEventListener('error', entry.end); ws.removeEventListener('close', entry.end); ws.removeEventListener('open', entry.open);
  // Another path, a route choice that changed meanwhile, or a socket already gone: a fresh one.
  if (gameSocketUrl(path) !== entry.url || ws.readyState > 1) { dropEarly(entry); return null; }
  active = entry.route;
  if (ws.readyState === 0) {
    // Still connecting: from here on it is like any new socket (no message can come before open).
    ws.removeEventListener('message', entry.keep);
    if (entry.route === 'live') guardDirect(ws, retry);
    return ws;
  }
  // Already open: hand over once the page has attached its handlers.
  setTimeout(() => {
    ws.removeEventListener('message', entry.keep);
    if (ws.readyState !== 1) return;
    ws.dispatchEvent(new Event('open'));
    for (const event of entry.held) { if (ws.readyState !== 1) break; ws.dispatchEvent(new MessageEvent('message', { data: event.data })); }
  }, 0);
  return ws;
}
// Once a direct socket has opened in this page the route is known to work: a
// later failure is the network (a phone switching networks, a sleeping laptop),
// not the route, so the page's own reconnect handles it and the choice stays.
let directOpened = false;
export function guardDirect(ws, retry, timeoutMs = OPEN_TIMEOUT_MS) {
  if (directOpened) return ws;
  let state = 'pending'; // then 'open', 'page' (the page closed it itself) or 'failed'
  const close = ws.close.bind(ws);
  const fail = () => {
    state = 'failed'; clearTimeout(timer);
    directFailed();
    try { close(); } catch {}
    setTimeout(() => retry?.(), 0);
  };
  // Attached before the page's own handlers, so this runs first and can hide
  // a failed direct attempt (and its follow-up events) from them.
  const onEnd = event => {
    if (state === 'pending') { event.stopImmediatePropagation(); fail(); }
    else if (state === 'failed') event.stopImmediatePropagation();
  };
  ws.addEventListener('error', onEnd);
  ws.addEventListener('close', onEnd);
  ws.addEventListener('open', () => { directOpened = true; if (state === 'pending') { state = 'open'; clearTimeout(timer); } });
  // The page closing its own socket (a new connect, leaving) is not a failure.
  ws.close = (...args) => { if (state === 'pending') { state = 'page'; clearTimeout(timer); } return close(...args); };
  const timer = setTimeout(() => { if (state === 'pending') fail(); }, timeoutMs);
  return ws;
}

// ---------- A warm direct connection ----------
// live.wleeaf.dev runs game sockets over HTTP/2 (RFC 8441 extended CONNECT): a socket opened
// while a credentialed HTTP/2 connection to it is already open rides that connection and
// opens in one round trip (measured from Turkey: about 95 ms instead of 300 ms, no TCP or
// TLS set-up). So when the direct route is chosen, the hub keeps such a connection open
// (a game frame shares it) and a game opens one as soon as it starts, ready for its
// reconnects. It must carry credentials: the route probe's credential-less pings warm a
// different pool, and so does <link rel=preconnect>.
// A socket created while that connection is still being set up opens its own instead, so
// nothing waits for it.
let warmAt = 0;
export function warmLive({ every = 0 } = {}) {
  const loc = here();
  if (loc?.hostname !== PLAY_HOST || typeof fetch !== 'function') return false;
  const ping = () => {
    if (readChoice()?.route !== 'live') return false;
    warmAt = Date.now();
    try { fetch(`https://${LIVE_HOST}/_ping`, { mode: 'no-cors', credentials: 'include', cache: 'no-store' }).catch(() => {}); } catch {}
    return true;
  };
  // index.html may have started one already (window.__liveWarm).
  const recent = Math.max(warmAt, Number(globalThis.__liveWarm) || 0);
  const sent = Date.now() - recent > 30000 ? ping() : true;
  if (every) setInterval(() => { if (!globalThis.document?.hidden) ping(); }, every);
  return sent;
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') warmLive();

// Times both routes with /_ping, at idle, unless a fresh choice exists.
// Never delays anything: callers do not wait for it.
let probing = null;
export function probeRoutes({ force = false } = {}) {
  const loc = here();
  if (loc?.hostname !== PLAY_HOST || typeof fetch !== 'function') return Promise.resolve(null);
  const fresh = readChoice();
  if (fresh && !force) return Promise.resolve(fresh);
  if (!probing) {
    probing = new Promise(resolve => idle(() => measure().then(resolve, () => resolve(null))))
      .finally(() => { probing = null; });
  }
  return probing;
}
function idle(run) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}
async function measure() {
  const live = [], cf = [];
  // Alternate, so a burst of other traffic hurts both alike.
  for (let i = 0; i < SAMPLES; i++) {
    live.push(await timePing(`https://${LIVE_HOST}/_ping`));
    cf.push(await timePing(`https://${PLAY_HOST}/_ping`));
  }
  const choice = { ...pickRoute(live, cf), at: Date.now() };
  // Neither answered (offline): store nothing, try again next load.
  if (choice.live === null && choice.cf === null) return null;
  writeChoice(choice);
  return choice;
}
let pingSeq = 0;
async function timePing(base) {
  const url = `${base}?n=${Date.now().toString(36)}${++pingSeq}`;
  const started = performance.now();
  try {
    const reply = await fetch(url, { cache: 'no-store', mode: 'cors', credentials: 'omit' });
    const wall = performance.now() - started;
    if (reply.status !== 204 && !reply.ok) return NaN;
    // Resource Timing (both routes allow it) leaves out main-thread delays.
    const entry = performance.getEntriesByName?.(url)?.at(-1);
    return entry && entry.responseStart > 0 && entry.requestStart > 0 ? entry.responseStart - entry.requestStart : wall;
  } catch { return NaN; }
}
