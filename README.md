# Payday agent

An AI agent with its own wallet that pays the people you work with. Give it invoices and messages. It checks each one, holds back anything odd, and pays everyone else through Moove after one yes.

**Try it: https://payday-demo-production.up.railway.app** Pretend money only. Each visitor gets their own copy.

## Run it

Needs Node 24 or newer.

    npm install
    npm start      # http://localhost:4350, pretend money and real Moove prices
    npm test

Press **Load the example** for four made-up people and six messages.

## What it does

1. **Reads.** Claude, or simple rules in the test version, copies out who is asking, how much and for what.
2. **Checks.** Fixed rules, not AI, hold a payment when the wallet changed, the amount isn't what you agreed, the bill came twice, the currency isn't dollars, or the sender isn't on your list.
3. **Prices.** Moove quotes every payout from USDC on Solana to Solana, Base, Arbitrum, Ethereum or BNB Chain. A Moove @handle works too.
4. **Pays.** One approval covers exactly the list on screen. If the list changes, it asks again.

## Safety

- A message can never set where money goes. Only you can change a person's wallet.
- An amount or address counts only if it is really in the message.
- The agent can spend only what is in its own wallet.
- With real payments on, each transaction is run on Solana unsigned first. It is stopped unless it spends exactly the approved amount.
- The signature is saved before sending, and an unclear payment is never sent again by itself.

## Real payments

1. `node src/setup.js --copy-key` makes the agent's wallet and copies its private key.
2. Import that key into a wallet app such as Phantom, then add the wallet to your Moove account by signing Moove's message.
3. Create a Moove Send Agent key at moove.xyz/business/manage/api-keys and paste it into `.env` after `MOOVE_API_KEY=`.
4. Send the wallet a little USDC, and SOL for network costs. Keep only what the agent may spend in it.
5. `npm run live` opens it at http://localhost:4352.

## Settings (`.env`)

| Name | Use |
| - | - |
| `PAYDAY_READER=claude` | Read messages with Claude. Sign in with `ant auth login` or set `ANTHROPIC_API_KEY` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)) |
| `PAYDAY_DEMO=yes` | The public demo: a private pretend copy for each visitor, kept in memory. It has no wallet, and it won't start with real payments on |
| `PAYDAY_LIVE=yes` | Real payments. Creates the agent's wallet in `data/agent-wallet.json` |
| `PAYDAY_MAX` | The most one real payday can spend. $25 unless you change it |
| `MOOVE_API_KEY` | Needed for real payments: a Moove Send Agent key |
| `SOLANA_RPC` | Your own Solana connection |

## Not proven yet

- One real payment has been made: a $1 USDC test on Solana on 2026-12-30, to the owner's own wallet. Moove marked it settled.
- No real payment has gone to Base, Arbitrum, Ethereum or BNB Chain yet. Unsigned $50 payouts to them passed Solana's dry run on 2026-12-29.
- The Claude reader has been tested against a stand-in, not the real service.
- Arrival is read from Moove's status for each payment. That has worked for real on Solana only.
