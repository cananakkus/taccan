// Voice chat for rooms: peer-to-peer WebRTC between the people of one room. The server
// owns who is in the call and relays offers, answers and ICE candidates between them; audio
// goes browser to browser, or through the TURN relay. Relay credentials come from the shared
// Play voice broker (VOICE_SERVICE_URL + VOICE_SERVICE_KEY) or, without it, are made here
// from TURN_HOST + TURN_SHARED_SECRET (Coturn's REST scheme). Party matches have none: the
// party page hosts the call around the game.
import { createHmac, createHash } from 'node:crypto';

export const APPLICATION = 'murmur';
export function voiceProvider(env = process.env) {
  const ttl = Number(env.VOICE_CREDENTIAL_TTL_SECONDS || 600);
  if (!Number.isInteger(ttl) || ttl < 120 || ttl > 3600) throw Error('VOICE_CREDENTIAL_TTL_SECONDS must be between 120 and 3600');
  const url = env.VOICE_SERVICE_URL, key = env.VOICE_SERVICE_KEY;
  if (Boolean(url) !== Boolean(key)) throw Error('VOICE_SERVICE_URL and VOICE_SERVICE_KEY go together');
  return async ({ roomId, playerId }, now = Date.now()) => {
    if (url) {
      const response = await fetch(`${url.replace(/\/$/, '')}/v1/credentials`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ application: APPLICATION, roomId, playerId }), signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw Error('VOICE_UNAVAILABLE');
      const result = await response.json();
      if (!Array.isArray(result.iceServers) || !result.iceServers.length || !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= now + 60000 || result.expiresAt > now + 3605000) throw Error('VOICE_UNAVAILABLE');
      return { iceServers: result.iceServers, expiresAt: result.expiresAt };
    }
    const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
    const expires = Math.floor(now / 1000) + ttl;
    if (env.TURN_HOST && env.TURN_SHARED_SECRET) {
      const subject = createHash('sha256').update(JSON.stringify([APPLICATION, roomId, playerId])).digest('hex').slice(0, 32);
      const username = `${expires}:${subject}`, credential = createHmac('sha1', env.TURN_SHARED_SECRET).update(username).digest('base64');
      iceServers.push({ urls: `stun:${env.TURN_HOST}:3478` }, { urls: [`turn:${env.TURN_HOST}:3478`, `turn:${env.TURN_HOST}:3478?transport=tcp`], username, credential });
    }
    return { iceServers, expiresAt: expires * 1000 };
  };
}

export function createVoice(hub, provider = voiceProvider()) {
  const call = room => (room.voice ||= { peers: new Set(), muted: new Set() });
  const socketOf = (room, id) => room.players.find(p => p.id === id)?.ws;
  const tell = (room, except, msg) => { for (const id of call(room).peers) if (id !== except) hub.send(socketOf(room, id), msg); };
  const current = (room, player, ws) => hub.rooms.get(room.code) === room && player.ws === ws;
  const credentials = async (room, player) => provider({ roomId: room.code, playerId: player.id });
  return {
    view(room) { const v = call(room); return { peers: [...v.peers], muted: [...v.muted] }; },
    leave(room, player) {
      const v = call(room);
      if (!v.peers.delete(player.id)) return;
      v.muted.delete(player.id);
      tell(room, player.id, { type: 'voice:peer_left', id: player.id });
      hub.changed(room);
    },
    async handle(room, player, ws, msg, reply) {
      const v = call(room);
      if (room.mode === 'party') { reply(false, { code: 'PARTY' }); return; }
      switch (msg.type) {
        case 'voice:join': {
          if (player.voiceJoining) { reply(false, { code: 'BUSY' }); return; }
          player.voiceJoining = true;
          let config;
          try { config = await credentials(room, player); } catch { player.voiceJoining = false; reply(false, { code: 'VOICE_UNAVAILABLE' }); return; }
          player.voiceJoining = false;
          // The seat may have changed while the credentials were on their way.
          if (!current(room, player, ws)) { reply(false, { code: 'NO_SEAT' }); return; }
          const peers = [...v.peers].filter(id => id !== player.id);
          if (!v.peers.has(player.id)) { v.peers.add(player.id); tell(room, player.id, { type: 'voice:peer_joined', id: player.id }); hub.changed(room); }
          reply(true, { peers, ...config });
          return;
        }
        case 'voice:credentials': {
          if (!v.peers.has(player.id)) { reply(false, { code: 'NOT_IN_VOICE' }); return; }
          try { const config = await credentials(room, player); if (!current(room, player, ws) || !v.peers.has(player.id)) throw Error(); reply(true, config); } catch { reply(false, { code: 'VOICE_UNAVAILABLE' }); }
          return;
        }
        case 'voice:signal': {
          const ok = v.peers.has(player.id) && v.peers.has(msg.target) && ['offer', 'answer', 'candidate'].includes(msg.kind) &&
            (msg.sdp === undefined || (typeof msg.sdp === 'string' && msg.sdp.length < 24000)) && (msg.candidate === undefined || (typeof msg.candidate === 'string' && msg.candidate.length < 2000));
          if (!ok) { reply(false, { code: 'NOT_IN_VOICE' }); return; }
          hub.send(socketOf(room, msg.target), { type: 'voice:signal', from: player.id, kind: msg.kind, sdp: msg.sdp, candidate: msg.candidate });
          reply(true);
          return;
        }
        case 'voice:leave': this.leave(room, player); reply(true); return;
        case 'voice:mute': {
          if (!v.peers.has(player.id)) { reply(false, { code: 'NOT_IN_VOICE' }); return; }
          if (msg.muted === true) v.muted.add(player.id); else v.muted.delete(player.id);
          hub.changed(room); reply(true); return;
        }
        case 'voice:speaking': {
          if (!v.peers.has(player.id)) return;
          tell(room, player.id, { type: 'voice:speaking', id: player.id, speaking: msg.speaking === true && !v.muted.has(player.id) });
          return;
        }
        default: reply(false, { code: 'UNKNOWN' });
      }
    },
  };
}
