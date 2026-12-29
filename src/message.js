// Adds instructions to a version 0 Solana message without a wallet library.
// Layout: version, 3 header counts, account keys, blockhash, instructions, lookup tables.
import { createHash } from 'node:crypto';
import { decode, encode } from './base58.js';

export const SYSTEM = '11111111111111111111111111111111';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

const P = 2n ** 255n - 19n;
const pow = (b, e) => { let r = 1n; for (b %= P; e; e >>= 1n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; } return r; };
const D = (P - (121665n * pow(121666n, P - 2n)) % P) % P;
// A program-owned address must not be a valid public key.
function onCurve(bytes) {
  const y = BigInt(`0x${Buffer.from(bytes).reverse().toString('hex')}`) & ((1n << 255n) - 1n);
  if (y >= P) return false;
  const yy = (y * y) % P;
  const xx = (((yy - 1n + P) % P) * pow(D * yy + 1n, P - 2n)) % P;
  return xx === 0n || pow(xx, (P - 1n) / 2n) === 1n;
}
export function tokenAccount(owner, mint, program = TOKEN_2022) {
  for (let bump = 255; bump >= 0; bump -= 1) {
    const h = createHash('sha256').update(Buffer.concat([decode(owner), decode(program), decode(mint), Buffer.from([bump]), decode(ATA_PROGRAM), Buffer.from('ProgramDerivedAddress')])).digest();
    if (!onCurve(h)) return encode(h);
  }
  throw new Error('No token account address.');
}

// Moove leaves the version byte off its plain USDC payments (seen 2026-12-28), so that form is read as version 0 too.
export function parse(bytes) {
  if (bytes[0] & 0x80) {
    if (bytes[0] !== 0x80) throw new Error('Unknown message version.');
    return read(bytes.subarray(1), false);
  }
  try { return read(bytes, false); } catch { return read(bytes, true); }
}

function read(bytes, legacy) {
  let at = 0;
  const take = (n) => { if (at + n > bytes.length) throw new Error('Message ends early.'); at += n; return bytes.subarray(at - n, at); };
  const byte = () => take(1)[0];
  const count = () => { let n = 0; for (let shift = 0; shift < 21; shift += 7) { const b = byte(); n |= (b & 127) << shift; if (!(b & 128)) return n; } throw new Error('Bad count.'); };
  const many = (fn) => Array.from({ length: count() }, fn);
  const header = [...take(3)];
  const message = {
    legacy, header, keys: many(() => encode(take(32))), blockhash: Buffer.from(take(32)),
    instructions: many(() => ({ program: byte(), accounts: [...take(count())], data: Buffer.from(take(count())) })),
    lookups: legacy ? [] : many(() => ({ table: Buffer.from(take(32)), writable: [...take(count())], readonly: [...take(count())] })),
  };
  if (at !== bytes.length) throw new Error('Message has extra bytes.');
  return message;
}

export function build(m) {
  const count = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>= 7; } while (n); return Buffer.from(out); };
  const bytes = (list) => Buffer.concat([count(list.length), Buffer.from(list)]);
  return Buffer.concat([
    Buffer.from([...(m.legacy ? [] : [0x80]), ...m.header]), count(m.keys.length), ...m.keys.map(decode), m.blockhash,
    count(m.instructions.length), ...m.instructions.flatMap((i) => [Buffer.from([i.program]), bytes(i.accounts), bytes(i.data)]),
    ...(m.legacy ? [] : [count(m.lookups.length), ...m.lookups.flatMap((l) => [l.table, bytes(l.writable), bytes(l.readonly)])]),
  ]);
}

// Appends "open the receiver's token account if needed, then hand over this amount".
// `tables` maps each lookup table's address to the addresses inside it.
export function addHandOver(bytes, { payer, receiver, mint, amount, decimals, tables = {} }) {
  const m = parse(bytes);
  const [signers, , readonly] = m.header;
  if (signers !== 1 || m.keys[0] !== payer) throw new Error('Someone other than the payer is asked to sign.');
  const from = tokenAccount(payer, mint);
  const to = tokenAccount(receiver, mint);
  if (!m.keys.slice(0, m.keys.length - readonly).includes(from)) throw new Error('The purchase does not land in the payer’s account.');
  const split = m.keys.length - readonly;
  const inTable = (l, i) => tables[encode(l.table)]?.[i] ?? (() => { throw new Error('A lookup table is missing.'); })();
  const everything = (keys, lookups) => [...keys, ...lookups.flatMap((l) => l.writable.map((i) => inTable(l, i))), ...lookups.flatMap((l) => l.readonly.map((i) => inTable(l, i)))];
  // An account may be loaded once only, and a program that is called must be listed directly, not come from a table.
  const called = [TOKEN_2022, ATA_PROGRAM];
  const lookups = m.lookups.map((l) => ({ ...l, readonly: l.readonly.filter((i) => !called.includes(inTable(l, i))) }));
  const before = everything(m.keys, m.lookups);
  const kept = everything(m.keys, lookups);
  if (before.includes(to)) throw new Error('The receiver’s account is already in use.');
  const extra = [...new Set([receiver, mint, SYSTEM, ...called])].filter((k) => !kept.includes(k));
  const keys = [...m.keys.slice(0, split), to, ...m.keys.slice(split), ...extra];
  // Everything is renumbered by address, because adding accounts moves the ones after them.
  const place = new Map(everything(keys, lookups).map((k, i) => [k, i]));
  const at = (key) => place.get(key);
  const shift = (i) => at(before[i]);
  const data = Buffer.alloc(10);
  data[0] = 12; // TransferChecked
  data.writeBigUInt64LE(BigInt(amount), 1);
  data[9] = decimals;
  return build({
    ...m, lookups, header: [signers, m.header[1], readonly + extra.length], keys,
    instructions: [
      ...m.instructions.map((i) => ({ program: shift(i.program), accounts: i.accounts.map(shift), data: i.data })),
      { program: at(ATA_PROGRAM), accounts: [payer, to, receiver, mint, SYSTEM, TOKEN_2022].map(at), data: Buffer.from([1]) },
      { program: at(TOKEN_2022), accounts: [from, mint, to, payer].map(at), data },
    ],
  });
}
export const tableNames = (bytes) => parse(bytes).lookups.map((l) => encode(l.table));
export const readTable = (data) => Array.from({ length: Math.floor((data.length - 56) / 32) }, (_, i) => encode(data.subarray(56 + i * 32, 88 + i * 32)));
export const asTransaction = (message) => Buffer.concat([Buffer.from([1]), Buffer.alloc(64), message]);
