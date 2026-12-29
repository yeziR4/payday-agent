// The public demo: pretend money, and a private copy for each visitor that lives only in memory.
import { randomBytes } from 'node:crypto';
import { PayError } from './moove.js';
import { NETWORKS } from './networks.js';
import { createService } from './service.js';

// What $1 became on 2026-12-29. Used, and labelled as saved, when Moove can't give a live price.
const SAVED = { solana: 1, base: 0.99937, arbitrum: 0.99936, ethereum: 0.99881, bnb: 0.99931 };

// Visitors share prices and a limit, so the demo stays inside Moove's 20 prices a minute.
export function sharedPrices(moove, { now = Date.now, perMinute = 12, keep = 300_000 } = {}) {
  const cache = new Map();
  let minute = 0;
  let used = 0;
  const allowed = () => { const m = Math.floor(now() / 60_000); if (m !== minute) { minute = m; used = 0; } return (used += 1) <= perMinute; };
  return {
    async quote({ amount, to, network }) {
      if (to.startsWith('@')) {
        if (!allowed()) throw new PayError('The demo is busy. Try that @handle again in a minute, or use a wallet address.');
        return moove.quote({ amount, to, network });
      }
      const key = `${network} ${amount}`;
      let hit = cache.get(key);
      if (!hit || now() - hit.at > keep) {
        if (cache.size > 1000) cache.clear();
        hit = { at: now(), toAmount: allowed() ? moove.quote({ amount, to, network }).then((q) => q.toAmount, () => null) : Promise.resolve(null) };
        cache.set(key, hit);
        hit.toAmount.then((v) => { if (v === null) cache.delete(key); });
      }
      const live = await hit.toAmount;
      return { fromAmount: amount, toAmount: live ?? String(Number(amount) * SAVED[network]), toAddress: to, toToken: { address: NETWORKS[network].token }, steps: [{}], saved: live === null };
    },
  };
}

export function createDemo({ moove, reader, now = Date.now, most = 300, idle = 7_200_000 }) {
  const visitors = new Map();
  const prices = sharedPrices(moove, { now });
  const drop = (id) => { visitors.get(id)?.service.close(); visitors.delete(id); };
  return {
    size: () => visitors.size,
    async visitor(id) {
      for (const [key, v] of visitors) if (now() - v.seen > idle && !v.busy) drop(key);
      let v = visitors.get(id);
      let isNew = false;
      if (!v) {
        if (visitors.size >= most) { const oldest = [...visitors].find(([, x]) => !x.busy); if (!oldest) throw new PayError('The demo is full. Try again in a few minutes.'); drop(oldest[0]); }
        isNew = true;
        id = randomBytes(18).toString('base64url');
        v = { service: createService({ moove: prices, reader, demo: true, now }), busy: 0 };
        v.start = v.service.example();
      }
      v.seen = now();
      visitors.delete(id);
      visitors.set(id, v);
      v.busy += 1;
      try { await v.start; } catch (error) { v.busy -= 1; drop(id); throw error; }
      return { id, isNew, service: v.service, done: () => { v.busy -= 1; } };
    },
  };
}
