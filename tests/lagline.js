// A congested line for the browser checks: a TCP proxy in front of the game server that holds
// every chunk `oneWay` ms each way (a fresh draw per chunk, in order, so chunks bunch up behind a
// slow one, as on a link with a download filling its buffers), stalls a chunk now and then for a
// retransmission (`loss`, `rto`), and makes each new connection wait `setupTrips` round trips
// before any byte passes (TCP and TLS set-up through the edge). Pages, assets and the game socket
// all go through it.
//   const line = await lagline({ port: 3970, target: 3962, oneWay: [600, 1200] }); ... line.close();
import net from 'node:net';

// stalls: { every, for } in ms, a window where nothing gets through (a Wi-Fi hiccup, a full
// upload buffer), every so often after the first `every`.
export async function lagline({ port, target, host = '127.0.0.1', oneWay = [600, 1200], loss = 0.01, rto = 500, setupTrips = 2, seed = 7, stalls = null }) {
  let x = seed >>> 0 || 1;
  const rand = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const t0 = Date.now();
  const stallEnd = at => { if (!stalls) return at; const k = Math.floor((at - t0) / stalls.every); const start = t0 + k * stalls.every; return k > 0 && at < start + stalls.for ? start + stalls.for : at; };
  const delay = () => oneWay[0] + rand() * (oneWay[1] - oneWay[0]) + (rand() < loss ? rto : 0);
  const sockets = new Set();
  // One direction: each chunk leaves at max(its own time, the previous chunk's), never reordered
  // (one queue and one timer per direction: separate timers can fire out of order).
  const pipe = (from, to) => {
    const q = []; let last = 0, timer = null, ended = false;
    const pump = () => {
      timer = null;
      while (q.length && q[0].at <= Date.now()) { const { chunk } = q.shift(); if (chunk === null) { to.end(); return; } if (!to.destroyed) to.write(chunk); }
      if (q.length) timer = setTimeout(pump, Math.max(1, q[0].at - Date.now()));
    };
    const push = chunk => { const at = stallEnd(Math.max(last, Date.now() + (chunk === null ? oneWay[0] : delay()))); last = at; q.push({ at, chunk }); if (!timer) timer = setTimeout(pump, Math.max(1, q[0].at - Date.now())); };
    from.on('data', chunk => push(chunk));
    from.on('end', () => { if (!ended) { ended = true; push(null); } });
  };
  const server = net.createServer(client => {
    sockets.add(client); client.on('close', () => sockets.delete(client));
    client.pause();
    const setup = setupTrips * (oneWay[0] + oneWay[1]);   // round trips at the mean one-way time
    setTimeout(() => {
      if (client.destroyed) return;
      const up = net.connect(target, host, () => { pipe(client, up); pipe(up, client); client.resume(); });
      sockets.add(up); up.on('close', () => sockets.delete(up));
      const kill = () => { client.destroy(); up.destroy(); };
      up.on('error', kill); client.on('error', kill);
      client.on('close', () => setTimeout(() => up.destroy(), oneWay[1])); up.on('close', () => setTimeout(() => client.destroy(), oneWay[1]));
    }, setup);
  });
  await new Promise(resolve => server.listen(port, host, resolve));
  server.unref();
  // drop(): cut every open connection at once (a phone switching networks); the line stays up.
  return { close: () => { for (const s of sockets) s.destroy(); server.close(); }, drop: () => { for (const s of sockets) s.destroy(); } };
}
