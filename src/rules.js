// Rules and limits shared by the server and the page.
export const PROTOCOL_VERSION = 4;
export const TEAMS = ['orange', 'blue'];
export const other = team => (team === 'orange' ? 'blue' : 'orange');
export const KINDS = ['orange', 'blue', 'neutral', 'cat'];

// The board: 25 words. The team that starts has 9 cards, the other 8; 7 neutral cards and
// 1 black cat.
export const BOARD = { cols: 5, rows: 5, first: 9, second: 8, neutral: 7, cat: 1 };

// A clue's number: 0-9, or unlimited. A number of 1-9 allows that many guesses plus one;
// 0 and unlimited allow any number of guesses. Every turn needs at least one guess.
export const UNLIMITED = 'inf';
export const COUNTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, UNLIMITED];
export const validCount = n => COUNTS.includes(n);
export const guessLimit = n => (n === 0 || n === UNLIMITED ? null : n + 1); // null: no limit

// Clocks, in seconds: the clue giver's time (`first`: for each team's first clue of a round),
// the guessers' time, and what every right card adds to it.
export const TIMERS = {
  off: null,
  quick: { clue: 45, first: 75, guess: 30, bonus: 10 },
  normal: { clue: 60, first: 90, guess: 45, bonus: 15 },
  relaxed: { clue: 120, first: 180, guess: 90, bonus: 30 },
};
// With six people or more the clocks are shorter: more heads find a card sooner, and more people wait.
const CROWD = { quick: { clue: 35, first: 60, guess: 25, bonus: 8 }, normal: { clue: 45, first: 70, guess: 35, bonus: 10 }, relaxed: { clue: 90, first: 140, guess: 70, bonus: 20 } };
export const clockOf = (timer, people = 1) => (people >= 6 && CROWD[timer]) || TIMERS[timer] || null;
export const SKILLS = ['easy', 'normal', 'hard'];
export const MAX_PLAYERS = 10; // people in a room (bots fill the empty seats)
export const MAX_TEAM = 5;

export const DEFAULT_SETTINGS = { timer: 'off', lang: 'tr', skill: 'normal' };
export function cleanSettings(input, base = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...base };
  if (!Object.hasOwn(TIMERS, s.timer)) s.timer = 'off';
  if (input && typeof input === 'object') {
    if (Object.hasOwn(TIMERS, input.timer)) s.timer = input.timer;
    if (input.lang === 'tr' || input.lang === 'en') s.lang = input.lang;
    if (SKILLS.includes(input.skill)) s.skill = input.skill;
  }
  return { timer: s.timer, lang: s.lang, skill: s.skill };
}
export const cleanLang = lang => (lang === 'en' ? 'en' : 'tr');

// Ten player colours, the same as Play's own; in a room no two people share one. Each colour
// has its own crest on the player's bird (src/art.js), so colour is never the only sign.
export const COLORS = ['#ffd23f', '#ff8c42', '#ff5fa2', '#ff5252', '#9d8cff', '#5b8cff', '#3ee0d0', '#4be38a', '#b8f34a', '#f4f1ff'];
export const cleanColor = color => (COLORS.includes(color) ? color : COLORS[0]);

// Names: no control, bidi or invisible characters; at most `max` whole characters (an
// emoji is never split); empty or blank becomes the fallback.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ￰-￻]/gu;
export function cleanName(value, fallback = '', max = 16) {
  const text = String(value ?? '').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!text) return fallback;
  const parts = typeof Intl?.Segmenter === 'function' ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(s => s.segment) : [...text];
  return parts.slice(0, max).join('').trim() || fallback;
}

// What people can throw at a card, a clue or each other, and the ready-made lines, which every
// reader sees in their own language.
export const STICKERS = ['tomato', 'rose', 'ha', 'what', 'eyes', 'zzz'];
export const LINES = ['this', 'no', 'wait', 'trust', 'sure', 'lost', 'risky', 'stop'];
export const MAX_SAY = 60;
