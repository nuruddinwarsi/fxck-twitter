// A local stand-in for Twitter, so no test ever reaches the real site.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVICE_WORKER = `
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open('pages');
  await cache.put('/home', new Response('<h1>Cached Twitter</h1>', { headers: { 'content-type': 'text/html' } }));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (new URL(e.request.url).pathname === '/home') e.respondWith(caches.match('/home'));
});`;

const html = (body) =>
  `<!doctype html><meta charset="utf-8"><body>${body}</body>`;
const HOME = `<h1>Twitter home</h1><a href="https://other.test/" target="_blank">New tab link</a><script>fetch('/i/api/ping', { headers: { authorization: 'Bearer fake' } });</script>`;

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'fake-twitter-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      '/CN=x.com',
      '-keyout',
      join(dir, 'key'),
      '-out',
      join(dir, 'cert'),
    ],
    { stdio: 'ignore' },
  );
  const files = {
    key: readFileSync(join(dir, 'key')),
    cert: readFileSync(join(dir, 'cert')),
  };
  rmSync(dir, { recursive: true });
  return files;
}

export async function startFakeTwitter() {
  const fake = { logoutMode: 'ok', logouts: [], requests: [], ct0: null };

  const server = https.createServer(certificate(), (req, res) => {
    const host = req.headers.host;
    const { pathname } = new URL(req.url, `https://${host}`);
    const cookie = req.headers.cookie ?? '';
    const send = (status, type, body, headers = {}) =>
      res.writeHead(status, { 'content-type': type, ...headers }).end(body);
    fake.requests.push({ host, pathname, cookie });

    if (
      host === 'api.x.com' &&
      pathname === '/1.1/account/logout.json' &&
      req.method === 'POST'
    ) {
      fake.logouts.push({
        cookie,
        csrf: req.headers['x-csrf-token'],
        authorization: req.headers.authorization,
      });
      if (fake.logoutMode === 'hang') return;
      return send(
        fake.logoutMode === 'ok' ? 200 : 403,
        'application/json',
        '{}',
      );
    }
    if (host === 'other.test')
      return send(
        200,
        'text/html',
        html(
          '<h1>Other site</h1><a href="https://x.com/home">Twitter link</a>',
        ),
      );
    if (host === 'twitter.com')
      return send(302, 'text/plain', '', {
        location: `https://x.com${pathname === '/' ? '/home' : pathname}`,
        'set-cookie': 'guest_id=1; Domain=.twitter.com; Path=/; Secure',
      });
    if (pathname === '/sw.js')
      return send(200, 'text/javascript', SERVICE_WORKER);
    if (pathname === '/register-sw')
      return send(
        200,
        'text/html',
        html(`<script>
        navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { document.title = 'ready'; });
      </script>`),
      );
    if (pathname === '/home' && !cookie.includes('auth_token=')) {
      fake.ct0 = randomUUID();
      return send(200, 'text/html', html(HOME), {
        'set-cookie': [
          'auth_token=fake-login; Domain=.x.com; Path=/; Max-Age=86400; Secure; HttpOnly; SameSite=None',
          `ct0=${fake.ct0}; Domain=.x.com; Path=/; Max-Age=86400; Secure; SameSite=Lax`,
          'embedded=1; Path=/; Secure; SameSite=None; Partitioned',
        ],
      });
    }
    if (pathname === '/home') return send(200, 'text/html', html(HOME));
    return send(200, 'text/html', html(`<h1>Twitter ${pathname}</h1>`));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.port = server.address().port;
  fake.close = () => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return fake;
}
