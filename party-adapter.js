import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Private server-to-server contract with the Play party service. Browser requests never
// choose seats or results. Matches are saved only while they matter: a finished match is
// deleted 15 minutes after its result (the party has long scored it by then) and any match
// after 4 hours, so no history of who played is kept.
export const KEEP_FINISHED_MS = 15 * 60000, KEEP_ANY_MS = 4 * 3600000;
export class PartyAdapter {
  constructor({ secret, file, create, restore, capture, result, join, forfeit, drop = () => {}, connected = () => null, minPlayers = 2, maxPlayers = 8, now = () => Date.now() }) {
    if (!secret || secret.length < 32) throw Error('PARTY_SECRET must contain at least 32 characters');
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    Object.assign(this, { secret, create, capture, result, join, forfeit, drop, connected, minPlayers, maxPlayers, now });
    this.rooms = new Map(); this.savedAt = new Map();
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, payload TEXT NOT NULL, snapshot TEXT NOT NULL, outcome TEXT);');
    for (const row of this.db.prepare('SELECT * FROM matches').all()) {
      const payload = JSON.parse(row.payload), snapshot = JSON.parse(row.snapshot), room = restore(snapshot);
      // A match saved by an older build of the game cannot be restored: it is dropped.
      if (!room) { this.db.prepare('DELETE FROM matches WHERE id = ?').run(row.id); continue; }
      this.rooms.set(row.id, { payload, room, outcome: row.outcome ? JSON.parse(row.outcome) : null, createdAt: payload.receivedAt || this.now(), endedAt: row.outcome ? this.now() : null });
    }
  }
  // Tells the party service at once that this match has a result, so the party moves on
  // without waiting for its next poll (it still polls every second). PARTY_NOTIFY_URL is
  // the party service's private /_party/notify; this game's own secret proves the call.
  ended(id) {
    const url = process.env.PARTY_NOTIFY_URL;
    if (!url || typeof fetch !== 'function') return;
    fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ match: id }), signal: AbortSignal.timeout(2000) }).catch(() => {});
  }
  save(id, force = false) {
    const record = this.rooms.get(id); if (!record) return;
    const outcome = record.outcome || this.result(record.room);
    if (!force && !outcome && this.now() - (this.savedAt.get(id) || 0) < 1000) return;
    if (!force && record.outcome) return;
    this.db.prepare('INSERT INTO matches VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, outcome=excluded.outcome')
      .run(id, JSON.stringify(record.payload), JSON.stringify(this.capture(record.room)), outcome ? JSON.stringify(outcome) : null);
    if (outcome && !record.outcome) { record.endedAt = this.now(); this.ended(id); }
    record.outcome = outcome; this.savedAt.set(id, this.now());
  }
  prune() {
    const now = this.now();
    for (const [id, record] of this.rooms) {
      if ((record.endedAt && now - record.endedAt > KEEP_FINISHED_MS) || now - record.createdAt > KEEP_ANY_MS) {
        this.rooms.delete(id); this.savedAt.delete(id);
        this.db.prepare('DELETE FROM matches WHERE id = ?').run(id);
        this.drop(record.room);
      }
    }
  }
  authorized(req) {
    const supplied = Buffer.from((req.headers.authorization || '').replace(/^Bearer /, '')), expected = Buffer.from(this.secret);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }
  async handle(req, res) {
    const url = new URL(req.url, 'http://local');
    if (!url.pathname.startsWith('/_party/')) return false;
    const respond = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!this.authorized(req)) { respond(403, { error: 'Private game interface' }); return true; }
    try {
      let body = {};
      if (req.method === 'POST') {
        let text = ''; for await (const part of req) { text += part; if (text.length > 8192) throw Error('Request too large'); }
        body = JSON.parse(text || '{}');
      }
      if (req.method === 'POST' && url.pathname === '/_party/matches') {
        if (!body || !/^[a-f0-9-]{36}$/.test(body.id) || !Array.isArray(body.players) || body.players.length < this.minPlayers || body.players.length > this.maxPlayers ||
            new Set(body.players.map(p => p?.id)).size !== body.players.length || body.players.some(p => !p || !/^[-a-f0-9]{36}$/.test(p.id) || typeof p.name !== 'string' || p.name.length > 18 || !/^#[a-f0-9]{6}$/i.test(p.color) ||
            (p.bot !== undefined && typeof p.bot !== 'boolean') || (p.skill !== undefined && !['easy', 'normal', 'hard'].includes(p.skill))) ||
            body.players.every(p => p.bot)) throw Error('Invalid match roster');
        let record = this.rooms.get(body.id);
        if (record && JSON.stringify(record.payload.players.map(p => p.id)) !== JSON.stringify(body.players.map(p => p.id))) throw Error('Match roster cannot change');
        if (!record) {
          const payload = { ...body, receivedAt: this.now() };
          record = { payload, room: this.create(payload), outcome: null, createdAt: this.now(), endedAt: null };
          this.rooms.set(body.id, record); this.save(body.id, true);
        }
        respond(200, { room: record.room.code }); return true;
      }
      const match = url.pathname.match(/^\/_party\/matches\/([a-f0-9-]{36})(?:\/(join|forfeit))?$/);
      const record = match && this.rooms.get(match[1]);
      if (!record) { respond(404, { error: 'Match unavailable' }); return true; }
      if (!match[2] && req.method === 'GET') {
        this.save(match[1]);
        respond(200, { room: record.room.code, result: record.outcome, connected: this.connected(record.room), status: record.outcome ? 'completed' : 'active' });
      } else if (match[2] === 'join' && req.method === 'POST') {
        if (record.outcome) throw Error('This match has finished');
        const member = record.payload.players.find(p => p.id === body.player);
        if (!member) throw Error('This seat is not assigned to you');
        if (member.bot) throw Error('Bots cannot be joined');
        respond(200, this.join(record.room, body.player));
      } else if (match[2] === 'forfeit' && req.method === 'POST') {
        const member = record.payload.players.find(p => p.id === body.player);
        if (!member) throw Error('Unknown player');
        if (member.bot) throw Error('Bots cannot forfeit');
        if (!record.outcome) { this.forfeit(record.room, body.player); this.save(match[1], true); }
        respond(200, { ok: true, result: record.outcome, forfeited: record.room.party?.forfeits.includes(body.player) || false });
      } else respond(405, { error: 'Unsupported action' });
    } catch (error) { respond(400, { error: error.message }); }
    return true;
  }
  close() { for (const id of this.rooms.keys()) this.save(id, true); this.db.close(); }
}
