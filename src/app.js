const path = require('node:path');
const express = require('express');
const { authRoutes, requireAuth, requireRole } = require('./auth');
const { asyncRoute, fail, ok } = require('./http');

function createApp(pool, { production = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const auth = authRoutes(pool, production);
  app.post('/api/auth/login', auth.login);
  app.get('/api/auth/me', ...auth.me);
  app.post('/api/auth/logout', auth.logout);

  app.get('/api/health', asyncRoute(async (_req, res) => {
    await pool.query('SELECT 1');
    ok(res, { status: 'ready', database: 'connected' });
  }));

  app.get('/api/admin/overview', requireAuth(pool), requireRole('admin', 'maintainer'), (req, res) => {
    ok(res, { user: { id: req.user.id, username: req.user.username, role: req.user.role }, increment: 1 });
  });
  app.get('/api/admin/maintenance', requireAuth(pool), requireRole('maintainer'), (_req, res) => {
    ok(res, { access: 'maintainer' });
  });

  app.use('/api', (_req, res) => fail(res, 404, 'NOT_FOUND', '接口不存在'));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
  app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return fail(res, 400, 'INVALID_JSON', '请求内容不是有效 JSON');
    if (error.type === 'entity.too.large') return fail(res, 413, 'PAYLOAD_TOO_LARGE', '请求内容过大');
    console.error(error);
    return fail(res, 500, 'INTERNAL_ERROR', '服务暂时不可用');
  });
  return app;
}

module.exports = { createApp };
