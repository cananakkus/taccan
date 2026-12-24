// Brings a game socket back quickly after the network drops it.
// Phones switch between Wi-Fi and mobile data, laptops sleep, and a NAT can
// forget a connection without telling anyone: the socket then looks open but
// nothing arrives, and TCP can take tens of seconds to give up. While the page
// wants a connection, this watchdog:
// - pings when the server has been quiet for 1 s, and reconnects at once when
//   nothing at all has arrived for 3 s (a dead socket);
// - on a slow line (an open that took seconds, a congested network) waits longer
//   in step: the silence clock starts when a socket opens, the first message gets
//   max(8 s, 3 × the open's time), the 3 s silence limit grows to 1.5 × the open's
//   time (at most 10 s), and an attempt is given 4 × (at most 20 s);
// - gives up on a reconnect attempt that has not opened in 1.2 s (or four
//   times as long as the last open took, on a slow line) and starts a fresh
//   one: an attempt that started while the network was gone sits in TCP's
//   back-off (SYN retries 1, 3, 7 s after it began), so a fresh one gets
//   through sooner once the network is back. Each attempt it gives up on doubles
//   the time for the next (up to 8 times), or a line that turned slow (good Wi-Fi
//   to poor mobile: opens of 50 ms, then of 2 s) would be cut off for ever;
// - retries a closed socket within 1 s, whatever back-off the page uses;
// - reconnects at once on the browser's `online` event and when a page comes
//   back from the back/forward cache; when a hidden page becomes visible it
//   pings and reconnects if no answer comes within 1.5 s.
// It never judges while the page is hidden, and a timer that fires late (a long
// frame, a busy or sleeping machine) waits until the messages queued meanwhile
// have been handled. Until a socket has opened in this page it only replaces a
// first attempt that has not opened in 15 s; otherwise the first connection keeps
// the page's own handling (and the direct route's fall-back to Cloudflare in
// net-route.js).
// Shared module: an identical copy lives in each realtime game's src/.
export const SILENT_MS = 3000, QUIET_MS = 1000, CONNECT_MS = 1200, RETRY_MS = 1000, PROBE_MS = 1500, TICK_MS = 250, MAX_DOUBLINGS = 3;
export const HANDSHAKE_MS = 8000, FIRST_CONNECT_MS = 15000;
const OPEN = 1;

// ---------- Pure part (unit-tested) ----------
// tick() returns what to do now: null, 'ping', or the reason to reconnect
// ('silent', 'connect', 'retry', 'probe').
export class Watchdog {
  constructor({ silentMs = SILENT_MS, quietMs = QUIET_MS, connectMs = CONNECT_MS, retryMs = RETRY_MS, probeMs = PROBE_MS, tickMs = TICK_MS, handshakeMs = HANDSHAKE_MS, firstConnectMs = FIRST_CONNECT_MS } = {}) {
    Object.assign(this, { silentMs, quietMs, connectMs, retryMs, probeMs, tickMs, handshakeMs, firstConnectMs });
    this.waitingFirst = false;
    this.ws = undefined; this.since = 0; this.heardAt = 0; this.pinged = false; this.closedAt = null;
    this.lastTick = null; this.calmUntil = 0; this.everOpened = false; this.probeUntil = null; this.openTook = 0; this.cut = 0;
  }
  // How long an attempt may take to open: the floor, or four times the last open; twice as
  // long after every attempt in a row that was cut off (cut).
  connectLimit() { return Math.min(20000, Math.max(this.connectMs, this.openTook * 4) * 2 ** Math.min(MAX_DOUBLINGS, this.cut)); }
  // How long an open socket may be silent: before its first message (the server's answer to
  // the page's hello), and after it.
  handshakeLimit() { return Math.min(20000, Math.max(this.handshakeMs, this.openTook * 3)); }
  silentLimit() { return Math.min(10000, Math.max(this.silentMs, this.openTook * 1.5)); }
  heard(now) { this.heardAt = now; this.pinged = false; this.probeUntil = null; this.waitingFirst = false; }
  // The page became visible again: ping now and expect an answer soon.
  probe(now) { this.calmUntil = 0; this.lastTick = now; this.pinged = true; this.probeUntil = now + this.probeMs; }
  tick(now, ws, { active = true, hidden = false } = {}) {
    const late = this.lastTick !== null && now - this.lastTick > Math.max(1000, this.tickMs * 4);
    this.lastTick = now;
    // Late: the page was busy or asleep. Messages that came meanwhile are still queued behind
    // this timer, so judge only once they have been handled.
    if (late) this.calmUntil = now + this.tickMs * 2;
    if (ws !== this.ws) { this.ws = ws; this.since = now; this.heardAt = now; this.pinged = false; this.closedAt = null; this.probeUntil = null; this.seenOpen = ws?.readyState === OPEN; }
    const state = ws ? ws.readyState : 3;
    if (state === OPEN) {
      // Just opened: the silence clock starts now (not when the attempt began).
      if (!this.seenOpen) { if (now > this.since) this.openTook = now - this.since; this.heardAt = now; this.pinged = false; this.waitingFirst = true; }
      this.seenOpen = true; this.everOpened = true; this.closedAt = null; this.cut = 0;
    }
    if (!active) { this.closedAt = null; this.probeUntil = null; return null; }
    if (!this.everOpened) {
      this.closedAt = null; this.probeUntil = null;
      return state === 0 && !hidden && now >= this.calmUntil && now - this.since > this.firstConnectMs ? 'connect' : null;
    }
    if (hidden || now < this.calmUntil) return null;
    if (state === 0) {
      if (now - this.since <= this.connectLimit()) return null;
      this.cut++;
      return 'connect';
    }
    if (state === OPEN) {
      if (this.probeUntil !== null && now > this.probeUntil) return 'probe';
      const quiet = now - this.heardAt;
      if (this.waitingFirst) return quiet > this.handshakeLimit() ? 'silent' : null;   // (no ping before the welcome)
      if (quiet > this.silentLimit()) return 'silent';
      if (quiet > this.quietMs && !this.pinged) { this.pinged = true; return 'ping'; }
      return null;
    }
    this.closedAt ??= now;
    return now - this.closedAt > this.retryMs ? 'retry' : null;
  }
}

// ---------- Browser part ----------
// socket(): the page's current socket (or null); active(): whether the page wants a
// connection now (in a room, not left, not refused for good); reconnect(why): drop the
// current socket and connect again at once (resuming the seat; the watchdog has already
// closed the old one, and the page must ignore that socket's late close event); ping(): ask the server
// for any reply (optional, but a quiet server needs it). Call heard() on every message.
export function watchSocket({ socket, active, reconnect, ping = null, now = () => performance.now(), ...options }) {
  const dog = new Watchdog(options), win = globalThis.window, doc = globalThis.document;
  let stopped = false;
  const hidden = () => Boolean(doc?.hidden);
  const act = what => {
    if (stopped || !what) return;
    if (what === 'ping') { try { ping?.(); } catch {} return; }
    if (what === 'online' || what === 'pageshow' || what === 'visible') dog.cut = 0; // the network is new: start quick again
    // Close the old socket first: browsers open one socket to a host at a time, so a
    // hung attempt left behind would hold the next one back.
    const old = socket();
    if (old && old.readyState <= OPEN && typeof old.close === 'function') { try { old.close(); } catch {} }
    dog.ws = undefined; // the page's next socket is a fresh attempt
    reconnect(what);
  };
  const timer = setInterval(() => { try { act(dog.tick(now(), socket(), { active: active(), hidden: hidden() })); } catch {} }, dog.tickMs);
  timer?.unref?.(); // in Node (tests driving the page's code), never keep the process alive
  const wanted = () => !stopped && dog.everOpened && active();
  const listeners = [
    [win, 'online', () => { if (wanted()) act('online'); }],
    [win, 'pageshow', event => { if (event.persisted && wanted()) act('pageshow'); }],
    [doc, 'visibilitychange', () => {
      if (hidden() || !wanted()) return;
      const ws = socket();
      if (!ws || ws.readyState !== OPEN || now() - dog.heardAt > dog.silentMs) { act('visible'); return; }
      dog.probe(now()); try { ping?.(); } catch {}
    }],
  ];
  for (const [target, type, fn] of listeners) target?.addEventListener?.(type, fn);
  return {
    heard() { dog.heard(now()); },
    get everOpened() { return dog.everOpened; },
    stop() { stopped = true; clearInterval(timer); for (const [target, type, fn] of listeners) target?.removeEventListener?.(type, fn); },
  };
}
