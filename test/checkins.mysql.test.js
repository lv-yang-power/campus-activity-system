const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { sessionHash } = require('../src/auth');
const { toSqlDate } = require('../src/activities');
const {
  createDynamicToken,
  tokenPeriod,
} = require('../src/checkins');

test('真实 MySQL：第四增量扫码签到验收', { skip: process.env.MYSQL_TEST !== '1' }, async (t) => {
  const { db } = require('../src/config');
  const database = `campus_activity_checkin_test_${process.pid}_${Date.now()}`;
  assert.match(database, /^campus_activity_checkin_test_\d+_\d+$/);
  const connection = await mysql.createConnection({ ...db, database: undefined, multipleStatements: true });
  let pool;
  let server;
  try {
    await connection.query(`CREATE DATABASE ${mysql.escapeId(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE ${mysql.escapeId(database)}`);
    const folder = path.join(__dirname, '..', 'database', 'migrations');
    for (const filename of fs.readdirSync(folder).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      await connection.query(fs.readFileSync(path.join(folder, filename), 'utf8'));
    }
    pool = mysql.createPool({ ...db, database });
    const tokens = {};
    for (const [id, role] of [[1, 'admin'], [2, 'admin'], [3, 'maintainer']]) {
      await pool.execute('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)', [id, `checkin_user_${id}`, 'test-only-hash', role]);
      tokens[id] = String(id).padStart(64, '0');
      await pool.execute('INSERT INTO admin_sessions (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))', [id, sessionHash(tokens[id])]);
    }
    server = createApp(pool).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    async function request(method, route, data, user = null) {
      const headers = {};
      if (user) headers.Cookie = `campus_session=${tokens[user]}`;
      if (data !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(origin + route, {
        method,
        headers,
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      return { status: response.status, ...(await response.json()) };
    }
    const after = (hours) => toSqlDate(new Date(Date.now() + hours * 3600000).toISOString().slice(0, 19) + 'Z');
    async function makeActivity({ checkinStart = after(-1), checkinEnd = after(1), mode = 'static' } = {}) {
      const [result] = await pool.execute(
        `INSERT INTO activities
          (created_by, type_id, title, description, starts_at, ends_at, registration_deadline,
           location, capacity, status, published_at, checkin_starts_at, checkin_ends_at, checkin_mode)
         VALUES (?, 1, ?, '签到活动', ?, ?, ?, '学生活动中心', 10, 'published', ?, ?, ?, ?)`,
        [1, `签到测试 ${Math.random().toString(36).slice(2, 8)}`, after(2), after(4), after(1), after(0), checkinStart, checkinEnd, mode],
      );
      return result.insertId;
    }
    async function register(activityId, phone = '13800000001') {
      const result = await request('POST', `/api/public/activities/${activityId}/registrations`, {
        participant_name: `同学${phone.slice(-2)}`,
        phone,
        student_no: `S${phone.slice(-8)}`,
        college: '计算机学院',
      });
      assert.equal(result.status, 201, result.message);
      return result.data.credential;
    }
    async function settings(activityId, body, user = 1) {
      return request('PUT', `/api/admin/activities/${activityId}/checkin`, body, user);
    }

    await t.test('静态签到成功、重复提交幂等且数据库只有一条记录', async () => {
      const activity = await makeActivity();
      const credential = await register(activity);
      const status = await request('GET', `/api/public/activities/${activity}/checkin-status`);
      assert.equal(status.status, 200);
      assert.equal(status.data.open, true);

      const checked = await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001',
        credential,
      });
      assert.equal(checked.status, 201, checked.message);
      assert.equal(checked.data.already_checked_in, false);
      assert.match(checked.data.registration.phone, /^138\*{4}0001$/);

      const repeated = await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '138 0000 0001',
        credential: credential.toLowerCase(),
      });
      assert.equal(repeated.status, 200, repeated.message);
      assert.equal(repeated.data.already_checked_in, true);
      assert.equal(repeated.data.checked_in_at, checked.data.checked_in_at);

      const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM checkins WHERE activity_id = ?', [activity]);
      assert.equal(count.total, 1);
    });

    await t.test('手机号、凭证、取消报名和签到时段均做服务端校验', async () => {
      const activity = await makeActivity();
      const credential = await register(activity);

      assert.equal((await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13900000000', credential,
      })).code, 'CHECKIN_REGISTRATION_NOT_FOUND');
      assert.equal((await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001', credential: 'AAAA-BBBB-CCCC-DDDD',
      })).code, 'CHECKIN_REGISTRATION_NOT_FOUND');

      await request('POST', `/api/public/activities/${activity}/registrations/cancel`, { credential });
      assert.equal((await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001', credential,
      })).code, 'CHECKIN_REGISTRATION_NOT_FOUND');

      const future = await makeActivity({ checkinStart: after(1), checkinEnd: after(2) });
      const futureCredential = await register(future);
      assert.equal((await request('POST', `/api/public/activities/${future}/checkins`, {
        phone: '13800000001', credential: futureCredential,
      })).code, 'CHECKIN_CLOSED');
    });

    await t.test('动态签到码覆盖有效、过期和篡改三种情况', async () => {
      const activity = await makeActivity({ mode: 'dynamic' });
      const credential = await register(activity);
      const admin = await request('GET', `/api/admin/activities/${activity}/checkin`, undefined, 1);
      assert.equal(admin.status, 200, admin.message);
      assert.equal(admin.data.mode, 'dynamic');
      assert.match(admin.data.checkin_url, /[?&]token=/);

      assert.equal((await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001', credential, token: admin.data.dynamic_token.slice(0, -1) + 'x',
      })).code, 'INVALID_CHECKIN_TOKEN');

      const expired = createDynamicToken(activity, tokenPeriod() - 2);
      assert.equal((await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001', credential, token: expired,
      })).code, 'INVALID_CHECKIN_TOKEN');

      const checked = await request('POST', `/api/public/activities/${activity}/checkins`, {
        phone: '13800000001', credential, token: admin.data.dynamic_token,
      });
      assert.equal(checked.status, 201, checked.message);
    });

    await t.test('管理员签到设置受登录与活动归属保护，并写入审计日志', async () => {
      const activity = await makeActivity();
      assert.equal((await request('GET', `/api/admin/activities/${activity}/checkin`)).status, 401);
      assert.equal((await request('GET', `/api/admin/activities/${activity}/checkin`, undefined, 2)).status, 404);
      assert.equal((await request('GET', `/api/admin/activities/${activity}/checkin`, undefined, 3)).status, 200);

      const updated = await settings(activity, {
        checkin_starts_at: after(-0.5),
        checkin_ends_at: after(1),
        mode: 'dynamic',
      });
      assert.equal(updated.status, 200, updated.message);
      assert.equal(updated.data.mode, 'dynamic');
      assert.equal((await settings(activity, {
        checkin_starts_at: after(-1),
        checkin_ends_at: after(5),
        mode: 'static',
      })).status, 400);

      const shortened = await request('PUT', `/api/admin/activities/${activity}`, {
        type_id: 1,
        title: '签到测试活动',
        description: '活动介绍',
        location: '学生活动中心',
        capacity: 10,
        registration_deadline: after(0.1),
        starts_at: after(0.3),
        ends_at: after(0.5),
        live_url: null,
      }, 1);
      assert.equal(shortened.status, 409);
      assert.equal(shortened.code, 'ACTIVITY_END_BEFORE_CHECKIN');

      const [[audit]] = await pool.execute(
        "SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'checkin.settings.update' AND target_id = ?",
        [activity],
      );
      assert.equal(audit.total, 1);
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(database)}`);
    await connection.end();
  }
});
