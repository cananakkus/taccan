// What happens over the table: flying birds, speech, things thrown, a card flying to its team's
// tray, and the flock that takes off when a round is won.
import { STICKER } from './art.js';
const $ = id => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const air = $('air');
const centre = el => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, t: b.top, l: b.left }; };
const make = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; air.append(d); return d; };
const later = (el, ms) => { setTimeout(() => el.classList.add('bye'), ms); setTimeout(() => el.remove(), ms + 450); };

// Whatever lands on the table keeps off the words still in play, the clue and the scores.
const box = (el, pad = 3) => { const b = el.getBoundingClientRect(); return { l: b.left - pad, t: b.top - pad, r: b.right + pad, b: b.bottom + pad }; };
// A word counts where it rests, not where a lifted card has it for the moment.
const atRest = card => { const c = card.getBoundingClientRect(), w = card.querySelector('.front .w'), W = w.offsetWidth * (Number(card.style.getPropertyValue('--sx')) || 1), H = w.offsetHeight, y = c.top + w.offsetTop + (c.height - card.offsetHeight) / 2, x = c.left + c.width / 2; return { l: x - W / 2 - 4, t: y - H / 2 - 5, r: x + W / 2 + 4, b: y + H / 2 + 2 }; };
const inPlay = () => [...[...document.querySelectorAll('#board .card:not(.shown)')].map(atRest), ...[...document.querySelectorAll('#banner .word, #banner .num, #banner .say, #banner .flag, #banner .left, #clock, .score b, #clueForm, #turnOver, #endTurn, #coach')].map(el => box(el)).filter(b => b.r - b.l > 7)];
const clear = (list, l, t, r, b) => !list.some(o => o.l < r && o.r > l && o.t < b && o.b > t);
// The free place for a w by h box nearest to a point; `tail` is what sticks out towards it. Rows are tried from
// the point outwards, and in a row whatever is in the way is stepped over, so little is looked at.
function nearest(w, h, at, avoid, tail = 0) {
  const top = 4, low = innerHeight - h - 4, far = innerWidth - w - 4, home = Math.max(4, Math.min(far, at.x - w / 2)); let best = null;
  if (low < top || far < 4) return null;
  const start = Math.max(top, Math.min(low, at.y - h / 2));
  for (let k = 0; k < 2 * innerHeight / 3; k++) {
    const y = start + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 3; if (y < top || y > low) continue;
    const above = y + h / 2 < at.y, dy = Math.abs(y + h / 2 - at.y) * 1.2; if (best && dy >= best.d) continue;
    const t = above ? y : y - tail, b = above ? y + h + tail : y + h, row = avoid.filter(o => o.t < b && o.b > t);
    for (const way of [1, -1]) {
      let x = home, o; while (x >= 4 && x <= far && (o = row.find(o => o.l < x + w && o.r > x))) x = way > 0 ? o.r + 0.5 : o.l - w - 0.5; // half a pixel on, so that rounding cannot find the same one again
      if (x < 4 || x > far) continue; const d = dy + Math.max(0, Math.abs(x + w / 2 - at.x) - w * 0.3); if (!best || d < best.d) best = { x, y, d, above };
    }
  }
  return best;
}

// A teammate's finger: their bird hovering at the foot of the card they are looking at.
const flyers = new Map();
export function hover(id, card, html) {
  let f = flyers.get(id);
  if (!card) { if (f) { f.el.style.opacity = 0; clearTimeout(f.timer); } return; }
  if (!f) { f = { el: make('flyer', html), html }; flyers.set(id, f); }
  if (f.html !== html) { f.el.innerHTML = html; f.html = html; }
  const c = centre(card), slot = ([...flyers.keys()].indexOf(id) % 4) / 3;
  if (f.at !== card) { f.at = card; f.el.classList.remove('hop'); void f.el.offsetWidth; f.el.classList.add('hop'); }
  f.el.style.opacity = 1; f.el.style.transform = `translate(${c.l + c.w * (0.2 + 0.6 * slot)}px, ${c.t + c.h + 4}px)`;
  clearTimeout(f.timer); f.timer = setTimeout(() => { f.el.style.opacity = 0; }, 3500);
}
export function clearFlyers() { for (const f of flyers.values()) { clearTimeout(f.timer); f.el.remove(); } flyers.clear(); }

// A line said by a player, by the card it is about or by the player. One at a time each.
const speaking = new Map();
export function speech(id, anchor, text, team) {
  speaking.get(id)?.remove();
  const el = make(`speech${team ? ' team' : ''}`); el.textContent = text; speaking.set(id, el); el.anchor = anchor;
  if (settle(el)) later(el, 2400 + text.length * 45);
}
// The cards moved under what was said (another screen size, a taller dock): find each remark a new place.
export function resettle() { let words = null; for (const el of speaking.values()) if (el.isConnected) settle(el, words ||= inPlay()); for (const s of air.querySelectorAll('.shot.hit')) s.remove(); }
// Cards also move without the board changing size (marked, put down): a remark that has come to lie on a word moves.
setInterval(() => {
  let words = null;
  for (const el of speaking.values()) if (el.isConnected && !el.classList.contains('bye')) { const l = parseFloat(el.style.left), t = parseFloat(el.style.top); if (!clear(words ||= inPlay(), l, t, l + el.offsetWidth, t + el.offsetHeight)) settle(el, words); }
}, 200);
const remarks = but => [...speaking.values()].filter(o => o !== but && o.isConnected).map(o => { const l = parseFloat(o.style.left), t = parseFloat(o.style.top); return { l: l - 3, t: t - 3, r: l + o.offsetWidth + 3, b: t + o.offsetHeight + 3 }; });
function settle(el, words = inPlay()) {
  // The birds that sit on the marked cards stay in sight too, where there is room for that.
  const birds = [...document.querySelectorAll('#board .perch .bird')].map(b => box(b, -2));
  return place(el, [...words, ...remarks(el), ...birds], 130) || place(el, [...words, ...remarks(el)]) || (el.remove(), false);
}
function place(el, avoid, reach = Infinity) {
  const at = centre(el.anchor); let best = null; el.style.left = el.style.top = '0px';
  // Broad and low fits between two rows of words where a square bubble would not.
  for (const [wide, small] of [[210, 0], [300, 0], [210, 1], [340, 1]]) {
    el.classList.toggle('small', Boolean(small)); el.style.maxWidth = `${Math.min(wide, innerWidth - 12)}px`;
    const w = el.offsetWidth, h = el.offsetHeight, spot = nearest(w, h, at, avoid, 8);
    if (spot && (!best || spot.d + small * 14 < best.d)) best = { ...spot, d: spot.d + small * 14, w, wide, small };
  }
  if (!best || best.d > reach) return false;
  el.classList.toggle('small', Boolean(best.small)); el.style.maxWidth = `${Math.min(best.wide, innerWidth - 12)}px`;
  el.classList.toggle('under', !best.above); el.classList.toggle('far', best.d > 150);
  el.style.left = `${best.x}px`; el.style.top = `${best.y}px`; el.style.setProperty('--tail', `${Math.min(best.w - 26, Math.max(10, at.x - best.x - 6))}px`);
  return true;
}

// A thing thrown from a player at a card, a player or the clue: it flies in an arc, lands and stays a moment.
export function toss(what, from, to, onHit) {
  if (air.querySelectorAll('.shot').length > 14) return;
  const a = centre(from), b = centre(to), el = make('shot', STICKER[what]), avoid = [...inPlay(), ...remarks()];
  // It lands off the word: anywhere free on the card, smaller if there is little room.
  let x = b.x, y = b.y, size = 46;
  if (!to.classList.contains('who')) {
    let spot = null;
    for (const s of [46, 38, 30, 24, 18]) {
      for (let n = 0; n < 60 && !spot; n++) { const px = b.l + Math.random() * b.w, py = b.t + Math.random() * b.h, r = s * 0.6; if (px - r > 2 && px + r < innerWidth - 2 && clear(avoid, px - r, py - r, px + r, py + r)) spot = [px, py]; }
      if (spot) { size = s; break; }
    }
    if (spot) [x, y] = spot; else { size = 16; y = b.t + b.h + 4; }
  }
  el.style.setProperty('--s', `${size}px`);
  const spin = (Math.random() - 0.5) * 24, up = Math.max(90, Math.abs(b.x - a.x) * 0.25), T = reduced.matches ? 1 : 520;
  el.animate([0, .25, .5, .75, 1].map(k => ({ transform: `translate(${a.x + (x - a.x) * k}px, ${a.y + (y - a.y) * k - up * 4 * k * (1 - k)}px) rotate(${360 * (k - 1) + spin}deg)` })), { duration: T, easing: 'linear' });
  el.style.transform = `translate(${x}px, ${y}px) rotate(${spin}deg)`;
  setTimeout(() => { if (what === 'tomato') el.innerHTML = STICKER.splat; el.classList.add('hit'); to.classList.remove('nudge'); void to.offsetWidth; to.classList.add('nudge'); onHit?.(); later(el, 1700); }, T + 30);
}

// A card that is lifted rises: what lies in its way goes.
export function makeRoom(card) {
  const w = box(card.querySelector('.front .w'), 6); w.t -= 16;
  for (const el of air.querySelectorAll('.speech, .shot')) { const r = el.getBoundingClientRect(); if (r.left < w.r && r.right > w.l && r.top < w.b && r.bottom > w.t) el.remove(); }
}

// Rays burst from behind a turned card, under every other card, in the colour of what it was.
export function rays(card, kind) {
  if (reduced.matches) return;
  const c = centre(card), el = document.createElement('div'); el.className = `rays ${kind}`; el.style.left = `${c.x}px`; el.style.top = `${c.y}px`;
  document.querySelector('.table').append(el); setTimeout(() => el.remove(), 1250);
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
