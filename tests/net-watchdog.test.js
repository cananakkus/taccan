// The dead-socket watchdog (src/net-watchdog.js, shared by every realtime game).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Watchdog, watchSocket } from '../src/net-watchdog.js';

const sock = (readyState = 1) => ({ readyState });
// Ticks every 250 ms from `from` to `to`, returning the actions taken with their times.
function run(dog, ws, from, to, options = {}, onTick = () => {}) {
  const acts = [];
  for (let t = from; t <= to; t += 250) { onTick(t); const a = dog.tick(t, ws, options); if (a) acts.push([a, t]); }
  return acts;
}

test('a socket that goes silent is pinged after 1 s and declared dead after 3 s', () => {
  const dog = new Watchdog(), ws = sock();
  // Messages every 100 ms: nothing to do.
  assert.deepEqual(run(dog, ws, 0, 2000, {}, t => dog.heard(t)), []);
  const acts = run(dog, ws, 2250, 5250);
  assert.deepEqual(acts, [['ping', 3250], ['silent', 5250]], 'one ping after a quiet second, dead after 3 s of silence');
});

test('an answer to the ping keeps a quiet connection alive', () => {
  const dog = new Watchdog(), ws = sock();
  dog.tick(0, ws); dog.heard(0);
  const acts = run(dog, ws, 250, 10000, {}, t => { if (t % 1500 === 0) dog.heard(t); });
  assert.ok(acts.every(a => a[0] === 'ping'), JSON.stringify(acts));
});

test('nothing is judged before a socket has opened in this page', () => {
  const dog = new Watchdog();
  assert.deepEqual(run(dog, sock(0), 0, 10000), [], 'the first connect keeps its own timeout (and the direct route its fall-back)');
  assert.deepEqual(run(dog, sock(3), 10250, 20000), [], 'nor a first connection that failed: the page handles it');
});

test('after a drop, a hung attempt is replaced after 1.2 s (four times the last open on a slow line) and a closed socket is retried within 1 s', () => {
  const dog = new Watchdog();
  dog.tick(0, sock(1));
  assert.deepEqual(run(new Watchdog(), sock(0), 0, 3000), [], 'not for a first attempt');
  const d2 = new Watchdog(); d2.tick(0, sock(1));
  const acts = run(d2, sock(0), 250, 1500);
  assert.deepEqual(acts, [['connect', 1500]]);
  // A line where the last open took 1.5 s gets four times that.
  const slow = new Watchdog(), opening = sock(0);
  slow.tick(0, opening); slow.tick(250, opening); opening.readyState = 1; slow.tick(1500, opening);
  assert.equal(slow.connectLimit(), 6000);
  assert.deepEqual(run(slow, sock(0), 1750, 8000), [['connect', 8000]]);
  const d3 = new Watchdog(); d3.tick(0, sock(1));
  assert.deepEqual(run(d3, sock(3), 250, 1500), [['retry', 1500]]);
  const d4 = new Watchdog(); d4.tick(0, sock(1));
  assert.deepEqual(run(d4, null, 250, 1500), [['retry', 1500]], 'no socket at all counts as closed');
});

test('a page that does not want a connection, or is hidden, is left alone', () => {
  const dog = new Watchdog(), ws = sock();
  dog.tick(0, ws); dog.heard(0);
  assert.deepEqual(run(dog, ws, 250, 10000, { active: false }), []);
  assert.deepEqual(run(dog, sock(3), 10250, 20000, { active: false }), []);
  const d2 = new Watchdog(), w2 = sock(); d2.tick(0, w2);
  assert.deepEqual(run(d2, w2, 250, 10000, { hidden: true }), []);
});

test('a late timer (a long frame, a sleeping laptop) waits for the queued messages first', () => {
  const dog = new Watchdog(), ws = sock();
  dog.tick(0, ws); dog.heard(0);
  // The main thread was busy for 4 s: the first tick after it must not call the socket dead.
  assert.equal(dog.tick(4000, ws), null);
  dog.heard(4010); // the messages that queued up meanwhile
  assert.deepEqual(run(dog, ws, 4250, 4750), []);
  // Still silent once calm: then it is dead.
  const d2 = new Watchdog(); d2.tick(0, ws); d2.heard(0);
  assert.equal(d2.tick(4000, ws), null);
  assert.equal(d2.tick(4250, ws), null);
  assert.equal(d2.tick(4500, ws), 'silent');
});

test('coming back into view: a ping that gets no answer within 1.5 s reconnects', () => {
  const dog = new Watchdog(), ws = sock();
  dog.tick(0, ws); dog.heard(0);
  for (let t = 250; t <= 900; t += 250) { dog.tick(t, ws); dog.heard(t); }
  dog.probe(1000);
  assert.deepEqual(run(dog, ws, 1250, 2750), [['probe', 2750]]);
  const d2 = new Watchdog(); d2.tick(0, ws); d2.heard(0); d2.probe(100);
  assert.deepEqual(run(d2, ws, 250, 2750, {}, t => { if (t === 500) d2.heard(t); }).filter(a => a[0] !== 'ping'), [], 'an answer clears the probe');
});

test('watchSocket reconnects at once on `online`, on a back/forward-cache return and on a silent tab coming back', async () => {
  const win = new EventTarget(), doc = new EventTarget(); doc.hidden = false;
  const saved = { window: globalThis.window, document: globalThis.document };
  globalThis.window = win; globalThis.document = doc;
  let clock = 0, active = true, ws = { readyState: 1, closed: 0, close() { this.closed++; } };
  const why = [], pings = [];
  const watch = watchSocket({ socket: () => ws, active: () => active, reconnect: w => why.push(w), ping: () => pings.push(clock), now: () => clock, tickMs: 5 });
  try {
    await new Promise(r => setTimeout(r, 30)); // a few ticks: the socket is seen open
    win.dispatchEvent(new Event('online'));
    assert.deepEqual(why, ['online']);
    assert.equal(ws.closed, 1, 'the old socket is closed before the page reconnects');
    const show = new Event('pageshow'); show.persisted = true; win.dispatchEvent(show);
    assert.deepEqual(why, ['online', 'pageshow']);
    watch.heard(); doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(pings.length, 1, 'a fresh socket coming into view is pinged, not dropped');
    clock = 5000; doc.dispatchEvent(new Event('visibilitychange'));
    assert.deepEqual(why.at(-1), 'visible', 'one silent for longer than 3 s is replaced at once');
    active = false; win.dispatchEvent(new Event('online'));
    assert.equal(why.length, 3, 'nothing while the page wants no connection');
  } finally {
    watch.stop();
    globalThis.window = saved.window; globalThis.document = saved.document;
  }
});

// A congested line (1-2 s round trips): what round 4 got wrong live. Opening took 3.4 s, so the
// socket counted as silent the moment it opened and was replaced again and again.
test('a slow open is not silent the moment it opens: the silence clock starts at open', () => {
  const dog = new Watchdog(), ws = sock(0);
  dog.tick(0, ws); dog.tick(250, ws);
  // Opens at 3.4 s; nothing judged then, and no ping before the welcome.
  assert.deepEqual(run(dog, ws, 3500, 3500, {}, () => { ws.readyState = 1; }), []);
  assert.equal(dog.openTook, 3500);
  // The welcome may take max(8 s, 3 x 3.5 s) = 10.5 s.
  assert.deepEqual(run(dog, ws, 3750, 14000), [], 'waits for the welcome');
  assert.deepEqual(run(dog, ws, 14250, 14250), [['silent', 14250]], 'then gives up on it');
});
test('after the welcome, silence is judged against the line: 1.5 x the open time (at least 3 s, at most 10 s)', () => {
  const dog = new Watchdog(), ws = sock(0);
  dog.tick(0, ws); ws.readyState = 1; dog.tick(4000, ws); dog.heard(4000);
  assert.equal(dog.silentLimit(), 6000);
  const acts = run(dog, ws, 4250, 10250);
  assert.deepEqual(acts, [['ping', 5250], ['silent', 10250]]);
  const fast = new Watchdog(), f = sock(0); fast.tick(0, f); f.readyState = 1; fast.tick(250, f);
  assert.equal(fast.silentLimit(), 3000, 'a quick line keeps 3 s');
  assert.equal(fast.handshakeLimit(), 8000, 'and 8 s for the welcome');
  const awful = new Watchdog(), a = sock(0); awful.tick(0, a); a.readyState = 1; awful.tick(30000, a);
  assert.equal(awful.silentLimit(), 10000); assert.equal(awful.handshakeLimit(), 20000); assert.equal(awful.connectLimit(), 20000);
});
test('a first attempt that never opens is replaced after 15 s (and never sooner)', () => {
  const dog = new Watchdog(), ws = sock(0);
  assert.deepEqual(run(dog, ws, 0, 15250), [['connect', 15250]]);
});
// A line that turns slow: every attempt used to get the same 1.2 s, so nobody whose opens went from
// 50 ms to 1.6 s ever came back (Fightungen, ten browsers on a busy machine: five lost their seats).
test('attempts that are cut off get longer, so a line that turned slow comes back', () => {
  // Plays the page: each reconnect opens a new socket, which needs `takes` ms.
  const back = (takes, limit = 40000) => {
    const dog = new Watchdog(); let ws = sock(1), began = 0, tries = 0;
    dog.tick(0, ws); dog.heard(0); ws = sock(3);
    for (let t = 250; t <= limit; t += 250) {
      if (ws.readyState === 0 && t - began >= takes) ws.readyState = 1;
      const a = dog.tick(t, ws);
      if (ws.readyState === 1) return { at: t, tries };
      if (a === 'connect' || a === 'retry') { ws = sock(0); began = t; tries++; dog.ws = undefined; }
    }
    return null;
  };
  assert.ok(back(100).at <= 2000, 'a quick line is as quick as before');
  for (const [takes, within] of [[1600, 5000], [2500, 9000], [4000, 11000], [8000, 20000]]) {
    const got = back(takes);
    assert.ok(got && got.at <= within, `an open of ${takes} ms: ${JSON.stringify(got)}`);
  }
});
test('the longer time ends when a socket opens, and never passes eight times or 20 s', () => {
  const dog = new Watchdog(); dog.tick(0, sock(1));
  const limits = []; let t = 0;
  for (let i = 0; i < 6; i++) { limits.push(dog.connectLimit()); const ws = sock(0); while (dog.tick(t += 250, ws) !== 'connect'); }
  assert.deepEqual(limits, [1200, 2400, 4800, 9600, 9600, 9600]);
  dog.tick(t += 250, sock(1));
  assert.equal(dog.connectLimit(), 1200);
  dog.openTook = 4000; dog.cut = 3;
  assert.equal(dog.connectLimit(), 20000);
});
