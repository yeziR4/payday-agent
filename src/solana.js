import { USDC } from './networks.js';
import { PayError } from './moove.js';

export const holds = (rows, owner, mint) => (rows ?? []).filter((r) => r.owner === owner && r.mint === mint).reduce((sum, r) => sum + BigInt(r.uiTokenAmount.amount), 0n);

export function createSolana({ url = 'https://api.mainnet-beta.solana.com', fetch: go = fetch } = {}) {
  async function rpc(method, params) {
    let data;
    try {
      const res = await go(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
      data = await res.json();
    } catch { data = null; }
    if (!data || data.error || !('result' in data)) throw new PayError('Solana is not answering right now. Try again in a minute.');
    return data.result;
  }
  const wire = (message, signature) => Buffer.concat([Buffer.from([1]), signature ?? Buffer.alloc(64), message]).toString('base64');
  return {
    async balance(address) {
      const [sol, tokens] = await Promise.all([rpc('getBalance', [address]), rpc('getTokenAccountsByOwner', [address, { mint: USDC }, { encoding: 'jsonParsed' }])]);
      return { sol: sol.value / 1e9, usdc: tokens.value.reduce((s, t) => s + Number(t.account.data.parsed.info.tokenAmount.amount), 0) / 1e6 };
    },
    // Runs the exact payment without signing it. Nothing moves.
    async dryRun(message) {
      const r = (await rpc('simulateTransaction', [wire(message), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }])).value;
      return { error: r.err, before: r.preTokenBalances ?? [], after: r.postTokenBalances ?? [], sol: r.preBalances ? r.preBalances[0] - r.postBalances[0] : null };
    },
    send: (message, signature) => rpc('sendTransaction', [wire(message, signature), { encoding: 'base64', preflightCommitment: 'confirmed' }]),
    // 'paid', 'failed', or null while Solana has no answer.
    async outcome(signature) {
      const s = (await rpc('getSignatureStatuses', [[signature], { searchTransactionHistory: true }])).value[0];
      if (!s) return null;
      if (s.err) return 'failed';
      return s.confirmationStatus === 'processed' ? null : 'paid';
    },
  };
}
