// Rules and limits shared by the server and the page.
export const PROTOCOL_VERSION = 3;
export const TEAMS = ['orange', 'blue'];
export const other = team => (team === 'orange' ? 'blue' : 'orange');
export const KINDS = ['orange', 'blue', 'neutral', 'bomb'];

// The board: 25 words. The team that starts has 9 cards, the other 8; 7 neutral cards and 1 bomb.
export const BOARD = { cols: 5, rows: 5, first: 9, second: 8, neutral: 7, bomb: 1 };

// A clue's number: 0-9, or unlimited. A number of 1-9 allows that many guesses plus one;
// 0 and unlimited allow any number of guesses. Every turn needs at least one guess.
export const UNLIMITED = 'inf';
export const COUNTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, UNLIMITED];
export const validCount = n => COUNTS.includes(n);
export const guessLimit = n => (n === 0 || n === UNLIMITED ? null : n + 1); // null: no limit

// Timers, in seconds: the clue giver's time (with extra time for the first clue of a round)
// and the guessers' time. Off by default.
export const TIMERS = {
  off: null,
  quick: { clue: 90, first: 30, guess: 60 },
  relaxed: { clue: 180, first: 120, guess: 90 },
};
export const SKILLS = ['easy', 'normal', 'hard'];
export const MAX_PLAYERS = 8; // people in a room (bots fill the empty seats)
export const MAX_TEAM = 4;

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

export const COLORS = ['#f2a93b', '#ef6f5e', '#e85d9a', '#a77bf3', '#5b8def', '#3fb8c9', '#46c08a', '#b9c94a'];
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

export const REACTIONS = ['👍', '😂', '😮', '🤔', '🔥', '🙈'];
