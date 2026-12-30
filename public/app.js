const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
const usd = (n) => new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);
const coins = (n) => new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(n);
const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

let state;
let busy = false;
async function api(action, body) {
  let res;
  try { res = await fetch(`/api/${action}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}); } catch { throw new Error('This page can’t reach the payday agent. Check it’s running, then reload.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong. Try again.');
  return data;
}
async function act(action, body = {}, button) {
  if (busy) return false;
  busy = true;
  $('error').textContent = '';
  const label = button?.textContent;
  document.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  if (button) button.textContent = { pay: 'Paying everyone…', read: 'Reading…', example: 'Loading…' }[action] ?? label;
  let ok = true;
  try { state = await api(action, body); } catch (error) { ok = false; $('error').textContent = error.message; state = await api('view').catch(() => state); }
  busy = false;
  if (button) button.textContent = label;
  document.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  if (state) draw();
  if (!ok) $('error').scrollIntoView({ block: 'center' });
  return ok;
}
const choice = (label, id, name, more) => el('button', { type: 'button', textContent: label, onclick: (e) => act('decide', { id, choice: name, ...more?.() }, e.target) });

function packet(r) {
  return el('article', { className: 'packet' }, el('h3', { textContent: r.name }), el('p', { className: 'amount', textContent: usd(r.amount) }),
    el('small', { textContent: [r.work, r.reference].filter(Boolean).join(', ') || r.role || '' }),
    el('small', { textContent: `To ${r.handle ?? short(r.to)} on ${r.networkName}` }),
    r.gets && el('small', { textContent: `Gets ${coins(r.gets)} ${r.symbol}${r.saved ? ' (saved price)' : ''}` }), (r.error || r.note) && el('p', { className: 'bad', textContent: r.error ?? r.note }));
}
function hold(r) {
  const p = r.problems[0];
  const own = el('input', { inputMode: 'decimal', placeholder: 'Amount', ariaLabel: 'Amount in dollars' });
  const choices = {
    address: () => [choice('Pay the old wallet', r.id, 'old-wallet'), choice('I called them, use the new one', r.id, 'new-wallet')],
    amount: () => [choice(`Pay ${usd(r.agreed)}`, r.id, 'agreed-amount'), choice(`Pay ${usd(r.amount)}`, r.id, 'asked-amount')],
    duplicate: () => [choice('It’s a separate bill', r.id, 'separate-bill')],
    'amount-missing': () => [own, choice('Use this amount', r.id, 'set-amount', () => ({ amount: own.value }))],
    currency: () => [own, choice('Use this many dollars', r.id, 'set-amount', () => ({ amount: own.value }))],
    unknown: () => [],
  }[p.code]();
  return el('article', { className: 'hold' },
    el('div', {}, el('h3', { textContent: r.name }), r.amount && el('p', { className: 'amount', textContent: usd(r.amount) }), el('small', { textContent: [r.work, r.reference].filter(Boolean).join(', ') }), el('span', { className: 'stamp', textContent: 'Not paid' })),
    el('div', {}, ...r.problems.map((x) => el('p', { className: 'why', textContent: x.text })), p.ask && el('p', { className: 'ask' }, 'Ask them: ', el('q', { textContent: p.ask })),
      el('div', { className: 'buttons' }, ...choices, choice('Don’t pay this', r.id, 'dismiss')),
      el('details', {}, el('summary', { textContent: 'Read the message' }), el('pre', { textContent: r.message }))));
}
function draw() {
  const { ready, held, done, people, wallet, total } = state;
  const empty = !people.length && !ready.length && !held.length && !done.length;
  $('mode').textContent = state.live ? 'Real payments are on' : state.demo ? 'Demo: pretend money. Please don’t paste real invoices.' : 'Test version: pretend money, real Moove prices';
  $('headline').textContent = empty ? 'One yes, and everyone gets paid.' : ready.length ? `${many(ready.length, 'person is', 'people are')} ready to be paid.` : held.length ? `${many(held.length, 'payment needs', 'payments need')} you.` : done.length ? 'Everyone’s paid.' : 'Nobody to pay yet.';
  $('sub').textContent = empty ? 'Give the agent your invoices. It checks each one, holds back anything odd, and pays the rest from its own wallet when you say so.'
    : held.length && ready.length ? `The agent held back ${many(held.length, 'payment', 'payments')} that didn’t look right.` : held.length ? 'Nothing is paid until you decide.' : ready.length ? 'Every one matches what you agreed.' : 'Paste a message below when the next bill comes in.';
  $('balance').textContent = wallet.balance === null ? 'Unknown' : usd(wallet.balance);
  $('purse-note').textContent = wallet.error ?? (state.live ? `Top it up by sending USDC on Solana to ${wallet.address}. It has ${coins(wallet.sol)} SOL for network costs. It won’t pay more than ${usd(state.max)} in one payday.` : 'This is the most it could ever spend.');
  $('code').hidden = !state.demo;
  $('topup').hidden = state.live;
  $('start').hidden = !empty || state.live;
  $('held-box').hidden = !held.length; $('held').replaceChildren(...held.map(hold));
  $('ready-box').hidden = !ready.length; $('ready').replaceChildren(...ready.map(packet));
  $('done-box').hidden = !done.length;
  const landed = (d) => !state.live ? 'Paid (pretend)' : d.arrived === 'settled' ? 'Arrived' : d.arrived === 'failed' ? 'Sent, but Moove says it didn’t arrive' : d.recorded ? 'Sent. Waiting to arrive' : 'Sent. Moove hasn’t recorded it yet';
  const words = { sending: 'On its way', failed: 'Didn’t go through', unsure: 'Not confirmed. Check the wallet before paying again' };
  $('done').replaceChildren(...done.map((d) => el('li', {}, el('span', { textContent: d.name }), el('span', {}, el('b', { textContent: usd(d.amount) }), ` ${d.gets && d.status === 'paid' ? `(${coins(d.gets)} ${d.symbol} on ${d.network}) ` : ''}${words[d.status] ?? landed(d)} `, d.signature && el('a', { href: `https://solscan.io/tx/${d.signature}`, target: '_blank', rel: 'noopener noreferrer', textContent: 'See it' })))));
  $('people').replaceChildren(...people.map((p) => el('li', {}, el('span', {}, el('b', { textContent: p.name }), p.role ? `, ${p.role}` : ''), el('small', { textContent: `${p.agreed ? `${usd(p.agreed)}, ` : ''}${p.handle ?? short(p.address)} on ${p.networkName}` }), el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove ${p.name}`, onclick: () => act('remove', { id: p.id }) }))));
  $('reader').textContent = state.reader === 'Claude' ? 'Claude reads the message. Fixed rules decide if it’s safe to pay.' : 'This test reads simple messages with a “From:” line. Fixed rules decide if they’re safe to pay.';
  $('clear').hidden = state.live || empty;
  $('paybar').hidden = !ready.length;
  $('paytext').textContent = state.short ? `The wallet is ${usd(state.short)} short. Top it up first.` : `${many(ready.length, 'payment', 'payments')} from the agent’s wallet. This can’t be undone.`;
  $('pay').textContent = `Pay everyone ${usd(total)}`;
  $('pay').disabled = busy || state.short !== 0 || ready.some((r) => r.error);
}
$('example').onclick = (e) => act('example', {}, e.target);
$('clear').onclick = () => act('clear');
$('pay').onclick = async (e) => { if (await act('pay', { stamp: state.stamp }, e.target)) scrollTo(0, 0); };
$('topup').onsubmit = (e) => { e.preventDefault(); act('topup', { amount: e.target.amount.value }); };
$('read').onsubmit = async (e) => { e.preventDefault(); if (await act('read', { message: $('message').value }, e.submitter)) { $('message').value = ''; scrollTo(0, 0); } };
$('person').onsubmit = async (e) => { e.preventDefault(); if (await act('people', Object.fromEntries(new FormData(e.target)))) { e.target.reset(); $('add').open = false; } };
async function refresh() { if (busy) return; try { const s = await api('view'); if (!busy) { if (!state) $('error').textContent = ''; state = s; draw(); } } catch (error) { $('error').textContent = error.message; if (!state) setTimeout(refresh, 10_000); } }
refresh();
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden && state?.done.some((d) => d.status === 'sending' || (state.live && d.status === 'paid' && !d.arrived && Date.now() - d.at < 1_800_000))) refresh(); }, 5000);
