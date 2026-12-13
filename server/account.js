// Optional Play account sign-in (see wleeaf/games/INFRA.md). The browser gets a short-lived
// proof from /account/session/murmur (HS256, signed with PLAY_ACCOUNT_SECRET, audience
// "murmur") and sends it on its socket; a guest sends nothing and plays as before.
// With PLAY_ACCOUNT_SECRET unset, sign-in is off and every proof is refused.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const AUDIENCE = 'murmur';
export function verifyAccountToken(token, secret = process.env.PLAY_ACCOUNT_SECRET, audience = AUDIENCE, now = Date.now()) {
  if (!secret || typeof token !== 'string' || token.length > 4096) return null;
  try {
    const [head, body, sig, ...extra] = token.split('.');
    if (extra.length || !head || !body || !sig) return null;
    if (JSON.parse(Buffer.from(head, 'base64url').toString()).alg !== 'HS256') return null;
    const expected = createHmac('sha256', secret).update(`${head}.${body}`).digest(), got = Buffer.from(sig, 'base64url');
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()), t = Math.floor(now / 1000);
    if (p.iss !== 'wleeaf-play' || p.aud !== audience || !Number.isInteger(p.exp) || p.exp <= t || p.exp > t + 330 || typeof p.sub !== 'string' || !p.sub.trim() || p.sub.length > 100 || typeof p.name !== 'string') return null;
    return { id: p.sub, name: p.name, expires: p.exp, gatewaySid: p.gatewaySid };
  } catch { return null; }
}

// Whether the central session behind a proof is still live (logout anywhere ends it).
// Fails closed: a timeout or an unreachable gateway counts as ended.
export async function accountActive(account, secret = process.env.PLAY_ACCOUNT_SECRET, audience = AUDIENCE) {
  if (!account) return false;
  if (typeof account.gatewaySid !== 'string' || !/^[a-f0-9]{64}$/.test(account.gatewaySid)) return false;
  try {
    const r = await fetch(`${process.env.PLAY_ACCOUNT_URL || 'http://play-account:3100'}/account/validate/${audience}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` }, body: JSON.stringify({ gatewaySid: account.gatewaySid }), signal: AbortSignal.timeout(5000) });
    return r.ok && (await r.json()).active === true;
  } catch { return false; }
}
