const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { requireActivityOwner } = require('../src/auth');

const password = 'ExamplePassword123!';
const passwordHash = bcrypt.hashSync(password, 10);

function fakeDatabase(role = 'admin') {
  const sessions = new Map();
  const user = { id: 1, username: 'demo_admin', password_hash: passwordHash, role, is_active: 1 };
  return {
    sessions,
    async query(sql) {
      if (sql === 'SELECT 1') return [[{ 1: 1 }]];
      throw new Error(`未模拟的查询：${sql}`);
    },
    async execute(sql, values) {
      if (sql.includes('FROM users WHERE username')) return [[values[0] === user.username ? user : undefined].filter(Boolean)];
      if (sql.startsWith('INSERT INTO admin_sessions')) {
        sessions.set(values[1], user);
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('FROM admin_sessions s JOIN users u')) {
        return [[sessions.get(values[0])].filter(Boolean)];
      }
      if (sql.startsWith('DELETE FROM admin_sessions')) {
        sessions.delete(values[0]);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`未模拟的查询：${sql}`);
    },
  };
}

async function withServer(database, callback) {
  const server = createApp(database).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('管理员登录、刷新会话、退出后管理接口被拒绝', async () => {
  const database = fakeDatabase();
  await withServer(database, async (base) => {
    let response = await fetch(`${base}/api/admin/overview`);
    assert.equal(response.status, 401);

    response = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'demo_admin', password }),
    });
    assert.equal(response.status, 200);
    const cookieHeader = response.headers.get('set-cookie');
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Lax/i);
    const cookie = cookieHeader.split(';')[0];
    assert.equal(database.sessions.size, 1);

    response = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { id: 1, username: 'demo_admin', role: 'admin' });

    response = await fetch(`${base}/api/admin/overview`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);

    response = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.equal(database.sessions.size, 0);
    response = await fetch(`${base}/api/admin/overview`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 401);
  });
});

test('错误密码不创建会话，普通管理员不能访问维护接口', async () => {
  const database = fakeDatabase();
  await withServer(database, async (base) => {
    let response = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'demo_admin', password: 'wrong-password' }),
    });
    assert.equal(response.status, 401);
    assert.equal(database.sessions.size, 0);

    response = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'demo_admin', password }),
    });
    const cookie = response.headers.get('set-cookie').split(';')[0];
    response = await fetch(`${base}/api/admin/maintenance`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 403);
  });
});

test('活动权限允许创建人或被授权管理员，拒绝其他管理员', async () => {
  const database = {
    async execute(_sql, values) {
      const [userId, activityId] = values;
      return [[userId === 1 || (userId === 2 && activityId === 7) ? { id: activityId } : undefined].filter(Boolean)];
    },
  };
  const middleware = requireActivityOwner(database);
  async function check(userId, activityId) {
    let result;
    const request = { params: { activityId: String(activityId) }, user: { id: userId, role: 'admin' } };
    const response = { status(code) { result = { status: code }; return this; }, json(body) { result.body = body; return this; } };
    await middleware(request, response, () => { result = { status: 200 }; });
    return result;
  }
  assert.equal((await check(1, 7)).status, 200);
  assert.equal((await check(2, 7)).status, 200);
  assert.equal((await check(3, 7)).status, 404);
  assert.equal((await check(1, -1)).status, 400);
});
