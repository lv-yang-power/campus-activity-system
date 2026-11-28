const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { asyncRoute, fail } = require('./http');

const COOKIE_NAME = 'campus_session';
const SESSION_MS = 8 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const attempts = new Map();

function sessionHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

function cookieOptions(production) {
  return { httpOnly: true, sameSite: 'lax', secure: production, path: '/' };
}

function takeLoginAttempt(ip, now = Date.now()) {
  const entry = attempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= MAX_ATTEMPTS) return false;
  entry.count++;
  return true;
}

function clearLoginAttempts(ip) {
  attempts.delete(ip);
}

function authRoutes(pool, production) {
  return {
    login: asyncRoute(async (req, res) => {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string' ||
          username.length < 1 || username.length > 50 || password.length < 1 || password.length > 256) {
        return fail(res, 400, 'INVALID_INPUT', '请输入有效的账号和密码');
      }
      if (!takeLoginAttempt(req.ip)) {
        return fail(res, 429, 'TOO_MANY_ATTEMPTS', '尝试次数过多，请 15 分钟后重试');
      }
      const [rows] = await pool.execute(
        'SELECT id, username, password_hash, role, is_active FROM users WHERE username = ? LIMIT 1',
        [username.trim()],
      );
      const user = rows[0];
      // 对不存在的账号也做密码运算，降低账号枚举的时间差。
      const hash = user?.password_hash || '$2b$12$2oF7QuqGSa.VPGqvVpJpPeVWIyxXjR9v6B8RNVXxT6QDiEMuI83xa';
      const valid = await bcrypt.compare(password, hash);
      if (!user || !user.is_active || !valid) {
        return fail(res, 401, 'INVALID_CREDENTIALS', '账号或密码错误');
      }
      clearLoginAttempts(req.ip);
      const token = crypto.randomBytes(32).toString('hex');
      await pool.execute(
        'INSERT INTO admin_sessions (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 8 HOUR))',
        [user.id, sessionHash(token)],
      );
      res.cookie(COOKIE_NAME, token, { ...cookieOptions(production), maxAge: SESSION_MS });
      return res.json({ code: 'OK', message: '登录成功', data: publicUser(user) });
    }),
    me: [requireAuth(pool), (req, res) => res.json({ code: 'OK', message: '成功', data: publicUser(req.user) })],
    logout: asyncRoute(async (req, res) => {
      const token = readCookie(req, COOKIE_NAME);
      if (token && /^[a-f0-9]{64}$/.test(token)) {
        await pool.execute('DELETE FROM admin_sessions WHERE token_hash = ?', [sessionHash(token)]);
      }
      res.clearCookie(COOKIE_NAME, cookieOptions(production));
      return res.json({ code: 'OK', message: '已退出', data: null });
    }),
  };
}

function publicUser(user) {
  return { id: user.id, username: user.username, role: user.role };
}

function requireAuth(pool) {
  return asyncRoute(async (req, res, next) => {
    const token = readCookie(req, COOKIE_NAME);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      return fail(res, 401, 'UNAUTHORIZED', '请先登录');
    }
    const [rows] = await pool.execute(
      `SELECT u.id, u.username, u.role, u.is_active
       FROM admin_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > NOW() LIMIT 1`,
      [sessionHash(token)],
    );
    if (!rows[0]?.is_active) return fail(res, 401, 'UNAUTHORIZED', '登录已失效，请重新登录');
    req.user = rows[0];
    next();
  });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return fail(res, 403, 'FORBIDDEN', '没有权限执行此操作');
    }
    next();
  };
}

function requireActivityOwner(pool) {
  return asyncRoute(async (req, res, next) => {
    const activityId = Number(req.params.activityId);
    if (!Number.isSafeInteger(activityId) || activityId < 1) {
      return fail(res, 400, 'INVALID_ACTIVITY_ID', '活动编号无效');
    }
    if (req.user.role === 'maintainer') return next();
    const [rows] = await pool.execute(
      `SELECT a.id FROM activities a
       LEFT JOIN activity_managers am ON am.activity_id = a.id AND am.user_id = ?
       WHERE a.id = ? AND (a.created_by = ? OR am.user_id IS NOT NULL) LIMIT 1`,
      [req.user.id, activityId, req.user.id],
    );
    if (!rows[0]) {
      return fail(res, 404, 'ACTIVITY_NOT_FOUND', '活动不存在');
    }
    next();
  });
}

module.exports = { authRoutes, requireAuth, requireRole, requireActivityOwner, sessionHash };
