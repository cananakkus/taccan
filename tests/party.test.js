// The private party contract's clean-up: finished matches go 15 minutes after their result, all go after
// 4 hours, and a match this build cannot read is dropped instead of stopping the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MurmurParty, KEEP_FINISHED_MS, KEEP_ANY_MS } from '../server/party.js';

test('party matches are not kept', () => {
  const file = join(tmpdir(), `murmur-party-${process.pid}.sqlite`); let now = 1e9; const dropped = [];
  const make = () => new MurmurParty({ secret: 's'.repeat(40), file, now: () => now, create: p => ({ code: p.id, party: { createdAt: now }, over: false }), capture: r => r, restore: r => (r.old ? null : r),
    result: r => (r.over ? { winners: [], draw: true } : null), join: () => {}, forfeit: () => {}, drop: r => dropped.push(r.code) });
  let party = make();
  const add = (id, extra = {}) => { party.rooms.set(id, { payload: { id, players: [] }, room: { code: id, party: { createdAt: now }, over: false, ...extra }, outcome: null }); party.save(id, true); };
  add('done'); add('long'); add('older', { old: true });
  party.db.close(); party = make();
  assert.deepEqual([...party.rooms.keys()].sort(), ['done', 'long'], 'a match of an older build is dropped');
  party.rooms.get('done').room.over = true; party.save('done', true); party.prune();
  now += KEEP_FINISHED_MS; party.prune(); assert.equal(dropped.length, 0, 'the result stays while the party may ask for it');
  now += 1; party.prune(); assert.deepEqual(dropped, ['done']);
  now += KEEP_ANY_MS; party.prune(); assert.deepEqual(dropped, ['done', 'long']);
  assert.equal(party.db.prepare('SELECT count(*) n FROM matches').get().n, 0, 'nothing is left in the file');
  party.db.close(); for (const end of ['', '-wal', '-shm']) rmSync(file + end, { force: true });
});
