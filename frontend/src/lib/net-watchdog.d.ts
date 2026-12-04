// Types for the shared connection watchdog (net-watchdog.js, copied from the
// other realtime games unchanged).
export interface WatchedSocket { readyState: number; close?: () => void }
export interface WatchOptions {
  socket: () => WatchedSocket | null | undefined;
  active: () => boolean;
  reconnect: (why: string) => void;
  ping?: (() => void) | null;
  now?: () => number;
  silentMs?: number; quietMs?: number; connectMs?: number; retryMs?: number; probeMs?: number;
  tickMs?: number; handshakeMs?: number; firstConnectMs?: number;
}
export interface WatchHandle { heard(): void; readonly everOpened: boolean; stop(): void }
export declare function watchSocket(options: WatchOptions): WatchHandle;
export declare class Watchdog {
  constructor(options?: Partial<WatchOptions>);
  heard(now: number): void;
  probe(now: number): void;
  tick(now: number, ws: WatchedSocket | null | undefined, state?: { active?: boolean; hidden?: boolean }): string | null;
  everOpened: boolean;
}
export declare const SILENT_MS: number, QUIET_MS: number, CONNECT_MS: number, RETRY_MS: number, PROBE_MS: number, TICK_MS: number, HANDSHAKE_MS: number, FIRST_CONNECT_MS: number;
