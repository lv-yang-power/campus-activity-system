const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createPublicGateway, publicRequestAllowed } = require('../src/public-gateway');
const { extractTunnelUrl } = require('../scripts/tunnel-client');
const { createApp } = require('../src/app');

async function listen(server) {
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) {
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}

test('public tunnel allows participant flows but rejects private, encoded and unexpected paths/methods', () => {
  for (const path of ['/activities/3', '/activities/3/checkin', '/api/public/activities/3', '/api/public/activities/3/checkin-status', '/api/public/activities/3/registration-status', '/api/public/activities/3/attachments/9/download', '/refresh.css', '/icons.svg', '/activity.js', '/registration.js', '/checkin.js']) {
    assert.equal(publicRequestAllowed('GET', path), true, path);
    assert.equal(publicRequestAllowed('HEAD', path), true, path);
  }
  for (const path of ['/api/public/activities/3/checkins', '/api/public/activities/3/registrations', '/api/public/activities/3/registrations/query', '/api/public/activities/3/registrations/cancel']) assert.equal(publicRequestAllowed('POST', path), true, path);
  for (const path of ['/api/auth/login', '/api/auth/me', '/api/health', '/api/admin/activities', '/admin/activities/3/checkin', '/index.html', '/app.js', '/attendance.js', '/.env', '/activities/3%2fcheckin', '/api/public/activities/3/registrations/export', '/api/public/activities/3/../../admin']) {
    for (const method of ['GET', 'POST', 'HEAD']) assert.equal(publicRequestAllowed(method, path), false, `${method} ${path}`);
  }
  assert.equal(publicRequestAllowed('DELETE', '/api/public/activities/3'), false);
  assert.equal(publicRequestAllowed('PUT', '/api/public/activities/3/checkins'), false);
});

test('gateway carries checkin JSON, query tokens and binary attachments, without admin cookies or forged forwarding', async () => {
  const seen = [];
  const bytes = Buffer.from([0, 1, 254, 255, 10]);
  const upstream = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    seen.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url.includes('/download')) { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="demo.pdf"' }); res.end(bytes); return; }
    res.writeHead(201, { 'Content-Type': 'application/json', 'Set-Cookie': 'admin_session=private' });
    res.end('{"code":"OK","data":{"checked_in_at":"2026-12-12 10:00:00"}}');
  });
  await listen(upstream);
  const gateway = createPublicGateway(upstream.address().port);
  const base = await listen(gateway);
  try {
    const body = JSON.stringify({ phone: '13800000000', credential: 'TEST-ONLY', token: 'sample-signed-token' });
    const response = await fetch(base + '/api/public/activities/3/checkins?scan=1', {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', Cookie: 'admin_session=secret', Authorization: 'Bearer secret', 'X-Forwarded-For': '192.0.2.99', 'CF-Connecting-IP': '203.0.113.8' },
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).code, 'OK');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(seen[0].url, '/api/public/activities/3/checkins?scan=1');
    assert.equal(seen[0].body, body);
    assert.equal(seen[0].headers.cookie, undefined);
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].headers['x-forwarded-for'], '203.0.113.8');
    assert.equal(seen[0].headers['x-forwarded-proto'], 'https');
    const attachment = await fetch(base + '/api/public/activities/3/attachments/9/download');
    assert.equal(attachment.headers.get('content-disposition'), 'attachment; filename="demo.pdf"');
    assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), bytes);
    for (const path of ['/api/auth/login', '/api/admin/activities', '/admin/activities/3/checkin', '/app.js']) assert.equal((await fetch(base + path)).status, 404);
    assert.equal(seen.length, 2, 'private requests never reach the application');
    assert.match(await (await fetch(base + '/')).text(), /扫码签到二维码|签到二维码/);
  } finally { await close(gateway); await close(upstream); }
});

test('gateway reports an unavailable local application without hanging', async () => {
  const closed = http.createServer(); await listen(closed); const port = closed.address().port; await close(closed);
  const gateway = createPublicGateway(port); const base = await listen(gateway);
  try {
    const response = await fetch(base + '/activities/3');
    assert.equal(response.status, 502); assert.match(await response.text(), /尚未就绪/);
  } finally { await close(gateway); }
});

test('tunnel URL parsing accepts the official temporary origin and rejects lookalike domains', () => {
  assert.equal(extractTunnelUrl('| https://some-demo-123.trycloudflare.com |'), 'https://some-demo-123.trycloudflare.com');
  for (const line of ['https://some.trycloudflare.com.evil.test', 'http://some.trycloudflare.com', 'https://example.com', 'https://some.trycloudflare.com:8443']) assert.equal(extractTunnelUrl(line), null);
});

test('forwarded visitor IPs are trusted only for explicitly enabled loopback proxying', () => {
  assert.equal(createApp({}).get('trust proxy'), false);
  const trust = createApp({}, { trustLoopbackProxy: true }).get('trust proxy fn');
  assert.equal(trust('127.0.0.1'), true);
  assert.equal(trust('::1'), true);
  assert.equal(trust('192.168.1.25'), false);
  assert.equal(trust('203.0.113.25'), false);
});
