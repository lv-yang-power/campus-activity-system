const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');
const { createApp } = require('../src/app');
const { sessionHash } = require('../src/auth');
const { toSqlDate } = require('../src/activities');

test('真实 MySQL：第二增量接口与数据完整性验收', { skip: process.env.MYSQL_TEST !== '1' }, async (t) => {
  const { db } = require('../src/config');
  const database = `campus_activity_test_${process.pid}_${Date.now()}`;
  assert.match(database, /^campus_activity_test_\d+_\d+$/);
  const connection = await mysql.createConnection({ ...db, database: undefined, multipleStatements: true });
  let pool, server;
  try {
    await connection.query(`CREATE DATABASE ${mysql.escapeId(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE ${mysql.escapeId(database)}`);
    const folder = path.join(__dirname, '..', 'database', 'migrations');
    for (const filename of fs.readdirSync(folder).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      await connection.query(fs.readFileSync(path.join(folder, filename), 'utf8'));
    }
    pool = mysql.createPool({ ...db, database });
    const tokens = {};
    for (const [id, role] of [[1, 'admin'], [2, 'admin'], [3, 'maintainer'], [4, 'admin']]) {
      await pool.execute('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)', [id, `test_user_${id}`, 'test-only-hash', role]);
      tokens[id] = String(id).padStart(64, '0');
      await pool.execute('INSERT INTO admin_sessions (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))', [id, sessionHash(tokens[id])]);
    }
    server = createApp(pool, { publicBaseUrl: 'https://campus.example.edu' }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function request(method, route, data, user = 1) {
      const headers = {};
      if (user) headers.Cookie = `campus_session=${tokens[user]}`;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(origin + route, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
      return { status: response.status, headers: response.headers, ...(await response.json()) };
    }
    const after = (hours) => toSqlDate(new Date(Date.now() + hours * 3600000).toISOString().slice(0, 19) + 'Z');
    const body = () => ({ type_id: 1, title: '校园技术讲座', description: '第一行\n第二行 <script>alert(1)</script>', location: '学生活动中心 201', capacity: 20, registration_deadline: after(24), starts_at: after(48), ends_at: after(50), live_url: 'https://example.com/live' });
    async function create(change = {}) {
      const result = await request('POST', '/api/admin/activities', { ...body(), ...change });
      assert.equal(result.status, 201, result.message); return result.data;
    }
    const route = (id, suffix = '') => `/api/admin/activities/${id}${suffix}`;
    const publicRoute = (id) => `/api/public/activities/${id}`;

    await t.test('登录校验、真实类型、输入错误不落库', async () => {
      assert.equal((await request('GET', '/api/admin/activities', undefined, null)).status, 401);
      const types = await request('GET', '/api/admin/activity-types');
      assert.equal(types.status, 200); assert.equal(types.data.length, 4);
      for (const change of [{ type_id: 65535 }, { capacity: 0 }, { live_url: 'javascript:alert(1)' }, { starts_at: after(-2), registration_deadline: after(-3), ends_at: after(-1) }]) {
        assert.equal((await request('POST', '/api/admin/activities', { ...body(), ...change })).status, 400);
      }
      const [[count]] = await pool.query('SELECT COUNT(*) AS total FROM activities');
      assert.equal(count.total, 0);
    });

    const activity = await create();
    await t.test('草稿不公开，所有管理操作校验归属，授权管理员与维护人员可访问', async () => {
      assert.equal((await request('GET', publicRoute(activity.id), undefined, null)).status, 404);
      assert.equal((await request('GET', route(activity.id, '/promotion'))).status, 409);
      assert.equal((await request('GET', '/api/admin/activities', undefined, 2)).data.total, 0);
      for (const [method, suffix, data] of [['GET', '', undefined], ['PUT', '', body()], ['DELETE', '', undefined], ['POST', '/publish', undefined], ['POST', '/withdraw', undefined], ['POST', '/cancel', undefined], ['GET', '/promotion', undefined]]) {
        assert.equal((await request(method, route(activity.id, suffix), data, 2)).status, 404);
      }
      assert.equal((await request('GET', route(activity.id), undefined, 3)).status, 200);
      await pool.execute('INSERT INTO activity_managers (activity_id, user_id) VALUES (?, ?)', [activity.id, 4]);
      assert.equal((await request('GET', route(activity.id), undefined, 4)).status, 200);
      assert.equal((await request('PUT', route(activity.id), body(), 4)).status, 200);
      assert.equal((await request('GET', '/api/admin/activities', undefined, 4)).data.total, 1);
      assert.equal((await request('GET', route('bad-id'))).status, 400);
      assert.equal((await request('GET', publicRoute('bad-id'), undefined, null)).status, 404);
    });

    await t.test('发布后公开且不泄露管理数据，二维码可解码为宣传页地址', async () => {
      const published = await request('POST', route(activity.id, '/publish'));
      assert.equal(published.status, 200, published.message); assert.ok(published.data.published_at);
      const result = await request('GET', publicRoute(activity.id), undefined, null);
      assert.equal(result.status, 200); assert.equal(result.data.phase, 'registration_open');
      assert.equal(result.data.registration.open, true); assert.equal(result.data.registration.remaining, 20);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      for (const key of ['created_by', 'deleted_at', 'storage_path']) assert.equal(Object.hasOwn(result.data, key), false);
      assert.deepEqual(result.data.attachments, []);
      const promotion = await request('GET', route(activity.id, '/promotion'));
      assert.equal(promotion.status, 200);
      const url = `https://campus.example.edu/activities/${activity.id}`;
      assert.equal(promotion.data.publicity_url, url); assert.equal(promotion.data.registration_url, `${url}#registration`);
      const png = PNG.sync.read(Buffer.from(promotion.data.qr_data_url.split(',')[1], 'base64'));
      const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
      assert.equal(decoded.data, url);
      const html = await fetch(`${origin}/activities/${activity.id}`);
      assert.equal(html.status, 200); assert.match(await html.text(), /id="registration"/);
      assert.equal((await request('POST', route(activity.id, '/publish'))).status, 409);
    });

    await t.test('编辑保留报名，取消报名不计数，人数不能缩至有效报名数以下', async () => {
      for (let n = 1; n <= 3; n++) {
        await pool.execute('INSERT INTO registrations (activity_id, participant_name, phone, college, credential_hash, status) VALUES (?, ?, ?, ?, ?, ?)', [activity.id, `同学${n}`, `1380000000${n}`, '计算机学院', String(n).padStart(64, 'a'), n === 3 ? 'cancelled' : 'active']);
      }
      const changed = { ...body(), title: '修改后的活动', capacity: 2 };
      assert.equal((await request('PUT', route(activity.id), { ...changed, capacity: 1 })).code, 'CAPACITY_TOO_SMALL');
      assert.equal((await request('PUT', route(activity.id), changed)).status, 200);
      const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ?', [activity.id]);
      assert.equal(count.total, 3);
      const result = await request('GET', publicRoute(activity.id), undefined, null);
      assert.equal(result.data.registration_count, 2); assert.equal(result.data.registration.open, false);
      assert.equal(result.data.registration.reason, '报名名额已满');
      await pool.execute('INSERT INTO attachments (activity_id, filename, storage_path, size_bytes, mime_type) VALUES (?, ?, ?, ?, ?)', [activity.id, '活动资料.pdf', '/private/path.pdf', 2048, 'application/pdf']);
      const file = (await request('GET', publicRoute(activity.id), undefined, null)).data.attachments[0];
      assert.equal(file.filename, '活动资料.pdf'); assert.equal(file.download_url, `${publicRoute(activity.id)}/attachments/${file.id}/download`); assert.equal(file.storage_path, undefined);
    });

    await t.test('撤回后关闭，重新发布恢复，截止时立即关闭，取消后不可重新发布', async () => {
      await request('PUT', route(activity.id), { ...body(), capacity: 20 });
      assert.equal((await request('POST', route(activity.id, '/withdraw'))).status, 200);
      assert.equal((await request('GET', `${publicRoute(activity.id)}/registration-status`, undefined, null)).data.open, false);
      assert.equal((await request('POST', route(activity.id, '/publish'))).status, 200);
      assert.equal((await request('GET', `${publicRoute(activity.id)}/registration-status`, undefined, null)).data.open, true);
      const expired = { ...body(), registration_deadline: after(-1) };
      assert.equal((await request('PUT', route(activity.id), expired)).status, 200);
      const closed = await request('GET', `${publicRoute(activity.id)}/registration-status`, undefined, null);
      assert.equal(closed.data.open, false); assert.equal(closed.data.phase, 'registration_closed');
      assert.equal((await request('POST', route(activity.id, '/withdraw'))).status, 200);
      assert.equal((await request('POST', route(activity.id, '/publish'))).code, 'REGISTRATION_CLOSED');
      await request('PUT', route(activity.id), body());
      await request('POST', route(activity.id, '/publish'));
      assert.equal((await request('POST', route(activity.id, '/cancel'))).status, 200);
      const cancelled = await request('GET', publicRoute(activity.id), undefined, null);
      assert.equal(cancelled.data.phase, 'cancelled'); assert.equal(cancelled.data.registration.open, false);
      assert.equal((await request('POST', route(activity.id, '/publish'))).status, 409);
      assert.equal((await request('PUT', route(activity.id), body())).status, 409);
    });

    await t.test('类型、持久状态、阶段、时间范围筛选使用真实数据', async () => {
      const other = await create({ type_id: 2 });
      await request('POST', route(other.id, '/publish'));
      const list = await request('GET', '/api/admin/activities?type_id=2&status=published&phase=registration_open');
      assert.deepEqual(list.data.items.map((a) => a.id), [other.id]);
      const dates = new URLSearchParams({ from: after(47), to: after(49) });
      assert.ok((await request('GET', `/api/admin/activities?${dates}`)).data.total >= 2);
      assert.equal((await request('GET', '/api/admin/activities?status=invalid')).status, 400);
      assert.equal((await request('GET', '/api/admin/activities?phase=invalid')).status, 400);
      assert.equal((await request('GET', '/api/admin/activities?from=2030-12-02T00:00&to=2030-12-01T00:00')).status, 400);
    });

    await t.test('仅未开始活动可删除，软删除保留报名并移除公开页及管理列表', async () => {
      assert.equal((await request('DELETE', route(activity.id))).status, 200);
      assert.equal((await request('GET', publicRoute(activity.id), undefined, null)).status, 404);
      assert.equal((await request('GET', route(activity.id))).status, 404);
      assert.ok((await request('GET', '/api/admin/activities')).data.items.every((a) => a.id !== activity.id));
      const [[saved]] = await pool.execute('SELECT deleted_at FROM activities WHERE id = ?', [activity.id]);
      assert.ok(saved.deleted_at);
      const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ?', [activity.id]); assert.equal(count.total, 3);
      const started = await create();
      await pool.execute("UPDATE activities SET registration_deadline = ?, starts_at = ?, status = 'published', published_at = ? WHERE id = ?", [after(-3), after(-1), after(-4), started.id]);
      assert.equal((await request('DELETE', route(started.id))).code, 'ACTIVITY_ALREADY_STARTED');
      assert.equal((await request('PUT', route(started.id), body())).code, 'ACTIVITY_ALREADY_STARTED');
      assert.equal((await request('POST', route(started.id, '/withdraw'))).status, 409);
      assert.equal((await request('GET', publicRoute(started.id), undefined, null)).data.phase, 'ongoing');
      await pool.execute('UPDATE activities SET ends_at = ? WHERE id = ?', [after(-0.5), started.id]);
      assert.equal((await request('GET', publicRoute(started.id), undefined, null)).data.phase, 'ended');
      assert.equal((await request('POST', route(started.id, '/cancel'))).status, 409);
    });

    await t.test('关键操作审计与现有登录模块兼容', async () => {
      const [logs] = await pool.execute('SELECT action FROM audit_logs WHERE target_id = ? ORDER BY id', [activity.id]);
      for (const action of ['activity.create', 'activity.update', 'activity.publish', 'activity.withdraw', 'activity.cancel', 'activity.delete']) assert.ok(logs.some((log) => log.action === action));
      assert.equal((await request('GET', '/api/admin/overview')).data.increment, 5);
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(database)}`);
    await connection.end();
  }
});
