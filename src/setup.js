// Makes the agent's wallet. With --copy-key, puts its key on the clipboard so it can be added to Phantom and connected to Moove.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openWallet } from './wallet.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = process.env.DATA_DIR ?? `${root}data`;
mkdirSync(data, { recursive: true });
const wallet = openWallet(`${data}/agent-wallet.json`);
if (!process.env.DATA_DIR && !existsSync(`${root}.env`)) writeFileSync(`${root}.env`, 'MOOVE_API_KEY=\n', { mode: 0o600 });
console.log(`\nThe agent's wallet address:\n${wallet.address}\n`);
if (process.argv.includes('--copy-key')) {
  const [tool, ...args] = { win32: ['clip'], darwin: ['pbcopy'] }[process.platform] ?? ['xclip', '-selection', 'clipboard'];
  const { status } = spawnSync(tool, args, { input: wallet.secret() });
  console.log(status === 0
    ? 'Its private key is on your clipboard. Paste it only into Phantom, then copy something else.\nAnyone who has it can spend what is in this wallet. Never paste it into a chat.'
    : 'The key could not be copied to the clipboard on this computer.');
}
