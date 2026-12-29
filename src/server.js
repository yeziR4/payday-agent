import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PayError } from './moove.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Runs on the owner's own computer only: whoever can open this page can approve payments.
export async function startServer({ service, port = 0 }) {
  let origin;
  const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function body(req) {
    let text = '';
    for await (const chunk of req) if ((text += chunk).length > 20_000) throw new PayError('That is too long.');
    try { return JSON.parse(text || '{}') ?? {}; } catch { throw new PayError('That request could not be read.'); }
  }
  const actions = { read: (b) => service.read(b), people: (b) => service.addPerson(b), remove: (b) => service.removePerson(b.id), decide: (b) => service.decide(b.id, b), topup: (b) => service.topUp(b), pay: (b) => service.payAll(b), example: () => service.example(), clear: () => service.clear() };
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(origin).host) return send(res, 403, { error: 'Open this page at its own address.' });
      const { pathname } = new URL(req.url, origin);
      if (req.method === 'GET' && Object.hasOwn(FILES, pathname)) {
        const [file, type] = FILES[pathname];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
        return res.end(await readFile(new URL(file, PUBLIC)));
      }
      if (req.method === 'GET' && pathname === '/api/view') return send(res, 200, await service.view());
      const action = pathname.match(/^\/api\/([a-z]+)$/)?.[1];
      if (req.method === 'POST' && Object.hasOwn(actions, action ?? '')) {
        if (req.headers.origin !== origin) return send(res, 403, { error: 'That request came from another site.' });
        await actions[action](await body(req));
        return send(res, 200, await service.view());
      }
      send(res, 404, { error: 'Not found.' });
    } catch (error) {
      if (!(error instanceof PayError)) console.error(error);
      if (!res.headersSent) send(res, error instanceof PayError ? 400 : 500, { error: error instanceof PayError ? error.message : 'Something went wrong. Check the list before trying again.' });
    }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  origin = `http://localhost:${server.address().port}`;
  return { origin, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}
