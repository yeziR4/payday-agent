// Plain rules decide what is safe to pay. No AI is involved here.
import { sameAddress, short } from './networks.js';

const usd = (n) => new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(n);
const ref = (r) => r?.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(invoice|inv)+/, '');
const month = (t) => new Date(t).toISOString().slice(0, 7);

export function check(request, person, others) {
  const problems = [];
  const add = (code, text, ask = null) => { if (!request.allowed.includes(code)) problems.push({ code, text, ask }); };
  if (!person) {
    add('unknown', `${request.sender ?? 'Whoever sent this'} isn’t on your list, so nothing can be paid.`);
    return problems;
  }
  const first = person.name.split(' ')[0];
  if (!request.amount) add('amount-missing', 'The message doesn’t give a clear amount.', `Hi ${first}, what’s the total for this one?`);
  if (request.currency && !['USD', 'USDC', 'USDT'].includes(request.currency.toUpperCase())) add('currency', `This asks for ${request.currency}, not dollars.`, `Hi ${first}, can you send the total in US dollars?`);
  if (request.address && ![person.address, person.handle].some((a) => sameAddress(request.address, a))) {
    add('address', `The wallet is different. You pay ${first} at ${short(person.address)}, but this says ${request.address.startsWith('@') ? request.address : short(request.address)}.`,
      `Hi ${first}, this invoice has a different wallet from last time. Did you change it? I’ll call you to check before I pay.`);
  }
  if (person.agreed && request.amount && request.amount !== person.agreed) {
    add('amount', `You agreed ${usd(person.agreed)}, but this asks for ${usd(request.amount)}.`, `Hi ${first}, we agreed ${usd(person.agreed)} but this says ${usd(request.amount)}. What’s the extra for?`);
  }
  const twin = others.find((o) => o.id < request.id && o.person === person.id && o.status !== 'dismissed'
    && ((ref(o.reference) && ref(o.reference) === ref(request.reference)) || (o.amount === request.amount && month(o.created) === month(request.created) && !(o.reference && request.reference))));
  if (twin) add('duplicate', `This looks like the same bill twice${twin.reference ? ` (${twin.reference})` : ''}.`, `Hi ${first}, I already have this one. Is this a second bill?`);
  return problems;
}
