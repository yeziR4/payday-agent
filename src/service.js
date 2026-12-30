import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { PayError } from './moove.js';
import { NETWORKS, sameAddress } from './networks.js';
import { check } from './checks.js';
import { confirmed } from './reader.js';
import { checkQuote, preparePayout } from './payout.js';
import { EXAMPLE_MESSAGES, EXAMPLE_PEOPLE } from './example.js';

const cents = (n) => Math.round(n * 100) / 100;
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function money(v) {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  if (!(n >= 1 && n <= 10_000) || cents(n) !== n) throw new PayError('Enter an amount from $1 to $10,000.');
  return n;
}

// live is null in the test version: { wallet, solana }.
export function createService({ dbPath = ':memory:', moove, reader, live = null, max = 25, demo = false, now = Date.now, pause = 2000 }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY, name TEXT, role TEXT, agreed REAL, address TEXT, handle TEXT, network TEXT);
    CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, created INTEGER, message TEXT, sender TEXT, amount REAL, currency TEXT, reference TEXT, address TEXT, work TEXT, allowed TEXT DEFAULT '[]',
      status TEXT DEFAULT 'open', note TEXT, gets REAL, paid_to TEXT, paid_name TEXT, paid_network TEXT, signature TEXT, quote TEXT, paid_at INTEGER, recorded INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value REAL);`);
  const columns = db.prepare('PRAGMA table_info(requests)').all().map((c) => c.name);
  for (const c of ['moove_id', 'arrived']) if (!columns.includes(c)) db.exec(`ALTER TABLE requests ADD COLUMN ${c} TEXT`);
  // Anything without a signature was never sent, so it is safe to offer again after a restart.
  db.prepare("UPDATE requests SET status='open', note='The app closed before this was sent. Nothing left the wallet.' WHERE status='sending' AND signature IS NULL").run();

  const people = () => db.prepare('SELECT * FROM people ORDER BY name').all();
  const requests = () => db.prepare('SELECT * FROM requests ORDER BY id').all().map((r) => ({ ...r, allowed: JSON.parse(r.allowed) }));
  const pretendBalance = () => db.prepare("SELECT value FROM settings WHERE name='balance'").get()?.value ?? 0;
  const setBalance = (v) => db.prepare("INSERT INTO settings VALUES ('balance', ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value").run(cents(v));
  const plain = (s) => s?.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim() ?? '';
  const owner = (sender, list) => { const s = plain(sender); return list.filter((p) => s === plain(p.name) || s.startsWith(`${plain(p.name)} `)).sort((a, b) => b.name.length - a.name.length)[0] ?? null; };
  const open = (id) => { const r = requests().find((x) => x.id === Number(id)); if (r?.status !== 'open') throw new PayError('That payment isn’t waiting any more.'); return r; };

  // With an API key, Moove only prices a payment when it knows which connected wallet is paying.
  const payer = live?.wallet.address;
  const prices = new Map();
  function price(amount, person) {
    const key = [amount, person.address, person.network].join();
    const hit = prices.get(key);
    if (hit && now() - hit.at < 60_000) return hit.answer;
    const { address, network } = person;
    const answer = moove.quote({ amount: amount.toFixed(2), from: payer, to: address, network }).then((q) => ({ gets: Number(checkQuote(q, { amount, address, network }).toAmount), saved: Boolean(q.saved) })).catch((e) => ({ error: e instanceof PayError ? e.message : 'This couldn’t be priced.' }));
    prices.set(key, { at: now(), answer });
    answer.then((a) => { if (a.error) prices.delete(key); });
    return answer;
  }

  let last = { at: 0 };
  async function wallet() {
    if (!live) return { balance: pretendBalance(), address: null };
    if (now() - last.at > 10_000) last = { at: now(), ...(await live.solana.balance(live.wallet.address)) };
    return { balance: last.usdc, sol: last.sol, address: live.wallet.address };
  }

  // Asks Solana about anything sent, then asks Moove whether it arrived.
  const asked = new Map();
  async function settle() {
    for (const r of requests().filter((x) => live && x.signature && (x.status === 'sending' || (x.status === 'paid' && !x.arrived)))) {
      let { status } = r;
      if (status === 'sending') {
        const answer = await live.solana.outcome(r.signature).catch(() => null);
        if (answer) status = answer;
        else if (now() - r.paid_at > 180_000) status = 'unsure';
        if (status !== r.status) db.prepare('UPDATE requests SET status=? WHERE id=?').run(status, r.id);
      }
      if (status === 'paid' && !r.recorded) await moove.record(r.signature, JSON.parse(r.quote), r.reference ?? `Payday ${r.id}`).then((t) => db.prepare('UPDATE requests SET recorded=1, moove_id=? WHERE id=?').run(t?.id ?? null, r.id), (e) => console.error(`Moove didn't record payment ${r.id}: ${e.message}`));
      else if (status === 'paid' && r.moove_id && now() - (asked.get(r.id) ?? 0) > 8_000) {
        asked.set(r.id, now());
        const answer = await moove.status(r.moove_id).catch(() => null);
        if (['settled', 'failed'].includes(answer)) db.prepare('UPDATE requests SET arrived=? WHERE id=?').run(answer, r.id);
      }
    }
  }

  const stamp = (ready) => createHash('sha256').update(JSON.stringify(ready.map((r) => [r.id, r.amount, r.to, r.network]))).digest('hex').slice(0, 24);

  function sorted() {
    const list = people();
    const all = requests().map((r) => ({ ...r, match: owner(r.sender, list) }));
    const forCheck = all.map((r) => ({ ...r, person: r.match?.id ?? null }));
    const waiting = forCheck.filter((r) => r.status === 'open').map((r) => ({ id: r.id, name: r.match?.name ?? r.sender ?? 'Unknown sender', known: Boolean(r.match), role: r.match?.role, amount: r.amount, agreed: r.match?.agreed ?? null, work: r.work, reference: r.reference, message: r.message, note: r.note, asked: r.address, to: r.match?.address ?? null, handle: r.match?.handle ?? null, network: r.match?.network ?? null, problems: check(r, r.match, forCheck) }));
    return { list, all, ready: waiting.filter((r) => !r.problems.length), held: waiting.filter((r) => r.problems.length) };
  }

  async function view() {
    await settle();
    const { list, all, ready, held } = sorted();
    const purse = await wallet().catch((e) => ({ balance: null, error: e.message }));
    const priced = await Promise.all(ready.map(async (r) => ({ ...r, networkName: NETWORKS[r.network].name, symbol: NETWORKS[r.network].symbol, ...(await price(r.amount, { address: r.to, network: r.network })) })));
    const total = cents(ready.reduce((s, r) => s + r.amount, 0));
    return {
      live: Boolean(live), max: live ? max : null, demo, reader: reader.name, wallet: purse, people: list.map((p) => ({ ...p, networkName: NETWORKS[p.network].name })), ready: priced, held, total,
      short: purse.balance === null ? null : Math.max(0, cents(total - purse.balance)), stamp: stamp(ready), paying,
      done: all.filter((r) => ['sending', 'paid', 'failed', 'unsure'].includes(r.status)).reverse().slice(0, 30).map((r) => ({ id: r.id, name: r.paid_name, amount: r.amount, gets: r.gets, network: NETWORKS[r.paid_network]?.name, symbol: NETWORKS[r.paid_network]?.symbol, status: r.status, signature: r.signature, recorded: Boolean(r.recorded), arrived: r.arrived, at: r.paid_at })),
    };
  }

  async function read(body) {
    const message = String(body.message ?? '').trim();
    if (!message) throw new PayError('Paste a message or invoice first.');
    if (demo && requests().length >= 40) throw new PayError('That’s the most messages this demo holds. Press “Start again” to clear it.');
    if (message.length > 8000) throw new PayError('That message is too long. Paste just the part about the payment.');
    let found;
    try { found = await reader.read(message); } catch (error) { console.error(error.message); throw new PayError('The agent couldn’t read that just now. Try again in a moment.'); }
    const r = confirmed(found, message);
    db.prepare('INSERT INTO requests (created, message, sender, amount, currency, reference, address, work) VALUES (?,?,?,?,?,?,?,?)').run(now(), message, text(r.sender, 60) || null, r.amount === null ? null : cents(r.amount), text(r.currency, 6) || null, text(r.reference, 40) || null, r.address, text(r.work, 80) || null);
  }

  async function addPerson(body) {
    if (demo && people().length >= 20) throw new PayError('That’s the most people this demo holds.');
    const name = text(body.name, 40);
    if (name.length < 2) throw new PayError('Add their name.');
    if (people().some((p) => plain(p.name) === plain(name))) throw new PayError(`${name} is already on your list.`);
    if (!Object.hasOwn(NETWORKS, body.network ?? '')) throw new PayError('Choose the network they’re paid on.');
    const net = NETWORKS[body.network];
    let address = String(body.address ?? '').trim();
    let handle = null;
    if (/^@[a-z0-9_]{3,63}$/.test(address)) {
      handle = address;
      // A handle is looked up once and its wallet is kept, so it can't quietly point somewhere new later.
      address = (await moove.quote({ amount: '5.00', from: payer, to: handle, network: body.network })).toAddress;
    }
    if (!net.valid(address)) throw new PayError(`That isn’t a ${net.name} wallet address or a Moove @handle.`);
    db.prepare('INSERT INTO people (name, role, agreed, address, handle, network) VALUES (?,?,?,?,?,?)').run(name, text(body.role, 40) || null, String(body.agreed ?? '').trim() ? money(body.agreed) : null, address, handle, body.network);
  }

  // The owner's answers to a held payment.
  function decide(id, { choice, amount }) {
    const r = open(id);
    const person = owner(r.sender, people());
    const allow = (...codes) => db.prepare('UPDATE requests SET allowed=?, note=NULL WHERE id=?').run(JSON.stringify([...new Set([...r.allowed, ...codes])]), r.id);
    if (choice === 'dismiss') db.prepare("UPDATE requests SET status='dismissed' WHERE id=?").run(r.id);
    else if (!person) throw new PayError('Add this person to your list first.');
    else if (choice === 'old-wallet') allow('address');
    else if (choice === 'new-wallet') {
      if (!NETWORKS[person.network].valid(r.address ?? '')) throw new PayError(`The new wallet isn’t a ${NETWORKS[person.network].name} address. Ask ${person.name} for one, then add it to your list.`);
      db.prepare('UPDATE people SET address=?, handle=NULL WHERE id=?').run(r.address, person.id);
    } else if (choice === 'asked-amount') allow('amount');
    else if (choice === 'agreed-amount' && person.agreed) { db.prepare('UPDATE requests SET amount=? WHERE id=?').run(person.agreed, r.id); allow('amount'); }
    else if (choice === 'set-amount') { db.prepare("UPDATE requests SET amount=?, currency='USD' WHERE id=?").run(money(amount), r.id); allow('amount'); }
    else if (choice === 'separate-bill') allow('duplicate');
    else throw new PayError('That choice isn’t available.');
  }

  let paying = false;
  // One yes covers exactly the list the owner saw. Anything different needs a new yes.
  async function payAll({ stamp: seen }) {
    if (paying) throw new PayError('Payday is already running.');
    paying = true;
    try {
      const { ready } = sorted();
      if (!ready.length) throw new PayError('There’s nobody to pay yet.');
      if (seen !== stamp(ready)) throw new PayError('The list changed since you looked. Check it again, then approve.');
      last = { at: 0 };
      const purse = await wallet();
      const total = cents(ready.reduce((s, r) => s + r.amount, 0));
      if (live && total > max) throw new PayError(`This payday is over your $${max} safety limit. Raise PAYDAY_MAX in the .env file when you’re ready.`);
      if (purse.balance < total) throw new PayError('The agent’s wallet doesn’t have enough for everyone. Top it up first.');
      for (const r of ready) await payOne(r);
    } finally { paying = false; last = { at: 0 }; }
  }

  async function payOne(r) {
    const { id, amount, to, network } = r;
    const claimed = db.prepare("UPDATE requests SET status='sending', note=NULL, paid_to=?, paid_name=?, paid_network=?, paid_at=? WHERE id=? AND status='open'").run(to, r.name, network, now(), id);
    if (!claimed.changes) return;
    try {
      if (!live) {
        const p = await price(amount, { address: to, network });
        if (p.error) throw new PayError(p.error);
        db.prepare("UPDATE requests SET status='paid', gets=? WHERE id=?").run(p.gets, id);
        setBalance(pretendBalance() - amount);
        return;
      }
      const { quote, message } = await preparePayout({ moove, solana: live.solana, from: live.wallet.address, amount, address: to, network });
      const signature = live.wallet.sign(message);
      // Saved before sending, so a crash can never lead to paying twice.
      db.prepare('UPDATE requests SET signature=?, quote=?, gets=?, paid_at=? WHERE id=?').run(live.encode(signature), JSON.stringify(quote), Number(quote.toAmount), now(), id);
      await live.solana.send(message, signature).catch(() => {});
      for (let i = 0; i < 20; i += 1) {
        await settle();
        if (db.prepare('SELECT status FROM requests WHERE id=?').get(id).status !== 'sending') break;
        await new Promise((ok) => setTimeout(ok, pause));
      }
    } catch (error) {
      if (!(error instanceof PayError)) console.error(error);
      db.prepare("UPDATE requests SET status='open', note=? WHERE id=? AND signature IS NULL").run(error instanceof PayError ? error.message : 'This one couldn’t be sent. Nothing left the wallet.', id);
    }
  }

  return {
    view, read, addPerson, decide, payAll,
    removePerson: (id) => { db.prepare('DELETE FROM people WHERE id=?').run(Number(id)); },
    topUp({ amount }) { if (live) throw new PayError('Send USDC to the agent’s wallet address to top it up.'); setBalance(pretendBalance() + money(amount)); },
    async example() {
      if (live) throw new PayError('The example is only in the test version.');
      db.exec('DELETE FROM people; DELETE FROM requests; DELETE FROM settings;');
      for (const p of EXAMPLE_PEOPLE) await addPerson(p);
      for (const m of EXAMPLE_MESSAGES) await read({ message: m });
      setBalance(2500);
    },
    clear() { if (live) throw new PayError('Clearing is only in the test version.'); db.exec('DELETE FROM people; DELETE FROM requests; DELETE FROM settings;'); },
    close: () => db.close(),
  };
}
