// Token addresses are fixed here, never searched by name: catalogues also list look-alikes.
import { isAddress } from './base58.js';

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const evm = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);
export const NETWORKS = {
  solana: { name: 'Solana', chain: '792703809', token: USDC, symbol: 'USDC', valid: isAddress },
  base: { name: 'Base', chain: '8453', token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', valid: evm },
  arbitrum: { name: 'Arbitrum', chain: '42161', token: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', symbol: 'USDC', valid: evm },
  ethereum: { name: 'Ethereum', chain: '1', token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', valid: evm },
  bnb: { name: 'BNB Chain', chain: '56', token: '0x55d398326f99059fF775485246999027B3197955', symbol: 'USDT', valid: evm },
};
// Capital letters mean nothing in 0x addresses, and everything in Solana ones.
export const sameAddress = (a, b) => (a?.startsWith('0x') && b?.startsWith('0x') ? a.toLowerCase() === b.toLowerCase() : a === b);
export const short = (a) => (a ? `${a.slice(0, 5)}…${a.slice(-4)}` : '');
