const http = require('node:http');
const net = require('node:net');

const assets = new Set(['/refresh.css', '/icons.svg', '/activity.js', '/registration.js', '/checkin.js']);
const readRoutes = [
  /^\/activities\/[1-9]\d*(?:\/checkin)?\/?$/,
  /^\/api\/public\/activities\/[1-9]\d*(?:\/(?:registration-status|checkin-status))?\/?$/,
  /^\/api\/public\/activities\/[1-9]\d*\/attachments\/[1-9]\d*\/download\/?$/,
];
const writeRoute = /^\/api\/public\/activities\/[1-9]\d*\/(?:registrations(?:\/(?:query|cancel))?|checkins)\/?$/;
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

function publicRequestAllowed(method, pathname) {
  if (method === 'GET' || method === 'HEAD') return assets.has(pathname) || readRoutes.some((route) => route.test(pathname));
  return method === 'POST' && writeRoute.test(pathname);
}

function proxyHeaders(headers) {
  const result = { ...headers };
  const connectionHeaders = String(headers.connection || '').split(',').map((name) => name.trim().toLowerCase());
  for (const key of [...hopHeaders, ...connectionHeaders]) delete result[key];
  return result;
}

// The tunnel reaches only this loopback gateway, never the admin application directly.
function createPublicGateway(port) {
  return http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); res.end(); return; }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/' && ['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('校园活动手机入口已连接。请扫描具体活动的报名或签到二维码。');
      return;
    }
    if (!publicRequestAllowed(req.method, url.pathname)) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: 'NOT_FOUND', message: '此入口仅供活动报名与扫码签到', data: null }));
      return;
    }
    const headers = proxyHeaders(req.headers);
    delete headers.cookie;
    delete headers.authorization;
    delete headers.forwarded;
    headers.host = `127.0.0.1:${port}`;
    // cloudflared/Cloudflare overwrites CF-Connecting-IP at the public edge.
    const clientIp = req.headers['cf-connecting-ip'];
    headers['x-forwarded-for'] = typeof clientIp === 'string' && net.isIP(clientIp) ? clientIp : req.socket.remoteAddress;
    headers['x-forwarded-proto'] = 'https';
    const upstream = http.request({ hostname: '127.0.0.1', port, method: req.method, path: url.pathname + url.search, headers }, (response) => {
      const outgoing = proxyHeaders(response.headers);
      delete outgoing['set-cookie'];
      res.writeHead(response.statusCode, outgoing);
      response.pipe(res);
    });
    upstream.setTimeout(30000, () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', () => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('项目服务尚未就绪，请稍后重试。');
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });
    req.pipe(upstream);
  });
}

module.exports = { createPublicGateway, publicRequestAllowed };
