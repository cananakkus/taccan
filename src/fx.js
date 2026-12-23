// What happens over the table: flying birds, speech, things thrown, a card flying to its team's
// tray, and the flock that takes off when a round is won.
import { STICKER } from './art.js';
const $ = id => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const air = $('air');
const centre = el => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, t: b.top, l: b.left }; };
const make = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; air.append(d); return d; };
const later = (el, ms) => { setTimeout(() => el.classList.add('bye'), ms); setTimeout(() => el.remove(), ms + 450); };

// A teammate's finger: their bird hovering by the card they are looking at.
const flyers = new Map();
export function hover(id, card, html) {
  let f = flyers.get(id);
  if (!card) { if (f) { f.el.style.opacity = 0; clearTimeout(f.timer); } return; }
  if (!f) { f = { el: make('flyer', html), html }; flyers.set(id, f); }
  if (f.html !== html) { f.el.innerHTML = html; f.html = html; }
  const c = centre(card), slot = ([...flyers.keys()].indexOf(id) % 4) / 3;
  f.el.style.opacity = 1; f.el.style.transform = `translate(${c.l + c.w * (0.2 + 0.6 * slot)}px, ${c.t + c.h * 0.95}px)`;
  clearTimeout(f.timer); f.timer = setTimeout(() => { f.el.style.opacity = 0; }, 3500);
}
export function clearFlyers() { for (const f of flyers.values()) { clearTimeout(f.timer); f.el.remove(); } flyers.clear(); }

// A line said by a player, over the card it is about or over the player. One at a time each.
const speaking = new Map();
export function speech(id, anchor, text, team) {
  speaking.get(id)?.remove();
  const el = make(`speech${team ? ' team' : ''}`); el.textContent = text; speaking.set(id, el);
  const a = centre(anchor), w = el.offsetWidth, h = el.offsetHeight;
  let x = Math.min(innerWidth - w - 6, Math.max(6, a.x - 24)), y = a.t - h - 12;
  // Over the top row it would cover the clue, so there it hangs below the card.
  const under = y < 4 || (anchor.classList.contains('card') && y < $('board').getBoundingClientRect().top - 12); if (under) { y = a.t + a.h * 0.8; el.classList.add('under'); }
  // Two lines over the same card stack up instead of covering each other.
  for (const other of speaking.values()) { if (other === el || !other.isConnected) continue; const o = other.getBoundingClientRect(); if (Math.abs(o.top - y) < h && o.left < x + w && x < o.right) y = under ? o.bottom + 6 : o.top - h - 6; }
  el.style.left = `${x}px`; el.style.top = `${Math.max(4, y)}px`; el.style.setProperty('--tail', `${Math.min(w - 26, Math.max(10, a.x - x - 6))}px`);
  later(el, 2400 + text.length * 45);
}

// A thing thrown from a player at a card, a player or the clue: it flies in an arc, lands and stays a moment.
export function toss(what, from, to, onHit) {
  if (air.querySelectorAll('.shot').length > 14) return;
  const a = centre(from), b = centre(to), el = make('shot', STICKER[what]);
  // On a card it lands off the word, near a corner.
  const x = b.x + (Math.random() - 0.5) * b.w * 0.7, y = b.h > 60 ? (Math.random() < 0.5 ? b.t + b.h * 0.2 : b.t + b.h * 0.84) : b.y;
  const spin = (Math.random() - 0.5) * 60, up = Math.max(90, Math.abs(b.x - a.x) * 0.25), T = reduced.matches ? 1 : 520;
  el.animate([0, .25, .5, .75, 1].map(k => ({ transform: `translate(${a.x + (x - a.x) * k}px, ${a.y + (y - a.y) * k - up * 4 * k * (1 - k)}px) rotate(${360 * (k - 1) + spin}deg) scale(${1 + k * (1 - k) * 2.4})` })), { duration: T, easing: 'linear' });
  el.style.transform = `translate(${x}px, ${y}px) rotate(${spin}deg)`;
  setTimeout(() => { if (what === 'tomato') el.innerHTML = STICKER.splat; el.classList.add('hit'); to.classList.remove('nudge'); void to.offsetWidth; to.classList.add('nudge'); onHit?.(); later(el, 1700); }, T);
}

// A turned card's portrait flies to its team's tray.
export function toTray(card, slot, url, done) {
  const a = card.getBoundingClientRect(), b = slot.getBoundingClientRect();
  if (reduced.matches || !b.width) { done(); return; }
  const el = make('catch'); el.style.cssText = `width:${a.width}px;height:${a.height}px;background-image:url(${url})`;
  const s = b.width / a.width, sy = b.height / a.height;
  el.style.transformOrigin = '0 0';
  el.animate([{ transform: `translate(${a.left}px,${a.top}px)` }, { transform: `translate(${(a.left + b.left) / 2}px,${Math.min(a.top, b.top) - 40}px) scale(${(1 + s) / 2},${(1 + sy) / 2}) rotate(-8deg)`, offset: .55 }, { transform: `translate(${b.left}px,${b.top}px) scale(${s},${sy})` }], { duration: 620, easing: 'cubic-bezier(.45,0,.4,1)' }).onfinish = () => { el.remove(); done(); };
}
export function ring(card) { const c = centre(card), el = make('ring'); el.style.left = `${c.x}px`; el.style.top = `${c.y}px`; setTimeout(() => el.remove(), 520); }

// The flock: a few hundred birds in the winners' colour that turn as one, cross the table and leave.
let flying = 0;
export function flock(colour, ink = '#1d1622', secs = 5.2) {
  const cv = $('flock'), run = ++flying; if (reduced.matches) return;
  const g = cv.getContext('2d'), dpr = Math.min(3, devicePixelRatio || 1), W = innerWidth, H = innerHeight, unit = Math.min(W, H * 1.4);
  cv.width = W * dpr; cv.height = H * dpr; cv.hidden = false;
  const big = Math.min(17, Math.max(7.5, unit / 62)), N = Math.round(Math.min(210, 60 + unit / 8)), t0 = performance.now();
  // Each bird keeps its place in a cloud that stretches, folds and turns while its centre flies a loop.
  const B = Array.from({ length: N }, (_, i) => { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()); return { a, r, z: Math.random(), f: Math.random() * 6.283, lag: Math.random() * 0.22, s: 0.7 + Math.random() * 0.8, dark: i % 4 === 0 }; });
  const at = (b, t) => {
    const k = (t - b.lag) / secs, th = -0.9 + k * 5.4, cx = W * (-0.35 + 1.75 * k) + Math.sin(th * 1.3) * W * 0.12, cy = H * (0.95 - 0.95 * Math.sin(Math.min(1, Math.max(0, k)) * 2.6) * 0.72) - Math.max(0, k - 0.72) * H * 1.5;
    const sx = unit * (0.34 + 0.13 * Math.sin(t * 1.7 + b.z * 2)), sy = unit * (0.19 + 0.09 * Math.sin(t * 2.3 + 1 + b.r * 3)), tw = Math.sin(t * 1.4) * 1.2 + b.r * 1.6;
    const u = Math.cos(b.a + tw) * b.r * sx, v = Math.sin(b.a + tw * 0.6) * b.r * sy, q = Math.sin(t * 0.9) * 0.6;
    return [cx + u * Math.cos(q) - v * Math.sin(q), cy + u * Math.sin(q) + v * Math.cos(q)];
  };
  const frame = now => {
    if (run !== flying) return;
    const t = (now - t0) / 1000; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (t > secs + 0.4) { cv.hidden = true; return; }
    for (const dark of [true, false]) {
      g.fillStyle = dark ? ink : colour; g.strokeStyle = ink; g.lineWidth = 1.4; g.beginPath();
      for (const b of B) {
        if (b.dark !== dark) continue;
        const [x, y] = at(b, t), [x2, y2] = at(b, t + 0.03); if (x < -30 || x > W + 30 || y < -30 || y > H + 30) continue;
        const dx = x2 - x, dy = y2 - y, l = Math.hypot(dx, dy) || 1, c = dx / l, s = dy / l, z = b.s * big, w = 1.05 + Math.sin(t * 15 + b.f) * 0.75;
        // A swallow from above: beak, two swept wings that beat, a forked tail.
        const X = (u, v) => x + (u * c - v * s) * z, Y = (u, v) => y + (u * s + v * c) * z, q = (a, b2, d, e) => g.quadraticCurveTo(X(a, b2), Y(a, b2), X(d, e), Y(d, e));
        g.moveTo(X(1.15, 0), Y(1.15, 0)); q(0.8, 0.24, 0.45, 0.24); q(0.5, 0.9 * w, -0.45, 1.5 * w); q(-0.1, 0.7 * w, -0.3, 0.24); q(-0.7, 0.16, -1.35, 0.36); q(-1, 0.05, -0.95, 0);
        q(-1, -0.05, -1.35, -0.36); q(-0.7, -0.16, -0.3, -0.24); q(-0.1, -0.7 * w, -0.45, -1.5 * w); q(0.5, -0.9 * w, 0.45, -0.24); q(0.8, -0.24, 1.15, 0); g.closePath();
      }
      g.fill(); if (!dark) g.stroke();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
