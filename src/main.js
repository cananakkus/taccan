import './styles.css';
import './voice-duck.js';
import { PROTOCOL_VERSION, TEAMS, TIMERS, clockOf, SKILLS, COUNTS, UNLIMITED, COLORS, STICKERS, LINES, MAX_TEAM, cleanName, cleanColor, cleanSettings, cleanLang, DEFAULT_SETTINGS, other } from './rules.js';
import { translator } from './i18n.js';
import { fold, clash, isWord } from './words.js';
import { Sound, pitchOf } from './sound.js';
import { Voice } from './voice.js';
import { bird, ICON, KEY, STICKER, portrait, small, large, stand } from './art.js';
import { hover, clearFlyers, speech, toss, rays, makeRoom, resettle, toTray, ring, flock } from './fx.js';
import { openGameSocket, preopenGameSocket, probeRoutes } from './net-route.js';
import { watchSocket } from './net-watchdog.js';
import { NetQuality } from './net-quality.js';
import { partySeat, partyIdentity } from './party-client.js';

const party = await partySeat('murmur');
const BASE = location.pathname.replace(/[^/]*$/, '');
const WS_PATH = `${BASE}ws`;
const params = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Writes a piece of the page only when it has changed.
const html = (el, text) => { if (el.__html !== text) { el.__html = text; el.innerHTML = text; return true; } return false; };
// Storage can be unavailable (private modes, blocked cookies); play goes on without it.
const store = {
  get(key, fallback, session = false) { try { const v = (session ? sessionStorage : localStorage).getItem(`murmur.${key}`); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value, session = false) { try { (session ? sessionStorage : localStorage).setItem(`murmur.${key}`, JSON.stringify(value)); } catch {} },
  remove(key, session = false) { try { (session ? sessionStorage : localStorage).removeItem(`murmur.${key}`); } catch {} },
};

// ---------- Preferences ----------
// Play-wide settings (play/docs/game-standard.md): name, colour, language and sound are shared by
// every game on Play through the kit; without it (local development) the game keeps its own.
const kit = window.PlayKit;
const navLang = (navigator.language || 'tr').toLowerCase().startsWith('en') ? 'en' : 'tr';
let lang = cleanLang(kit ? kit.lang.get(['en', 'tr'], { fallback: 'tr' }) : params.get('lang') || store.get('lang', navLang));
let t = translator(lang);
const nearest = c => (COLORS.includes(c) ? c : kit ? cleanColor(kit.nearestColor(c, COLORS)) : COLORS[0]);
let identity = { name: cleanName(store.get('name', ''), ''), color: store.get('color2', COLORS[Math.floor(Math.random() * COLORS.length)]) };
let prefs = cleanSettings(store.get('settings', null), { ...DEFAULT_SETTINGS, lang });
let roomTimer = store.get('roomTimer', 'normal');
let soloRole = store.get('role', 'guesser') === 'giver' ? 'giver' : 'guesser';
const sound = new Sound(kit ? kit.sound.get(store.get('sound', true) !== false) : store.get('sound', true) !== false);
if (kit) {
  kit.profile.adopt({ name: identity.name });
  const p = kit.profile.get();
  if (p.name) identity.name = cleanName(p.name, '');
  if (p.color) identity.color = nearest(p.color);
}
if (party) identity = { name: cleanName(party.name, identity.name, 18), color: nearest(party.color || identity.color) };
store.set('color2', identity.color);
const touch = matchMedia('(pointer: coarse)');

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
const complain = error => { const text = t(error?.code || 'UNKNOWN'); if (error?.code !== 'STALE' && text) toast(text); };
const ask = (type, payload) => request(type, payload).catch(complain);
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
    socket = null; me = null; dropCard();
    for (const [, a] of acks) { clearTimeout(a.timer); a.reject({ code: 'NO_SEAT' }); } acks.clear();
    voice?.leave(false);
    if (e.code === 4000) { wanted = false; gone = true; paint(); toast(t('replaced')); return; }
    if (e.code === 4001) { wanted = false; gone = true; paint(); return; }
    paintNet();
    if (wanted) setTimeout(() => { if (wanted && !socket) connect(); }, 600);
  };
}
const dog = watchSocket({ socket: () => socket, active: () => wanted, reconnect: () => connect(), ping: () => send('ping', { t: Date.now() }) });
// How good the line is: a small ping every two seconds, a figure in the menu, and a mark on the
// menu button only while the line is bad.
const quality = new NetQuality(); let slow = false;
setInterval(() => {
  if (socket?.readyState !== 1 || document.hidden) return;
  const p = quality.ping(); if (p) send('ping', { t: p.id });
  const { rtt } = quality.summary(), now = rtt !== null && rtt > (slow ? 500 : 700);
  $('menuNet').textContent = rtt === null ? '' : t('line', { ms: rtt }); $('menuNet').classList.toggle('poor', now);
  if (now !== slow) { slow = now; $('menuButton').classList.toggle('poor', slow); }
}, 500);
function hello() {
  const base = { v: PROTOCOL_VERSION, name: identity.name, color: identity.color, lang };
  const body = seat ? { ...base, room: seat.room, token: seat.token } : intent?.create ? { ...base, create: intent.create, settings: intent.settings, role: intent.role } : intent?.join ? { ...base, room: intent.join } : null;
  if (!body) { wanted = false; socket?.close(); paint(); return; }
  request('hello', body).then(reply => {
    seat = { room: reply.room, token: reply.token }; intent = null;
    if (!party) store.set('session', seat, true);
    if (reply.mode === 'room' && !new URLSearchParams(location.search).get('room')) history.replaceState(null, '', `${BASE}?room=${reply.room}`);
  }).catch(error => {
    if (error.code === 'TIMEOUT' || error.code === 'NO_SEAT') return; // the watchdog brings the socket back
    wanted = false; socket?.close(); socket = null;
    if (['ROOM_GONE', 'SEAT_EXPIRED', 'ACCOUNT', 'ROOM_FULL'].includes(error.code)) { seat = null; store.remove('session', true); if (location.search.includes('room=')) history.replaceState(null, '', BASE); }
    view = null; paint(); complain(error);
  });
}
function onMessage(msg) {
  if (msg.type === 'ack') { const a = acks.get(msg.id); if (!a) return; acks.delete(msg.id); clearTimeout(a.timer); if (msg.ok) a.resolve(msg); else a.reject(msg); return; }
  if (msg.type === 'state') { receive(msg); return; }
  if (msg.type === 'pong') { quality.pong(msg.t); return; }
  if (msg.type === 'error') { complain(msg); return; }
  if (msg.type === 'look') { onLook(msg); return; }
  if (msg.type === 'lift') { onLift(msg); return; }
  if (msg.type === 'say') { onSay(msg); return; }
  if (msg.type === 'throw') { onThrow(msg); return; }
  if (msg.type === 'unready') { toast(t('unready', { word: up(msg.word) })); draft.open = true; paintDock(); return; }
  if (msg.type === 'voice:signal') voice?.signal(msg);
  else if (msg.type === 'voice:peer_joined') voice?.peerJoined(msg.id);
  else if (msg.type === 'voice:peer_left') voice?.close(msg.id);
  else if (msg.type === 'voice:speaking') { if (voice) { if (msg.speaking) voice.speaking.add(msg.id); else voice.speaking.delete(msg.id); paintSides(); } }
}

// ---------- Voice ----------
const voice = party ? null : new Voice({ request: (type, p) => request(type, p), send: (type, p) => send(type, p), base: BASE, me: () => me?.id, onChange: () => { paintTools(); paintSides(); }, onError: key => toast(t(key)) });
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
// After a card turns, the table waits a moment before it changes hands: `held` is what the banner
// says meanwhile, beside the clue that is still being played.
let held = null, heldTimer = null;
function hold(text, kind, ms, turn, clue = null, note = '') { held = { text, kind, turn, clue, note, until: performance.now() + ms }; clearTimeout(heldTimer); heldTimer = setTimeout(() => { held = null; if (view) paint(); }, ms); }
function receive(next) {
  const prev = view;
  view = next; me = next.players.find(p => p.id === next.you) || null;
  const g = next.game;
  // The clue kept ready has been said: its cards, word and number are done with.
  if (prev?.ready?.mine && !next.ready?.mine && g?.clue && g.clue.by === next.you) draft.clear();
  if (prev?.game && g && prev.room.round === next.room.round) changes(prev, next);
  else if (g) {
    clearTimeout(heldTimer); held = null; markWant.clear(); sent = null; dropCard(); clearFlyers(); draft.clear(); lit = null; loadArt(g);
    if (next.room.phase === 'playing' && g.log.length === 0) { dealing = true; setTimeout(() => { dealing = false; $('board').classList.remove('deal'); }, 1200); sound.play('flip', { gain: 0.6 }); hold(t('starts', { team: t(g.first) }), `${g.first}-card`, 1500, g.first); }
  }
  for (const [tile, on] of markWant) if (serverMarked(tile) === on) markWant.delete(tile);
  clockAt = g?.remaining !== null && g?.remaining !== undefined ? { end: performance.now() + g.remaining, total: g.span || g.remaining } : null;
  paint();
}
function changes(a, b) {
  const ga = a.game, gb = b.game, turned = gb.revealed.map((r, i) => (r && !ga.revealed[i] ? i : -1)).filter(i => i >= 0);
  // Others' marks chirp, each bird at its own pitch.
  for (const [tile, ids] of Object.entries(b.marks)) for (const id of ids) if (id !== b.you && !a.marks[tile]?.includes(id)) { hover(id, null); sound.play('chirp', { rate: pitchOf(COLORS.indexOf(playerById(id)?.color)), gain: 0.8, pan: panOf(tile) }); }
  const said = ga.clue && { ...ga.clue, picks: ga.picks + turned.length, total: ga.guessesLeft === null ? 0 : ga.guessesLeft + ga.picks }, note = turned.length ? planNote(gb, turned[0]) : '';
  if (turned.length) turned.forEach((i, n) => setTimeout(() => turnFx(i, gb, b), n * 160));
  if (ga.turnNo !== gb.turnNo || gb.phase === 'over') { clearFlyers(); dropCard(); markWant.clear(); sent = null; }
  if (ga.phase !== 'over' && gb.phase === 'over') {
    const cat = gb.reason === 'cat';
    hold(cat ? t('saidCat') : verdict(gb, turned[0], b)[0], cat ? 'cat-card' : `${gb.winner || 'neutral'}-card`, cat ? 3100 : 1500, ga.turn, said, note);
    if (cat) setTimeout(catFx, 640);
    setTimeout(() => finishFx(b), cat ? 3200 : 1300);
  } else if (ga.turnNo !== gb.turnNo) {
    const why = gb.log.at(-1)?.turnNo === ga.turnNo ? gb.log.at(-1).end : gb.log.findLast?.(e => e.turnNo === ga.turnNo)?.end;
    const [text, kind] = turned.length ? verdict(gb, turned[0], b) : [why === 'time' ? t('saidTime') : t('saidPass', { team: t(ga.turn) }), ''];
    hold(text, kind, turned.length ? 1350 : 800, ga.turn, said);
    setTimeout(() => { sound.play(myMove(view) || me?.team === view?.game?.turn ? 'turn' : 'pass'); }, turned.length ? 1300 : 750);
  } else if (turned.length) hold(...verdict(gb, turned[0], b), note ? 1250 : 850, ga.turn, said, note);
  if (gb.clue && (!ga.clue || ga.turnNo !== gb.turnNo)) setTimeout(() => sound.play('clue'), Math.max(0, (held?.until || 0) - performance.now()));
  // The resting clue giver is told when it is time to have the next clue ready.
  if (gb.clue && !ga.clue && me?.role === 'giver' && gb.turn !== me.team && !b.ready?.mine && !$('clueInput').value) { const f = $('clueForm'); f.classList.remove('call'); void f.offsetWidth; f.classList.add('call'); sound.play('chirp', { gain: 0.7 }); }
  if (gb.phase === 'guess' && gb.picks > ga.picks && gb.clock?.bonus && ga.turnNo === gb.turnNo) bonusAt = performance.now();
}
function verdict(g, i, s) {
  const r = g.revealed[i]; if (!r) return [t('saidTime'), ''];
  const kind = `${r.kind}-card`;
  if (r.kind === r.team) return [r.team === s.players.find(p => p.id === s.you)?.team ? t('saidOwn') : t('saidOwnOther', { team: t(r.team) }), kind];
  return [r.kind === 'neutral' ? t('saidNeutral') : r.kind === 'cat' ? t('saidCat') : t('saidOther', { team: t(r.kind) }), kind];
}
// A right card that somebody had marked while the others played: that is said, with their name.
function planNote(g, i) { const r = g.revealed[i], names = (r?.planned || []).map(id => playerById(id)?.name).filter(Boolean); return names.length ? t('planned', { name: names.slice(0, 2).join(', ') }) : ''; }
// The own team's last clue that still has cards out: what a resting guesser can look for.
function openClue(g, team) { const e = g.log.findLast?.(x => x.team === team && x.word && typeof x.count === 'number' && x.turnNo !== g.turnNo && x.picks.filter(i => g.revealed[i]?.kind === team).length < x.count); return e && { word: e.word, n: e.count - e.picks.filter(i => g.revealed[i]?.kind === team).length }; }
const myMove = s => { const p = s?.players.find(q => q.id === s.you), g = s?.game; return Boolean(p && g && g.phase !== 'over' && g.turn === p.team && ((g.phase === 'clue' && p.role === 'giver') || (g.phase === 'guess' && p.role === 'guesser'))); };
const guessing = () => myMove(view) && view.game.phase === 'guess';
const planning = () => Boolean(me && view?.game && view.room.phase === 'playing' && me.role === 'guesser' && !guessing());
const playerById = id => view?.players.find(p => p.id === id);
const teamOf = id => playerById(id)?.team;
const up = w => String(w).toLocaleUpperCase(view?.game?.lang === 'en' ? 'en' : view?.game ? 'tr' : lang);
const countText = n => (n === UNLIMITED ? '∞' : String(n));
const panOf = tile => ((tile % 5) - 2) * 0.22;
const cards = () => $('board').children;

// ---------- Screens ----------
function screen() {
  if (!view) return party ? 'game' : 'home';
  if (view.room.phase === 'lobby' && view.room.mode !== 'party') return 'lobby';
  return view.game ? 'game' : 'lobby';
}
function paint() {
  const s = screen(), app = $('app'), g = view?.game;
  app.dataset.screen = s;
  app.dataset.turn = held?.turn || (g ? (g.phase === 'over' ? g.winner || g.turn : g.turn) : 'orange');
  $('home').hidden = s !== 'home'; $('lobby').hidden = s !== 'lobby'; $('game').hidden = s !== 'game';
  paintTexts(); paintNet(); paintTools(); paintMenu();
  if (s === 'home') paintHome();
  if (s === 'lobby') paintLobby();
  if (s === 'game' && g) { paintSides(); paintBanner(); paintBoard(); paintDock(); }
}
const setText = (id, key, vars) => { const el = $(id), text = t(key, vars); if (el.textContent !== text) el.textContent = text; };
function paintTexts() {
  document.documentElement.lang = lang;
  for (const [id, key] of Object.entries({ tagline: 'tagline', playNow: 'playNow', playFriends: 'playFriends', soloNote: 'soloNote', friendsNote: 'friendsNote', howTo: 'howTo', roleGuess: 'iGuess', roleGive: 'iGive', helpTitle: 'howTo', keysHelp: 'keysHelp', gotIt: 'gotIt', menuTitle: 'menu', nameLabel: 'name', colourLabel: 'colour', langLabel: 'language', menuHelp: 'howTo', leaveRoom: 'leave', inviteTitle: 'invite', cluesTitle: 'cluesSoFar', netRetry: 'tryAgain' })) setText(id, key);
  html($('helpBody'), t('helpHtml'));
  for (const b of $('roleSwitch').children) b.setAttribute('aria-checked', String(b.dataset.role === soloRole));
}
function paintTools() {
  const tool = (id, icon, key, on) => { const b = $(id); html(b, icon); b.title = key; b.setAttribute('aria-label', key); if (on !== undefined) b.classList.toggle('live', on); };
  tool('soundButton', sound.enabled ? ICON.soundOn : ICON.soundOff, `${t('sound')}: ${t(sound.enabled ? 'soundOn' : 'soundOff')}`);
  tool('helpButton', ICON.help, t('howTo')); tool('menuButton', ICON.menu, t('menu'));
  tool('closeMenu', ICON.close, t('close')); tool('closeHelp', ICON.close, t('close')); tool('closeClues', ICON.close, t('close'));
  const v = $('voiceButton'); v.hidden = !(voice && view?.room.mode === 'room');
  if (!v.hidden) tool('voiceButton', voice.active && voice.muted ? ICON.micOff : ICON.mic, t(!voice.active ? 'voiceJoin' : voice.muted ? 'unmute' : 'mute'), voice.active && !voice.muted);
}
function paintNet() {
  const connecting = wanted && (!socket || socket.readyState !== 1 || !me), el = $('net');
  if (!connecting || gone) { el.hidden = true; clearTimeout(slowTimer); slowTimer = null; $('netRetry').hidden = true; return; }
  if (el.hidden) { clearTimeout(paintNet.t); paintNet.t = setTimeout(() => { if (wanted && (!socket || socket.readyState !== 1 || !me)) el.hidden = false; }, everOpened ? 700 : 350); }
  $('netText').textContent = t(everOpened ? 'reconnecting' : 'connecting');
  if (!slowTimer) slowTimer = setTimeout(() => { if (!$('net').hidden) { $('netText').textContent = t('slow'); $('netRetry').hidden = false; } }, 9000);
}
$('netRetry').onclick = () => { $('netRetry').hidden = true; clearTimeout(slowTimer); slowTimer = null; connect(); };

// The portraits a board can show are fetched as it is dealt, so no card ever turns to an empty face.
const loaded = new Set();
function loadArt() { for (const kind of ['orange', 'blue', 'neutral', 'cat']) for (let n = 0; n < (kind === 'cat' ? 1 : 9); n++) { const url = small(portrait(kind, n)); if (!loaded.has(url)) { loaded.add(url); const im = new Image(); im.decoding = 'async'; im.src = url; loaded[url] = im; } } }
// Which picture each turned card carries. The first ones differ from round to round.
function pics(g) {
  // The n-th card of a kind on the board gets the n-th picture, so no two on a board are alike.
  if (pics.key === view.room.round && pics.known === g.revealed.filter(Boolean).length + (g.key ? 100 : 0)) return pics.list;
  if (pics.key !== view.room.round) { pics.used = { orange: 0, blue: 0, neutral: 0, cat: 0 }; pics.list = Array(25).fill(null); pics.key = view.room.round; }
  const order = g.log.flatMap(e => e.picks);
  for (const i of [...order, ...(g.phase === 'over' ? [...Array(25).keys()] : [])]) { const kind = g.revealed[i]?.kind || g.key?.[i]; if (kind && !pics.list[i]) pics.list[i] = portrait(kind, pics.used[kind]++ * 4 + view.room.round * 2); }
  pics.known = g.revealed.filter(Boolean).length + (g.key ? 100 : 0);
  return pics.list;
}

// ---------- The teams: score, tray, people, clues so far ----------
let trayHold = new Set();   // cards still flying to their tray
function paintSides() {
  const g = view?.game; if (!g) return;
  const list = pics(g), order = g.log.flatMap(e => e.picks);
  for (const team of TEAMS) {
    const side = team === 'orange' ? $('sideOrange') : $('sideBlue'), score = side.querySelector('.score');
    const got = order.filter(i => g.revealed[i]?.kind === team && !trayHold.has(i));
    const n = g.total[team] - got.length;
    if (html(score, `<b>${n}</b><span class="name">${esc(t(team))}</span><small>${esc(t(n === 0 ? 'cardsNone' : n === 1 ? 'cardLeft' : 'cardsLeft', { n }))}</small><span class="tray" style="--n:${g.total[team]}">${Array.from({ length: g.total[team] }, (_, k) => (got[k] !== undefined ? `<i class="on">${KEY[team]}</i>` : '<i></i>')).join('')}</span>`)) { score.classList.remove('bump'); if (order.length) { void score.offsetWidth; score.classList.add('bump'); } }
    score.setAttribute('aria-label', `${t(team)}: ${t('cardsLeft', { n })}`);
    const people = folk(team), box = side.querySelector('.folk'); box.classList.toggle('full', people.length > 3);
    if (html(box, people.map(p => who(p, g)).join(''))) fitNames(box);
    html(side.querySelector('.clues'), cluesHtml(team));
    // The last bird the team found keeps it company.
    const pet = side.querySelector('.mascot'), face = got.length ? list[got.at(-1)] : portrait(team, view.room.round * 2 + 7);
    if (pet.__face !== face) { pet.__face = face; pet.style.backgroundImage = `url(${large(face)})`; pet.style.backgroundPositionX = stand(face); pet.classList.remove('new'); void pet.offsetWidth; pet.classList.add('new'); }
  }
  if (!$('cluesSheet').hidden) paintClues();
}
// A long name is set smaller until it fits, down to 10.5 px. All are read together, then written together.
function fitNames(box) {
  const names = [...box.querySelectorAll('.who > span')]; for (const el of names) el.style.fontSize = el.style.letterSpacing = '';
  const small = names.map(el => [el, el.clientWidth, el.scrollWidth, parseFloat(getComputedStyle(el).fontSize)]).filter(([, have, need]) => have && need > have);
  const set = (el, fs) => { el.__fs = fs; el.style.fontSize = `${Math.max(10.5, fs)}px`; el.style.letterSpacing = fs < 10.5 ? '-.045em' : ''; };
  for (const [el, have, need, size] of small) set(el, Math.floor(size * have / (need + 1) * 4) / 4);
  // Letters do not shrink quite evenly: the few that still do not fit go down by halves.
  for (let k = 0; k < 4; k++) for (const el of small.map(x => x[0]).filter(el => el.scrollWidth > el.clientWidth)) set(el, el.__fs - 0.5);
}
const folk = team => view.players.filter(p => p.team === team).sort((a, b) => (b.role === 'giver') - (a.role === 'giver'));
function who(p, g) {
  const acting = g && g.phase !== 'over' && !held && g.turn === p.team && p.role === (g.phase === 'clue' ? 'giver' : 'guesser');
  const ready = g && p.role === 'giver' && view.ready?.[p.team];
  return `<button class="who${p.connected ? '' : ' off'}${p.id === me?.id ? ' me' : ''}${acting ? ' acting' : ''}${p.role === 'giver' ? ' giver' : ''}${ready ? ' ready' : ''}${voice?.speaking.has(p.id) ? ' speaking' : ''}" data-p="${esc(p.id)}" title="${esc(p.name)}: ${esc(t(p.role === 'giver' ? 'giver' : 'guesser'))}${ready ? `, ${esc(t('clueReady'))}` : ''}${p.connected ? '' : `, ${esc(t('away'))}`}">${bird(p, lang)}<span>${esc(p.name)}</span>${p.role === 'giver' ? `<i class="job">${ready ? ICON.giverReady : ICON.giver}</i>` : ''}</button>`;
}
function cluesHtml(team, bare = false) {
  const g = view.game, list = g.log.map((e, k) => ({ ...e, k })).filter(e => e.team === team);
  if (!list.length) return bare ? `<h4>${esc(t('noClues'))}</h4>` : '';
  return `${bare ? '' : `<h4>${esc(t('cluesSoFar'))}</h4>`}${list.reverse().map(e => {
    if (!e.word) return `<div class="clue-line done"><small>${esc(t('noClue'))}</small></div>`;
    const found = e.picks.filter(i => g.revealed[i]?.kind === team).length, n = typeof e.count === 'number' ? e.count : found;
    const meant = g.phase === 'over' && e.targets?.length ? `<small>${esc(t('meant', { words: e.targets.map(i => g.words[i]).join(', ') }))}</small>` : '';
    return `<button class="clue-line${found >= n && n > 0 ? ' done' : ''}${lit === e.k ? ' sel' : ''}" data-k="${e.k}"><b>${esc(e.word)}</b><span class="got">${n <= 5 ? Array.from({ length: Math.max(n, found) }, (_, k) => `<i class="${k < found ? 'on' : ''}"></i>`).join('') : ''}</span><em>${countText(e.count)}</em>${meant}</button>`;
  }).join('')}`;
}
// Pressing a clue shows which cards it turned (and, once the round is over, which it meant).
let lit = null;
function onClueLine(e) { const b = e.target.closest('.clue-line[data-k]'); if (!b) return; const k = Number(b.dataset.k); lit = lit === k ? null : k; paintSides(); paintBoard(); if (!$('cluesSheet').hidden) $('cluesSheet').hidden = true; }
function paintClues() { for (const team of TEAMS) html($('cluesSheet').querySelector(`.clues.${team}`), `<h4>${esc(t(team))}</h4>${cluesHtml(team, true)}`); }
$('cluesSheet').addEventListener('click', e => { if (e.target === $('cluesSheet')) $('cluesSheet').hidden = true; else onClueLine(e); });
$('closeClues').onclick = () => { $('cluesSheet').hidden = true; };
for (const id of ['sideOrange', 'sideBlue']) $(id).addEventListener('click', e => {
  const p = e.target.closest('.who');
  if (p && armed) { throwAt({ player: p.dataset.p }); return; }
  if (e.target.closest('.score')) { $('cluesSheet').hidden = false; paintClues(); return; }
  onClueLine(e);
});

// ---------- The banner: whose turn, the clue, what a card was ----------
let clockAt = null, bonusAt = 0, lastSecond = -1, bannerKey = '';
function paintBanner() {
  const g = view.game, el = $('banner'), turn = held?.turn || g.turn; let body = '', cls = 'banner', key = '';
  const giver = view.players.find(p => p.team === g.turn && p.role === 'giver');
  if (held?.clue) {
    // The clue stays readable the whole turn; what the card was lands beside it.
    cls += ` talks ${turn}`; key = `v${held.text}${g.turnNo}.${g.picks}`;
    body = `${said(held.clue, held.clue.picks, held.clue.total)}<span class="flag ${held.kind}"><b>${esc(held.text)}</b>${held.note ? `<small>${esc(held.note)}</small>` : ''}</span>`;
  } else if (held) { cls += ` verdict ${held.kind}`; body = `<span class="say">${esc(held.text)}</span>`; key = `h${held.text}${g.picks}`; }
  else if (g.phase === 'over') {
    cls += ` ${g.winner || 'neutral'}-card verdict`; key = 'over';
    const why = { found: 'whyFound', gift: 'whyGift', cat: 'whyCat', forfeit: 'whyForfeit', abandoned: 'whyAbandoned' }[g.reason];
    // A player hears it as theirs; somebody watching, as the team's.
    const mine = g.winner && me && me.team ? (g.winner === me.team ? 'youWon' : 'youLost') : null, names = { team: g.winner ? t(other(g.winner)) : '', winner: g.winner ? t(g.winner) : '' };
    cls += ' final'; body = `<span class="word">${esc(mine ? t(mine) : g.winner ? t('wins', { team: names.winner }) : t('draw'))}</span><span class="why">${esc(t(mine && { whyFound: 'theyFound', whyGift: 'theyGift' }[why] || why, names))}</span>`;
  } else if (g.phase === 'clue') {
    const mine = myMove(view); key = `c${g.turnNo}`; cls += ` ${turn}`;
    const text = mine ? t('yourClue') : giver ? t('waitClue', { name: giver.name }) : t('notClue', { team: t(g.turn) });
    body = `${giver ? bird(giver, lang) : ''}<span class="say${mine ? '' : ' dots'}">${esc(text)}</span>`;
  } else {
    key = `g${g.turnNo}`; cls += ` talks ${turn}`;
    body = said(g.clue, g.picks, g.guessesLeft === null ? 0 : g.guessesLeft + g.picks);
  }
  if (clockAt && g.phase !== 'over' && !held) body += `<span class="clock" id="clock"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15.915"/><circle class="run" cx="20" cy="20" r="15.915"/></svg><b></b></span>`;
  if (key !== bannerKey) { const bannerWas = bannerKey === '' || key.slice(1) !== `${g.turnNo}` ? '' : bannerKey.startsWith('v') && g.picks > 0 ? 'v' : ''; bannerKey = key; cls += key[0] === 'g' && !bannerWas.startsWith('v') ? ' fresh' : ''; el.__cls = ''; } else cls += el.__cls || '';
  if (el.className !== cls) el.className = cls;
  const fresh = html(el, body); tickClock(); if (fresh) fitBanner(); // measuring is slow, so only when something changed
}
function said(clue, picks, total) {
  const by = playerById(clue.by);
  return `${by ? bird(by, lang) : ''}<span class="word">${esc(clue.word)}</span><span class="num">${countText(clue.count)}</span><span class="left" title="${esc(total ? t('morePicks', { n: total - picks }) : t('anyPicks'))}">${Array.from({ length: Math.min(total, 10) }, (_, i) => `<i class="${i < picks ? 'used' : ''}${i === total - 1 ? ' extra' : ''}"></i>`).join('')}</span>`;
}
// A long clue on a narrow screen shrinks to fit.
function fitBanner() { const w = $('banner').querySelector('.word'); if (!w) return; w.style.fontSize = ''; const box = $('banner'), over = box.scrollWidth - box.clientWidth; if (over > 0) { const size = parseFloat(getComputedStyle(w).fontSize), have = w.offsetWidth; w.style.fontSize = `${Math.max(15, Math.floor(size * (have - over - 4) / have))}px`; } }
function tickClock() {
  const el = $('clock'); if (!el || !clockAt) return;
  const left = Math.max(0, clockAt.end - performance.now()), secs = Math.ceil(left / 1000);
  el.querySelector('.run').style.strokeDashoffset = String(100 * (1 - Math.min(1, left / Math.max(1, clockAt.total))));
  el.querySelector('b').textContent = secs;
  el.classList.toggle('low', secs <= 10);
  if (bonusAt) { const plus = document.createElement('em'); plus.textContent = `+${view.game.clock.bonus}`; el.append(plus); bonusAt = 0; }
  if (secs !== lastSecond) { lastSecond = secs; if (secs <= 5 && secs > 0 && me && view.game.turn === me.team) sound.play('tick', { rate: secs <= 3 ? 1.25 : 1 }); }
}
setInterval(tickClock, 200);

// ---------- The board ----------
// A tap marks a card; holding it lifts it for everyone to see and, held to the end, turns it over.
const markWant = new Map();
let sent = null, focusTile = 0, boardKey = '', dealing = false, held1 = null;
const serverMarked = i => Boolean(me && view?.marks?.[i]?.includes(me.id));
const isMarked = i => (markWant.has(i) ? markWant.get(i) : serverMarked(i));
const lifts = new Map();   // who holds which card up
function paintBoard() {
  const g = view.game, board = $('board'), key = `${view.room.round}:${g.words.join()}`;
  if (key !== boardKey) {
    boardKey = key; lifts.clear();
    board.innerHTML = g.words.map((w, i) => `<button class="card" role="gridcell" data-i="${i}" tabindex="${i ? -1 : 0}" style="--i:${i};--c:${i % 5};--r:${(((i * 37 + view.room.round * 13) % 11) - 5) * 0.13}deg"><span class="in"><span class="face front"><i class="key"></i><span class="w">${esc(w)}</span><i class="hold"></i></span><span class="face back"><span class="pic"></span><span class="w">${esc(w)}</span></span></span><span class="perch"></span></button>`).join('');
    board.classList.toggle('deal', dealing); fitWords();
  }
  const over = g.phase === 'over' && !held, can = guessing() && !held, plan = planning(), choosing = me?.role === 'giver' && view.room.phase === 'playing' && draftOpen();
  board.className = `board${dealing ? ' deal' : ''}${g.key && (me?.role === 'giver' || over) ? ' keyed' : ''}${over ? ' over' : ''}${lit !== null ? ' look-at' : ''}`;
  const art = pics(g), clue = lit === null ? null : g.log[lit], glow = clue ? new Set([...clue.picks, ...(over ? clue.targets || [] : [])]) : null;
  [...cards()].forEach((card, i) => {
    const r = g.revealed[i], k = g.key && (me?.role === 'giver' || over) ? g.key[i] : null;
    let ids = r ? [] : (view.marks[i] || []).filter(id => id !== me?.id);
    if (!r && me?.role === 'guesser' && isMarked(i)) ids = [me.id, ...ids];
    const lifted = !r && (sent === i || [...lifts.values()].includes(i));
    const state = { can: can && !r, plan: plan && !r, aim: Boolean(armed), shown: Boolean(r), marked: ids.length > 0, lifted, sent: sent === i, pickme: choosing && draft.targets.has(i) && !r, lit: Boolean(glow?.has(i)) };
    for (const [name, on] of Object.entries(state)) card.classList.toggle(name, on);
    for (const kind of ['orange', 'blue', 'neutral', 'cat']) card.classList.toggle(`k-${kind}`, k === kind);
    if (card.__kind !== (k || '')) { card.__kind = k || ''; card.querySelector('.key').innerHTML = k ? KEY[k] : ''; }
    const kind = r?.kind || ''; if (card.__back !== kind) { card.__back = kind; const back = card.querySelector('.back'); back.className = `face back ${kind}`; if (kind) { back.firstChild.style.backgroundImage = `url(${small(art[i])})`; back.firstChild.style.backgroundPositionX = stand(art[i]); } }
    const perch = card.querySelector('.perch'); if (html(perch, ids.map(playerById).filter(Boolean).map(p => bird(p, lang)).join(''))) { const was = perch.__ids || []; [...perch.children].forEach((el, n) => { if (!was.includes(ids[n])) el.classList.add('new'); }); perch.__ids = ids; } perch.classList.toggle('many', ids.length > 3);
    card.setAttribute('aria-label', `${g.words[i]}${r ? `, ${t(r.kind === 'orange' ? 'orangeCard' : r.kind === 'blue' ? 'blueCard' : r.kind)}` : k ? `, ${t(k === 'orange' ? 'orangeCard' : k === 'blue' ? 'blueCard' : k)}` : ''}${ids.length ? `. ${ids.map(id => playerById(id)?.name).join(', ')}` : ''}`);
  });
}
// Words are as tall as the cards allow; a long word is drawn narrower, like a condensed poster
// letter, and then smaller, but never less than four fifths of the shortest one's height, so a board reads as one set. `side` is the clear air left and right.
const ruler = document.createElement('canvas').getContext('2d'), NARROW = 0.62;
function fitWords() {
  const g = view?.game, first = cards()[0]; if (!g || !first) return;
  const W = first.offsetWidth, h = first.offsetHeight, side = Math.max(8.5, W * 0.085), w = W - 2 * side; if (w <= 0) return;
  ruler.font = '400 100px "Murmur Poster"';
  const widths = g.words.map(x => ruler.measureText(x).width / 100 + [...x].length * 0.015), least = w / (Math.max(...widths) * NARROW);
  const tall = Math.min(h * 0.44, least * 1.25, 58);
  $('board').style.setProperty('--key', `${Math.max(11, Math.min(24, h * 0.23)).toFixed(1)}px`); // the small bird of the key, above the word
  [...cards()].forEach((card, i) => { const fs = Math.min(tall, w / (widths[i] * NARROW)); card.style.setProperty('--fs', fs.toFixed(1)); card.style.setProperty('--sx', Math.min(1, w / (widths[i] * fs)).toFixed(3)); });
}
addEventListener('resize', () => { fitWords(); fitFolk(); if (view?.game && screen() === 'game') fitBanner(); });
const fitFolk = () => { for (const f of document.querySelectorAll('.game .folk')) fitNames(f); };
new ResizeObserver(() => { fitWords(); fitFolk(); resettle(); }).observe($('board')); document.fonts?.ready.then(fitFolk); document.fonts?.addEventListener?.('loadingdone', fitFolk);
document.fonts?.load?.('20px "Murmur Poster"', 'AĞİ').then(() => { fitWords(); if (view?.game) fitBanner(); });

// A marked card turns soonest; one nobody marked takes longer, and longest when teammates marked others.
const HOLD = 700, HOLD_BARE = 950, HOLD_ALONE = 1300, HOLD_BUTTON = 1100;
function holdTime(i) {
  const marks = view.marks, mates = view.players.filter(p => p.team === me.team && p.role === 'guesser' && p.id !== me.id).map(p => p.id);
  const elsewhere = Object.entries(marks).some(([k, ids]) => Number(k) !== i && ids.some(id => mates.includes(id))), here = (marks[i] || []).some(id => mates.includes(id));
  return here || isMarked(i) && !elsewhere ? HOLD : elsewhere ? HOLD_ALONE : HOLD_BARE;
}
function liftCard(i, auto = false) {
  if (!guessing() || held || view.game.revealed[i] || sent !== null || held1) return;
  const ms = auto ? HOLD_BUTTON : holdTime(i); held1 = { i, auto, timer: setTimeout(() => turnOver(i), ms) };
  lifts.set(me.id, i); cards()[i].style.setProperty('--ms', `${ms}ms`); makeRoom(cards()[i]); send('lift', { tile: i, ms }); sound.play('lift', { pan: panOf(i) });
  try { navigator.vibrate?.(12); } catch {}
  paintBoard(); paintDock();
}
function dropCard(tell = false) { if (!held1) return; clearTimeout(held1.timer); held1 = null; if (me) lifts.delete(me.id); if (tell) send('lift', { tile: null }); if (view?.game) { paintBoard(); paintDock(); } }
function turnOver(i) {
  held1 = null; const g = view?.game; if (!g || !guessing() || g.revealed[i]) { if (me) lifts.delete(me.id); return; }
  sent = i; paintBoard();
  request('pick', { tile: i, turn: g.turnNo }).then(() => { if (!learned) { learned = true; store.set('held', true); } }).catch(error => { sent = null; if (me) lifts.delete(me.id); if (view?.game) paint(); complain(error); });
}
function mark(i) {
  const g = view?.game; if (!g || g.revealed[i] || sent !== null) return;
  if (!guessing() && !planning()) return;
  const on = !isMarked(i); markWant.set(i, on); if (on) lastMark = i;
  sound.play(on ? 'chirp' : 'land', { rate: on ? pitchOf(COLORS.indexOf(me.color)) : 1, pan: panOf(i) });
  paintBoard(); paintDock();
  request('mark', { tile: i, on }).catch(error => { markWant.delete(i); if (view?.game) paint(); complain(error); });
}
let lastMark = null, press = null, learned = store.get('held', false);
$('board').addEventListener('pointerdown', e => {
  // A second finger on the table is a hand resting there, not a choice.
  if (press) { cancelPress(); return; }
  const card = e.target.closest('.card'); if (!card || e.button > 0 || !e.isPrimary) return; sound.unlock();
  const i = Number(card.dataset.i); press = { i, x: e.clientX, y: e.clientY, timer: null };
  focusTile = i; look(i);
  if (!armed && guessing() && !view.game.revealed[i]) press.timer = setTimeout(() => { if (press) { press.lifting = true; liftCard(i); } }, 190);
});
addEventListener('pointermove', e => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > (press.lifting ? 26 : 12)) cancelPress(); });
const cancelPress = () => { if (!press) return; clearTimeout(press.timer); if (press.lifting) dropCard(true); press = null; };
addEventListener('pointercancel', cancelPress); addEventListener('blur', cancelPress);
addEventListener('pointerup', e => {
  const p = press; if (!p) return; press = null; clearTimeout(p.timer);
  if (p.lifting) { dropCard(true); return; }
  if (!e.target.closest?.('.card')) return;
  tapCard(p.i);
});
$('board').addEventListener('contextmenu', e => e.preventDefault());
function tapCard(i) {
  const g = view?.game; if (!g) return;
  if (armed) { throwAt({ tile: i }); return; }
  if (held1?.auto) { dropCard(true); return; }
  if (me?.role === 'giver' && view.room.phase === 'playing' && draftOpen()) { draft.toggle(i); return; }
  mark(i);
}
// Where the finger is: teammates see this player's bird hover there.
let looked = null, lookAt = 0, lookTimer = null;
function look(i) {
  if (i === looked || !me || me.role !== 'guesser' || view?.room.phase !== 'playing') return; looked = i;
  clearTimeout(lookTimer); lookTimer = setTimeout(() => { lookAt = performance.now(); send('look', { tile: looked }); }, Math.max(0, 160 - (performance.now() - lookAt)));
}
$('board').addEventListener('pointerover', e => { if (e.pointerType !== 'mouse') return; const c = e.target.closest('.card'); look(c ? Number(c.dataset.i) : null); });
$('board').addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') look(null); });
function onLook({ from, tile }) {
  const p = playerById(from), g = view?.game; if (!p || !g || screen() !== 'game') return;
  hover(from, tile === null || g.revealed[tile] || view.marks[tile]?.includes(from) ? null : cards()[tile], bird(p, lang));
}
function onLift({ from, tile, ms }) {
  if (!view?.game) return;
  if (tile === null) lifts.delete(from); else { lifts.set(from, tile); hover(from, null); cards()[tile]?.style.setProperty('--ms', `${ms}ms`); if (cards()[tile]) makeRoom(cards()[tile]); sound.play('lift', { pan: panOf(tile), gain: 0.9 }); setTimeout(() => { if (lifts.get(from) === tile && !view?.game?.revealed[tile]) { lifts.delete(from); if (view?.game) paintBoard(); } }, ms + 2600); }
  paintBoard();
}
// A card turns: the flip, the sound of what it was, and its portrait on the way to its team's tray.
function turnFx(i, g, s) {
  const card = cards()[i], r = g.revealed[i]; if (!card || !r) return;
  for (const [id, tile] of lifts) if (tile === i) lifts.delete(id);
  if (sent === i) sent = null; markWant.delete(i); if (lastMark === i) lastMark = null;
  card.classList.remove('turning'); void card.offsetWidth; card.classList.add('turning'); setTimeout(() => card.classList.remove('turning'), 700);
  const pan = panOf(i), own = r.kind === r.team, mine = r.team === me?.team;
  sound.play('flip', { pan, delay: 0.1 });
  setTimeout(() => {
    ring(card); rays(card, r.kind); if (r.kind === 'cat') return;
    sound.play(own ? 'yes' : r.kind === 'neutral' ? 'coo' : 'quack', { pan, variant: i, rate: own ? 2 ** (Math.min(6, g.picks - 1) / 12) : 1, gain: own && !mine ? 0.55 : 1 });
  }, 400);
  if (TEAMS.includes(r.kind)) {
    trayHold.add(i); const done = () => { trayHold.delete(i); if (view?.game) paintSides(); };
    setTimeout(() => {
      const side = $(r.kind === 'orange' ? 'sideOrange' : 'sideBlue'), slot = [...side.querySelectorAll('.tray i')].find(x => !x.classList.contains('on'));
      if (slot && view?.game && screen() === 'game') toTray(card, slot, small(pics(view.game)[i]), done); else done();
    }, 760);
  }
  if (mine) try { navigator.vibrate?.(own ? 25 : [20, 40, 20]); } catch {}
}
function catFx() {
  const el = $('catastrophe'); el.querySelector('b').textContent = t('cat'); el.hidden = false; el.classList.remove('bye'); sound.play('cat');
  try { navigator.vibrate?.([80, 60, 160]); } catch {}
  setTimeout(() => el.classList.add('bye'), 1900); setTimeout(() => { el.hidden = true; }, 2450);
}
function finishFx(s) {
  const g = s.game; if (!g || view?.game?.phase !== 'over' || !g.winner) return;
  const mine = s.players.find(p => p.id === s.you)?.team;
  sound.play(mine && mine !== g.winner ? 'lose' : 'win'); flock(g.winner === 'orange' ? '#ff9a55' : '#6aa5ff');
}

// ---------- The dock ----------
// The clue giver's draft: the cards it is for, the word and the number. It is written on the own
// turn and said, or written ahead and left ready.
const draft = {
  targets: new Set(), count: null, chosen: false, open: false, busy: false,
  toggle(i) { const g = view.game; if (g.revealed[i]) return; if (g.key?.[i] !== me.team) { toast(t(g.key?.[i] === 'cat' ? 'cat' : g.key?.[i] === 'neutral' ? 'neutral' : `${g.key?.[i]}Card`)); return; } if (this.targets.has(i)) this.targets.delete(i); else this.targets.add(i); sound.play('land'); if (!this.chosen) this.count = this.targets.size || null; paintBoard(); paintDock(); },
  clear() { this.targets.clear(); this.count = null; this.chosen = false; this.open = false; $('clueInput').value = ''; },
};
const draftOpen = () => Boolean(me?.role === 'giver' && !(view?.ready?.mine && !draft.open));
// The same line the styles draw: an upright phone or tablet, a phone on its side, a small window.
const compact = matchMedia('(max-width: 760px), (max-height: 520px), (max-width: 1100px) and (orientation: portrait)');
function paintDock() {
  const g = view.game, over = g.phase === 'over', giver = me?.role === 'giver', busy = view.room.phase === 'playing', dock = $('dock');
  for (const i of draft.targets) if (g.revealed[i]) draft.targets.delete(i);
  const form = $('clueForm'), mine = myMove(view) && g.phase === 'clue', result = $('resultRow');
  const showForm = giver && busy && draftOpen(), armedClue = giver && busy && view.ready?.mine && !draft.open;
  if (form.hidden && showForm && mine && !touch.matches) setTimeout(() => $('clueInput').focus(), 60);
  form.hidden = !showForm; $('readyRow').hidden = !armedClue;
  if (showForm) {
    $('clueInput').placeholder = t(mine ? 'cluePlaceholder' : 'nextClue'); $('clueSend').textContent = t(mine ? 'giveClue' : 'setReady'); $('clueSend').disabled = draft.busy;
    const chosen = draft.count, long = paintDock.more || [6, 7, 8, 9, 0, UNLIMITED].includes(chosen);
    html($('counts'), `${COUNTS.filter(n => long || (n >= 1 && n <= 5)).sort((a, b) => (a || 9.5) - (b || 9.5) || 0).map(n => `<button type="button" role="radio" data-n="${n}" class="${chosen === n ? 'on' : ''}${n === UNLIMITED ? ' inf' : ''}" aria-checked="${chosen === n}" aria-label="${n === UNLIMITED ? esc(t('unlimited')) : n}">${countText(n)}</button>`).join('')}${long ? '' : '<button type="button" data-more="1" aria-label="6, 7, 8, 9, 0, ∞">…</button>'}`);
  }
  if (armedClue) { setText('readyText', 'readyLabel', { word: view.ready.mine.word, n: countText(view.ready.mine.count) }); setText('readyChange', 'change'); }
  // The line that says what to do, and the buttons beside it.
  const can = guessing() && !held, row = $('guessRow'), touchy = touch.matches; let hint = '';
  if (armed) hint = t('throwHint');
  else if (over || (held && g.turn === me?.team)) hint = '';
  else if (giver) hint = g.turn === me.team ? (g.phase === 'clue' ? t('clueHint') : t('pokerFace')) : armedClue ? '' : t('aheadHint');
  else if (can) hint = g.picks === 0 ? t(touchy ? 'holdHint' : 'holdHintMouse') : g.guessesLeft === null ? t('anyPicks') : g.guessesLeft === 1 ? t('lastPick') : t('morePicks', { n: g.guessesLeft });
  else { const open = me && openClue(g, me.team); hint = open ? t(open.n === 1 ? 'planOpen1' : 'planOpen', open) : t(g.turn === me?.team ? 'planWait' : 'planHint'); }
  if ($('hint').textContent !== hint) $('hint').textContent = hint;
  const pick = can ? (held1 ? held1.i : lastMark !== null && isMarked(lastMark) ? lastMark : null) : null, over1 = $('turnOver');
  over1.hidden = pick === null; if (pick !== null) over1.textContent = held1?.auto ? t('putDown') : t('turnOver', { word: g.words[pick] });
  $('endTurn').hidden = !can || g.picks === 0; setText('endTurn', 'endGuessing');
  row.hidden = over || (!hint && pick === null);
  const phone = compact.matches; if (giver && phone && !armed) row.hidden = row.hidden || showForm;
  paintTalk(over, giver, g);
  paintCoach(can && !learned && !armed && !typing);
  paintResult(over && !held);
  dock.classList.toggle('is-over', over);
}
// How a card is turned over, shown once: at the first card this player may turn, until they have turned one.
function paintCoach(show) {
  let el = $('coach'); if (!el) { if (!show) return; el = document.createElement('div'); el.id = 'coach'; el.className = 'coach'; $('dock').prepend(el); }
  el.hidden = !show; if (!show) return;
  html(el, `<span class="demo" aria-hidden="true"><i class="dcard"><u></u></i>${touch.matches ? ICON.finger : ICON.cursor}</span><p><b>${esc(t('coach'))}</b>${esc(t(touch.matches ? 'coachTouch' : 'coachMouse'))}</p>`);
  if ($('turnOver').hidden && $('endTurn').hidden) $('guessRow').hidden = true; else $('hint').textContent = '';
  $('talkRow').hidden = true;   // in its place, so the board keeps its size
}
function paintTalk(over, giver, g) {
  const mayThrow = over || !giver || g.turn !== me.team, mayTalk = over || !giver, row = $('talkRow'), phone = compact.matches;
  row.hidden = (!mayThrow && !mayTalk) || (giver && !over && phone && !armed && !stickersOpen && draftOpen());
  const toggle = $('throwToggle'); html(toggle, STICKER.tomato); toggle.title = t('throwIt'); toggle.setAttribute('aria-label', t('throwIt')); toggle.classList.toggle('on', stickersOpen); toggle.hidden = !mayThrow;
  const talk = $('talkToggle'); html(talk, typing ? ICON.close : ICON.talk); talk.title = t('say'); talk.setAttribute('aria-label', t('say')); if (!mayTalk) { talk.style.display = 'none'; $('sayForm').style.display = 'none'; } else { talk.style.display = ''; $('sayForm').style.display = ''; }
  html($('stickers'), STICKERS.map(s => `<button data-s="${s}" class="${armed === s ? 'on' : ''}" aria-label="${s}">${STICKER[s]}</button>`).join('')); $('stickers').hidden = !stickersOpen;
  const lines = over ? ['trust', 'lost'] : !guessing() && g.phase === 'guess' && g.turn !== me?.team ? ['this', 'risky', 'lost', 'sure'] : LINES;
  html($('lines'), lines.map(k => `<button data-line="${k}">${esc(t(`line_${k}`))}</button>`).join('')); $('lines').hidden = stickersOpen || !mayTalk || over;
  row.classList.toggle('typing', typing);
  $('sayInput').placeholder = t(over || guessing() ? 'say' : 'sayTeam'); html($('saySend'), ICON.up); $('saySend').setAttribute('aria-label', t('send'));
}
let armed = null, stickersOpen = false, typing = false;
$('throwToggle').onclick = () => { stickersOpen = !stickersOpen; armed = stickersOpen ? armed || 'tomato' : null; typing = false; paintBoard(); paintDock(); };
$('stickers').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; armed = b.dataset.s; paintBoard(); paintDock(); });
$('banner').addEventListener('click', () => { if (armed) throwAt({ clue: true }); });
let threwAt = 0;
function throwAt(at) { if (performance.now() - threwAt < 520) return; threwAt = performance.now(); request('throw', { what: armed, ...at }).catch(complain); }
$('talkToggle').onclick = () => { typing = !typing; stickersOpen = false; armed = null; paintBoard(); paintDock(); if (typing) $('sayInput').focus(); };
$('lines').addEventListener('click', e => { const b = e.target.closest('[data-line]'); if (!b) return; sound.unlock(); say({ line: b.dataset.line }); });
$('sayForm').addEventListener('submit', e => { e.preventDefault(); const text = $('sayInput').value.trim(); if (!text) return; $('sayInput').value = ''; say({ text }); if (typing) { typing = false; $('sayInput').blur(); paintDock(); } });
function say(body) { const about = held1 ? held1.i : lastMark !== null && isMarked(lastMark) ? lastMark : undefined; ask('say', { ...body, tile: about }); }
function onSay({ from, line, text, tile, team }) {
  const p = playerById(from); if (!p || screen() !== 'game') return;
  const at = tile !== null && !view.game.revealed[tile] ? cards()[tile] : document.querySelector(`.who[data-p="${CSS.escape(from)}"]`); if (!at) return;
  const said = line ? t(`line_${line}`) : text;
  speech(from, at, tile !== null || team ? `${p.name}: ${said}` : said, team); if (from !== me?.id) sound.play('chirp', { rate: pitchOf(COLORS.indexOf(p.color)) * 0.8, gain: 0.7 });
}
function onThrow({ from, what, tile, player }) {
  if (screen() !== 'game' || !STICKER[what]) return;
  const start = document.querySelector(`.who[data-p="${CSS.escape(from)}"]`), to = tile !== undefined ? cards()[tile] : player ? document.querySelector(`.who[data-p="${CSS.escape(player)}"]`) : $('banner');
  if (!start || !to) return; sound.play('throw'); toss(what, start, to, () => sound.play(what === 'tomato' ? 'splat' : 'land', { gain: 0.9 }));
}
const setCount = n => { draft.count = n; draft.chosen = true; sound.play('land'); paintDock(); };
$('counts').addEventListener('click', e => { if (e.target.closest('[data-more]')) { paintDock.more = true; paintDock(); return; } const b = e.target.closest('[data-n]'); if (b) setCount(b.dataset.n === UNLIMITED ? UNLIMITED : Number(b.dataset.n)); });
$('clueInput').addEventListener('keydown', e => { if (/^[0-9]$/.test(e.key)) { e.preventDefault(); setCount(Number(e.key)); } });
$('clueInput').addEventListener('input', () => {
  const m = /^\s*(\S+)\s+([0-9])\s*$/.exec($('clueInput').value); if (m) { $('clueInput').value = m[1]; setCount(Number(m[2])); }
  // Say at once when the word on the board makes it a clue that cannot be given.
  const g = view?.game, w = fold($('clueInput').value, g?.lang), bad = g && isWord(w, g.lang) ? g.words.findIndex((x, i) => !g.revealed[i] && clash(w, fold(x, g.lang), g.lang)) : -1;
  $('clueInput').classList.toggle('bad', bad >= 0); [...cards()].forEach((c, i) => c.classList.toggle('nudge', i === bad));
});
$('clueForm').addEventListener('submit', e => {
  e.preventDefault(); sound.unlock();
  const word = $('clueInput').value.trim(), mine = myMove(view) && view.game.phase === 'clue';
  if (!word || /\s/.test(word)) { toast(t('ONE_WORD')); return; }
  if (draft.count === null) { toast(t('COUNT')); return; }
  if (draft.busy) return; draft.busy = true; paintDock();
  request(mine ? 'clue' : 'ready', { word, count: draft.count, targets: [...draft.targets] })
    .then(() => { if (mine) draft.clear(); else draft.open = false; $('clueInput').blur(); }).catch(complain).finally(() => { draft.busy = false; if (view?.game) { paintBoard(); paintDock(); } });
});
$('readyChange').onclick = () => { const r = view.ready?.mine; if (!r) return; draft.targets = new Set(r.targets); draft.count = r.count; draft.chosen = true; draft.open = true; $('clueInput').value = r.word; ask('ready', { word: null }); paintBoard(); paintDock(); };
$('endTurn').onclick = () => { const g = view?.game; if (g) ask('pass', { turn: g.turnNo }); };
$('turnOver').onclick = () => { sound.unlock(); if (held1) dropCard(true); else if (lastMark !== null) liftCard(lastMark, true); };

// ---------- The end of a round ----------
// The board stays, every card's colour showing, because that is what people want to argue about.
function paintResult(show) {
  let el = $('resultRow'); if (!el) { el = document.createElement('div'); el.id = 'resultRow'; el.className = 'result'; $('dock').prepend(el); el.addEventListener('click', onResult); }
  el.hidden = !show; if (!show) return;
  const g = view.game, mode = view.room.mode, host = view.room.host === me?.id, b = (act, key, cls = '', vars, off) => `<button class="btn ${cls}" data-act="${act}" ${off ? 'disabled' : ''}>${esc(t(key, vars))}</button>`;
  let body = '';
  if (mode === 'solo') body = b('again', 'playAgain', 'main big') + b('swap', me?.role === 'giver' ? 'nextGuess' : 'nextGive');
  else if (mode === 'room') {
    const people = view.players.filter(p => !p.bot && p.connected), asked = view.room.rematch.includes(me?.id);
    body = host ? b('now', 'rematch', 'main big') + (people.length > 1 ? b('rotate', 'rotate') : '') + b('lobby', 'toLobby') : b('rematch', asked ? 'rematchWait' : 'rematch', 'main big', { n: view.room.rematch.length, m: people.length }, asked);
  } else body = `<p>${esc(t('partyNext'))}</p>`;
  // The best clue of the round, and the card that fooled people most.
  const best = g.log.filter(e => e.word).map(e => ({ e, n: e.picks.filter(i => g.revealed[i]?.kind === e.team).length })).sort((a, b) => b.n - a.n)[0];
  const said = best?.n > 1 ? t('bestClue', { word: best.e.word, n: countText(best.e.count), name: playerById(best.e.by)?.name || t(best.e.team) }) : '';
  const tally = view.room.tally, sum = tally.orange + tally.blue > 1 ? `${t('rounds')}: ${t('orange')} ${tally.orange}, ${t('blue')} ${tally.blue}` : '';
  html(el, `${said || sum ? `<p>${esc([said, sum].filter(Boolean).join('. '))}</p>` : ''}${body}`);
}
function onResult(e) {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return; sound.unlock();
  if (act === 'again' || act === 'now') ask('start', {});
  if (act === 'rotate') ask('start', { rotate: true });
  if (act === 'swap') { soloRole = me?.role === 'giver' ? 'guesser' : 'giver'; store.set('role', soloRole); ask('start', { role: soloRole }); }
  if (act === 'rematch') ask('rematch', {}); if (act === 'lobby') ask('lobby', {});
}

// ---------- Home and lobby ----------
function paintHome() {
  // The two that shout at each other. Each stands against its own edge of the page.
  html($('homeOrange'), `<img src="${large('orange-4')}" alt="" />`); html($('homeBlue'), `<img src="${large('blue-5')}" alt="" />`);
}
function paintLobby() {
  const room = view.room, host = room.host === me?.id;
  const url = `${location.origin}${BASE}?room=${room.code}`; if ($('inviteUrl').value !== url) $('inviteUrl').value = url;
  setText('copyInvite', navigator.share && touch.matches ? 'share' : 'copy');
  for (const team of TEAMS) {
    const people = view.players.filter(p => p.team === team), giver = people.find(p => p.role === 'giver'), rest = people.filter(p => p.role === 'guesser');
    const mayHand = () => giver && (host || giver.id === me?.id);
    const row = p => `<div class="who${p.role === 'giver' ? ' giver' : ''}${p.connected ? '' : ' off'}${p.id === me?.id ? ' me' : ''}">${bird(p, lang)}<span>${esc(p.name)}</span>${p.id === room.host ? `<small>${esc(t('host'))}</small>` : p.connected ? '' : `<small>${esc(t('away'))}</small>`}${p.role === 'giver' ? `<i class="job">${ICON.giver}</i>` : mayHand() ? `<button class="hand" data-hand="${esc(p.id)}" title="${esc(t('handOver', { name: p.name }))}" aria-label="${esc(t('handOver', { name: p.name }))}">${ICON.giver}</button>` : ''}</div>`;
    const pet = portrait(team, team === 'orange' ? 4 : 2), canGuess = !(me?.team === team && me.role === 'guesser') && people.length < MAX_TEAM;

    html($(team === 'orange' ? 'lobbyOrange' : 'lobbyBlue'), `<h2>${esc(t(team))}</h2>${giver ? row(giver) : `<button class="seat" data-team="${team}" data-role="giver">${esc(t('sitGive'))}</button>`}${rest.map(row).join('')}${canGuess ? `<button class="seat" data-team="${team}" data-role="guesser">${esc(t(me?.team === team ? 'iGuess' : 'sitGuess'))}</button>` : ''}<span class="mascot" style="background-image:url(${large(pet)});background-position-x:${stand(pet)}"></span>`);
  }
  html($('roomSettings'), `${settingsHtml(room.settings, !host, true)}${host && view.players.length > 3 ? `<button class="btn" data-act="shuffle">${esc(t('shuffle'))}</button>` : ''}`);
  $('startButton').hidden = !host; setText('startButton', 'start');
  $('lobbyNote').textContent = host ? '' : t('waitHost');
}
function settingsHtml(s, locked, inRoom) {
  const seg = (key, field, values, note = '') => `<div class="setting"><span>${esc(t(key))}</span><div class="seg" data-key="${field}">${values.map(([v, text]) => `<button data-v="${v}" class="${String(s[field]) === String(v) ? 'on' : ''}" ${locked ? 'disabled' : ''}>${esc(text)}</button>`).join('')}</div>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
  const clock = clockOf(s.timer, inRoom ? view.players.filter(p => !p.bot).length : 1);
  return seg('timer', 'timer', Object.keys(TIMERS).map(k => [k, t(`timer${k[0].toUpperCase()}${k.slice(1)}`)]), clock ? t('timerNote', clock) : t('timerOffNote')) + (inRoom ? seg('words', 'lang', [['tr', t('turkish')], ['en', t('english')]]) : '') + seg('botLevel', 'skill', SKILLS.map(k => [k, t(k)]));
}
const settingFrom = b => ({ [b.closest('.seg').dataset.key]: b.dataset.v });
$('roomSettings').addEventListener('click', e => {
  if (e.target.closest('[data-act="shuffle"]')) { ask('shuffle', {}); return; }
  const b = e.target.closest('.seg button'); if (!b || b.disabled) return; const change = settingFrom(b);
  if (change.timer) { roomTimer = change.timer; store.set('roomTimer', roomTimer); }
  ask('settings', { settings: { ...view.room.settings, ...change } });
});
for (const id of ['lobbyOrange', 'lobbyBlue']) $(id).addEventListener('click', e => { const h = e.target.closest('[data-hand]'); if (h) { ask('seat', { player: h.dataset.hand }); return; } const b = e.target.closest('button[data-team]'); if (b) ask('seat', { team: b.dataset.team, role: b.dataset.role }); });
$('startButton').onclick = () => { sound.unlock(); ask('start', {}); };
$('copyInvite').onclick = async () => {
  const url = $('inviteUrl').value;
  if (kit) { const how = await kit.invite(url, { title: 'Murmur', text: t('tagline') }); if (how === 'copied') toast(t('copied')); else if (how === 'failed') $('inviteUrl').select(); return; }
  if (navigator.share && touch.matches) { try { await navigator.share({ title: 'Murmur', text: t('tagline'), url }); return; } catch {} }
  try { await navigator.clipboard.writeText(url); toast(t('copied')); } catch { $('inviteUrl').select(); }
};

// ---------- Menu ----------
function paintMenu() {
  if ($('menu').hidden) return;
  const taken = new Set((view?.players || []).filter(p => p.id !== me?.id && !p.bot).map(p => p.color)), mine = me?.color || identity.color;
  html($('swatches'), COLORS.filter(c => !taken.has(c)).map(c => `<button data-c="${c}" class="${c === mine ? 'on' : ''}" aria-label="${c}" aria-pressed="${c === mine}">${bird({ color: c, name: me?.name || identity.name || '?' }, lang)}</button>`).join(''));
  for (const b of $('langSwitch').children) b.classList.toggle('on', b.dataset.lang === lang);
  const room = view?.room, solo = !room || room.mode === 'solo'; $('soloSettings').hidden = !solo;
  if (solo) html($('soloSettings'), settingsHtml(room ? room.settings : prefs, false, false));
  const box = $('accountBox'); box.hidden = Boolean(party) || !account;
  if (!box.hidden) html(box, account.user ? `<span>${esc(t('signedIn', { name: account.user.name }))}</span><button class="btn" data-account="out">${esc(t('signOut'))}</button>` : `<button class="btn" data-account="in">${esc(t('signIn'))}</button>`);
  $('leaveRoom').hidden = !view || Boolean(party);
  if (document.activeElement !== $('nameInput')) $('nameInput').value = identity.name; $('nameInput').placeholder = me?.name || '';
}
$('menuButton').onclick = () => { sound.unlock(); $('menu').hidden = !$('menu').hidden; paintMenu(); };
$('closeMenu').onclick = () => { $('menu').hidden = true; };
$('menu').addEventListener('click', e => { if (e.target === $('menu')) $('menu').hidden = true; });
$('swatches').addEventListener('click', e => { const b = e.target.closest('button[data-c]'); if (!b) return; identity.color = b.dataset.c; store.set('color2', identity.color); saveIdentity(); setTimeout(paintMenu, 60); });
let nameTimer;
$('nameInput').addEventListener('input', () => { clearTimeout(nameTimer); nameTimer = setTimeout(saveIdentity, 400); });
$('nameInput').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') $('nameInput').blur(); });
$('nameInput').addEventListener('blur', () => { clearTimeout(nameTimer); saveIdentity(); });
function saveIdentity() {
  identity.name = cleanName($('nameInput').value, '', party ? 18 : 16); store.set('name', identity.name);
  kit?.profile.set({ name: identity.name, color: identity.color });
  if (view) send('identity', { name: identity.name || undefined, color: identity.color });
  partyIdentity(party, { name: identity.name || me?.name, color: identity.color });
}
$('langSwitch').addEventListener('click', e => {
  const b = e.target.closest('button[data-lang]'); if (!b) return;
  lang = b.dataset.lang; t = translator(lang); store.set('lang', lang); kit?.lang.set(lang);
  prefs = { ...prefs, lang }; store.set('settings', prefs); paint(); paintMenu();
});
$('soloSettings').addEventListener('click', e => {
  const b = e.target.closest('.seg button'); if (!b) return;
  prefs = { ...prefs, ...settingFrom(b) }; store.set('settings', prefs);
  if (view?.room.mode === 'solo') request('settings', { settings: { ...view.room.settings, ...settingFrom(b) } }).catch(() => {});
  paintMenu();
});
$('accountBox').addEventListener('click', e => {
  const b = e.target.closest('[data-account]'); if (!b) return;
  if (b.dataset.account === 'in') window.Wleeaf?.login(location.pathname + location.search);
  else window.Wleeaf?.logout().then(() => { account = { user: null }; paintMenu(); }).catch(() => {});
});
$('leaveRoom').onclick = () => {
  $('menu').hidden = true; voice?.leave();
  if (socket?.readyState === 1) { send('leave'); try { socket.close(1000, 'Left'); } catch {} }
  wanted = false; socket = null; seat = null; view = null; me = null; store.remove('session', true);
  clearFlyers(); history.replaceState(null, '', BASE); paint();
};
const help = () => { $('menu').hidden = true; $('helpDialog').showModal(); };
$('helpButton').onclick = help; $('howTo').onclick = help; $('menuHelp').onclick = help;
$('closeHelp').onclick = $('gotIt').onclick = () => $('helpDialog').close();
$('soundButton').onclick = () => { sound.unlock(); sound.setEnabled(!sound.enabled); store.set('sound', sound.enabled); kit?.sound.set(sound.enabled); paintTools(); sound.play('chirp'); };
function toast(message) {
  const el = $('toast'); if (!message) return;
  // Never over the cards: on the banner while no clue is up, else at the foot of the page.
  el.classList.toggle('up', screen() === 'game' && view?.game?.phase === 'clue' && !held); el.textContent = message; el.hidden = false; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { el.hidden = true; }, 3200);
}

// ---------- Keyboard (also keys forwarded by Play's party page) ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (held1) dropCard(true); $('menu').hidden = true; $('cluesSheet').hidden = true; if (armed) { armed = null; stickersOpen = false; if (view?.game) { paintBoard(); paintDock(); } } return; }
  if (e.target.closest?.('input, textarea, dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
  const g = view?.game; if (!g || screen() !== 'game') return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 }[e.key];
  if (step !== undefined) {
    e.preventDefault(); let i = focusTile; for (let s = 0; s < 25; s++) { i = (i + step + 25) % 25; if (!g.revealed[i]) break; }
    focusTile = i; [...cards()].forEach((c, j) => { c.tabIndex = j === i ? 0 : -1; }); cards()[i].focus(); look(i);
  } else if (e.key === ' ' || e.key === 'Enter') {
    if (!(document.activeElement?.closest?.('.card') || e.isTrusted === false)) return; e.preventDefault(); if (e.repeat) return;
    if (e.key === 'Enter' && guessing() && !armed) { if (!held1 && !g.revealed[focusTile]) { keyHeld = true; liftCard(focusTile); } } else tapCard(focusTile);
  } else if ((e.key === 'e' || e.key === 'E') && guessing() && g.picks > 0) $('endTurn').click();
});

// Enter is held like a finger: letting go puts the card down.
let keyHeld = false;
document.addEventListener('keyup', e => { if (e.key === 'Enter' && keyHeld) { keyHeld = false; dropCard(true); } });
addEventListener('blur', () => { if (keyHeld) { keyHeld = false; dropCard(true); } });

// ---------- Start ----------
$('roleSwitch').addEventListener('click', e => { const b = e.target.closest('button[data-role]'); if (!b) return; soloRole = b.dataset.role; store.set('role', soloRole); paintTexts(); });
$('playNow').onclick = () => { sound.unlock(); intent = { create: 'solo', settings: { ...prefs, lang }, role: soloRole }; seat = null; gone = false; connect(); };
$('playFriends').onclick = () => { sound.unlock(); intent = { create: 'room', settings: { ...prefs, lang, timer: roomTimer } }; seat = null; gone = false; connect(); };
const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
if (party) { preopenGameSocket(WS_PATH); connect(); }
else if (roomParam) { if (seat?.room !== roomParam) { seat = null; intent = { join: roomParam }; } connect(); }
else if (seat) connect();
// In a party match the way out is the party's own page (the kit gives the link).
if (party && kit) { const a = kit.brand(document.createElement('a')); a.className = 'btn'; a.textContent = 'Murmur'; $('menu').querySelector('footer').append(a); }
paint();
probeRoutes();
// For the browser checks (tests/browser.mjs): what the page last heard.
globalThis.__murmur = { state: () => view, voice: () => voice && { active: voice.active, peers: [...voice.peers.values()].map(p => p.pc.connectionState), speaking: [...voice.speaking] } };
