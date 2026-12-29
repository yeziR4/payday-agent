import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PayError } from './moove.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// With `service`, it runs on the owner's own computer only: whoever can open the page can approve payments.
// With `demo`, it is public, and each visitor gets a pretend-money copy of their own.
export async function startServer({ service: own, demo = null, publicUrl, port = 0, perMinute = 60 }) {
  const hits = new Map();
  function limit(req) {
    const who = req.headers['x-real-ip'] ?? req.socket.remoteAddress;
    const minute = Math.floor(Date.now() / 60_000);
    if (hits.size > 5000) hits.clear();
    const h = hits.get(who);
    if (h?.minute !== minute) hits.set(who, { minute, n: 1 });
    else if ((h.n += 1) > perMinute) throw new PayError('That was a lot of clicks. Wait a minute and try again.');
  }
  let origin;
  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function body(req) {
    let text = '';
    for await (const chunk of req) if ((text += chunk).length > 20_000) throw new PayError('That is too long.');
    try { return JSON.parse(text || '{}') ?? {}; } catch { throw new PayError('That request could not be read.'); }
  }
  const actionsFor = (service) => ({ read: (b) => service.read(b), people: (b) => service.addPerson(b), remove: (b) => service.removePerson(b.id), decide: (b) => service.decide(b.id, b), topup: (b) => service.topUp(b), pay: (b) => service.payAll(b), example: () => service.example(), clear: () => service.clear() });
  const server = createServer(async (req, res) => {
    let visit;
    try {
      if (req.headers.host !== new URL(origin).host) return send(res, 403, { error: 'Open this page at its own address.' });
      const { pathname } = new URL(req.url, origin);
      if (req.method === 'GET' && Object.hasOwn(FILES, pathname)) {
        const [file, type] = FILES[pathname];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
        return res.end(await readFile(new URL(file, PUBLIC)));
      }
      if (!pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
      if (req.method === 'POST' && req.headers.origin !== origin) return send(res, 403, { error: 'That request came from another site.' });
      if (demo) {
        limit(req);
        visit = await demo.visitor(req.headers.cookie?.match(/(?:^|;\s*)payday=([\w-]{24})/)?.[1]);
        if (visit.isNew) res.setHeader('Set-Cookie', `payday=${visit.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200${origin.startsWith('https') ? '; Secure' : ''}`);
      }
      const service = own ?? visit.service;
      const actions = actionsFor(service);
      if (req.method === 'GET' && pathname === '/api/view') return send(res, 200, await service.view());
      const action = pathname.match(/^\/api\/([a-z]+)$/)?.[1];
      if (req.method === 'POST' && Object.hasOwn(actions, action ?? '')) {
        await actions[action](await body(req));
        return send(res, 200, await service.view());
      }
      send(res, 404, { error: 'Not found.' });
    } catch (error) {
      if (!(error instanceof PayError)) console.error(error);
      if (!res.headersSent) send(res, error instanceof PayError ? 400 : 500, { error: error instanceof PayError ? error.message : 'Something went wrong. Check the list before trying again.' });
    } finally { visit?.done(); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, demo ? '0.0.0.0' : '127.0.0.1', ok); });
  origin = publicUrl ?? `http://localhost:${server.address().port}`;
  return { origin, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}
