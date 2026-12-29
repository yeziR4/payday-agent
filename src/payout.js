// Builds one payout and refuses it unless Solana's dry run shows exactly what was approved.
import { NETWORKS, USDC, sameAddress } from './networks.js';
import { PayError } from './moove.js';
import { build, parse } from './message.js';
import { holds } from './solana.js';

export function checkQuote(quote, { amount, address, network }) {
  const net = NETWORKS[network];
  const wrong = !sameAddress(quote.toAddress, address) || !sameAddress(quote.toToken?.address, net.token) || Number(quote.fromAmount) !== amount
    || quote.steps?.length !== 1 || !(Number(quote.toAmount) <= amount * 1.01);
  if (wrong) throw new PayError('Moove’s answer didn’t match this payment, so it was stopped.');
  if (!(Number(quote.toAmount) >= amount * 0.97 - 0.5)) throw new PayError('Fees are too high for this payout right now.');
  return quote;
}

export async function preparePayout({ moove, solana, from, amount, address, network }) {
  const quote = checkQuote(await moove.quote({ amount: amount.toFixed(2), from, to: address, network }), { amount, address, network });
  const parsed = parse(Buffer.from(quote.steps[0].transactionData.data, 'base64'));
  if (parsed.header[0] !== 1 || parsed.keys[0] !== from) throw new PayError('This payment asked for someone else’s signature, so it was stopped.');
  const message = build(parsed);
  const run = await solana.dryRun(message);
  if (run.error) throw new PayError(/InvalidAccountForFee|AccountNotFound|[Ii]nsufficient|"Custom":1\b/.test(JSON.stringify(run.error)) ? 'The agent’s wallet needs more USDC, or a little SOL for network costs.' : 'Solana’s dry run of this payment failed, so nothing was sent.');
  const raw = BigInt(Math.round(amount * 1e6));
  const others = [...new Set(run.before.filter((r) => r.owner === from && r.mint !== USDC).map((r) => r.mint))];
  const safe = holds(run.before, from, USDC) - holds(run.after, from, USDC) === raw
    && others.every((m) => holds(run.after, from, m) >= holds(run.before, from, m))
    && run.sol !== null && run.sol < 10_000_000
    && (network !== 'solana' || holds(run.after, address, USDC) - holds(run.before, address, USDC) === raw);
  if (!safe) throw new PayError('This payment didn’t pass the safety check, so nothing was sent.');
  return { quote, message };
}
