// Rules and limits shared by the server and the page.
export const PROTOCOL_VERSION = 2;
export const TEAMS = ['sun', 'moon'];
export const other = team => (team === 'sun' ? 'moon' : 'sun');

// Board sizes: tiles for the team that starts, the other team, clouds (neutral), and one Eclipse.
export const SIZES = {
  quick: { cols: 4, rows: 4, first: 6, second: 5, cloud: 4, eclipse: 1 },
  classic: { cols: 5, rows: 5, first: 9, second: 8, cloud: 7, eclipse: 1 },
};
export const TIMERS = [0, 45, 60, 90, 120]; // seconds per whisper and per guessing turn; 0 = off
export const SKILLS = ['easy', 'normal', 'hard'];
export const MAX_COUNT = 4;  // a whisper points at 1-4 words
export const MAX_PLAYERS = 8; // people in a room (bots fill the rest of the seats)
export const MAX_TEAM = 4;

export const DEFAULT_SETTINGS = { size: 'quick', timer: 0, lang: 'tr', skill: 'normal' };
export function cleanSettings(input, base = DEFAULT_SETTINGS) {
  const s = { ...base };
  if (input && typeof input === 'object') {
    if (Object.hasOwn(SIZES, input.size)) s.size = input.size;
    if (TIMERS.includes(input.timer)) s.timer = input.timer;
    if (input.lang === 'tr' || input.lang === 'en') s.lang = input.lang;
    if (SKILLS.includes(input.skill)) s.skill = input.skill;
  }
  return s;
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
