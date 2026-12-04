import { io } from 'socket.io-client';

import type { AckResponse, TurnCredentialsResponse } from '../types';
import { getBasePath } from './runtime';
import { createAccountRenewal, requestAccountSession } from './account-session';
import { watchSocket } from './net-watchdog.js';

export const socket = io({
  path: `${getBasePath()}socket.io`,
  // The watchdog below decides when a connection is dead; this only spaces out
  // Socket.IO's own retries.
  reconnectionDelay: 500,
  reconnectionDelayMax: 2000,
  auth: (done) => {
    if(new URLSearchParams(location.search).has('party')){done({});return;}
    requestAccountSession().then(session => {
      accountRenewal.setToken(session?.token);
      done(session?.token ? { accountToken: session.token } : {});
    }).catch(() => { accountRenewal.setToken(); done({ accountUnavailable: true }); });
  },
});
const accountRenewal = createAccountRenewal(socket);
let accountRetryTimer: ReturnType<typeof setTimeout> | undefined;
socket.on('connect', () => clearTimeout(accountRetryTimer));
socket.on('connect_error', () => {
  // Socket.IO retries transport failures itself, but middleware rejections
  // require an explicit reconnect with a freshly obtained account proof.
  if (socket.active) return;
  clearTimeout(accountRetryTimer);
  accountRetryTimer = setTimeout(() => socket.connect(), 5000);
});

// ── Connection watchdog ──
// Socket.IO alone notices a dead connection only after its 45 s heartbeat, and
// its retries back off. The shared watchdog (net-watchdog.js) pings when the
// server has been quiet, drops a connection that stays silent, replaces an
// attempt that hangs, and retries at once when the network comes back. Limits
// are wider than a realtime game's: a turn-based table tolerates a slow line.
// Each engine (one per connection attempt) is one "socket" to the watchdog.
type Engine = { readyState: string; on: (event: string, fn: () => void) => unknown };
const watched = new WeakMap<Engine, { readyState: number; close: () => void }>();
const currentEngine = () => (socket.io as unknown as { engine?: Engine }).engine;
const watchdog = watchSocket({
  socket: () => {
    const engine = currentEngine();
    if (!engine) return null;
    let handle = watched.get(engine);
    if (!handle) {
      handle = {
        get readyState() {
          if (currentEngine() !== engine) return 3;
          if (engine.readyState === 'closed') return 3;
          if (engine.readyState === 'closing') return 2;
          return socket.connected ? 1 : 0;
        },
        close() {},
      };
      watched.set(engine, handle);
      engine.on('packet', () => watchdog.heard());
    }
    return handle;
  },
  active: () => true,
  reconnect: () => reconnectNow(),
  ping: () => { if (socket.connected) socket.emit('net:ping', {}, () => {}); },
  silentMs: 6000,
  quietMs: 1500,
  connectMs: 8000,
});
// The watchdog expects an answer after a connection opens; ask for one once it
// has had a tick to see the open.
socket.on('connect', () => { setTimeout(() => { if (socket.connected) socket.emit('net:ping', {}, () => {}); }, 400); });

// Drop whatever connection or attempt there is and start a fresh one now.
export function reconnectNow() {
  socket.disconnect();
  socket.connect();
}

export function emitWithAck<T extends Record<string, unknown>>(
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!socket.connected) {
      reject(new Error('Disconnected. Wait for the connection to recover.'));
      return;
    }
    socket.timeout(timeoutMs).emit(event, payload, (error: Error | null, response: AckResponse<T>) => {
      if (error) {
        reject(new Error(`Request timed out (${event}).`));
        return;
      }

      if (!response) {
        reject(new Error('No response from server.'));
        return;
      }

      if (response.ok) {
        resolve(response);
        return;
      }

      reject(new Error(response.error || 'Request rejected.'));
    });
  });
}

export async function fetchTurnCredentials(): Promise<TurnCredentialsResponse> {
  return emitWithAck<TurnCredentialsResponse & Record<string, unknown>>('voice:credentials', {});
}
