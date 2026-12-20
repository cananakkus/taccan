import './fonts.css';
import './styles.css';
import './voice-duck.js';
import { PROTOCOL_VERSION, TEAMS, TIMERS, SKILLS, COUNTS, UNLIMITED, COLORS, REACTIONS, cleanName, cleanColor, cleanSettings, cleanLang, DEFAULT_SETTINGS, other } from './rules.js';
import { translator } from './i18n.js';
import { Sound } from './sound.js';
import { Voice } from './voice.js';
import { openGameSocket, preopenGameSocket, probeRoutes } from './net-route.js';
import { watchSocket } from './net-watchdog.js';
import { partySeat, partyIdentity } from './party-client.js';

const party = await partySeat('murmur');
const BASE = location.pathname.replace(/[^/]*$/, '');
const WS_PATH = `${BASE}ws`;
const params = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Storage can be unavailable (private modes, blocked cookies); play goes on without it.
const store = {
  get(key, fallback, session = false) { try { const v = (session ? sessionStorage : localStorage).getItem(`murmur.${key}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value, session = false) { try { (session ? sessionStorage : localStorage).setItem(`murmur.${key}`, JSON.stringify(value)); } catch {} },
  remove(key, session = false) { try { (session ? sessionStorage : localStorage).removeItem(`murmur.${key}`); } catch {} },
};

// ---------- Preferences ----------
const navLang = (navigator.languages?.[0] || navigator.language || 'tr').toLowerCase().startsWith('tr') ? 'tr' : (navigator.language || '').toLowerCase().startsWith('en') ? 'en' : 'tr';
// Play-wide settings (play/docs/game-standard.md): name, colour, language and sound are shared by
// every game on Play through the kit; without it (local development) the game keeps its own.
const kit = window.PlayKit;
let homeLink = null;
// The way back to Play first in the bar, the Play links at the bottom of the menu; both follow the language.
function paintPlayLinks() {
  if (!kit || homeLink?.dataset.lang === lang) return;
  const next = kit.home(lang); next.dataset.lang = lang; homeLink ? homeLink.replaceWith(next) : document.querySelector('header.topbar').prepend(next); homeLink = next;
  const links = kit.links(lang); links.id = 'playLinks';
  if ($('playLinks')) $('playLinks').replaceWith(links); else document.querySelector('#menu .sheet-foot').before(links);
}
let lang = cleanLang(kit ? kit.lang.get(['en', 'tr'], { fallback: 'tr' }) : params.get('lang') || store.get('lang', navLang));
let t = translator(lang);
let identity = { name: cleanName(store.get('name', ''), ''), color: cleanColor(store.get('color', COLORS[Math.floor(Math.random() * COLORS.length)])) };
let prefs = cleanSettings(store.get('settings', null), { ...DEFAULT_SETTINGS, lang });
let soloRole = store.get('role', 'guesser') === 'giver' ? 'giver' : 'guesser';
const sound = new Sound(kit ? kit.sound.get(store.get('sound', true) !== false) : store.get('sound', true) !== false);
// (The game stores a random colour at once, so only a chosen name is moved to Play.)
if (kit) {
  kit.profile.adopt({ name: identity.name });
  const p = kit.profile.get();
  if (p.name) identity.name = cleanName(p.name, '');
  if (p.color) identity.color = cleanColor(kit.nearestColor(p.color, COLORS));
}
if (party) identity = { name: cleanName(party.name, identity.name, 18), color: party.color || identity.color };
store.set('color', identity.color);

// ---------- Connection ----------
let socket = null, seat = party ? { room: party.room, token: party.token } : store.get('session', null, true);
let intent = null;            // what the next hello asks for: { create: 'solo'|'room', ... } or { join: code }
let wanted = false, everOpened = false, gone = false, account = null, slowTimer = null;
const acks = new Map(); let nextId = 1;
let view = null, me = null;

function send(type, payload = {}) { if (socket?.readyState === 1) socket.send(JSON.stringify({ type, ...payload })); }
function request(type, payload = {}, timeout = 20000) {
  return new Promise((resolve, reject) => {
    if (socket?.readyState !== 1) { reject({ code: 'NO_SEAT' }); return; }
    const id = nextId++;
    const timer = setTimeout(() => { acks.delete(id); reject({ code: 'TIMEOUT' }); }, timeout);
    acks.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ type, id, ...payload }));
  });
}
function connect() {
  if (socket) { const old = socket; socket = null; try { old.close(); } catch {} }
  wanted = true; paintNet();
  const ws = openGameSocket(WS_PATH, () => { if (wanted) connect(); });
  socket = ws;
  ws.onopen = () => {
    if (ws !== socket) return;
    everOpened = true;
    if (account?.token) ws.send(JSON.stringify({ type: 'account', id: nextId++, token: account.token }));
    hello();
  };
  ws.onmessage = e => { if (ws !== socket) return; dog.heard(); let msg; try { msg = JSON.parse(e.data); } catch { return; } onMessage(msg); };
  ws.onclose = e => {
    if (ws !== socket) return;
    socket = null; me = null;
    for (const [, a] of acks) { clearTimeout(a.timer); a.reject({ code: 'NO_SEAT' }); } acks.clear();
    voice?.leave(false);
    if (e.code === 4000) { wanted = false; gone = true; paint(); toast(t('replaced')); return; }
    if (e.code === 4001) { wanted = false; gone = true; paint(); return; }
    paintNet();
    if (wanted) setTimeout(() => { if (wanted && !socket) connect(); }, 600);
  };
}
const dog = watchSocket({ socket: () => socket, active: () => wanted, reconnect: () => connect(), ping: () => send('ping', { t: Date.now() }) });
function hello() {
  const base = { v: PROTOCOL_VERSION, name: identity.name, color: identity.color, lang };
  const body = seat ? { ...base, room: seat.room, token: seat.token } : intent?.create ? { ...base, create: intent.create, settings: intent.settings, role: intent.role } : intent?.join ? { ...base, room: intent.join } : null;
  if (!body) { wanted = false; socket?.close(); paint(); return; }
  request('hello', body).then(reply => {
    seat = { room: reply.room, token: reply.token }; intent = null;
    if (!party) store.set('session', seat, true);
    if (reply.mode === 'room' && !params.get('room')) history.replaceState(null, '', `${BASE}?room=${reply.room}`);
  }).catch(error => {
    if (error.code === 'TIMEOUT' || error.code === 'NO_SEAT') return; // the watchdog brings the socket back
    wanted = false; socket?.close(); socket = null;
    if (['ROOM_GONE', 'SEAT_EXPIRED', 'ACCOUNT', 'ROOM_FULL'].includes(error.code)) { seat = null; store.remove('session', true); if (params.get('room')) history.replaceState(null, '', BASE); }
    view = null; paint(); toast(t(error.code), 'bad');
  });
}
function onMessage(msg) {
  if (msg.type === 'ack') { const a = acks.get(msg.id); if (!a) return; acks.delete(msg.id); clearTimeout(a.timer); if (msg.ok) a.resolve(msg); else a.reject(msg); return; }
  if (msg.type === 'state') { receive(msg); return; }
  if (msg.type === 'error') { toast(t(msg.code), 'bad'); return; }
  if (msg.type === 'react') { floatReaction(msg); return; }
  if (msg.type === 'replaced') return;
  if (msg.type === 'voice:signal') voice?.signal(msg);
  else if (msg.type === 'voice:peer_joined') voice?.peerJoined(msg.id);
  else if (msg.type === 'voice:peer_left') voice?.close(msg.id);
  else if (msg.type === 'voice:speaking') { if (voice) { if (msg.speaking) voice.speaking.add(msg.id); else voice.speaking.delete(msg.id); paintTeams(); } }
}

// ---------- Voice ----------
const voice = party ? null : new Voice({ request: (type, p) => request(type, p), send: (type, p) => send(type, p), base: BASE, me: () => me?.id, onChange: () => { paintVoice(); paintTeams(); }, onError: key => toast(t(key), 'bad') });
function paintVoice() {
  const b = $('voiceButton'), show = Boolean(voice && view && view.room.mode === 'room');
  b.hidden = !show; if (!show) return;
  const on = voice.active, muted = voice.muted;
  b.classList.toggle('live', on && !muted); b.classList.toggle('on', voice.joining);
  b.innerHTML = `<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>${on && muted ? '<path d="M4 4l16 16"/>' : ''}</svg>`;
  const label = !on ? t('voiceJoin') : muted ? t('unmute') : t('mute');
  b.title = label; b.setAttribute('aria-label', label);
}
$('voiceButton').onclick = () => { if (!voice) return; sound.unlock(); if (!voice.active) voice.join(); else voice.toggleMute(); };

// ---------- Account (optional; guests always play) ----------
async function loadAccount() {
  const sdk = window.Wleeaf;
  if (party || typeof sdk?.me !== 'function') return;
  try {
    const state = await sdk.me();
    if (!state?.user) { account = { user: null }; paintMenu(); return; }
    const session = await sdk.session('murmur');
    account = { user: state.user, token: session?.token || null };
    if (account.token && socket?.readyState === 1) request('account', { token: account.token }).catch(() => {});
    clearTimeout(loadAccount.timer); loadAccount.timer = setTimeout(loadAccount, 4 * 60000);
  } catch { account = account || { user: null }; }
  paintMenu();
}
addEventListener('load', () => setTimeout(loadAccount, 0));

// ---------- Receiving state ----------
function receive(next) {
  const prev = view;
  view = next; me = next.players.find(p => p.id === next.you) || null;
  if (prev && prev.room.round === next.room.round && prev.game && next.game) changes(prev, next);
  else if (next.game && (!prev || prev.room.round !== next.room.round)) {
    markWant.clear(); pending = null; resultPeek = false;
    if (next.room.phase === 'playing') { boardKey = ''; setTimeout(() => startFx(next), 350); }
  }
  // Marks the server now agrees with are no longer pending.
  for (const [tile, on] of markWant) if (serverMarked(tile) === on) markWant.delete(tile);
  if (next.game?.remaining !== null && next.game?.remaining !== undefined) clockAt = { end: performance.now() + next.game.remaining, total: next.game.span || next.game.remaining };
  else clockAt = null;
  paint();
}
function changes(a, b) {
  const ga = a.game, gb = b.game;
  for (let i = 0; i < gb.revealed.length; i++) {
    if (!ga.revealed[i] && gb.revealed[i]) {
      const r = gb.revealed[i];
      revealFx(i, r.kind, r.team);
      if (pending === i) pending = null;
      markWant.delete(i);
    }
  }
  if (gb.clue && (!ga.clue || ga.turnNo !== gb.turnNo || ga.clue.word !== gb.clue.word)) sound.clue();
  if (ga.turnNo !== gb.turnNo) { markWant.clear(); if (myMove(b)) setTimeout(() => sound.yourTurn(), 500); }
  else if (ga.phase !== gb.phase && myMove(b)) sound.yourTurn();
  if (ga.phase !== 'over' && gb.phase === 'over') setTimeout(() => finishFx(b), 900);
}
const myMove = s => {
  const p = s.players.find(q => q.id === s.you), g = s.game;
  return p && g && g.phase !== 'over' && g.turn === p.team && ((g.phase === 'clue' && p.role === 'giver') || (g.phase === 'guess' && p.role === 'guesser'));
};

// ---------- Painting ----------
// Our card art: a round speech bubble for Orange, a square one for Blue, three dots for a
// neutral card, a bomb for the bomb.
const SVG = {
  orange: '<svg viewBox="0 0 40 40"><path fill="currentColor" d="M20 5c8.6 0 15.5 5.8 15.5 13S28.6 31 20 31c-1.7 0-3.3-.2-4.8-.6L7.5 35l2-6.6C6.4 26 4.5 22.7 4.5 18 4.5 10.8 11.4 5 20 5z"/></svg>',
  blue: '<svg viewBox="0 0 40 40"><path fill="currentColor" d="M8 6h24a3.5 3.5 0 0 1 3.5 3.5v15A3.5 3.5 0 0 1 32 28H19l-8.5 6.5V28H8a3.5 3.5 0 0 1-3.5-3.5v-15A3.5 3.5 0 0 1 8 6z"/></svg>',
  neutral: '<svg viewBox="0 0 40 40"><g fill="currentColor"><circle cx="10.5" cy="20" r="3.6"/><circle cx="20" cy="20" r="3.6"/><circle cx="29.5" cy="20" r="3.6"/></g></svg>',
  bomb: '<svg viewBox="0 0 40 40"><circle cx="17" cy="23.5" r="11.5" fill="currentColor"/><rect x="21.5" y="9.5" width="7" height="6" rx="1.5" transform="rotate(45 25 12.5)" fill="currentColor"/><path d="M27.5 9.5q2-4.5 6-3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><g stroke="#ffb02e" stroke-width="2.2" stroke-linecap="round"><path d="M35 3.5v2.5M37.5 6.5H35M36.6 3.9l-1.4 1.4"/></g><circle cx="12.5" cy="19" r="3" fill="#fff" opacity=".35"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  giver: '<svg viewBox="0 0 20 20"><path fill="currentColor" d="M4 3h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3.5V14H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/></svg>',
  bot: '<svg viewBox="0 0 20 20"><rect x="4" y="6" width="12" height="10" rx="3" fill="#2a2433"/><circle cx="8" cy="11" r="1.6" fill="#fff"/><circle cx="12" cy="11" r="1.6" fill="#fff"/><path d="M10 3v3" stroke="#2a2433" stroke-width="2"/></svg>',
};
const teamName = team => t(team);
const countText = n => (n === UNLIMITED ? '∞' : String(n));
const playerById = id => view?.players.find(p => p.id === id);
const avatar = p => `<i class="avatar${p.bot ? ' bot' : ''}" style="--c:${esc(p.color)}" title="${esc(p.name)}">${p.bot ? SVG.bot : esc([...(p.name || '?')][0].toLocaleUpperCase(lang))}</i>`;

function screen() {
  if (!view) return 'home';
  if (view.room.phase === 'lobby' && view.room.mode !== 'party') return 'lobby';
  return view.game ? 'game' : 'lobby';
}
function paint() {
  const s = party && !view ? 'game' : screen();
  const app = $('app');
  app.dataset.screen = s;
  app.dataset.turn = view?.game ? (view.game.phase === 'over' ? (view.game.winner || '') : view.game.turn) : '';
  app.dataset.role = me?.role || '';
  $('home').hidden = s !== 'home'; $('lobby').hidden = s !== 'lobby'; $('game').hidden = s !== 'game';
  paintTexts();
  paintNet();
  paintScore();
  paintVoice();
  $('logButton').hidden = !(s === 'game' && view?.game);
  if (s === 'lobby') paintLobby();
  if (s === 'game' && view?.game) { paintTurn(); paintBoard(); paintActions(); paintTeams(); paintLog(); }
  paintResult();
  paintMenu();
  $('reactions').hidden = !(view && view.room.mode !== 'solo' && s === 'game');
}
function paintTexts() {
  paintPlayLinks();
  document.documentElement.lang = lang;
  $('tagline').textContent = t('tagline'); $('playNow').textContent = t('playNow'); $('playFriends').textContent = t('playFriends');
  $('soloNote').textContent = t('soloNote'); $('friendsNote').textContent = t('friendsNote'); $('howTo').textContent = t('howTo');
  $('roleGuess').textContent = t('iGuess'); $('roleGive').textContent = t('iGive');
  for (const b of $('roleSwitch').children) b.setAttribute('aria-checked', String(b.dataset.role === soloRole));
  $('helpTitle').textContent = t('help'); $('helpBody').innerHTML = t('helpHtml'); $('keysHelp').textContent = t('keysHelp'); $('gotIt').textContent = t('gotIt');
  $('menuTitle').textContent = t('menu'); $('nameLabel').textContent = t('name'); $('colourLabel').textContent = t('colour'); $('langLabel').textContent = t('language');
  $('newGame').textContent = t('newGame'); $('menuHelp').textContent = t('howTo'); $('leaveRoom').textContent = t('leave');
  $('endTurn').textContent = t('endGuessing'); $('clueSend').textContent = t('giveClue'); $('clueInput').placeholder = t('cluePlaceholder');
  $('inviteTitle').textContent = t('invite'); $('copyInvite').textContent = navigator.share && matchMedia('(pointer: coarse)').matches ? t('share') : t('copy');
  $('logTitle').textContent = t('log'); $('logSheetTitle').textContent = t('log');
  const label = (id, key) => { $(id).title = t(key); $(id).setAttribute('aria-label', t(key)); };
  label('helpButton', 'help'); label('menuButton', 'menu'); label('closeMenu', 'close'); label('closeHelp', 'close'); label('logButton', 'log'); label('closeLog', 'close');
  paintSound();
}
function paintSound() {
  $('soundButton').innerHTML = `<svg viewBox="0 0 24 24"><path d="m11 5-5 4H3v6h3l5 4V5"/>${sound.enabled ? '<path d="M15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>' : '<path d="m16 9 5 6m0-6-5 6"/>'}</svg>`;
  $('soundButton').title = `${t('sound')}: ${sound.enabled ? t('soundOn') : t('soundOff')}`;
  $('soundButton').setAttribute('aria-pressed', String(!sound.enabled));
}

let netShown = 0;
function paintNet() {
  const connecting = wanted && (!socket || socket.readyState !== 1 || !me);
  const el = $('net');
  if (!connecting || gone) { el.hidden = true; netShown = 0; clearTimeout(slowTimer); slowTimer = null; $('netRetry').hidden = true; return; }
  if (el.hidden) { el.hidden = false; netShown = performance.now(); }
  $('netText').textContent = everOpened ? t('reconnecting') : t('connecting');
  if (!slowTimer) slowTimer = setTimeout(() => { if (!$('net').hidden) { $('netText').textContent = t('slow'); $('netRetry').hidden = false; } }, 9000);
}
$('netRetry').textContent = t('tryAgain');
$('netRetry').onclick = () => { $('netRetry').hidden = true; clearTimeout(slowTimer); slowTimer = null; connect(); };

// The score: each team's cards still to find, as a big number (the starting team has 9).
function paintScore() {
  const g = view?.game, el = $('score');
  el.hidden = !g || screen() !== 'game';
  if (el.hidden) return;
  const r = view.room, tally = r.mode !== 'party' && r.tally.orange + r.tally.blue > 0 ? r.tally : null;
  for (const team of TEAMS) {
    const b = team === 'orange' ? $('scoreOrange') : $('scoreBlue');
    // The team's rounds won in this room, once one has ended (never in a party match).
    const won = tally ? `<i class="won">${tally[team]}</i>` : '';
    const html = `${SVG[team]}<b>${g.left[team]}</b>${won}`;
    if (b.dataset.html !== html) { b.dataset.html = html; b.innerHTML = html; }
    b.classList.toggle('active', g.phase !== 'over' && g.turn === team);
    b.setAttribute('aria-label', `${t(`${team}Team`)}: ${t('leftToFind', { n: g.left[team] })}${tally ? ` · ${t('roomWins', { n: tally[team] })}` : ''}`);
    b.title = b.getAttribute('aria-label');
  }
}

// The clock: a ring that empties over the clue or the guessing turn.
let clockAt = null, lastSecond = -1;
function tickClock() {
  const el = $('clock');
  if (!clockAt || !view?.game || view.game.phase === 'over' || screen() !== 'game') { el.hidden = true; return; }
  el.hidden = false;
  const left = Math.max(0, clockAt.end - performance.now()), secs = Math.ceil(left / 1000);
  $('clockRing').style.strokeDashoffset = String(94.25 * (1 - left / Math.max(1, clockAt.total)));
  $('clockText').textContent = secs >= 100 ? `${Math.ceil(secs / 60)}′` : secs;
  el.classList.toggle('low', secs <= 10);
  if (secs !== lastSecond) { lastSecond = secs; if (secs <= 5 && secs > 0 && me && view.game.turn === me.team) sound.tick(secs <= 3); }
}
setInterval(tickClock, 200);

function paintTurn() {
  const g = view.game, el = $('turn'), text = $('turnText');
  let line = '', you = false, dots = false;
  const giver = view.players.find(p => p.team === g.turn && p.role === 'giver');
  if (g.phase === 'over') line = g.winner ? t('teamWins', { team: teamName(g.winner) }) : t('draw');
  else if (g.phase === 'clue') {
    if (me && me.team === g.turn && me.role === 'giver') { line = t('yourClue'); you = true; }
    else if (me && me.team === g.turn) { line = t('waitClue', { name: giver?.name || '' }); dots = true; }
    else { line = t('waitOtherClue', { team: teamName(g.turn) }); dots = true; }
  } else {
    if (me && me.team === g.turn && me.role === 'guesser') { you = true; line = g.picks === 0 ? t('yourGuess') : t('yourGuessMore'); }
    else if (me && me.team === g.turn) line = t('waitTeamGuess');
    else line = t('waitOtherGuess', { team: teamName(g.turn) });
  }
  el.classList.toggle('you', you);
  const html = `${esc(line)}${dots ? '<span class="dots"></span>' : ''}`;
  if (text.dataset.html !== html) { text.dataset.html = html; text.innerHTML = html; }
  // The clue card
  const card = $('clueCard');
  card.hidden = !(g.phase === 'guess' && g.clue);
  if (!card.hidden) {
    const key = `${g.turnNo}:${g.clue.word}`;
    if (card.dataset.key !== key) { card.dataset.key = key; card.style.animation = 'none'; void card.offsetWidth; card.style.animation = ''; }
    const by = playerById(g.clue.by);
    $('clueTeam').innerHTML = by ? avatar(by) : SVG[g.turn];
    $('clueWord').textContent = g.clue.word; $('clueCount').textContent = countText(g.clue.count);
    const left = g.guessesLeft;
    $('guessLeft').innerHTML = left === null ? `<span class="nolimit">${esc(t('noLimit'))}</span>` : Array.from({ length: left + g.picks }, (_, i) => `<i class="${i < g.picks ? 'used' : ''}"></i>`).join('');
    $('guessLeft').title = left === null ? t('noLimit') : (left === 1 ? t('guessLeftOne') : t('guessesLeft', { n: left }));
  }
}

// ---------- The board ----------
// Marks: a guesser taps a card to mark it (everyone on the team sees whose marks are where),
// then the ✓ on a marked card reveals it. markWant holds taps the server has not echoed yet.
const markWant = new Map();
let pending = null, focusTile = 0, boardKey = '';
const serverMarked = i => Boolean(me && view?.marks?.[i]?.includes(me.id));
const isMarked = i => (markWant.has(i) ? markWant.get(i) : serverMarked(i));
function paintBoard() {
  const g = view.game, board = $('board');
  const key = `${view.room.round}:${g.words.join(',')}`;
  board.classList.toggle('over', g.phase === 'over');
  board.classList.toggle('keyed', Boolean(g.key));
  if (key !== boardKey) {
    boardKey = key;
    board.innerHTML = g.words.map((w, i) => `<div class="tile" role="gridcell" data-i="${i}" tabindex="${i === 0 ? 0 : -1}" style="--len:${Math.max(5, [...w].length)}"><span class="glyph"></span><span class="word">${esc(w)}</span><span class="marks"></span><button class="ok" tabindex="-1" aria-label="${esc(t('confirm'))}" hidden>${SVG.check}</button></div>`).join('');
  }
  const canPick = myMove(view) && g.phase === 'guess';
  const marks = view.marks || {};
  [...board.children].forEach((tile, i) => {
    const r = g.revealed[i], k = g.key?.[i];
    tile.classList.toggle('shown', Boolean(r));
    for (const kind of ['orange', 'blue', 'neutral', 'bomb']) {
      tile.classList.toggle(kind, r?.kind === kind);
      tile.classList.toggle(`key-${kind}`, !r && k === kind);
    }
    const glyphKind = r?.kind || (k && g.phase === 'over' ? k : null) || (k ? k : null);
    const glyph = tile.querySelector('.glyph');
    if (glyph.dataset.kind !== (glyphKind || '')) { glyph.dataset.kind = glyphKind || ''; glyph.innerHTML = glyphKind ? SVG[glyphKind] : ''; }
    const can = canPick && !r;
    const mine = can && isMarked(i);
    tile.classList.toggle('can', can);
    tile.classList.toggle('mine', mine);
    tile.classList.toggle('pending', pending === i);
    const ok = tile.querySelector('.ok'); ok.hidden = !mine || pending !== null;
    // Everyone's marks, with my own following my taps at once.
    let ids = r ? [] : (marks[i] || []).filter(id => id !== me?.id);
    if (!r && me && (canPick ? isMarked(i) : serverMarked(i))) ids = [me.id, ...ids];
    tile.classList.toggle('marked', ids.length > 0);
    const html = ids.map(id => playerById(id)).filter(Boolean).map(avatar).join('');
    const m = tile.querySelector('.marks'); if (m.dataset.html !== html) { m.dataset.html = html; m.innerHTML = html; }
    tile.setAttribute('aria-label', `${g.words[i]}${r ? `, ${t(r.kind)}` : k ? `, ${t(k)}` : ''}${ids.length ? ` · ${ids.map(id => playerById(id)?.name).join(', ')}` : ''}`);
  });
  fitWords();
}
// A long word in wide letters can still be wider than its card: shrink just that word.
function fitWords() {
  for (const tile of $('board').children) {
    const word = tile.querySelector('.word'), room = tile.clientWidth - 8;
    const state = `${room}:${tile.classList.contains('shown')}`;
    if (word.dataset.fit === state) continue;
    word.dataset.fit = state; word.style.fontSize = '';
    if (room > 0 && word.scrollWidth > room) word.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(word).fontSize) * room / word.scrollWidth)}px`;
  }
}
addEventListener('resize', () => { clearTimeout(fitWords.t); fitWords.t = setTimeout(() => { if (view?.game) fitWords(); }, 100); });
// Measured before the card font arrived: measure again once it has.
document.fonts?.addEventListener?.('loadingdone', () => { for (const w of document.querySelectorAll('#board .word')) w.dataset.fit = ''; if (view?.game) fitWords(); });
$('board').addEventListener('click', e => {
  const tile = e.target.closest('.tile'); if (!tile) return;
  const i = Number(tile.dataset.i);
  if (e.target.closest('.ok')) reveal(i); else toggleMark(i);
});
function toggleMark(i) {
  sound.unlock();
  const g = view?.game; if (!g) return;
  focusTile = i;
  if (!(myMove(view) && g.phase === 'guess') || g.revealed[i] || pending !== null) return;
  const on = !isMarked(i);
  markWant.set(i, on);
  sound.point(); paintBoard();
  request('mark', { tile: i, on }).catch(() => { markWant.delete(i); if (view?.game) paintBoard(); });
}
function reveal(i) {
  sound.unlock();
  const g = view?.game; if (!g || !(myMove(view) && g.phase === 'guess') || g.revealed[i] || pending !== null) return;
  pending = i; paintBoard(); sound.tap();
  request('pick', { tile: i, turn: g.turnNo }).catch(error => { pending = null; if (view?.game) paint(); if (error.code !== 'STALE') toast(t(error.code), 'bad'); });
}
function flash(text, kind) {
  const el = $('flash');
  el.className = `flash ${kind}`; el.hidden = false;
  el.innerHTML = `<b>${esc(text)}</b>`;
  clearTimeout(flash.timer); flash.timer = setTimeout(() => { el.hidden = true; }, 1300);
}
function revealFx(i, kind, team) {
  const tile = $('board').children[i]; if (!tile) return;
  tile.classList.remove('flip'); void tile.offsetWidth; tile.classList.add('flip');
  const mine = me && team === me.team, own = kind === team;
  sound.reveal(TEAMS.includes(kind) ? 'team' : kind, own);
  flash(own ? t('revealOwn') : TEAMS.includes(kind) ? t('revealOther', { team: teamName(kind) }) : kind === 'neutral' ? t('revealNeutral') : t('revealBomb'), kind);
  if (kind === 'bomb') { $('app').classList.remove('boom'); void $('app').offsetWidth; $('app').classList.add('boom'); setTimeout(() => $('app').classList.remove('boom'), 1700); }
  if (navigator.vibrate && mine) try { navigator.vibrate(kind === 'bomb' ? [80, 60, 120] : own ? 25 : [20, 40, 20]); } catch {}
}
function startFx(s) {
  const g = s.game; if (!g || g.phase === 'over' || view !== s && view?.room.round !== s.room.round) return;
  flash(t('starts', { team: teamName(g.first) }), g.first);
  if (myMove(view)) sound.yourTurn();
}

// ---------- Under the board ----------
let count = null;
function paintActions() {
  const g = view.game;
  const giving = myMove(view) && g.phase === 'clue';
  const form = $('clueForm');
  if (form.hidden && giving) { count = null; setTimeout(() => { if (matchMedia('(pointer: fine)').matches) $('clueInput').focus(); }, 50); }
  form.hidden = !giving;
  if (giving) {
    const counts = $('counts');
    const html = `<span>${esc(t('pickNumber'))}</span>${COUNTS.map(n => `<button type="button" role="radio" data-n="${n}" class="${count === n ? 'on' : ''}${n === UNLIMITED ? ' inf' : ''}" aria-checked="${count === n}" aria-label="${n === UNLIMITED ? esc(t('unlimited')) : n}">${countText(n)}</button>`).join('')}`;
    if (counts.dataset.html !== html) { counts.dataset.html = html; counts.innerHTML = html; }
    $('clueSend').disabled = count === null || clueBusy;
  }
  const guessing = myMove(view) && g.phase === 'guess';
  $('guessBar').hidden = !guessing;
  if (guessing) {
    $('endTurn').disabled = g.picks === 0 || pending !== null;
    $('guessHint').textContent = g.picks === 0 ? t('markHint') : g.guessesLeft === null ? t('noLimit') : (g.guessesLeft === 1 ? t('guessLeftOne') : t('guessesLeft', { n: g.guessesLeft }));
  }
}
const setCount = n => { count = n; sound.tap(); paintActions(); };
$('counts').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (!b) return; setCount(b.dataset.n === UNLIMITED ? UNLIMITED : Number(b.dataset.n)); });
// Typing a digit in the clue box picks the number instead.
$('clueInput').addEventListener('keydown', e => { if (/^[0-9]$/.test(e.key)) { e.preventDefault(); setCount(Number(e.key)); } });
$('clueInput').addEventListener('input', () => {
  // A clue pasted or typed with its number ("ocean 2") is split into the two.
  const m = /^\s*(\S+)\s+([0-9])\s*$/.exec($('clueInput').value);
  if (m) { $('clueInput').value = m[1]; setCount(Number(m[2])); }
});
let clueBusy = false;
$('clueForm').addEventListener('submit', e => {
  e.preventDefault(); sound.unlock();
  const word = $('clueInput').value.trim();
  if (!word || /\s/.test(word)) { toast(t('ONE_WORD'), 'bad'); return; }
  if (count === null) { toast(t('COUNT'), 'bad'); return; }
  if (clueBusy) return; clueBusy = true; paintActions();
  request('clue', { word, count }).then(() => { $('clueInput').value = ''; $('clueInput').blur(); })
    .catch(error => toast(t(error.code), 'bad')).finally(() => { clueBusy = false; if (view?.game) paintActions(); });
});
$('endTurn').onclick = () => { sound.tap(); const g = view?.game; if (!g) return; request('pass', { turn: g.turnNo }).catch(error => { if (error.code !== 'STALE') toast(t(error.code), 'bad'); }); };

// The teams: chips under the board on a phone, a panel on each side on a wide screen.
function playerLine(p, g, cls = 'chip') {
  const actor = g && g.phase !== 'over' ? (g.phase === 'clue' ? 'giver' : 'guesser') : null;
  const speaking = voice?.speaking.has(p.id);
  const acting = actor && g.turn === p.team && p.role === actor;
  return `<span class="${cls} ${p.team}${p.connected ? '' : ' off'}${speaking ? ' speaking' : ''}${acting ? ' acting' : ''}" title="${esc(p.role === 'giver' ? t('giver') : t('guesser'))}">${avatar(p)}<span>${esc(p.name)}${p.id === me?.id ? ` (${esc(t('you'))})` : ''}</span>${p.role === 'giver' ? `<i class="role">${SVG.giver}</i>` : ''}</span>`;
}
function paintTeams() {
  if (!view?.game) return;
  const g = view.game;
  const order = (a, b) => (a.role === 'giver' ? -1 : 1) - (b.role === 'giver' ? -1 : 1);
  const chips = TEAMS.flatMap(team => view.players.filter(p => p.team === team).sort(order).map(p => playerLine(p, g))).join('');
  if ($('roster').dataset.html !== chips) { $('roster').dataset.html = chips; $('roster').innerHTML = chips; }
  for (const team of TEAMS) {
    const side = team === 'orange' ? $('sideOrange') : $('sideBlue');
    const people = view.players.filter(p => p.team === team);
    const giver = people.find(p => p.role === 'giver'), guessers = people.filter(p => p.role === 'guesser');
    const html = `<header><span class="glyph">${SVG[team]}</span><h3>${esc(t(`${team}Team`))}</h3><b class="left">${g.left[team]}</b></header>
      <div class="seat-label">${esc(t('giver'))}</div>${giver ? playerLine(giver, g, 'row') : ''}
      <div class="seat-label">${esc(t('guessers'))}</div>${guessers.map(p => playerLine(p, g, 'row')).join('')}`;
    side.classList.toggle('active', g.phase !== 'over' && g.turn === team);
    if (side.dataset.html !== html) { side.dataset.html = html; side.innerHTML = html; }
  }
}

// ---------- The log ----------
const END = { time: 'endTime', pass: 'endPass', neutral: 'endNeutral', miss: 'endMiss', done: 'endDone', bomb: 'endBomb', won: 'endWon', gift: 'endGift' };
function logHtml() {
  const g = view?.game; if (!g) return '';
  if (!g.log.length) return `<li class="empty">${esc(t('logEmpty'))}</li>`;
  return g.log.map(e => {
    const by = playerById(e.by);
    const picks = e.picks.map(i => { const r = g.revealed[i]; return `<span class="pick ${r?.kind || ''}">${esc(g.words[i])}</span>`; }).join('');
    const head = e.word ? `<b class="lw">${esc(e.word)}</b><span class="ln">${esc(countText(e.count))}</span>` : `<i class="lw none">${esc(t('noClue'))}</i>`;
    return `<li class="${e.team}"><div class="lh">${by ? avatar(by) : `<span class="dot"></span>`}<span class="who">${esc(by?.name || teamName(e.team))}</span>${head}</div>${picks || e.end ? `<div class="lp">${picks}${e.end ? `<small>${esc(t(END[e.end] || 'endPass'))}</small>` : ''}</div>` : ''}</li>`;
  }).join('');
}
function paintLog() {
  const html = logHtml();
  for (const id of ['logList', 'logSheetList']) {
    const el = $(id);
    if (el.dataset.html === html) continue;
    el.dataset.html = html; el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
  }
}
$('logButton').onclick = () => { sound.tap(); $('logSheet').hidden = false; paintLog(); const l = $('logSheetList'); l.scrollTop = l.scrollHeight; };
$('closeLog').onclick = () => { $('logSheet').hidden = true; };
$('logSheet').addEventListener('click', e => { if (e.target === $('logSheet')) $('logSheet').hidden = true; });

// ---------- Result ----------
let resultPeek = false;
function finishFx(s) {
  const g = s.game, p = s.players.find(q => q.id === s.you);
  if (!g || g.phase !== 'over') return;
  const won = p && g.winner === p.team;
  if (won) { sound.win(); confetti(g.winner); } else if (g.winner) sound.lose();
}
function paintResult() {
  const g = view?.game, el = $('result');
  const show = Boolean(g && g.phase === 'over' && screen() === 'game');
  el.hidden = !show; if (!show) return;
  el.classList.toggle('peek', resultPeek);
  const mine = me?.team, won = g.winner && g.winner === mine;
  $('resultMark').innerHTML = g.winner ? SVG[g.winner] : SVG.neutral;
  $('resultMark').className = `result-mark ${g.winner || 'neutral'}`;
  const title = !g.winner ? t('draw') : mine ? (won ? t('youWin') : t('youLose')) : t('teamWins', { team: teamName(g.winner) });
  $('resultTitle').textContent = title; $('resultTitle').className = g.winner || '';
  const loser = g.winner ? other(g.winner) : null;
  const why = g.reason === 'found' ? t('whyFound', { team: teamName(g.winner) }) : g.reason === 'gift' ? t('whyGift', { team: teamName(g.winner) }) : g.reason === 'bomb' ? t('whyBomb', { team: teamName(loser) })
    : g.reason === 'abandoned' ? t('whyAbandoned') : g.reason === 'forfeit' ? t('whyForfeit') : '';
  $('resultWhy').textContent = why;
  const tally = view.room.tally;
  $('tally').innerHTML = tally.orange + tally.blue > 1 ? `<span class="orange">${SVG.orange}${tally.orange}</span><span class="blue">${SVG.blue}${tally.blue}</span>` : '';
  const actions = $('resultActions'), mode = view.room.mode, host = view.room.host === me?.id;
  let html = '';
  if (mode === 'solo') {
    html = `<button class="primary big" data-act="again">${esc(t('playAgain'))}</button><button class="secondary" data-act="swap">${esc(me?.role === 'giver' ? t('nextGuess') : t('nextGive'))}</button>`;
  } else if (mode === 'room') {
    const people = view.players.filter(p => !p.bot && p.connected), ready = view.room.rematch.length;
    if (host) html = `<button class="primary big" data-act="rematch-now">${esc(t('rematch'))}</button><button class="secondary" data-act="lobby">${esc(t('toLobby'))}</button>`;
    else html = `<button class="primary big" data-act="rematch" ${view.room.rematch.includes(me?.id) ? 'disabled' : ''}>${esc(view.room.rematch.includes(me?.id) ? t('rematchWait', { n: ready, m: people.length }) : t('rematch'))}</button>`;
  } else html = `<p class="note">${esc(t('partyNext'))}</p>`;
  html += `<button class="link" data-act="peek">${esc(resultPeek ? t('close') : t('seeBoard'))}</button>`;
  if (actions.dataset.html !== html) { actions.dataset.html = html; actions.innerHTML = html; }
}
$('resultActions').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  sound.unlock(); sound.tap();
  const act = b.dataset.act;
  if (act === 'peek') { resultPeek = !resultPeek; paintResult(); return; }
  if (act === 'again') request('start', {}).catch(err => toast(t(err.code), 'bad'));
  if (act === 'swap') { soloRole = me?.role === 'giver' ? 'guesser' : 'giver'; store.set('role', soloRole); request('start', { role: soloRole }).catch(err => toast(t(err.code), 'bad')); }
  if (act === 'rematch-now') request('start', {}).catch(err => toast(t(err.code), 'bad'));
  if (act === 'rematch') request('rematch', {}).catch(err => toast(t(err.code), 'bad'));
  if (act === 'lobby') request('lobby', {}).catch(err => toast(t(err.code), 'bad'));
});
function confetti(team) {
  const box = $('floaters'), colors = team === 'orange' ? ['#ff8a2a', '#ffb066', '#ffe2c2'] : ['#2f6fe4', '#79a6ff', '#d7e5ff'];
  for (let i = 0; i < 46; i++) {
    const c = document.createElement('i'); c.className = 'confetti';
    c.style.left = `${Math.random() * 100}%`; c.style.background = colors[i % colors.length];
    c.style.borderRadius = i % 3 ? '50%' : '3px'; c.style.animationDuration = `${1.6 + Math.random() * 1.6}s`; c.style.animationDelay = `${Math.random() * 0.5}s`;
    box.append(c); setTimeout(() => c.remove(), 4000);
  }
}

// ---------- Lobby ----------
function paintLobby() {
  const room = view.room, host = room.host === me?.id;
  $('inviteUrl').value = `${location.origin}${BASE}?room=${room.code}`;
  const team = side => {
    const giver = view.players.find(p => p.team === side && p.role === 'giver');
    const guessers = view.players.filter(p => p.team === side && p.role === 'guesser');
    const row = p => `<div class="seat">${avatar(p)}<span>${esc(p.name)}${p.id === me?.id ? ` (${esc(t('you'))})` : ''}</span>${p.id === room.host ? `<span class="tag">${esc(t('host'))}</span>` : !p.connected ? `<span class="tag">${esc(t('away'))}</span>` : ''}</div>`;
    const canGive = !giver && !(me?.team === side && me?.role === 'giver');
    const canGuess = !(me?.team === side && me?.role === 'guesser');
    return `<div class="team-card ${side}"><h3><span class="glyph">${SVG[side]}</span>${esc(t(`${side}Team`))}</h3>
      <div class="seat-label">${esc(t('giver'))}</div>${giver ? row(giver) : `<div class="seat empty">${esc(t('emptyBot'))}</div>`}${canGive ? `<button class="seat join" data-team="${side}" data-role="giver">${esc(t('joinGiver'))}</button>` : ''}
      <div class="seat-label">${esc(t('guessers'))}</div>${guessers.map(row).join('') || `<div class="seat empty">${esc(t('emptyBot'))}</div>`}${canGuess ? `<button class="seat join" data-team="${side}" data-role="guesser">${esc(t('joinGuess'))}</button>` : ''}</div>`;
  };
  const teams = team('orange') + team('blue');
  if ($('lobbyTeams').dataset.html !== teams) { $('lobbyTeams').dataset.html = teams; $('lobbyTeams').innerHTML = teams; }
  const settings = `<h3>${esc(t('hostSettings'))}</h3>${settingsHtml(room.settings, !host, true)}${host ? `<button class="secondary small shuffle" data-act="shuffle">${esc(t('shuffle'))}</button>` : ''}`;
  if ($('roomSettings').dataset.html !== settings) { $('roomSettings').dataset.html = settings; $('roomSettings').innerHTML = settings; }
  $('startButton').hidden = !host; $('startButton').textContent = t('start');
  $('lobbyNote').textContent = host ? t('friendsNote') : t('waitHost');
}
function settingsHtml(s, locked, withLang) {
  const seg = (key, field, values, note = '') => `<div class="setting"><span>${esc(t(key))}</span><div class="seg" data-key="${field}">${values.map(([v, text]) => `<button data-v="${v}" class="${String(s[field]) === String(v) ? 'on' : ''}" ${locked ? 'disabled' : ''}>${esc(text)}</button>`).join('')}</div>${note ? `<small class="note">${esc(note)}</small>` : ''}</div>`;
  const timerNote = s.timer === 'quick' ? t('timerQuickNote') : s.timer === 'relaxed' ? t('timerRelaxedNote') : '';
  return seg('timer', 'timer', Object.keys(TIMERS).map(k => [k, t(`timer${k[0].toUpperCase()}${k.slice(1)}`)]), timerNote) +
    (withLang ? seg('words', 'lang', [['tr', t('turkish')], ['en', t('english')]]) : '') +
    seg('botLevel', 'skill', SKILLS.map(k => [k, t(k)]));
}
function settingFrom(button) { return { [button.closest('.seg').dataset.key]: button.dataset.v }; }
$('roomSettings').addEventListener('click', e => {
  if (e.target.closest('[data-act="shuffle"]')) { sound.tap(); request('shuffle', {}).catch(err => toast(t(err.code), 'bad')); return; }
  const b = e.target.closest('.seg button'); if (!b || b.disabled) return;
  sound.tap();
  request('settings', { settings: { ...view.room.settings, ...settingFrom(b) } }).catch(err => toast(t(err.code), 'bad'));
});
$('lobbyTeams').addEventListener('click', e => {
  const b = e.target.closest('button[data-team]'); if (!b) return;
  sound.tap();
  request('seat', { team: b.dataset.team, role: b.dataset.role }).catch(err => toast(t(err.code), 'bad'));
});
$('startButton').onclick = () => { sound.unlock(); sound.tap(); request('start', {}).catch(err => toast(t(err.code), 'bad')); };
$('copyInvite').onclick = async () => {
  const url = $('inviteUrl').value;
  if (kit) {
    const how = await kit.invite(url, { title: 'Murmur', text: t('tagline') });
    if (how === 'copied') toast(t('copied')); else if (how === 'failed') $('inviteUrl').select();
    return;
  }
  if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title: 'Murmur', text: t('tagline'), url }); return; } catch {} }
  try { await navigator.clipboard.writeText(url); toast(t('copied')); } catch { $('inviteUrl').select(); }
};

// ---------- Menu ----------
function paintMenu() {
  if ($('menu').hidden) return;
  const swatches = COLORS.map(c => `<button style="--c:${c}" data-c="${c}" class="${c === identity.color ? 'on' : ''}" aria-label="${c}"></button>`).join('');
  if ($('swatches').dataset.html !== swatches) { $('swatches').dataset.html = swatches; $('swatches').innerHTML = swatches; }
  for (const b of $('langSwitch').children) b.classList.toggle('on', b.dataset.lang === lang);
  const room = view?.room;
  // Solo: the next round's settings; a room's settings live in its lobby.
  const solo = !room || room.mode === 'solo';
  $('soloSettings').hidden = !solo;
  if (solo) { const html = settingsHtml(room ? room.settings : prefs, false, false); if ($('soloSettings').dataset.html !== html) { $('soloSettings').dataset.html = html; $('soloSettings').innerHTML = html; } }
  const box = $('accountBox');
  box.hidden = Boolean(party) || !account;
  if (!box.hidden) box.innerHTML = account.user ? `<span>${esc(t('signedIn', { name: account.user.name }))}</span><button class="link" data-account="out">${esc(t('signOut'))}</button>` : `<button class="secondary" data-account="in">${esc(t('signIn'))}</button>`;
  $('leaveRoom').hidden = !view || Boolean(party);
  $('newGame').hidden = Boolean(party);
  if (document.activeElement !== $('nameInput')) $('nameInput').value = identity.name;
  $('nameInput').placeholder = me?.name || t('name');
}
$('menuButton').onclick = () => { $('menu').hidden = !$('menu').hidden; paintMenu(); };
$('brand').onclick = () => {
  // In a party match the logo goes to the party (through the kit), like every Play game's.
  if (party && kit) { const a = kit.brand(document.createElement('a')); document.body.append(a); a.click(); a.remove(); return; }
  if (!view) return; $('menu').hidden = false; paintMenu(); };
$('closeMenu').onclick = () => { $('menu').hidden = true; };
$('menu').addEventListener('click', e => { if (e.target === $('menu')) $('menu').hidden = true; });
$('swatches').addEventListener('click', e => { const b = e.target.closest('button[data-c]'); if (!b) return; identity.color = b.dataset.c; store.set('color', identity.color); saveIdentity(); paintMenu(); });
let nameTimer;
$('nameInput').addEventListener('input', () => { clearTimeout(nameTimer); nameTimer = setTimeout(saveIdentity, 400); });
$('nameInput').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') $('nameInput').blur(); });
$('nameInput').addEventListener('blur', () => { clearTimeout(nameTimer); saveIdentity(); });
function saveIdentity() {
  const typed = $('nameInput').value;
  identity.name = cleanName(typed, '', party ? 18 : 16);
  store.set('name', identity.name);
  kit?.profile.set({ name: identity.name, color: identity.color });
  if (view) send('identity', { name: identity.name || undefined, color: identity.color });
  partyIdentity(party, { name: identity.name || me?.name, color: identity.color });
}
$('langSwitch').addEventListener('click', e => {
  const b = e.target.closest('button[data-lang]'); if (!b) return;
  lang = b.dataset.lang; t = translator(lang); store.set('lang', lang); kit?.lang.set(lang);
  prefs = { ...prefs, lang }; store.set('settings', prefs);
  boardKey = ''; paint();
});
$('soloSettings').addEventListener('click', e => {
  const b = e.target.closest('.seg button'); if (!b) return;
  sound.tap();
  prefs = { ...prefs, ...settingFrom(b) }; store.set('settings', prefs);
  if (view?.room.mode === 'solo') request('settings', { settings: { ...view.room.settings, ...settingFrom(b) } }).catch(() => {});
  paintMenu();
});
$('accountBox').addEventListener('click', e => {
  const b = e.target.closest('[data-account]'); if (!b) return;
  if (b.dataset.account === 'in') window.Wleeaf?.login(location.pathname + location.search);
  else window.Wleeaf?.logout().then(() => { account = { user: null }; paintMenu(); }).catch(() => {});
});
$('newGame').onclick = () => { leave(); };
$('leaveRoom').onclick = () => { leave(); };
function leave() {
  $('menu').hidden = true;
  voice?.leave();
  if (socket?.readyState === 1) { send('leave'); try { socket.close(1000, 'Left'); } catch {} }
  wanted = false; socket = null; seat = null; view = null; me = null; store.remove('session', true);
  history.replaceState(null, '', BASE);
  paint();
}

// ---------- Help, sound, reactions, toasts ----------
$('helpButton').onclick = () => $('helpDialog').showModal();
$('howTo').onclick = () => $('helpDialog').showModal();
$('menuHelp').onclick = () => { $('menu').hidden = true; $('helpDialog').showModal(); };
for (const id of ['closeHelp', 'gotIt']) $(id).onclick = () => { $('helpDialog').close(); store.set('helped', true); };
$('soundButton').onclick = () => { sound.setEnabled(!sound.enabled); store.set('sound', sound.enabled); kit?.sound.set(sound.enabled); paintSound(); sound.tap(); };
$('reactions').innerHTML = `<button class="react-toggle" aria-label="🙂"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5q3.5 3 7 0"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="3"/></svg></button>${REACTIONS.map(r => `<button data-r="${r}">${r}</button>`).join('')}`;
$('reactions').addEventListener('click', e => {
  if (e.target.closest('.react-toggle')) { $('reactions').classList.toggle('open'); return; }
  const b = e.target.closest('button[data-r]'); if (!b) return;
  send('react', { emoji: b.dataset.r }); $('reactions').classList.remove('open');
});
function floatReaction({ from, emoji }) {
  const p = playerById(from); if (!p || !REACTIONS.includes(emoji)) return;
  const el = document.createElement('div'); el.className = 'floater';
  el.style.left = `${15 + Math.random() * 70}%`; el.style.top = '62%';
  el.innerHTML = `${esc(emoji)}<small style="display:block;font-size:12px;text-align:center">${esc(p.name)}</small>`;
  $('floaters').append(el); setTimeout(() => el.remove(), 2300); sound.react();
}
function toast(message, kind = '') {
  const el = $('toast'); el.textContent = message; el.className = `toast ${kind}`; el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { el.hidden = true; }, 3400);
}

// ---------- Keyboard (also keys forwarded by Play's party page) ----------
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const g = view?.game; if (!g || screen() !== 'game') return;
  const n = g.words.length, cols = g.cols;
  const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
  if (move !== undefined) {
    e.preventDefault();
    let i = focusTile; for (let s = 0; s < n; s++) { i = (i + move + n) % n; if (!g.revealed[i]) break; }
    focusTile = i; const tile = $('board').children[i]; [...$('board').children].forEach((c, j) => c.tabIndex = j === i ? 0 : -1); tile?.focus();
  } else if (e.key === ' ' || e.key === 'Enter') {
    if (!(document.activeElement?.closest?.('.tile') || e.isTrusted === false)) return;
    e.preventDefault();
    if (e.key === 'Enter' && isMarked(focusTile)) reveal(focusTile); else toggleMark(focusTile);
  } else if (e.key === 'e' || e.key === 'E') { if (myMove(view) && g.phase === 'guess' && g.picks > 0) $('endTurn').click(); }
  else if (e.key === 'Escape') { $('menu').hidden = true; $('logSheet').hidden = true; }
});

// ---------- Start ----------
$('roleSwitch').addEventListener('click', e => { const b = e.target.closest('button[data-role]'); if (!b) return; soloRole = b.dataset.role; store.set('role', soloRole); sound.unlock(); sound.tap(); paintTexts(); });
$('playNow').onclick = () => { sound.unlock(); intent = { create: 'solo', settings: { ...prefs, lang }, role: soloRole }; seat = null; gone = false; connect(); paint(); };
$('playFriends').onclick = () => { sound.unlock(); intent = { create: 'room', settings: { ...prefs, lang } }; seat = null; gone = false; connect(); paint(); };
const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
if (party) { preopenGameSocket(WS_PATH); connect(); }
else if (roomParam) { if (seat?.room !== roomParam) { seat = null; intent = { join: roomParam }; } connect(); }
else if (seat) connect();
paint();
probeRoutes();
// For the browser checks (tests/browser.mjs): what the page last heard.
globalThis.__murmur = { state: () => view, voice: () => voice && { active: voice.active, peers: [...voice.peers.values()].map(p => p.pc.connectionState), speaking: [...voice.speaking] } };
