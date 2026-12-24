// Connection quality as a player feels it, from what the browser can measure:
// - ping: the round trip of small ping/pong messages, filtered to the
//   quickest recent sample (a long one only waited somewhere on the way);
// - jitter: how unevenly snapshots arrive, compared with when the server sent
//   them (arrival minus server time, above its recent minimum);
// - stalls: gaps with no message at all, the freeze a lost packet causes on
//   TCP while it is resent;
// - waits: time the server had to play on without your input (it says so
//   in its snapshots, when it can).
// Pure logic, so it is testable without a page; mountNetBadge() draws it.
import { currentRoute, routeLabel } from './net-route.js';
const WINDOW_MS = 30000;
export class NetQuality {
  constructor({interval = 33, stallMs = 250} = {}) {
    this.interval = interval; this.stallMs = stallMs;
    this.rtts = []; this.rtt = null; this.offsets = []; this.jitter = 0;
    this.stalls = []; this.lastArrival = null; this.stalled = false; this.stallStart = 0;
    this.waits = []; this.lastWaits = null; this.pending = new Map(); this.lastPing = -Infinity; this.sequence = 0;
  }
  // A ping to send now, or null: every 2 s, quicker until the first few samples.
  ping(now = performance.now()) {
    if (now - this.lastPing < (this.rtts.length < 3 ? 400 : 2000)) return null;
    this.lastPing = now; const id = ++this.sequence; this.pending.set(id, now);
    if (this.pending.size > 8) this.pending.delete(this.pending.keys().next().value);
    return {id, time: now};
  }
  pong(id, now = performance.now()) {
    const sent = this.pending.get(id); if (sent === undefined) return null;
    this.pending.delete(id); return this.sample(now - sent, now);
  }
  sample(rtt, now = performance.now()) {
    if (!(rtt >= 0 && rtt < 10000)) return null;
    this.rtts.push({rtt, at: now}); while (this.rtts.length > 10) this.rtts.shift();
    // The quickest of the last few: congestion and lost packets only add.
    this.rtt = Math.min(...this.rtts.slice(-5).map(s => s.rtt));
    return this.rtt;
  }
  // Any message from the server arrived (snapshots carry `serverMs`, the
  // server's clock when it was sent, for the jitter estimate).
  arrive(now = performance.now(), serverMs = null) {
    if (this.stalled) { this.stalled = false; this.stalls.push({at: this.stallStart, ms: now - this.stallStart}); }
    this.lastArrival = now;
    if (Number.isFinite(serverMs)) {
      this.offsets.push(now - serverMs); if (this.offsets.length > 90) this.offsets.shift();
      // Twice the median lateness: the spread of ordinary arrivals (for even
      // jitter, its full width), not dominated by the stalls counted below.
      const best = Math.min(...this.offsets), late = this.offsets.map(o => o - best).sort((a, b) => a - b);
      this.jitter = 2 * late[(late.length - 1) >> 1];
    }
  }
  // Cumulative milliseconds the server played on without your input.
  serverWaits(total, now = performance.now()) {
    if (!Number.isFinite(total)) return;
    if (this.lastWaits !== null && total > this.lastWaits) this.waits.push({at: now, n: total - this.lastWaits});
    this.lastWaits = total;
  }
  // Call every frame: notices a stall while it happens.
  frame(now = performance.now(), active = true) {
    if (!active) { this.lastArrival = null; this.stalled = false; }
    else if (this.lastArrival !== null && !this.stalled && now - this.lastArrival > Math.max(this.stallMs, this.interval * 4)) { this.stalled = true; this.stallStart = this.lastArrival; }
    const old = now - WINDOW_MS;
    while (this.stalls.length && this.stalls[0].at < old) this.stalls.shift();
    while (this.waits.length && this.waits[0].at < old) this.waits.shift();
  }
  // The updates now come stamped by another clock (another sender): restart the jitter estimate.
  rebase() { this.offsets.length = 0; }
  reset() { this.offsets.length = 0; this.jitter = 0; this.lastArrival = null; this.stalled = false; this.lastWaits = null; this.pending.clear(); this.lastPing = -Infinity; }
  summary(now = performance.now()) {
    const recent = this.stalls.filter(s => s.at > now - 10000), waits = this.waits.reduce((n, w) => n + w.n, 0);
    const rtt = this.rtt ?? 0, stalls = this.stalls.length + (this.stalled ? 1 : 0);
    // Three levels for the badge. Unstable: something froze lately.
    const unstable = this.stalled || recent.length >= 2 || recent.some(s => s.ms > 600);
    const level = this.rtt === null ? 'unknown' : unstable || rtt > 250 || this.jitter > 120 ? 'poor' : rtt > 120 || this.jitter > 50 || stalls ? 'fair' : 'good';
    return {rtt: this.rtt === null ? null : Math.round(rtt), jitter: Math.round(this.jitter), stalls, longestStall: Math.round(Math.max(0, ...this.stalls.map(s => s.ms))), waits, unstable, stalled: this.stalled, level};
  }
}

// The badge speaks the page's language (<html lang>): Turkish, or English for everything else.
const TEXT = {
  en: {good: 'Good connection', fair: 'Fair connection', poor: 'Unstable connection', unknown: 'Measuring connection', hint: 'Connection unstable',
    jitter: 'jitter', late: 'Late bursts (last 30 s)', longest: 'longest', route: 'Route', waits: 'Your input reached the server late', smoothed: 'Packets are arriving late; motion is smoothed meanwhile.'},
  tr: {good: 'Bağlantı iyi', fair: 'Bağlantı orta', poor: 'Bağlantı kararsız', unknown: 'Bağlantı ölçülüyor', hint: 'Bağlantı kararsız',
    jitter: 'dalgalanma', late: 'Gecikmeler (son 30 sn)', longest: 'en uzunu', route: 'Yol', waits: 'Hamlelerin sunucuya geç ulaştı', smoothed: 'Veriler geç geliyor; hareket bu sırada yumuşatılıyor.'},
};
export const netText = (lang = globalThis.document?.documentElement?.lang) => /^tr\b/i.test(lang || '') ? TEXT.tr : TEXT.en;
// A small signal-strength badge with the ping, in a corner of `parent`.
// Bars count the level, so colour is never the only signal; hover (or tap)
// shows the details. `place` positions it, e.g. {top: '8px', left: '8px'};
// `below` instead keeps it just under another element of the HUD (aligned to
// its left or right edge, or centred), following it as the layout changes.
// `expect` says whether a steady stream of updates is due now (for spotting
// stalls), when that differs from when the badge shows.
export function mountNetBadge(parent, quality, {place = {bottom: '8px', left: '8px'}, below = null, beside = null, align = 'left', active = () => true, expect = active} = {}) {
  if (!document.getElementById('net-badge-style')) {
    const style = document.createElement('style'); style.id = 'net-badge-style';
    style.textContent = `.net-badge{position:absolute;z-index:30;display:flex;align-items:center;gap:6px;min-height:26px;padding:3px 9px 3px 7px;border:0;border-radius:999px;background:rgba(10,14,20,.8);color:#eef2f6;font:600 11.5px/1 system-ui,sans-serif;letter-spacing:.01em;cursor:default;box-shadow:0 1px 0 rgba(0,0,0,.3);pointer-events:auto;user-select:none}
.net-badge svg{width:14px;height:12px;flex:none}.net-badge rect{fill:currentColor;opacity:.28}.net-badge rect.on{opacity:1}
.net-badge[data-level=good]{color:#8fe3b0}.net-badge[data-level=fair]{color:#f3d36b}.net-badge[data-level=poor]{color:#ff9a7a}.net-badge b{color:#eef2f6;font-weight:600;font-variant-numeric:tabular-nums}
.net-badge .net-hint{color:#ffd1c2;font-weight:600}.net-badge .net-mark{display:none;color:#ffd1c2;font-weight:800}
@media (max-width:600px){.net-badge .net-hint:not([hidden])+.net-mark{display:inline}.net-badge .net-hint{display:none}}.net-badge:focus-visible{outline:2px solid #fff;outline-offset:2px}
.net-details{position:absolute;z-index:31;min-width:190px;padding:9px 11px;border-radius:10px;background:rgba(10,14,20,.92);color:#eef2f6;font:500 12px/1.5 system-ui,sans-serif;box-shadow:0 2px 0 rgba(0,0,0,.35)}
.net-details strong{display:block;margin-bottom:2px;font-size:12.5px}
@media (pointer:coarse){.net-badge{min-height:40px;padding:4px 12px 4px 10px}}
@media (prefers-reduced-motion:no-preference){.net-badge .net-hint{animation:net-hint .25s ease-out}@keyframes net-hint{from{opacity:0}}}`;
    document.head.append(style);
  }
  const badge = document.createElement('button');
  badge.type = 'button'; badge.className = 'net-badge'; badge.hidden = true; badge.tabIndex = -1;
  Object.assign(badge.style, place);
  badge.innerHTML = '<svg viewBox="0 0 14 12" aria-hidden="true"><rect x="0" y="8" width="3.4" height="4" rx="1"/><rect x="5.3" y="4.5" width="3.4" height="7.5" rx="1"/><rect x="10.6" y="0" width="3.4" height="12" rx="1"/></svg><b></b><span class="net-hint" hidden></span><span class="net-mark" aria-hidden="true">!</span>';
  const details = document.createElement('div'); details.className = 'net-details'; details.hidden = true; details.setAttribute('role', 'tooltip');
  Object.assign(details.style, place.top !== undefined ? {top: `calc(${place.top} + 34px)`} : {bottom: `calc(${place.bottom} + 34px)`}, place.left !== undefined ? {left: place.left} : {right: place.right});
  parent.append(badge, details);
  const [ping, hint] = [badge.querySelector('b'), badge.querySelector('.net-hint')], bars = [...badge.querySelectorAll('rect')];
  let pinned = false, hintUntil = 0, last = '';
  const show = on => { details.hidden = !on; };
  badge.addEventListener('mouseenter', () => show(true)); badge.addEventListener('mouseleave', () => show(pinned));
  badge.addEventListener('click', e => { pinned = !pinned; show(pinned); if (e.detail > 0) badge.blur(); });
  // Under another HUD element: measured each repaint, so it follows the layout.
  const follow = () => {
    // `beside` (an element, or a function that returns one or null) puts the badge on that
    // element's row, just right of it; otherwise `below` (the same) hangs it under another one.
    const next = typeof beside === 'function' ? beside() : beside, row = next?.getBoundingClientRect?.();
    if (row && (row.width || row.height)) {
      const box = parent.getBoundingClientRect(), top = `${Math.round(row.top - box.top)}px`, left = `${Math.round(row.right - box.left + 8)}px`;
      Object.assign(badge.style, { top, bottom: '', left, right: '', transform: '' });
      Object.assign(details.style, { top: `calc(${top} + 44px)`, bottom: '', left, right: '', transform: '' });
      return;
    }
    const under = typeof below === 'function' ? below() : below;
    if (!under?.getBoundingClientRect) return;
    const box = parent.getBoundingClientRect(), anchor = under.getBoundingClientRect();
    if (!anchor.width && !anchor.height) return;
    const top = `${Math.round(anchor.bottom - box.top + 6)}px`;
    const side = align === 'right' ? { right: `${Math.round(box.right - anchor.right)}px`, left: '', transform: '' }
      : align === 'center' ? { left: `${Math.round(anchor.left + anchor.width / 2 - box.left)}px`, right: '', transform: 'translateX(-50%)' }
      : { left: `${Math.round(anchor.left - box.left)}px`, right: '', transform: '' };
    Object.assign(badge.style, { top, bottom: '' }, side);
    Object.assign(details.style, { top: `calc(${top} + 34px)`, bottom: '' }, side);
  };
  const paint = () => {
    const now = performance.now(), on = active();
    if (on) follow();
    quality.frame(now, on && expect());
    const s = quality.summary(now);
    if (s.unstable) hintUntil = now + 4000;
    const level = s.level, text = s.rtt === null ? '…' : `${s.rtt} ms`, showHint = on && now < hintUntil;
    const route = routeLabel(currentRoute()), t = netText(), sec = t === TEXT.tr ? 'sn' : 's';
    const key = `${t.good}|${on}|${level}|${text}|${showHint}|${s.jitter}|${s.stalls}|${s.waits}|${route}`;
    if (key !== last) {
      last = key; badge.hidden = !on; badge.dataset.level = level; ping.textContent = text; hint.textContent = t.hint; hint.hidden = !showHint;
      const n = {good: 3, fair: 2, poor: 1, unknown: 0}[level]; bars.forEach((bar, i) => bar.classList.toggle('on', i < n));
      const label = `${t[level]}${s.rtt === null ? '' : `, ping ${s.rtt} ms`}`;
      badge.setAttribute('aria-label', label); badge.title = '';
      details.innerHTML = `<strong>${t[level]}</strong>Ping ${s.rtt ?? '–'} ms · ${t.jitter} ${s.jitter} ms<br>${t.late}: ${s.stalls}${s.stalls ? `, ${t.longest} ${s.longestStall} ms` : ''}${route ? `<br>${t.route}: ${route}` : ''}${s.waits ? `<br>${t.waits}: ${(s.waits / 1000).toFixed(1)} ${sec}` : ''}${showHint ? `<br>${t.smoothed}` : ''}`;
    }
  };
  const timer = setInterval(paint, 250); timer.unref?.(); paint();
  return {badge, details, destroy() { clearInterval(timer); badge.remove(); details.remove(); }};
}
