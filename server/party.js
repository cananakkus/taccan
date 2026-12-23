// Murmur's side of Play's private party contract (party-adapter.js is the copy every game shares).
// Matches are kept only while they matter: a finished one is deleted 15 minutes after its result
// (the party has long scored it by then) and any match after 4 hours, so no history of who played
// is kept. A match saved by a build that this one cannot read is dropped.
import { PartyAdapter } from '../party-adapter.js';
export const KEEP_FINISHED_MS = 15 * 60000, KEEP_ANY_MS = 4 * 3600000;

export class MurmurParty extends PartyAdapter {
  constructor({ restore, drop = () => {}, now = () => Date.now(), ...rest }) {
    super({ ...rest, name: 'murmur', restore: saved => { const room = restore(saved); if (!room) throw Error('saved by an older build'); return room; } });
    this.drop = drop; this.now = now; this.finished = new Map(); // match -> when its result was first seen
  }
  prune() {
    const now = this.now();
    for (const [id, record] of this.rooms) {
      if (record.outcome && !this.finished.has(id)) this.finished.set(id, now);
      if (now - (this.finished.get(id) ?? now) > KEEP_FINISHED_MS || now - (record.room.party?.createdAt ?? now) > KEEP_ANY_MS) {
        this.rooms.delete(id); this.savedAt.delete(id); this.finished.delete(id);
        this.db.prepare('DELETE FROM matches WHERE id = ?').run(id);
        this.drop(record.room);
      }
    }
  }
}
