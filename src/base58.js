const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function encode(bytes) {
  let n = BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
  let out = '';
  while (n > 0n) { out = ABC[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b) break; out = `1${out}`; }
  return out;
}

export function decode(text) {
  let n = 0n;
  for (const c of text) {
    const i = ABC.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n ? n.toString(16) : '';
  if (hex.length % 2) hex = `0${hex}`;
  const zeros = /^1*/.exec(text)[0].length;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, 'hex')]);
}
export const isAddress = (text) => typeof text === 'string' && text.length <= 44 && decode(text)?.length === 32;
export const isSignature = (text) => typeof text === 'string' && text.length <= 88 && decode(text)?.length === 64;
