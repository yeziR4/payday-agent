import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { basicReader, claudeReader, confirmed } from '../src/reader.js';
import { createService } from '../src/service.js';
import { createDemo, sharedPrices } from '../src/demo.js';
import { PayError } from '../src/moove.js';
import { startServer } from '../src/server.js';
import { preparePayout } from '../src/payout.js';
import { openWallet } from '../src/wallet.js';
import { build } from '../src/message.js';
import { decode, encode } from '../src/base58.js';
import { NETWORKS, USDC } from '../src/networks.js';
import { EXAMPLE_MESSAGES, EXAMPLE_PEOPLE } from '../src/example.js';

const purse = openWallet(join(mkdtempSync(join(tmpdir(), 'payday-')), 'w.json'));
const ADA = EXAMPLE_PEOPLE[0].address;
const message = build({ legacy: false, header: [1, 0, 1], keys: [purse.address, USDC], blockhash: Buffer.alloc(32, 1), instructions: [], lookups: [] });

function world(change = {}) {
  const w = { recorded: [], sent: [], outcome: 'paid', clock: 1_800_000_000_000, ...change };
  w.moove = {
    quote: async ({ amount, from, to, network }) => {
      // The real Moove refuses this when a key is used and no wallet is named.
      if (w.live && from !== purse.address) throw new PayError('The specified source is invalid.');
      return { fromAmount: amount, toAmount: String(Number(amount) * (w.rate ?? 0.999)), toAddress: w.redirect ?? (to[0] === '@' ? ADA : to), toToken: { address: NETWORKS[network].token }, steps: [{ transactionData: { data: message.toString('base64') } }] };
    },
    record: async (...a) => { w.recorded.push(a); return { id: 'm1' }; },
    status: async () => w.arrival ?? 'settled',
  };
  const row = (owner, amount) => ({ owner, mint: USDC, uiTokenAmount: { amount: String(amount) } });
  w.solana = {
    balance: async () => ({ usdc: w.usdc ?? 5000, sol: 0.1 }),
    dryRun: async () => ({ error: w.error ?? null, sol: 5000, before: [row(purse.address, 5_000_000_000)], after: [row(purse.address, 5_000_000_000 - (w.spend ?? 450_000_000)), row(ADA, w.arrives ?? 450_000_000)] }),
    send: async (m, s) => { w.sent.push(encode(s)); if (w.sendFails) throw new Error('timeout'); },
    outcome: async () => w.outcome,
  };
  w.start = () => createService({ dbPath: w.db, moove: w.moove, reader: basicReader, live: w.live ? { wallet: purse, solana: w.solana, encode } : null, max: w.max ?? 500, now: () => w.clock, pause: 0 });
  w.s = w.start();
  return w;
}
const one = async (w, text = EXAMPLE_MESSAGES[0]) => { await w.s.addPerson(EXAMPLE_PEOPLE[0]); await w.s.read({ message: text }); return w.s.view(); };
const pay = async (w) => w.s.payAll({ stamp: (await w.s.view()).stamp });

test('the example: two are ready, four are held for the right reasons', async () => {
  const w = world();
  await w.s.example();
  const v = await w.s.view();
  assert.deepEqual(v.ready.map((r) => [r.name, r.amount]), [['Ada Obi', 450], ['Mei Lin', 800]]);
  assert.deepEqual(v.held.map((r) => [r.name, ...r.problems.map((p) => p.code)]), [['Tunde Bello', 'address'], ['Sofia Cruz', 'amount'], ['Ada Obi', 'duplicate'], ['Payroll Support', 'unknown']]);
  await pay(w);
  const after = await w.s.view();
  assert.equal(after.wallet.balance, 1250);
  assert.equal(after.done.length, 2);
  assert.equal(after.held.length, 4);
});

test('a message can never change where money goes; only the owner can', async () => {
  const w = world();
  await w.s.example();
  const tunde = (await w.s.view()).held[0];
  await w.s.decide(tunde.id, { choice: 'old-wallet' });
  assert.equal((await w.s.view()).ready.find((r) => r.id === tunde.id).to, EXAMPLE_PEOPLE[1].address);
  const w2 = world();
  await w2.s.example();
  const t2 = (await w2.s.view()).held[0];
  await w2.s.decide(t2.id, { choice: 'new-wallet' });
  assert.equal((await w2.s.view()).ready.find((r) => r.id === t2.id).to, t2.asked);
});

test('every held payment has a way out', async () => {
  const w = world();
  await w.s.example();
  const [, sofia, ada, scam] = (await w.s.view()).held;
  await w.s.decide(sofia.id, { choice: 'agreed-amount' });
  assert.equal((await w.s.view()).ready.find((r) => r.id === sofia.id).amount, 200);
  await w.s.decide(ada.id, { choice: 'separate-bill' });
  await assert.rejects(async () => w.s.decide(scam.id, { choice: 'asked-amount' }), /Add this person/);
  await w.s.decide(scam.id, { choice: 'dismiss' });
  assert.equal((await w.s.view()).held.length, 1);
});

test('a bill that was already paid is caught when it comes back', async () => {
  const w = world();
  await one(w);
  await w.s.topUp({ amount: '1000' });
  await pay(w);
  await w.s.read({ message: EXAMPLE_MESSAGES[0].replace('INV-031', 'Inv #031') });
  assert.equal((await w.s.view()).held[0].problems[0].code, 'duplicate');
});

test('missing amounts and other currencies wait for the owner', async () => {
  const w = world();
  await one(w, 'From: Ada Obi\nPlease pay me');
  await w.s.read({ message: 'From: Ada Obi\nTotal: €450\nInvoice INV-9' });
  const { held } = await w.s.view();
  assert.deepEqual(held.map((h) => h.problems[0].code), ['amount-missing', 'currency']);
  await w.s.decide(held[1].id, { choice: 'set-amount', amount: '470' });
  assert.equal((await w.s.view()).ready[0].amount, 470);
});

test('one yes covers only the list that was shown, and only what the wallet holds', async () => {
  const w = world();
  const seen = await one(w);
  await assert.rejects(w.s.payAll({ stamp: seen.stamp }), /doesn’t have enough/);
  await w.s.topUp({ amount: '1000' });
  await w.s.read({ message: 'From: Ada Obi\nTotal: $450\nInvoice INV-032' });
  await assert.rejects(w.s.payAll({ stamp: seen.stamp }), /list changed/);
  const stamp = (await w.s.view()).stamp;
  const both = await Promise.allSettled([w.s.payAll({ stamp }), w.s.payAll({ stamp })]);
  assert.deepEqual(both.map((b) => b.status), ['fulfilled', 'rejected']);
  assert.equal((await w.s.view()).wallet.balance, 100);
});

test('a reading is trusted only if the amount and address are in the message', () => {
  const r = confirmed({ sender: 'Ada', amount: 4500, address: ADA, reference: 'X1', currency: 'USD', work: null }, 'Total: $450');
  assert.deepEqual([r.amount, r.address, r.reference], [null, null, null]);
  assert.equal(confirmed({ amount: 1450.5 }, 'Total 1,450.50 USDC').amount, 1450.5);
});

test('Claude reader: sends the message as data and returns the fields', async (t) => {
  let asked;
  const answer = { sender: 'Ada Obi', amount: 450, currency: 'USD', reference: 'INV-031', address: null, work: 'Landing page' };
  const fake = createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; asked = JSON.parse(b); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: asked.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1, output_tokens: 1 } })); });
  await new Promise((r) => fake.listen(0, r));
  t.after(() => fake.close());
  const reader = claudeReader(new Anthropic({ apiKey: 'test', baseURL: `http://127.0.0.1:${fake.address().port}` }));
  assert.deepEqual(await reader.read('Total: $450'), answer);
  assert.match(asked.messages[0].content, /<message>/);
  assert.equal(asked.output_config.format.type, 'json_schema');
});

test('real payout: signed by the agent’s wallet, sent once, recorded with Moove', async () => {
  const w = world({ live: true });
  await one(w);
  await pay(w);
  const v = await w.s.view();
  assert.equal(v.done[0].status, 'paid');
  assert.equal(w.sent.length, 1);
  assert.equal(w.recorded.length, 1);
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(decode(purse.address))]), type: 'spki', format: 'der' });
  assert.ok(verify(null, message, key, Buffer.from(decode(w.sent[0]))));
});

test('real payout: an unclear send is never sent again by itself', async () => {
  const w = world({ live: true, sendFails: true, outcome: null });
  await one(w);
  await pay(w);
  assert.equal((await w.s.view()).done[0].status, 'sending');
  w.clock += 200_000;
  assert.equal((await w.s.view()).done[0].status, 'unsure');
  assert.equal((await w.s.view()).ready.length, 0);
  assert.equal(w.sent.length, 1);
});

for (const [name, change, words] of [
  ['the dry run fails', { error: { InstructionError: [0, 'X'] } }, /dry run/],
  ['the wallet is empty', { error: 'InvalidAccountForFee' }, /needs more USDC/],
  ['it would spend more than approved', { spend: 451_000_000 }, /safety check/],
  ['less would arrive', { arrives: 449_000_000 }, /safety check/],
  ['Moove answers with another wallet', { redirect: purse.address }, /didn’t match/],
  ['fees are too high', { rate: 0.9 }, /Fees are too high/],
]) {
  test(`real payout stops when ${name}`, async () => {
    const w = world({ live: true, ...change });
    await assert.rejects(preparePayout({ moove: w.moove, solana: w.solana, from: purse.address, amount: 450, address: ADA, network: 'solana' }), words);
    await one(w);
    await pay(w);
    const [r] = (await w.s.view()).ready;
    assert.match(r.note ?? r.error, words);
    assert.equal(w.sent.length, 0);
  });
}

test('website: other sites can’t give orders', async (t) => {
  const app = await startServer({ service: world().s });
  t.after(app.close);
  const post = (origin) => fetch(`${app.origin}/api/example`, { method: 'POST', headers: { origin }, body: '{}' });
  assert.equal((await post('https://evil.example')).status, 403);
  assert.equal((await post(app.origin)).status, 200);
  assert.equal((await fetch(app.origin.replace('localhost', '127.0.0.1'))).status, 403);
});

test('demo: each visitor has their own copy, with no way to turn on real money', async (t) => {
  const w = world();
  const app = await startServer({ demo: createDemo({ moove: w.moove, reader: basicReader }) });
  t.after(app.close);
  const go = (path, cookie, body) => fetch(`${app.origin}/api/${path}`, { headers: { ...(cookie && { cookie }), origin: app.origin }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  const visit = async () => { const r = await go('view'); return [r.headers.get('set-cookie').split(';')[0], await r.json()]; };
  const [[a, seen], [b]] = await Promise.all([visit(), visit()]);
  assert.notEqual(a, b);
  assert.deepEqual([seen.demo, seen.live, seen.ready.length, seen.held.length], [true, false, 2, 4]);
  const paid = await (await go('pay', a, { stamp: seen.stamp })).json();
  assert.equal(paid.done.length, 2);
  assert.equal((await (await go('view', b)).json()).done.length, 0);
});

test('demo: prices are shared, limited, and labelled when saved', async () => {
  let asked = 0;
  const p = sharedPrices({ quote: async ({ amount }) => { asked += 1; return { toAmount: amount }; } }, { perMinute: 2, now: () => 1e12 });
  const ask = (amount) => p.quote({ amount, to: ADA, network: 'base' });
  await Promise.all([ask('10.00'), ask('10.00')]);
  assert.equal(asked, 1);
  assert.equal((await ask('20.00')).saved, false);
  assert.equal((await ask('30.00')).saved, true);
  assert.equal(asked, 2);
});

test('demo: a full house drops the visitor who has been quiet longest', async () => {
  const d = createDemo({ moove: world().moove, reader: basicReader, most: 2 });
  const first = await d.visitor(); first.done();
  for (let i = 0; i < 2; i += 1) (await d.visitor()).done();
  assert.equal(d.size(), 2);
  assert.equal((await d.visitor(first.id)).isNew, true);
});

test('real payout: shows when it arrived, and stops at the safety limit', async () => {
  const w = world({ live: true, arrival: 'processing' });
  await one(w);
  await pay(w);
  assert.equal((await w.s.view()).done[0].arrived, null);
  w.arrival = 'settled';
  w.clock += 10_000;
  assert.equal((await w.s.view()).done[0].arrived, 'settled');
  const small = world({ live: true, max: 25 });
  await one(small);
  await assert.rejects(pay(small), /\$25 safety limit/);
  assert.equal(small.sent.length, 0);
});

test('the key copied for Phantom is this wallet’s key', () => {
  const bytes = decode(purse.secret());
  assert.equal(bytes.length, 64);
  assert.equal(encode(bytes.subarray(32)), purse.address);
});

test('real payments: every price names the paying wallet, also for a @handle', async () => {
  const w = world({ live: true });
  assert.equal((await one(w)).ready[0].error, undefined);
  await w.s.addPerson({ name: 'Handle Person', address: '@handle', network: 'solana' });
});
