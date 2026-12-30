// The agent's own Solana wallet. Its key stays in one local file and never leaves this computer.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decode, encode } from './base58.js';

export function openWallet(file) {
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(file, JSON.stringify({ about: 'The payday agent’s wallet. Anyone with this file can spend what is in it.', key: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') }), { mode: 0o600, flag: 'wx' });
  }
  const key = createPrivateKey({ key: Buffer.from(JSON.parse(readFileSync(file, 'utf8')).key, 'base64'), type: 'pkcs8', format: 'der' });
  const address = encode(createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32));
  // The form wallet apps import: the secret half, then the address, in base58.
  const secret = () => encode(Buffer.concat([key.export({ type: 'pkcs8', format: 'der' }).subarray(-32), decode(address)]));
  return { address, secret, sign: (message) => sign(null, message, key) };
}
