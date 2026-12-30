import { NETWORKS, USDC } from './networks.js';

export class PayError extends Error {}

// Moove prices each payout and builds the unsigned transaction. The agent's own wallet signs it.
export function createMoove({ apiKey, baseUrl = 'https://api.moove.xyz', fetch: go = fetch } = {}) {
  async function call(path, body) {
    let res;
    try {
      res = await go(baseUrl + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(apiKey && { 'X-API-Key': apiKey }) }, ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new PayError('Moove is not answering right now. Try again in a minute.');
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data) return data;
    const code = data?.errors?.[0]?.code;
    if (res.status === 429) throw new PayError('Moove limits how many prices we can ask for. Wait a minute and try again.');
    if (code === 'CANNOT_CREATE_QUOTE') throw new PayError('Moove can’t price this payout. Check the address or @handle and the network.');
    if (code === 'INVALID_DESTINATION') throw new PayError('That address or @handle can’t be paid on that network.');
    if (code === 'SEND_ACCOUNT_NOT_READY') throw new PayError('The agent’s wallet isn’t connected to your Moove account yet.');
    throw new PayError(data?.errors?.[0]?.message ?? `Moove answered ${res.status}.`);
  }
  return {
    quote: ({ amount, from, to, network }) => call('/v1/quote/send', { fromAmount: amount, toAddress: to, ...(from && { fromAddress: from }), fromChainId: NETWORKS.solana.chain, fromTokenAddress: USDC, toChainId: NETWORKS[network].chain, toTokenAddress: NETWORKS[network].token }),
    record: (signature, quote, description) => call('/v1/transaction', { transaction: signature, quote, product: 'send', description }),
    // 'processing', 'settled' or 'failed'. Settled means it arrived, also on another network.
    status: async (id) => (await call(`/v1/transaction/${encodeURIComponent(id)}`)).status,
  };
}
