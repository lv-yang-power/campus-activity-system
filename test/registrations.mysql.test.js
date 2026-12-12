const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { sessionHash } = require('../src/auth');
const { toSqlDate } = require('../src/activities');
const { findActiveRegistrationByCredential } = require('../src/registrations');

test('真实 MySQL：第三增量公开报名与报名名单验收', { skip: process.env.MYSQL_TEST !== '1' }, async (t) => {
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
    for (const [id, role] of [[1, 'admin'], [2, 'admin'], [3, 'maintainer']]) {
      await pool.execute('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)', [id, `test_user_${id}`, 'test-only-hash', role]);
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
      const response = await fetch(origin + route, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
      return { status: response.status, ...(await response.json()) };
    }
    async function exportRoster(id, query = '', user = 1) {
      const response = await fetch(`${origin}/api/admin/activities/${id}/registrations/export${query}`, {
        headers: user ? { Cookie: `campus_session=${tokens[user]}` } : {},
      });
      // response.text() strips the BOM; inspect raw bytes to verify Excel-compatible UTF-8.
      const bytes = Buffer.from(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes, text: bytes.toString('utf8') };
    }
    const after = (hours) => toSqlDate(new Date(Date.now() + hours * 3600000).toISOString().slice(0, 19) + 'Z');
    const form = (change = {}) => ({ participant_name: '张同学', phone: '13800000001', student_no: '2024000001', college: '计算机学院', ...change });
    async function makeActivity({ capacity = 10, deadlineHours = 24, status = 'published' } = {}) {
      const [result] = await pool.execute(
        `INSERT INTO activities (created_by, type_id, title, description, starts_at, ends_at, registration_deadline, location, capacity, status, published_at)
         VALUES (?, 1, ?, '活动介绍', ?, ?, ?, '学生活动中心', ?, ?, ?)`,
        [1, `报名测试活动 ${Math.random().toString(36).slice(2, 8)}`, after(48), after(50), after(deadlineHours), capacity, status, status === 'draft' ? null : after(0)],
      );
      return result.insertId;
    }
    const register = (id, change) => request('POST', `/api/public/activities/${id}/registrations`, form(change));

    const activity = await makeActivity({ capacity: 3 });
    let credential = null;

    await t.test('免登录报名成功返回一次性凭证，名额递减且名单可见', async () => {
      const created = await register(activity);
      assert.equal(created.status, 201, created.message);
      credential = created.data.credential;
      assert.match(credential, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.equal(created.data.remaining, 2);
      assert.equal(created.data.registration.participant_name, '张同学');
      assert.equal(created.data.registration.phone, '138****0001');
      assert.equal(created.data.registration.status, 'active');

      const status = await request('GET', `/api/public/activities/${activity}/registration-status`);
      assert.equal(status.data.open, true);
      assert.equal(status.data.remaining, 2);

      const [[stored]] = await pool.execute('SELECT credential_hash FROM registrations WHERE id = ?', [created.data.registration.id]);
      assert.notEqual(stored.credential_hash, credential);
      assert.match(stored.credential_hash, /^[a-f0-9]{64}$/);
    });

    await t.test('手机号或已填写的学号重复时拦截，未填学号可并存', async () => {
      const samePhone = await register(activity, { participant_name: '李同学', student_no: null });
      assert.equal(samePhone.status, 409);
      assert.equal(samePhone.code, 'DUPLICATE_REGISTRATION');
      assert.match(samePhone.message, /手机号/);

      const sameStudent = await register(activity, { participant_name: '王同学', phone: '13800000002' });
      assert.equal(sameStudent.status, 409);
      assert.match(sameStudent.message, /学号/);

      const first = await register(activity, { participant_name: '甲同学', phone: '13800000003', student_no: null });
      const second = await register(activity, { participant_name: '乙同学', phone: '13800000004', student_no: null });
      assert.equal(first.status, 201, first.message);
      assert.equal(second.status, 201, second.message);

      const [[count]] = await pool.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [activity]);
      assert.equal(count.total, 3);
    });

    await t.test('两人同时抢最后一个名额，仅一人成功', async () => {
      const race = await makeActivity({ capacity: 1 });
      const results = await Promise.all([
        register(race, { phone: '13900000001', student_no: null }),
        register(race, { phone: '13900000002', student_no: null }),
        register(race, { phone: '13900000003', student_no: null }),
      ]);
      assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results.map((r) => r.status)));
      for (const failed of results.filter((r) => r.status !== 201)) {
        assert.equal(failed.code, 'REGISTRATION_FULL');
      }
      const [[count]] = await pool.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [race]);
      assert.equal(count.total, 1);
    });

    await t.test('草稿、撤回、截止、满额、删除时拒绝报名且不落库', async () => {
      const draft = await makeActivity({ status: 'draft' });
      assert.equal((await register(draft)).code, 'REGISTRATION_CLOSED');

      const withdrawn = await makeActivity();
      await pool.execute("UPDATE activities SET status = 'withdrawn' WHERE id = ?", [withdrawn]);
      const closed = await register(withdrawn);
      assert.equal(closed.status, 409);
      assert.match(closed.message, /撤回/);

      const expired = await makeActivity({ deadlineHours: -1 });
      const late = await register(expired);
      assert.equal(late.status, 409);
      assert.match(late.message, /截止/);

      const full = await makeActivity({ capacity: 1 });
      assert.equal((await register(full, { student_no: null })).status, 201);
      assert.equal((await register(full, { phone: '13700000002', student_no: null })).code, 'REGISTRATION_FULL');

      const removed = await makeActivity();
      await pool.execute('UPDATE activities SET deleted_at = ?, status = ? WHERE id = ?', [after(0), 'cancelled', removed]);
      assert.equal((await register(removed)).status, 404);

      for (const id of [draft, withdrawn, expired, removed]) {
        const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ?', [id]);
        assert.equal(count.total, 0, `activity ${id} 不应写入报名`);
      }
    });

    await t.test('凭证查询返回脱敏信息，错误或不完整凭证被拒绝', async () => {
      const found = await request('POST', `/api/public/activities/${activity}/registrations/query`, { credential });
      assert.equal(found.status, 200, found.message);
      assert.equal(found.data.registration.phone, '138****0001');
      assert.equal(found.data.can_cancel, true);
      assert.equal(found.data.activity.remaining, 0);
      assert.equal(Object.hasOwn(found.data.registration, 'credential_hash'), false);

      const unknown = await request('POST', `/api/public/activities/${activity}/registrations/query`, { credential: 'AAAA-BBBB-CCCC-DDDD' });
      assert.equal(unknown.status, 404);

      const malformed = await request('POST', `/api/public/activities/${activity}/registrations/query`, { credential: 'abc' });
      assert.equal(malformed.status, 400);

      const other = await makeActivity();
      assert.equal((await request('POST', `/api/public/activities/${other}/registrations/query`, { credential })).status, 404);
    });

    await t.test('取消释放名额，原凭证失效，可用新凭证重新报名', async () => {
      const room = await makeActivity({ capacity: 2 });
      const first = await register(room, { student_no: null });
      assert.equal(first.status, 201);
      const [[before]] = await pool.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [room]);
      assert.equal(before.total, 1);

      const cancelled = await request('POST', `/api/public/activities/${room}/registrations/cancel`, { credential: first.data.credential });
      assert.equal(cancelled.status, 200, cancelled.message);
      assert.equal(cancelled.data.remaining, 2, '取消后名额应回到 2');

      const again = await request('POST', `/api/public/activities/${room}/registrations/cancel`, { credential: first.data.credential });
      assert.equal(again.code, 'REGISTRATION_NOT_ACTIVE');

      const looked = await request('POST', `/api/public/activities/${room}/registrations/query`, { credential: first.data.credential });
      assert.equal(looked.status, 200);
      assert.equal(looked.data.registration.status, 'cancelled');
      assert.equal(looked.data.can_cancel, false);

      const second = await register(room, { student_no: null });
      assert.equal(second.status, 201, '取消后同一手机号应可重新报名');
      assert.notEqual(second.data.credential, first.data.credential);

      // 成员四的交接函数：已取消的凭证取不到有效报名，新凭证可以。
      assert.equal(await findActiveRegistrationByCredential(pool, room, first.data.credential), null);
      assert.ok(await findActiveRegistrationByCredential(pool, room, second.data.credential));

      const [[after]] = await pool.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [room]);
      assert.equal(after.total, 1);
      const [[all]] = await pool.execute('SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ?', [room]);
      assert.equal(all.total, 2, '已取消的记录应保留，便于追溯');
    });

    await t.test('管理端报名名单：汇总、筛选、搜索与归属校验', async () => {
      const roster = await makeActivity({ capacity: 5 });
      await register(roster, { participant_name: '赵一', phone: '13600000001', student_no: 'S001' });
      await register(roster, { participant_name: '钱二', phone: '13600000002', student_no: 'S002' });
      const doomed = await register(roster, { participant_name: '孙三', phone: '13600000003', student_no: 'S003' });
      await request('POST', `/api/public/activities/${roster}/registrations/cancel`, { credential: doomed.data.credential });

      assert.equal((await request('GET', `/api/admin/activities/${roster}/registrations`)).status, 401);
      assert.equal((await request('GET', `/api/admin/activities/${roster}/registrations`, undefined, 2)).status, 404);

      const all = await request('GET', `/api/admin/activities/${roster}/registrations`, undefined, 1);
      assert.equal(all.status, 200, all.message);
      assert.equal(all.data.total, 3);
      assert.deepEqual(all.data.summary, { active: 2, cancelled: 1, checked_in: 0, checked_out: 2, present: 0, late: 0, absent: 0, pending: 2, capacity: 5, remaining: 3 });
      assert.equal(all.data.activity.capacity, 5);

      const active = await request('GET', `/api/admin/activities/${roster}/registrations?status=active`, undefined, 1);
      assert.equal(active.data.total, 2);
      assert.ok(active.data.items.every((item) => item.status === 'active'));

      const cancelledList = await request('GET', `/api/admin/activities/${roster}/registrations?status=cancelled`, undefined, 1);
      assert.equal(cancelledList.data.total, 1);
      assert.ok(cancelledList.data.items[0].cancelled_at);

      const searched = await request('GET', `/api/admin/activities/${roster}/registrations?keyword=${encodeURIComponent('钱二')}`, undefined, 1);
      assert.deepEqual(searched.data.items.map((item) => item.participant_name), ['钱二']);

      const byPhone = await request('GET', `/api/admin/activities/${roster}/registrations?keyword=13600000003`, undefined, 1);
      assert.equal(byPhone.data.total, 1);
      assert.equal(byPhone.data.items[0].participant_name, '孙三');

      const wildcard = await request('GET', `/api/admin/activities/${roster}/registrations?keyword=${encodeURIComponent('%')}`, undefined, 1);
      assert.equal(wildcard.data.total, 0, '通配符应被转义而不是匹配全部');

      assert.equal((await request('GET', `/api/admin/activities/${roster}/registrations?status=bad`, undefined, 1)).status, 400);
      assert.equal((await request('GET', '/api/admin/activities/999999/registrations', undefined, 1)).status, 404);
      assert.equal((await request('GET', `/api/admin/activities/${roster}/registrations`, undefined, 3)).status, 200, '维护人员可查看全部活动');
    });

    await t.test('导出复用名单筛选，默认有效、全量、取消、搜索与统计独立', async () => {
      const roster = await makeActivity({ capacity: 5 });
      const first = await register(roster, { participant_name: '导出甲', phone: '13500000001', student_no: '00001234' });
      const second = await register(roster, { participant_name: '导出乙', phone: '13500000002', student_no: null });
      const cancelled = await register(roster, { participant_name: '导出丙', phone: '13500000003', student_no: 'LONG00000000000000000001' });
      for (const created of [first, second, cancelled]) assert.equal(created.status, 201);
      for (const created of [first, cancelled]) {
        await pool.execute('INSERT INTO checkins (activity_id, registration_id, checked_in_at) VALUES (?, ?, ?)', [roster, created.data.registration.id, after(0)]);
      }
      await request('POST', `/api/public/activities/${roster}/registrations/cancel`, { credential: cancelled.data.credential });
      const expectedSummary = { active: 2, cancelled: 1, checked_in: 1, checked_out: 1, present: 1, late: 0, absent: 0, pending: 1, capacity: 5, remaining: 3 };
      const defaultList = await request('GET', `/api/admin/activities/${roster}/registrations`, undefined, 1);
      assert.equal(defaultList.data.total, 3, '原名单默认全部保持兼容');
      assert.deepEqual(defaultList.data.summary, expectedSummary);

      const defaultExport = await exportRoster(roster);
      assert.equal(defaultExport.status, 200);
      assert.match(defaultExport.headers.get('content-type'), /^text\/csv; charset=utf-8$/i);
      assert.equal(defaultExport.headers.get('cache-control'), 'no-store');
      assert.equal(defaultExport.headers.get('content-disposition'), `attachment; filename="activity-${roster}-registrations.csv"`);
      assert.deepEqual([...defaultExport.bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
      const header = '﻿"报名编号","姓名","手机号","学号","学院","报名状态","报名时间","取消时间","签到状态","签到时间"';
      assert.equal(defaultExport.text.split('\r\n')[0], header);
      assert.equal(defaultExport.text.split('\r\n').length, 4);
      assert.match(defaultExport.text, /导出甲/);
      assert.match(defaultExport.text, /导出乙/);
      assert.doesNotMatch(defaultExport.text, /导出丙/);
      assert.ok(defaultExport.text.includes('"\'13500000001","\'00001234"'));
      assert.match(defaultExport.text, /"已签到"/);
      assert.match(defaultExport.text, /"未签到"/);
      assert.equal((await exportRoster(roster, '?status=active')).text, defaultExport.text);

      const all = await exportRoster(roster, '?status=all');
      assert.equal(all.text.split('\r\n').length, 5);
      assert.match(all.text, /导出丙/);
      assert.match(all.text, /"不适用（已取消）"/);
      const cancelledOnly = await exportRoster(roster, '?status=cancelled');
      assert.equal(cancelledOnly.text.split('\r\n').length, 3);
      assert.match(cancelledOnly.text, /导出丙/);
      assert.doesNotMatch(cancelledOnly.text, /导出甲|导出乙/);

      for (const [query, expected] of [
        ['?keyword=导出甲', ['导出甲']],
        ['?status=all&keyword=13500000003', ['导出丙']],
        ['?keyword=00001234', ['导出甲']],
        ['?keyword=计算机学院', ['导出甲', '导出乙']],
        ['?status=cancelled&keyword=导出丙', ['导出丙']],
        ['?keyword=导出丙', []],
        ['?keyword=%', []], ['?keyword=_', []], ['?keyword=\\', []],
        ["?keyword=' OR 1=1 --", []],
      ]) {
        const params = new URLSearchParams(query.slice(1));
        const encoded = `?${params.toString()}`;
        const downloaded = await exportRoster(roster, encoded);
        assert.equal(downloaded.status, 200, query);
        for (const name of ['导出甲', '导出乙', '导出丙']) {
          assert.equal(downloaded.text.includes(name), expected.includes(name), `${query}: ${name}`);
        }
        if (!params.has('status')) params.set('status', 'active');
        const list = await request('GET', `/api/admin/activities/${roster}/registrations?${params}`, undefined, 1);
        assert.equal(list.data.total, expected.length);
        assert.deepEqual(list.data.summary, expectedSummary, '统计不受搜索和状态筛选影响');
      }
      const [secrets] = await pool.execute('SELECT credential_hash FROM registrations WHERE activity_id = ?', [roster]);
      assert.doesNotMatch(all.text, /credential|凭证|password|token_hash/);
      for (const row of secrets) assert.equal(all.text.includes(row.credential_hash), false);
      for (const created of [first, second, cancelled]) assert.equal(all.text.includes(created.data.credential), false);
      for (const query of ['?status=invalid', '?status=active&status=all', '?status[x]=all']) {
        assert.equal((await exportRoster(roster, query)).status, 400);
      }
    });

    await t.test('导出每次校验登录、活动归属、维护员权限及删除状态', async () => {
      const roster = await makeActivity();
      assert.equal((await exportRoster(roster, '', null)).status, 401);
      assert.equal((await exportRoster(roster, '', 2)).status, 404);
      assert.equal((await exportRoster(roster, '', 3)).status, 200);
      await pool.execute('INSERT INTO activity_managers (activity_id, user_id) VALUES (?, ?)', [roster, 2]);
      assert.equal((await exportRoster(roster, '', 2)).status, 200);
      await pool.execute('DELETE FROM activity_managers WHERE activity_id = ? AND user_id = ?', [roster, 2]);
      assert.equal((await exportRoster(roster, '', 2)).status, 404, '撤销管理关系立即生效');
      await pool.execute('UPDATE users SET is_active = 0 WHERE id = 2');
      try {
        assert.equal((await exportRoster(roster, '', 2)).status, 401);
      } finally {
        await pool.execute('UPDATE users SET is_active = 1 WHERE id = 2');
      }
      await pool.execute('UPDATE admin_sessions SET expires_at = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE user_id = 2');
      try {
        assert.equal((await exportRoster(roster, '', 2)).status, 401);
      } finally {
        await pool.execute('UPDATE admin_sessions SET expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE user_id = 2');
      }
      assert.equal((await exportRoster(999999, '', 3)).status, 404);
      assert.equal((await exportRoster('invalid', '', 3)).status, 400);
      await pool.execute('UPDATE activities SET deleted_at = ? WHERE id = ?', [after(0), roster]);
      for (const user of [1, 3]) {
        const result = await exportRoster(roster, '', user);
        assert.equal(result.status, 404);
        assert.equal(result.headers.get('content-disposition'), null);
      }
    });

    await t.test('零报名及全部取消统计为零有效，CSV仍包含完整表头', async () => {
      const empty = await makeActivity({ capacity: 7 });
      const expected = { active: 0, cancelled: 0, checked_in: 0, checked_out: 0, present: 0, late: 0, absent: 0, pending: 0, capacity: 7, remaining: 7 };
      const list = await request('GET', `/api/admin/activities/${empty}/registrations`, undefined, 1);
      assert.deepEqual(list.data.summary, expected);
      assert.equal(list.data.total, 0);
      const csv = await exportRoster(empty);
      assert.equal(csv.status, 200);
      assert.equal(csv.text.split('\r\n').length, 2);
      const created = await register(empty);
      await pool.execute('INSERT INTO checkins (activity_id, registration_id) VALUES (?, ?)', [empty, created.data.registration.id]);
      await request('POST', `/api/public/activities/${empty}/registrations/cancel`, { credential: created.data.credential });
      const cancelled = await request('GET', `/api/admin/activities/${empty}/registrations?status=active`, undefined, 1);
      assert.deepEqual(cancelled.data.summary, { ...expected, cancelled: 1 });
      assert.equal(cancelled.data.total, 0);
      assert.equal((await exportRoster(empty)).text, csv.text);
    });

    await t.test('CSV端到端转义姓名学院与危险公式，不用标题生成下载文件名', async () => {
      const roster = await makeActivity();
      const created = await register(roster);
      await pool.execute('UPDATE registrations SET participant_name = ?, college = ? WHERE id = ?', [
        ' \t=HYPERLINK("bad")', '文,学院"\r\n第二行', created.data.registration.id,
      ]);
      await pool.execute('UPDATE activities SET title = ? WHERE id = ?', ['危险"标题\r\nX-Evil: yes', roster]);
      const csv = await exportRoster(roster);
      assert.equal(csv.status, 200);
      assert.ok(csv.text.includes('"\' \t=HYPERLINK(""bad"")"'));
      assert.ok(csv.text.includes('"文,学院""\r\n第二行"'));
      assert.equal(csv.headers.get('content-disposition'), `attachment; filename="activity-${roster}-registrations.csv"`);
      assert.equal(csv.headers.get('x-evil'), null);
    });

    await t.test('输入不合法时不写库，也不泄露内部错误', async () => {
      const clean = await makeActivity();
      for (const change of [
        { phone: '12800000000' }, { phone: '1380000000' }, { participant_name: '' },
        { participant_name: '张' }, { college: '' }, { student_no: '12' },
      ]) {
        const result = await register(clean, change);
        assert.equal(result.status, 400, JSON.stringify(change));
        assert.equal(result.data, null);
      }
      const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ?', [clean]);
      assert.equal(count.total, 0);
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
    await connection.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(database)}`);
    await connection.end();
  }
});
