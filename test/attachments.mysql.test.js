const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { createApp } = require('../src/app');
const { sessionHash } = require('../src/auth');

const PDF = Buffer.from('%PDF-1.7\nattachment integration test\n%%EOF');

test('真实 MySQL：第五增量附件上传下载验收', { skip: process.env.MYSQL_TEST !== '1' }, async (t) => {
  const { db } = require('../src/config');
  const database = `campus_activity_attachment_test_${process.pid}_${Date.now()}`;
  assert.match(database, /^campus_activity_attachment_test_\d+_\d+$/);
  const connection = await mysql.createConnection({ ...db, database: undefined, multipleStatements: true });
  let pool;
  let server;
  let temp;
  try {
    await connection.query(`CREATE DATABASE ${mysql.escapeId(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE ${mysql.escapeId(database)}`);
    const folder = path.join(__dirname, '..', 'database', 'migrations');
    for (const filename of (await fs.readdir(folder)).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      await connection.query(await fs.readFile(path.join(folder, filename), 'utf8'));
    }
    pool = mysql.createPool({ ...db, database });
    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'campus-attachments-mysql-'));
    const root = path.join(temp, 'private');
    const tokens = {};
    for (const [id, role] of [[1, 'admin'], [2, 'admin'], [3, 'maintainer']]) {
      await pool.execute('INSERT INTO users (id, username, password_hash, role) VALUES (?, ?, ?, ?)', [id, `attachment_user_${id}`, 'test-only-hash', role]);
      tokens[id] = String(id).padStart(64, '0');
      await pool.execute('INSERT INTO admin_sessions (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))', [id, sessionHash(tokens[id])]);
    }
    server = createApp(pool, { attachmentRoot: root }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const cookie = (user) => user ? { Cookie: `campus_session=${tokens[user]}` } : {};
    async function activity() {
      const [result] = await pool.execute(
        `INSERT INTO activities (created_by, type_id, title, description, starts_at, ends_at,
          registration_deadline, location, capacity, status)
         VALUES (1, 1, '附件测试活动', '介绍', '2099-12-01 10:00:00', '2099-12-01 12:00:00',
          '2099-11-30 10:00:00', '校园', 10, 'draft')`,
      );
      return result.insertId;
    }
    const route = (id) => `/api/admin/activities/${id}/attachments`;
    async function upload(id, { user = 1, bytes = PDF, filename = '活动通知.pdf', mime = 'application/pdf' } = {}) {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: mime }), filename);
      const response = await fetch(origin + route(id), { method: 'POST', headers: cookie(user), body: form });
      return { status: response.status, ...(await response.json()) };
    }
    async function get(url, user) {
      return fetch(origin + url, { headers: cookie(user) });
    }

    await t.test('中文附件写入数据库、私有目录及审计，列表白名单且草稿仅管理可下载', async () => {
      const id = await activity();
      const saved = await upload(id);
      assert.equal(saved.status, 201, saved.message);
      assert.equal(saved.data.filename, '活动通知.pdf');
      assert.equal(saved.data.size_bytes, PDF.length);
      assert.deepEqual(Object.keys(saved.data).sort(), ['created_at', 'download_url', 'filename', 'id', 'mime_type', 'size_bytes']);
      const [[row]] = await pool.execute('SELECT * FROM attachments WHERE id = ?', [saved.data.id]);
      assert.match(row.storage_path, /^[a-f0-9]{32}\.pdf$/);
      assert.equal(path.isAbsolute(row.storage_path), false);
      assert.deepEqual(await fs.readFile(path.join(root, row.storage_path)), PDF);
      const [[audit]] = await pool.execute("SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'attachment.upload' AND target_id = ? AND actor_user_id = 1", [saved.data.id]);
      assert.equal(audit.total, 1);
      const listed = await get(route(id), 1);
      const items = (await listed.json()).data.items;
      assert.equal(items[0].storage_path, undefined);
      assert.equal(items[0].download_url, saved.data.download_url);
      const downloaded = await get(saved.data.download_url, 1);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get('cache-control'), 'no-store');
      assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff');
      assert.match(downloaded.headers.get('content-disposition'), /^attachment;/);
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), PDF);
      assert.equal((await get(saved.data.download_url.replace('/admin/', '/public/'))).status, 404);
      // No file is exposed through the static public root.
      const staticResponse = await get(`/storage/attachments/${row.storage_path}`);
      assert.notEqual(staticResponse.headers.get('content-type'), 'application/pdf');
      await staticResponse.arrayBuffer();
    });

    await t.test('登录、归属、受托管理、维护员和跨活动附件隔离', async () => {
      const id = await activity();
      const invalid = { filename: 'forbidden.exe', mime: 'application/octet-stream' };
      assert.equal((await upload(id, { ...invalid, user: null })).status, 401);
      assert.equal((await upload(id, { ...invalid, user: 2 })).status, 404);
      assert.equal((await get(route(id), 2)).status, 404);
      const saved = await upload(id, { user: 3 });
      assert.equal(saved.status, 201, saved.message);
      assert.equal((await get(saved.data.download_url, 2)).status, 404);
      await pool.execute('INSERT INTO activity_managers (activity_id, user_id) VALUES (?, 2)', [id]);
      const managed = await get(saved.data.download_url, 2);
      assert.equal(managed.status, 200); await managed.arrayBuffer();
      const anotherId = await activity();
      assert.equal((await get(`${route(anotherId)}/${saved.data.id}/download`, 1)).status, 404);
    });

    await t.test('曾发布撤回及取消仍可公开下载，软删除禁用列表上传与所有下载', async () => {
      const id = await activity();
      const saved = await upload(id);
      const publicUrl = saved.data.download_url.replace('/admin/', '/public/');
      for (const status of ['published', 'withdrawn', 'cancelled']) {
        await pool.execute('UPDATE activities SET status = ?, published_at = NOW() WHERE id = ?', [status, id]);
        const response = await get(publicUrl);
        assert.equal(response.status, 200); await response.arrayBuffer();
        const detail = await get(`/api/public/activities/${id}`);
        assert.equal((await detail.json()).data.attachments[0].download_url, publicUrl);
      }
      await pool.execute('UPDATE activities SET deleted_at = NOW() WHERE id = ?', [id]);
      assert.equal((await get(publicUrl)).status, 404);
      assert.equal((await get(saved.data.download_url, 1)).status, 404);
      assert.equal((await get(route(id), 3)).status, 404);
      assert.equal((await upload(id, { user: 3, filename: 'invalid.exe' })).status, 404);
    });

    await t.test('伪造格式及超限不新增记录，存储文件丢失或篡改路径返回404', async () => {
      const id = await activity();
      assert.equal((await upload(id, { bytes: Buffer.from('not PDF') })).code, 'INVALID_ATTACHMENT_SIGNATURE');
      assert.equal((await upload(id, { mime: 'image/png' })).code, 'INVALID_ATTACHMENT_TYPE');
      const large = Buffer.alloc(10 * 1024 * 1024 + 1); PDF.copy(large);
      assert.equal((await upload(id, { bytes: large })).status, 413);
      const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM attachments WHERE activity_id = ?', [id]);
      assert.equal(count.total, 0);
      const saved = await upload(id);
      const [[row]] = await pool.execute('SELECT storage_path FROM attachments WHERE id = ?', [saved.data.id]);
      await fs.unlink(path.join(root, row.storage_path));
      assert.equal((await get(saved.data.download_url, 1)).status, 404);
      for (const storage of ['../secret.pdf', '..\\secret.pdf', 'C:\\secret.pdf', '\\\\server\\share\\secret.pdf']) {
        await pool.execute('UPDATE attachments SET storage_path = ? WHERE id = ?', [storage, saved.data.id]);
        const response = await get(saved.data.download_url, 1);
        assert.equal(response.status, 404);
        const body = await response.text();
        assert.ok(!body.includes(storage)); assert.ok(!body.includes(root));
      }
    });

    await t.test('数据库审计失败回滚附件行并清理已写文件', async () => {
      const id = await activity();
      const before = (await fs.readdir(root)).sort();
      await connection.query(`CREATE TRIGGER fail_attachment_audit BEFORE INSERT ON audit_logs FOR EACH ROW
        BEGIN IF NEW.action = 'attachment.upload' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test audit failure'; END IF; END`);
      try {
        assert.equal((await upload(id)).status, 500);
        const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM attachments WHERE activity_id = ?', [id]);
        assert.equal(count.total, 0);
        assert.deepEqual((await fs.readdir(root)).sort(), before);
      } finally { await connection.query('DROP TRIGGER fail_attachment_audit'); }
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
    try { await connection.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(database)}`); }
    finally {
      await connection.end();
      if (temp) await fs.rm(temp, { recursive: true, force: true });
    }
  }
});
