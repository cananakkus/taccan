import './fonts.css';
import './styles.css';
import './voice-duck.js';
import { PROTOCOL_VERSION, TEAMS, TIMERS, SKILLS, MAX_COUNT, COLORS, REACTIONS, cleanName, cleanColor, cleanSettings, cleanLang, DEFAULT_SETTINGS, other } from './rules.js';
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
let lang = cleanLang(params.get('lang') || store.get('lang', navLang));
let t = translator(lang);
let identity = { name: cleanName(store.get('name', ''), ''), color: cleanColor(store.get('color', COLORS[Math.floor(Math.random() * COLORS.length)])) };
let prefs = cleanSettings(store.get('settings', null), { ...DEFAULT_SETTINGS, lang });
let soloRole = store.get('role', 'listener') === 'whisperer' ? 'whisperer' : 'listener';
const sound = new Sound(store.get('sound', true) !== false);
if (party) identity = { name: cleanName(party.name, identity.name, 18), color: party.color || identity.color };
store.set('color', identity.color);

// ---------- Connection ----------
let socket = null, seat = party ? { room: party.room, token: party.token } : store.get('seat', null, true);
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
    if (!party) store.set('seat', seat, true);
    if (reply.mode === 'room' && !params.get('room')) history.replaceState(null, '', `${BASE}?room=${reply.room}`);
  }).catch(error => {
    if (error.code === 'TIMEOUT' || error.code === 'NO_SEAT') return; // the watchdog brings the socket back
    wanted = false; socket?.close(); socket = null;
    if (['ROOM_GONE', 'SEAT_GONE', 'ACCOUNT', 'ROOM_FULL'].includes(error.code)) { seat = null; store.remove('seat', true); if (params.get('room')) history.replaceState(null, '', BASE); }
    view = null; paint(); toast(t(error.code), 'bad');
  });
}
function onMessage(msg) {
  if (msg.type === 'ack') { const a = acks.get(msg.id); if (!a) return; acks.delete(msg.id); clearTimeout(a.timer); if (msg.ok) a.resolve(msg); else a.reject(msg); return; }
  if (msg.type === 'state') { receive(msg); return; }
  if (msg.type === 'error') { toast(t(msg.code), 'bad'); return; }
  if (msg.type === 'react') { floatReaction(msg); return; }
  if (msg.type === 'puzzled') { const p = view?.players.find(q => q.id === msg.by); if (p) toast(t('puzzled', { name: p.name })); return; }
  if (msg.type === 'replaced') return;
  if (msg.type === 'voice:signal') voice?.signal(msg);
  else if (msg.type === 'voice:peer_joined') voice?.peerJoined(msg.id);
  else if (msg.type === 'voice:peer_left') voice?.close(msg.id);
  else if (msg.type === 'voice:speaking') { if (voice) { if (msg.speaking) voice.speaking.add(msg.id); else voice.speaking.delete(msg.id); paintRoster(); } }
}

// ---------- Voice ----------
const voice = party ? null : new Voice({ request: (type, p) => request(type, p), send: (type, p) => send(type, p), base: BASE, me: () => me?.id, onChange: () => { paintVoice(); paintRoster(); }, onError: key => toast(t(key), 'bad') });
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
let last = null; // the previous state, to see what changed
function receive(next) {
  const prev = view;
  view = next; me = next.players.find(p => p.id === next.you) || null;
  if (prev && prev.room.round === next.room.round && prev.game && next.game) changes(prev, next);
  else if (next.game && (!prev || prev.room.round !== next.room.round)) { picking = null; pending = null; resultPeek = false; if (next.room.phase === 'playing' && prev) sound.whisper(); }
  if (next.game?.remaining !== null && next.game?.remaining !== undefined) clockAt = { end: performance.now() + next.game.remaining, total: next.game.timer * 1000, key: `${next.game.turnNo}:${next.game.phase}` };
  else clockAt = null;
  last = prev;
  paint();
}
function changes(a, b) {
  const ga = a.game, gb = b.game;
  for (let i = 0; i < gb.revealed.length; i++) {
    if (!ga.revealed[i] && gb.revealed[i]) {
      const r = gb.revealed[i];
      revealFx(i, r.kind, r.team);
      if (pending === i) pending = null;
      if (picking === i) picking = null;
    }
  }
  if (gb.whisper && (!ga.whisper || ga.turnNo !== gb.turnNo || ga.whisper.word !== gb.whisper.word)) { sound.whisper(); picking = null; }
  if (ga.turnNo !== gb.turnNo) { picking = null; if (myMove(b)) setTimeout(() => sound.yourTurn(), 500); }
  else if (ga.phase !== gb.phase && myMove(b)) sound.yourTurn();
  if (ga.phase !== 'over' && gb.phase === 'over') setTimeout(() => finishFx(b), 900);
}
const myMove = s => {
  const p = s.players.find(q => q.id === s.you), g = s.game;
  return p && g && g.phase !== 'over' && g.turn === p.team && ((g.phase === 'whisper' && p.role === 'whisperer') || (g.phase === 'guess' && p.role === 'listener'));
};

// ---------- Painting ----------
const SVG = {
  sun: '<svg viewBox="0 0 40 40"><g fill="currentColor"><circle cx="20" cy="20" r="8.5"/><g stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M20 3v5M20 32v5M3 20h5M32 20h5M8 8l3.5 3.5M28.5 28.5L32 32M8 32l3.5-3.5M28.5 11.5L32 8"/></g></g></svg>',
  moon: '<svg viewBox="0 0 40 40"><path fill="currentColor" d="M26 5a15 15 0 1 0 9 26.5A12.5 12.5 0 0 1 26 5z"/></svg>',
  cloud: '<svg viewBox="0 0 40 40"><path fill="currentColor" d="M12 31a7 7 0 0 1-.8-14 9.5 9.5 0 0 1 18.3-1.7A7.5 7.5 0 0 1 29 31z"/></svg>',
  eclipse: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="13" fill="none" stroke="#ffcf6b" stroke-width="3"/><circle cx="20" cy="20" r="10.5" fill="#000"/></svg>',
  whisper: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10h3M9 6q3 4 0 8M13 3q5 7 0 14"/></svg>',
  bot: '<svg viewBox="0 0 20 20"><rect x="4" y="6" width="12" height="10" rx="3" fill="#1b1630"/><circle cx="8" cy="11" r="1.6" fill="#fff"/><circle cx="12" cy="11" r="1.6" fill="#fff"/><path d="M10 3v3" stroke="#1b1630" stroke-width="2"/></svg>',
};
const teamName = team => t(team);
const playerById = id => view?.players.find(p => p.id === id);
const avatar = p => `<i class="avatar${p.bot ? ' bot' : ''}" style="--c:${esc(p.color)}">${p.bot ? SVG.bot : esc([...(p.name || '?')][0].toLocaleUpperCase(lang))}</i>`;

function screen() {
  if (!view) return 'home';
  if (view.room.phase === 'lobby' && view.room.mode !== 'party') return 'lobby';
  return view.game ? 'game' : 'lobby';
}
function paint() {
  const s = party && !view ? 'game' : screen();
  const app = $('app');
  app.dataset.screen = s;
  app.dataset.turn = view?.game ? (view.game.phase === 'over' ? (view.game.winner || 'sun') : view.game.turn) : '';
  $('home').hidden = s !== 'home'; $('lobby').hidden = s !== 'lobby'; $('game').hidden = s !== 'game';
  paintTexts();
  paintNet();
  paintScore();
  paintVoice();
  if (s === 'lobby') paintLobby();
  if (s === 'game' && view?.game) { paintTurn(); paintBoard(); paintActions(); paintRoster(); }
  paintResult();
  paintMenu();
  $('reactions').hidden = !(view && view.room.mode !== 'solo' && s === 'game');
}
function paintTexts() {
  document.documentElement.lang = lang;
  $('tagline').textContent = t('tagline'); $('playNow').textContent = t('playNow'); $('playFriends').textContent = t('playFriends');
  $('soloNote').textContent = t('soloNote'); $('friendsNote').textContent = t('friendsNote'); $('howTo').textContent = t('howTo');
  $('roleGuess').textContent = t('iGuess'); $('roleWhisper').textContent = t('iWhisper');
  for (const b of $('roleSwitch').children) b.setAttribute('aria-checked', String(b.dataset.role === soloRole));
  $('helpTitle').textContent = t('help'); $('helpBody').innerHTML = t('helpHtml'); $('keysHelp').textContent = t('keysHelp'); $('gotIt').textContent = t('gotIt');
  $('menuTitle').textContent = t('menu'); $('nameLabel').textContent = t('name'); $('colourLabel').textContent = t('colour'); $('langLabel').textContent = t('language');
  $('newGame').textContent = t('newGame'); $('menuHelp').textContent = t('howTo'); $('leaveRoom').textContent = t('leave');
  $('endTurn').textContent = t('endTurn'); $('whisperSend').textContent = t('whisperSend'); $('whisperInput').placeholder = t('whisperPlaceholder');
  $('inviteTitle').textContent = t('invite'); $('copyInvite').textContent = navigator.share && matchMedia('(pointer: coarse)').matches ? t('share') : t('copy');
  const label = (id, key) => { $(id).title = t(key); $(id).setAttribute('aria-label', t(key)); };
  label('helpButton', 'help'); label('menuButton', 'menu'); label('closeMenu', 'close'); label('closeHelp', 'close');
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

function paintScore() {
  const g = view?.game, el = $('score');
  el.hidden = !g || screen() !== 'game';
  if (el.hidden) return;
  const pill = team => {
    const total = g.total[team], found = g.found[team];
    const dots = total <= 9 ? `<span class="dots">${Array.from({ length: total }, (_, i) => `<i class="${i < found ? 'on' : ''}"></i>`).join('')}</span>` : `${found}/${total}`;
    return `${SVG[team]}${dots}`;
  };
  $('scoreSun').innerHTML = pill('sun'); $('scoreMoon').innerHTML = pill('moon');
  $('scoreSun').classList.toggle('active', g.phase !== 'over' && g.turn === 'sun'); $('scoreMoon').classList.toggle('active', g.phase !== 'over' && g.turn === 'moon');
  $('scoreSun').setAttribute('aria-label', `${t('sun')} ${g.found.sun}/${g.total.sun}`); $('scoreMoon').setAttribute('aria-label', `${t('moon')} ${g.found.moon}/${g.total.moon}`);
}

// The clock: a ring that empties over the whisper or the guessing turn.
let clockAt = null, lastSecond = -1;
function tickClock() {
  const el = $('clock');
  if (!clockAt || !view?.game || view.game.phase === 'over' || screen() !== 'game') { el.hidden = true; return; }
  el.hidden = false;
  const left = Math.max(0, clockAt.end - performance.now()), secs = Math.ceil(left / 1000);
  $('clockRing').style.strokeDashoffset = String(94.25 * (1 - left / Math.max(1, clockAt.total)));
  $('clockText').textContent = secs;
  el.classList.toggle('low', secs <= 10);
  if (secs !== lastSecond) { lastSecond = secs; if (secs <= 5 && secs > 0 && me && view.game.turn === me.team) sound.tick(secs <= 3); }
}
setInterval(tickClock, 200);

function paintTurn() {
  const g = view.game, el = $('turn'), text = $('turnText');
  let line = '', you = false, dots = false;
  const whisperer = view.players.find(p => p.team === g.turn && p.role === 'whisperer');
  if (g.phase === 'over') line = g.winner ? t('teamWins', { team: teamName(g.winner) }) : t('draw');
  else if (g.phase === 'whisper') {
    if (me && me.team === g.turn && me.role === 'whisperer') { line = t('yourWhisper'); you = true; }
    else if (me && me.team === g.turn) { line = t('waitWhisper', { name: whisperer?.name || '' }); dots = true; line = line.replace(/…$/, ''); }
    else { line = t('waitOtherWhisper', { team: teamName(g.turn) }).replace(/…$/, ''); dots = true; }
  } else {
    const w = g.whisper || { word: '', count: 0 };
    if (me && me.team === g.turn && me.role === 'listener') {
      you = true;
      line = picking !== null && picking !== undefined ? t('tapAgain', { word: g.words[picking] }) : g.picks >= w.count ? t('yourGuessMore') : t('yourGuess', { word: w.word, count: w.count });
    } else if (me && me.team === g.turn) line = t('waitTeamGuess', { word: w.word, count: w.count });
    else line = t('waitOtherGuess', { team: teamName(g.turn), word: w.word, count: w.count });
  }
  el.classList.toggle('you', you);
  text.innerHTML = `${esc(line)}${dots ? '<span class="dots"></span>' : ''}`;
  // The whisper card
  const card = $('whisperCard');
  card.hidden = !(g.phase === 'guess' && g.whisper);
  if (!card.hidden) {
    const key = `${g.turnNo}:${g.whisper.word}`;
    if (card.dataset.key !== key) { card.dataset.key = key; card.style.animation = 'none'; void card.offsetWidth; card.style.animation = ''; }
    $('whisperTeam').innerHTML = SVG[g.turn]; $('whisperTeam').style.color = g.turn === 'sun' ? 'var(--sun)' : 'var(--moon)';
    $('whisperWord').textContent = g.whisper.word; $('whisperCount').textContent = g.whisper.count;
    const total = g.whisper.count + 1;
    $('guessLeft').innerHTML = Array.from({ length: total }, (_, i) => `<i class="${i < g.picks ? 'used' : ''}"></i>`).join('');
    $('guessLeft').title = t('guessesLeft', { n: g.guessesLeft });
  }
}

// ---------- The board ----------
let picking = null, pending = null, focusTile = 0, boardKey = '';
function paintBoard() {
  const g = view.game, board = $('board');
  const key = `${view.room.round}:${g.words.join(',')}`;
  board.classList.toggle('classic', g.cols === 5);
  board.classList.toggle('over', g.phase === 'over');
  if (key !== boardKey) {
    boardKey = key;
    board.innerHTML = g.words.map((w, i) => `<div class="tile" role="gridcell" data-i="${i}" tabindex="${i === 0 ? 0 : -1}" style="--len:${Math.max(5, [...w].length)}"><span class="glyph"></span><span class="word">${esc(w)}</span><span class="marks"></span></div>`).join('');
  }
  const canPick = myMove(view) && g.phase === 'guess';
  const pointers = view.pointers || {};
  [...board.children].forEach((tile, i) => {
    const r = g.revealed[i], k = g.key?.[i];
    tile.classList.toggle('shown', Boolean(r));
    for (const kind of ['sun', 'moon', 'cloud', 'eclipse']) {
      tile.classList.toggle(kind, r?.kind === kind);
      tile.classList.toggle(`key-${kind}`, !r && k === kind);
    }
    const glyphKind = r?.kind || null;
    const glyph = tile.querySelector('.glyph');
    if (glyph.dataset.kind !== (glyphKind || '')) { glyph.dataset.kind = glyphKind || ''; glyph.innerHTML = glyphKind ? SVG[glyphKind] : ''; }
    let corner = tile.querySelector('.corner');
    if (!r && k) { if (!corner) { corner = document.createElement('span'); corner.className = 'corner'; tile.append(corner); } if (corner.dataset.k !== k) { corner.dataset.k = k; corner.innerHTML = SVG[k]; corner.style.color = k === 'sun' ? 'var(--sun)' : k === 'moon' ? 'var(--moon)' : k === 'cloud' ? '#8b94a7' : '#000'; } }
    else corner?.remove();
    const can = canPick && !r;
    tile.classList.toggle('can', can);
    tile.classList.toggle('mine', can && picking === i);
    tile.dataset.again = can && picking === i ? (lang === 'tr' ? 'bir daha dokun' : 'tap again') : '';
    const marks = (pointers[i] || []).filter(id => !(id === me?.id && picking !== i));
    tile.classList.toggle('pointed', !r && marks.length > 0 && picking !== i);
    tile.classList.toggle('pending', pending === i);
    const html = marks.map(id => playerById(id)).filter(Boolean).map(avatar).join('');
    const m = tile.querySelector('.marks'); if (m.dataset.html !== html) { m.dataset.html = html; m.innerHTML = html; }
    tile.setAttribute('aria-label', `${g.words[i]}${r ? `, ${t(r.kind)}` : k ? `, ${t(k)}` : ''}`);
  });
  fitWords();
}
// A long word in wide letters can still be wider than its tile: shrink just that word.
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
// Measured before the tile font arrived: measure again once it has.
document.fonts?.addEventListener?.('loadingdone', () => { for (const w of document.querySelectorAll('#board .word')) w.dataset.fit = ''; if (view?.game) fitWords(); });
$('board').addEventListener('click', e => {
  const tile = e.target.closest('.tile'); if (!tile) return;
  tapTile(Number(tile.dataset.i));
});
function tapTile(i) {
  sound.unlock();
  const g = view?.game; if (!g) return;
  focusTile = i;
  if (!(myMove(view) && g.phase === 'guess') || g.revealed[i]) { return; }
  if (picking === i) {
    pending = i; picking = null; paintBoard();
    request('pick', { tile: i, turn: g.turnNo }).catch(error => { pending = null; paint(); if (error.code !== 'STALE') toast(t(error.code), 'bad'); });
    sound.tap();
  } else {
    picking = i; sound.point(); paintBoard(); paintTurn();
    send('point', { tile: i });
  }
}
function revealFx(i, kind, team) {
  const tile = $('board').children[i]; if (!tile) return;
  tile.classList.remove('flip'); void tile.offsetWidth; tile.classList.add('flip');
  const mine = me && team === me.team;
  sound.reveal(kind, kind === team);
  const flash = $('flash');
  flash.className = `flash ${kind}`; flash.hidden = false;
  flash.innerHTML = `<b>${esc(kind === 'sun' ? t('revealSun') : kind === 'moon' ? t('revealMoon') : kind === 'cloud' ? t('revealCloud') : t('revealEclipse'))}</b>`;
  clearTimeout(revealFx.timer); revealFx.timer = setTimeout(() => { flash.hidden = true; }, 1300);
  if (kind === 'eclipse') { $('app').classList.remove('eclipsed'); void $('app').offsetWidth; $('app').classList.add('eclipsed'); setTimeout(() => $('app').classList.remove('eclipsed'), 1700); }
  if (navigator.vibrate && mine) try { navigator.vibrate(kind === 'eclipse' ? [80, 60, 120] : kind === team ? 25 : [20, 40, 20]); } catch {}
}

// ---------- Under the board ----------
let count = 1;
function paintActions() {
  const g = view.game;
  const whispering = myMove(view) && g.phase === 'whisper';
  const form = $('whisperForm');
  if (form.hidden && whispering) { count = 1; setTimeout(() => { if (matchMedia('(pointer: fine)').matches) $('whisperInput').focus(); }, 50); }
  form.hidden = !whispering;
  if (whispering) {
    const counts = $('counts');
    const html = `<span>${esc(t('count'))}</span>${Array.from({ length: MAX_COUNT }, (_, i) => `<button type="button" role="radio" data-n="${i + 1}" class="${count === i + 1 ? 'on' : ''}" aria-checked="${count === i + 1}">${i + 1}</button>`).join('')}`;
    if (counts.dataset.html !== html) { counts.dataset.html = html; counts.innerHTML = html; }
  }
  const guessing = myMove(view) && g.phase === 'guess';
  $('guessBar').hidden = !guessing;
  if (guessing) { $('endTurn').disabled = g.picks === 0; $('guessHint').textContent = g.picks === 0 ? t('pointHint') : t('guessesLeft', { n: g.guessesLeft }); }
}
$('counts').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (!b) return; count = Number(b.dataset.n); sound.tap(); paintActions(); });
let whisperBusy = false;
$('whisperForm').addEventListener('submit', e => {
  e.preventDefault(); sound.unlock();
  const word = $('whisperInput').value.trim();
  if (!word || /\s/.test(word)) { toast(t('ONE_WORD'), 'bad'); return; }
  if (whisperBusy) return; whisperBusy = true; $('whisperSend').disabled = true;
  request('whisper', { word, count }).then(() => { $('whisperInput').value = ''; $('whisperInput').blur(); })
    .catch(error => toast(t(error.code), 'bad')).finally(() => { whisperBusy = false; $('whisperSend').disabled = false; });
});
$('endTurn').onclick = () => { sound.tap(); const g = view?.game; if (!g) return; request('pass', { turn: g.turnNo }).catch(error => { if (error.code !== 'STALE') toast(t(error.code), 'bad'); }); picking = null; };

function paintRoster() {
  if (!view?.game) return;
  const g = view.game, el = $('roster');
  const actor = g.phase === 'over' ? null : g.phase === 'whisper' ? 'whisperer' : 'listener';
  const html = TEAMS.flatMap(team => view.players.filter(p => p.team === team).sort((a, b) => (a.role === 'whisperer' ? -1 : 1) - (b.role === 'whisperer' ? -1 : 1)).map(p => {
    const speaking = voice?.speaking.has(p.id);
    const acting = actor && g.turn === p.team && p.role === actor;
    return `<span class="chip ${team}${p.connected ? '' : ' off'}${speaking ? ' speaking' : ''}${acting ? ' acting' : ''}" title="${esc(p.role === 'whisperer' ? t('whisperer') : t('listener'))}">${avatar(p)}<span>${esc(p.name)}${p.id === me?.id ? ` (${esc(t('you'))})` : ''}</span>${p.role === 'whisperer' ? `<i class="role">${SVG.whisper}</i>` : ''}</span>`;
  })).join('');
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
}

// ---------- Result ----------
let resultPeek = false, resultShownFor = null;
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
  $('resultMark').innerHTML = g.winner ? SVG[g.winner] : SVG.cloud;
  $('resultMark').style.color = g.winner === 'sun' ? 'var(--sun)' : g.winner === 'moon' ? 'var(--moon)' : 'var(--cloud)';
  const title = !g.winner ? t('draw') : mine ? (won ? t('youWin') : t('youLose')) : t('teamWins', { team: teamName(g.winner) });
  $('resultTitle').textContent = title; $('resultTitle').className = g.winner || '';
  const why = g.reason === 'found' ? t('whyFound', { team: teamName(g.winner) }) : g.reason === 'eclipse' ? (won ? t('whyEclipseThem') : t('whyEclipse')) : g.reason === 'turns' ? t('whyTurns') : g.reason === 'abandoned' ? t('whyAbandoned') : g.reason === 'forfeit' ? t('whyForfeit') : '';
  $('resultWhy').textContent = why;
  const tally = view.room.tally;
  $('tally').innerHTML = view.room.round > 1 || tally.sun + tally.moon > 1 ? `<span class="sun">${SVG.sun}${tally.sun}</span><span class="moon">${SVG.moon}${tally.moon}</span>` : '';
  const actions = $('resultActions'), mode = view.room.mode, host = view.room.host === me?.id;
  let html = '';
  if (mode === 'solo') {
    html = `<button class="primary big" data-act="again">${esc(t('playAgain'))}</button><button class="secondary" data-act="swap">${esc(me?.role === 'whisperer' ? t('nextGuess') : t('nextWhisper'))}</button>`;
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
  if (act === 'swap') { soloRole = me?.role === 'whisperer' ? 'listener' : 'whisperer'; store.set('role', soloRole); request('start', { role: soloRole }).catch(err => toast(t(err.code), 'bad')); }
  if (act === 'rematch-now') request('start', {}).catch(err => toast(t(err.code), 'bad'));
  if (act === 'rematch') request('rematch', {}).catch(err => toast(t(err.code), 'bad'));
  if (act === 'lobby') request('lobby', {}).catch(err => toast(t(err.code), 'bad'));
});
function confetti(team) {
  const box = $('floaters'), colors = team === 'sun' ? ['#ffd36a', '#f6a63a', '#fff1c9'] : ['#b9c1ff', '#8291ff', '#e9ecff'];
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
    const w = view.players.find(p => p.team === side && p.role === 'whisperer');
    const ls = view.players.filter(p => p.team === side && p.role === 'listener');
    const row = p => `<div class="seat">${avatar(p)}<span>${esc(p.name)}${p.id === me?.id ? ` (${esc(t('you'))})` : ''}</span>${p.id === room.host ? `<span class="tag">${esc(t('host'))}</span>` : !p.connected ? `<span class="tag">${esc(t('away'))}</span>` : ''}</div>`;
    const canW = !w && !(me?.team === side && me?.role === 'whisperer');
    const canL = !(me?.team === side && me?.role === 'listener');
    return `<div class="team-card ${side}"><h3>${SVG[side]}${esc(t(`${side}Team`))}</h3>
      <div class="seat-label">${esc(t('whisperer'))}</div>${w ? row(w) : `<div class="seat empty">${esc(t('emptyBot'))}</div>`}${canW ? `<button class="seat join" data-team="${side}" data-role="whisperer">${esc(t('sitWhisper'))}</button>` : ''}
      <div class="seat-label">${esc(t('listeners'))}</div>${ls.map(row).join('') || `<div class="seat empty">${esc(t('emptyBot'))}</div>`}${canL ? `<button class="seat join" data-team="${side}" data-role="listener">${esc(t('sitListen'))}</button>` : ''}</div>`;
  };
  const teams = team('sun') + team('moon');
  if ($('lobbyTeams').dataset.html !== teams) { $('lobbyTeams').dataset.html = teams; $('lobbyTeams').innerHTML = teams; }
  const settings = settingsHtml(room.settings, !host, true);
  if ($('roomSettings').dataset.html !== settings) { $('roomSettings').dataset.html = settings; $('roomSettings').innerHTML = settings; }
  $('startButton').hidden = !host; $('startButton').textContent = t('start');
  $('lobbyNote').textContent = host ? t('friendsNote') : t('waitHost');
}
function settingsHtml(s, locked, withLang) {
  const seg = (key, values, label) => `<div class="setting"><span>${esc(t(key))}</span><div class="seg" data-key="${key}">${values.map(([v, text]) => `<button data-v="${v}" class="${String(s[{ board: 'size', timer: 'timer', words: 'lang', botLevel: 'skill' }[key]]) === String(v) ? 'on' : ''}" ${locked ? 'disabled' : ''}>${esc(text)}</button>`).join('')}</div></div>`;
  return seg('board', [['quick', t('quick')], ['classic', t('classic')]]) +
    seg('timer', TIMERS.map(n => [n, n ? t('secs', { n }) : t('off')])) +
    (withLang ? seg('words', [['tr', t('turkish')], ['en', t('english')]]) : '') +
    seg('botLevel', SKILLS.map(k => [k, t(k)]));
}
function settingFrom(button) {
  const key = button.closest('.seg').dataset.key, v = button.dataset.v;
  return { board: { size: v }, timer: { timer: Number(v) }, words: { lang: v }, botLevel: { skill: v } }[key];
}
$('roomSettings').addEventListener('click', e => {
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
$('brand').onclick = () => { if (!view) return; $('menu').hidden = false; paintMenu(); };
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
  if (view) send('identity', { name: identity.name || undefined, color: identity.color });
  partyIdentity(party, { name: identity.name || me?.name, color: identity.color });
}
$('langSwitch').addEventListener('click', e => {
  const b = e.target.closest('button[data-lang]'); if (!b) return;
  lang = b.dataset.lang; t = translator(lang); store.set('lang', lang);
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
  wanted = false; socket = null; seat = null; view = null; me = null; store.remove('seat', true);
  history.replaceState(null, '', BASE);
  paint();
}

// ---------- Help, sound, reactions, toasts ----------
$('helpButton').onclick = () => $('helpDialog').showModal();
$('howTo').onclick = () => $('helpDialog').showModal();
$('menuHelp').onclick = () => { $('menu').hidden = true; $('helpDialog').showModal(); };
for (const id of ['closeHelp', 'gotIt']) $(id).onclick = () => { $('helpDialog').close(); store.set('helped', true); };
$('soundButton').onclick = () => { sound.setEnabled(!sound.enabled); store.set('sound', sound.enabled); paintSound(); sound.tap(); };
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
  } else if (e.key === ' ' || e.key === 'Enter') { if (document.activeElement?.closest?.('.tile') || e.isTrusted === false) { e.preventDefault(); tapTile(focusTile); } }
  else if (e.key === 'e' || e.key === 'E') { if (myMove(view) && g.phase === 'guess' && g.picks > 0) $('endTurn').click(); }
  else if (e.key === 'Escape') { picking = null; paintBoard(); $('menu').hidden = true; }
});

// ---------- Stars ----------
function stars() {
  const c = $('stars'), dpr = Math.min(2, devicePixelRatio || 1), w = innerWidth, h = innerHeight;
  c.width = w * dpr; c.height = h * dpr;
  const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
  let x = 7; const r = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  for (let i = 0; i < Math.round(w * h / 5000); i++) { ctx.globalAlpha = 0.2 + r() * 0.6; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(r() * w, r() * h, r() * 1.3 + 0.2, 0, Math.PI * 2); ctx.fill(); }
}
stars(); addEventListener('resize', () => { clearTimeout(stars.t); stars.t = setTimeout(stars, 200); });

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
