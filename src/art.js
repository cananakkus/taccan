// Everything drawn in the page: the players' birds, icons, and the things people throw.
// The portraits on the turned cards are pictures (public/art, made by tools/art/cut.py).
import { COLORS } from './rules.js';
import { ENDS } from './portraits.js';

export const INK = '#1d1622';
// Each of the ten colours has its own crest, so two birds differ in shape as well.
const CRESTS = [
  '<path d="M14 11l-3-7 6 5 2-7 2 7 6-4-3 7z"/>',
  '<path d="M10 14l-2-6 5 3 1-7 5 5 3-6 2 7 5-2-3 6z"/>',
  '<path d="M18 11c-5-9 6-12 7-5 0 4-5 3-4 0" fill="none" stroke-width="2.6"/>',
  '<path d="M11 13c-3-5 2-7 4-4 0-5 6-6 6-1 3-4 8-1 5 4z"/>',
  '<path d="M20 11C14 1 4 3 2 5c5 0 7 4 9 9z"/>',
  '<path d="M8 17C9 7 26 5 30 15z" /><path d="M29 14l7 1-7 2z"/>',
  '<path d="M10 15L8 3l9 7zM28 13l1-11-9 8z"/>',
  '<path d="M15 11L11 4M20 10V2M25 11l4-7" fill="none" stroke-width="2"/><circle cx="11" cy="3.6" r="2.4"/><circle cx="20" cy="2.8" r="2.4"/><circle cx="29" cy="3.6" r="2.4"/>',
  '<path d="M9 15a5 5 0 0 1 2-8 6 6 0 0 1 9-3 6 6 0 0 1 8 4 5 5 0 0 1 1 7z"/>',
  '<path d="M20 11c0-5-3-8-9-9 0 6 4 8 9 9zM20 11c1-4 4-6 9-6-1 5-5 6-9 6z"/>',
];
const letterOf = (name, lang) => { const c = [...String(name || '?').trim()][0] || '?'; return c.toLocaleUpperCase(lang).replace(/[<>&"]/g, '?'); };
// A player's bird: their colour and crest, their first letter on the belly. A bot is square, with a key in its back.
export function bird(p, lang = 'en') {
  const i = Math.max(0, COLORS.indexOf(p.color)), c = p.color;
  const body = p.bot ? '<rect x="7" y="11" width="25" height="26" rx="6"/>' : '<circle cx="19" cy="24" r="13.4"/>';
  const back = p.bot ? '<path d="M7 24H3m0-4v8" fill="none" stroke-width="2.6"/>' : '<path d="M8 27L1 25l5 8z"/>';
  return `<svg class="bird" viewBox="0 0 42 42" aria-hidden="true"><g fill="${c}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${back}${CRESTS[i]}${body}</g><path d="M31 19l9 3-9 4z" fill="#ffb300" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><circle cx="25.5" cy="18.5" r="4" fill="#fff" stroke="${INK}" stroke-width="1.8"/><circle cx="26.6" cy="18.7" r="1.7" fill="${INK}"/><text x="16" y="33.5" text-anchor="middle" font-family="Murmur Poster" font-size="15" fill="${INK}">${letterOf(p.name, lang)}</text></svg>`;
}

const line = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON = {
  menu: line('<path d="M4 7h16M4 12h16M4 17h16"/>'), help: line('<path d="M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 18h.01"/>'), close: line('<path d="M6 6l12 12M18 6L6 18"/>'),
  soundOn: line('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/>'), soundOff: line('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M16 9l5 6M21 9l-5 6"/>'),
  mic: line('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), micOff: line('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/>'),
  finger: '<svg viewBox="0 0 24 28" aria-hidden="true"><path d="M8 27c-2-4-6-8-6-11 0-2 3-2 5 1V4a2.300 2.300 0 0 1 4.600 0v7l7 1.600c2 .500 3 2 2.700 4L20 27z" fill="#fff6e4" stroke="#1d1622" stroke-width="2" stroke-linejoin="round"/></svg>',
  cursor: '<svg viewBox="0 0 24 28" aria-hidden="true"><path d="M5 2l15 14-7 .600L17 25l-4 2-4-8.500L5 23z" fill="#fff6e4" stroke="#1d1622" stroke-width="2" stroke-linejoin="round"/></svg>',
  talk: line('<path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>'), up: line('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  // the clue giver's mark: a speech bubble with a word in it, or with a tick once the next clue is ready
  giverReady: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 20 17h-8l-6 5v-5H4a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 4 4z" fill="currentColor"/><path d="M7.5 10.5l3 3 6-6" fill="none" stroke="var(--hole, #fff6e4)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  giver: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 20 17h-8l-6 5v-5H4a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 4 4z" fill="currentColor"/><path d="M6.5 10.5h11" stroke="var(--hole, #fff6e4)" stroke-width="2.6" stroke-linecap="round"/></svg>',
};

// Small heads for the clue giver's key: an orange bird, a blue bird, a pigeon's egg, the cat.
export const KEY = {
  orange: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21c-3-9 1-17 8-17 5 0 7 3 7 6l4 2-4 2c0 3-1 5-3 7z" fill="currentColor"/><circle cx="14" cy="9.500" r="1.700" fill="#fff"/></svg>',
  blue: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21c3-9-1-17-8-17C7 4 5 7 5 10l-4 2 4 2c0 3 1 5 3 7zM9 5L8 0l5 4z" fill="currentColor"/><circle cx="10" cy="9.500" r="1.700" fill="#fff"/></svg>',
  neutral: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="13" rx="7" ry="9" fill="currentColor"/></svg>',
  cat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2l6 4h6l6-4v12c0 5-4 8-9 8s-9-3-9-8z" fill="#fff6e4"/><ellipse cx="8.500" cy="13" rx="1.800" ry="2.600" fill="#1d1622"/><ellipse cx="15.500" cy="13" rx="1.800" ry="2.600" fill="#1d1622"/></svg>',
};

const burst = (fill, text, size = 21) => `<path d="M24 2l5 8 9-5-1 10 9 2-7 7 7 7-9 3 1 9-9-4-5 8-5-8-9 4 1-9-9-3 7-7-7-7 9-2-1-10 9 5z" fill="${fill}" stroke="${INK}" stroke-width="2.400" stroke-linejoin="round"/><text x="24" y="31" text-anchor="middle" font-family="Murmur Poster" font-size="${size}" fill="${INK}">${text}</text>`;
const S = body => `<svg viewBox="0 0 48 48" aria-hidden="true">${body}</svg>`;
export const STICKER = {
  tomato: S(`<g stroke="${INK}" stroke-width="2.400" stroke-linejoin="round"><path d="M24 13c13-5 20 4 19 14-1 11-9 18-19 18S6 38 5 27C4 17 11 8 24 13z" fill="#e8362b"/><path d="M24 14l-9 5 3-7-8-3 9-2 5-5 4 6 9 0-6 5 3 7z" fill="#3aa04a"/></g><path d="M12 25c0-4 2-6 5-7" stroke="#fff" stroke-width="2.600" stroke-linecap="round" fill="none"/>`),
  splat: S(`<path d="M24 6c5 0 4 6 9 6s8-6 11-3-3 6-2 10 6 4 5 8-7 1-9 4 3 8-1 10-6-4-10-4-6 9-10 8 0-8-3-10-10 1-11-3 6-4 6-8-6-5-4-9 7 1 10-1 4-8 9-8z" fill="#e8362b" stroke="${INK}" stroke-width="2.400" stroke-linejoin="round"/><g fill="#ffd9a0"><ellipse cx="20" cy="20" rx="1.600" ry="2.600"/><ellipse cx="29" cy="23" rx="1.600" ry="2.600"/><ellipse cx="22" cy="30" rx="1.600" ry="2.600"/></g>`),
  rose: S(`<g stroke="${INK}" stroke-width="2.400" stroke-linejoin="round" stroke-linecap="round"><path d="M24 26v19" fill="none" stroke="#2f8a3f" stroke-width="4"/><path d="M24 40c-9 1-12-4-12-8 7-1 11 2 12 8zM24 36c7 0 10-4 10-7-6 0-9 2-10 7z" fill="#3aa04a"/><path d="M12 12c0 12 5 17 12 17s12-5 12-17c-4 0-6 2-7 4-1-6-3-9-5-11-2 2-4 5-5 11-1-2-3-4-7-4z" fill="#ff5fa2"/></g>`),
  ha: S(burst('#ffd23f', 'HA!', 18)), what: S(burst('#3ee0d0', '?!', 23)),
  eyes: S(`<g stroke="${INK}" stroke-width="2.400"><ellipse cx="14" cy="24" rx="10" ry="14" fill="#fff"/><ellipse cx="35" cy="24" rx="10" ry="14" fill="#fff"/></g><ellipse cx="18" cy="27" rx="4.500" ry="6" fill="${INK}"/><ellipse cx="39" cy="27" rx="4.500" ry="6" fill="${INK}"/>`),
  zzz: S(`<g font-family="Murmur Poster" fill="#fff6e4" stroke="${INK}" stroke-width="3" paint-order="stroke"><text x="4" y="42" font-size="24">Z</text><text x="19" y="29" font-size="20">Z</text><text x="32" y="17" font-size="16">Z</text></g>`),
};
// Which portrait a turned card shows: the n-th card of its kind on the board, so all differ.
export const portrait = (kind, n) => (kind === 'cat' ? 'cat' : `${kind}-${n % 9}`);
export const small = name => `art/cards/${name}.webp`, large = name => `art/birds/${name}.webp`;
// Where a portrait stands: a side on which its drawing ends in a straight line goes against the edge.
export const stand = name => ({ l: 'left', r: 'right' }[ENDS[name]] || 'center');
