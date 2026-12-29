import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encode } from './base58.js';
import { createMoove } from './moove.js';
import { basicReader, claudeReader } from './reader.js';
import { createService } from './service.js';
import { createSolana } from './solana.js';
import { startServer } from './server.js';
import { openWallet } from './wallet.js';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const data = process.env.DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url));
mkdirSync(data, { recursive: true });
const real = process.env.PAYDAY_LIVE === 'yes';
// Without the key, Moove skips its account checks and the payout isn't tied to the owner.
if (real && !process.env.MOOVE_API_KEY) { console.error('Real payments need MOOVE_API_KEY (Moove Send Agent). Nothing was started.'); process.exit(1); }
const live = real ? { wallet: openWallet(`${data}/agent-wallet.json`), solana: createSolana({ url: process.env.SOLANA_RPC }), encode } : null;
const service = createService({ dbPath: `${data}/${real ? 'live' : 'test'}.db`, moove: createMoove({ apiKey: real ? process.env.MOOVE_API_KEY : undefined }), reader: process.env.PAYDAY_READER === 'claude' ? claudeReader() : basicReader, live });
const { origin } = await startServer({ service, port: Number(process.env.PORT) || 4350 });
console.log(`Payday agent is running at ${origin} (${real ? 'REAL payments' : 'pretend money'}).`);
