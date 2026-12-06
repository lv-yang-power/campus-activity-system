const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { attachmentRoutes } = require('../src/attachments');
const { fail } = require('../src/http');

const PDF = Buffer.from('%PDF-1.7\nattachment test\n%%EOF');
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const JPEG = Buffer.from([255, 216, 255, 224, 0, 255, 217]);

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'campus-attachments-'));
  const root = path.join(temp, 'private');
  const state = { role: 'admin', owner: true, deleted: false, lockedDeleted: false, status: 'published', published: true,
    rows: [], audits: [], commits: 0, rollbacks: 0, releases: 0, failure: null };
  const connection = {
    async beginTransaction() {},
    async commit() { if (state.failure === 'commit') throw new Error('commit failed'); state.commits++; },
    async rollback() { state.rollbacks++; state.rows.length = 0; state.audits.length = 0; },
    release() { state.releases++; },
    async execute(sql, values) {
      if (sql.includes('FOR UPDATE')) return [state.lockedDeleted ? [] : [{ id: 1 }]];
      if (sql.startsWith('INSERT INTO attachments')) {
        if (state.failure === 'insert') throw new Error('insert failed');
        const [activity_id, filename, storage_path, size_bytes, mime_type] = values;
        const row = { id: state.rows.length + 1, activity_id, filename, storage_path, size_bytes, mime_type, created_at: '2030-01-01 00:00:00' };
        state.rows.push(row);
        return [{ insertId: row.id }];
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        if (state.failure === 'audit') throw new Error('audit failed');
        state.audits.push(values); return [{}];
      }
      if (sql.startsWith('SELECT id, filename')) return [[state.rows.at(-1)]];
      throw new Error(`Unexpected transaction SQL: ${sql}`);
    },
  };
  const pool = {
    async getConnection() { if (state.failure === 'connection') throw new Error('connection failed'); return connection; },
    async execute(sql, values) {
      if (sql.includes('FROM admin_sessions')) return [[{ id: 1, role: state.role, is_active: 1 }]];
      if (sql.includes('LEFT JOIN activity_managers')) return [state.owner ? [{ id: 1 }] : []];
      if (sql.startsWith('SELECT id FROM activities')) return [state.deleted ? [] : [{ id: 1 }]];
      if (sql.startsWith('SELECT a.*')) return [state.deleted ? [] : [{ id: 1, status: state.status, published_at: state.published ? '2030-01-01' : null }]];
      if (sql.includes('FROM attachments WHERE id = ? AND activity_id = ?')) {
        return [state.rows.filter((row) => String(row.id) === values[0] && String(row.activity_id) === values[1])];
      }
      if (sql.includes('FROM attachments WHERE activity_id = ?')) return [state.rows];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const app = express();
  const routes = attachmentRoutes(pool, { attachmentRoot: root });
  app.use('/api/admin', routes.admin);
  app.use('/api/public', routes.publicRoutes);
  app.use((error, _req, res, _next) => fail(res, error.status || 500, error.status ? error.code : 'INTERNAL_ERROR', error.status ? error.message : '服务暂时不可用'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = '/api/admin/activities/1/attachments';
  const headers = { Cookie: `campus_session=${'a'.repeat(64)}` };
  async function upload(bytes = PDF, filename = '活动说明.pdf', mime = 'application/pdf', options = {}) {
    const form = new FormData();
    form.append(options.field || 'file', new Blob([bytes], { type: mime }), filename);
    if (options.extra) form.append('file', new Blob([PDF], { type: 'application/pdf' }), 'extra.pdf');
    if (options.text) form.append('description', 'not accepted');
    return fetch(origin + base, { method: 'POST', headers: options.anonymous ? {} : headers, body: form });
  }
  return { state, temp, root, origin, base, headers, upload };
}

test('附件上传中文文件名、白名单列表、随机私有存储及安全下载', async (t) => {
  const f = await fixture(t);
  await assert.rejects(fs.stat(f.root), { code: 'ENOENT' });
  const response = await f.upload();
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.equal(data.filename, '活动说明.pdf');
  assert.deepEqual(Object.keys(data).sort(), ['created_at', 'download_url', 'filename', 'id', 'mime_type', 'size_bytes']);
  assert.equal(data.size_bytes, PDF.length);
  assert.equal(f.state.commits, 1);
  assert.equal(f.state.audits.length, 1);
  assert.match(f.state.rows[0].storage_path, /^[a-f0-9]{32}\.pdf$/);
  assert.deepEqual(await fs.readFile(path.join(f.root, f.state.rows[0].storage_path)), PDF);
  const list = await fetch(f.origin + f.base, { headers: f.headers });
  assert.deepEqual((await list.json()).data, { items: [data], total: 1 });
  for (const scope of ['admin', 'public']) {
    const downloaded = await fetch(f.origin + data.download_url.replace('/admin/', `/${scope}/`), { headers: scope === 'admin' ? f.headers : {} });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get('cache-control'), 'no-store');
    assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff');
    assert.match(downloaded.headers.get('content-disposition'), /^attachment;/);
    assert.match(downloaded.headers.get('content-disposition'), /filename\*=UTF-8''/i);
    assert.equal(downloaded.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), PDF);
  }
});

test('附件支持 PNG/JPEG 与大小写扩展名，扩展名、MIME、签名必须一致', async (t) => {
  const f = await fixture(t);
  for (const [bytes, filename, mime] of [[PNG, '图片.PNG', 'image/png'], [JPEG, '照片.jpeg', 'image/jpeg'], [JPEG, '照片.jpg', 'image/jpeg']]) {
    const response = await f.upload(bytes, filename, mime);
    assert.equal(response.status, 201); await response.arrayBuffer();
  }
  for (const [bytes, filename, mime, code] of [
    [PDF, 'file.exe', 'application/pdf', 'INVALID_ATTACHMENT_TYPE'],
    [PDF, 'file.pdf', 'image/png', 'INVALID_ATTACHMENT_TYPE'],
    [PNG, 'file.pdf', 'application/pdf', 'INVALID_ATTACHMENT_SIGNATURE'],
    [Buffer.alloc(0), 'file.pdf', 'application/pdf', 'INVALID_ATTACHMENT_SIGNATURE'],
    [PDF, 'C:\\secret.pdf', 'application/pdf', 'INVALID_FILENAME'],
    [PDF, '../secret.pdf', 'application/pdf', 'INVALID_FILENAME'],
  ]) {
    const response = await f.upload(bytes, filename, mime);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, code);
  }
  assert.equal((await fs.readdir(f.root)).length, 3);
});

test('multer 单文件字段、10MiB边界、缺失及畸形请求返回统一错误', async (t) => {
  const f = await fixture(t);
  const max = Buffer.alloc(10 * 1024 * 1024); PDF.copy(max);
  const accepted = await f.upload(max);
  assert.equal(accepted.status, 201); await accepted.arrayBuffer();
  const large = await f.upload(Buffer.concat([max, Buffer.from('x')]));
  assert.equal(large.status, 413);
  assert.equal((await large.json()).code, 'ATTACHMENT_TOO_LARGE');
  for (const options of [{ extra: true }, { field: 'wrong' }, { text: true }]) {
    const response = await f.upload(PDF, 'ok.pdf', 'application/pdf', options);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_MULTIPART');
  }
  const empty = await fetch(f.origin + f.base, { method: 'POST', headers: f.headers, body: new FormData() });
  assert.equal((await empty.json()).code, 'ATTACHMENT_REQUIRED');
  const malformed = await fetch(f.origin + f.base, { method: 'POST', headers: { ...f.headers, 'Content-Type': 'multipart/form-data; boundary=oops' }, body: '--oops\r\ninvalid' });
  assert.equal((await malformed.json()).code, 'INVALID_MULTIPART');
  assert.equal((await fs.readdir(f.root)).length, 1);
});

test('登录、角色、归属、软删除检查先于解析且不创建文件目录', async (t) => {
  const f = await fixture(t);
  const rejected = async (expected, options = {}) => {
    const response = await f.upload(PDF, 'rejected.exe', 'application/octet-stream', options);
    assert.equal(response.status, expected); await response.arrayBuffer();
    await assert.rejects(fs.stat(f.root), { code: 'ENOENT' });
  };
  await rejected(401, { anonymous: true });
  f.state.role = 'visitor'; await rejected(403);
  f.state.role = 'admin'; f.state.owner = false; await rejected(404);
  f.state.role = 'maintainer'; f.state.deleted = true; await rejected(404);
  f.state.deleted = false;
  const accepted = await f.upload(); assert.equal(accepted.status, 201); await accepted.arrayBuffer();
});

test('连接、insert、audit、commit失败及上传期间删除均清理文件并回滚', async (t) => {
  for (const failure of ['connection', 'insert', 'audit', 'commit', 'deleted']) {
    await t.test(failure, async (t) => {
      const f = await fixture(t);
      f.state.failure = failure;
      f.state.lockedDeleted = failure === 'deleted';
      const response = await f.upload();
      assert.equal(response.status, failure === 'deleted' ? 404 : 500);
      const body = await response.text();
      assert.ok(!body.includes(f.root));
      assert.deepEqual(await fs.readdir(f.root), []);
      assert.equal(f.state.rows.length, 0);
      assert.equal(f.state.audits.length, 0);
      assert.equal(f.state.rollbacks, failure === 'connection' ? 0 : 1);
      assert.equal(f.state.releases, failure === 'connection' ? 0 : 1);
    });
  }
});

test('公开下载允许曾发布撤回或取消，草稿、未发布、软删除及错配ID均禁用', async (t) => {
  const f = await fixture(t);
  const uploaded = await f.upload(); await uploaded.arrayBuffer();
  const url = `${f.origin}/api/public/activities/1/attachments/1/download`;
  for (const status of ['published', 'withdrawn', 'cancelled']) {
    f.state.status = status;
    const response = await fetch(url); assert.equal(response.status, 200); await response.arrayBuffer();
  }
  f.state.status = 'draft'; assert.equal((await fetch(url)).status, 404);
  f.state.status = 'published'; f.state.published = false; assert.equal((await fetch(url)).status, 404);
  f.state.published = true; f.state.deleted = true; assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(f.origin + f.base + '/1/download', { headers: f.headers })).status, 404);
  f.state.deleted = false;
  for (const id of ['0', '-1', '1e0', '1.0', '01', '9007199254740992', 'nope']) {
    assert.equal((await fetch(`${f.origin}/api/public/activities/${id}/attachments/1/download`)).status, 404);
    assert.equal((await fetch(`${f.origin}/api/public/activities/1/attachments/${id}/download`)).status, 404);
  }
  f.state.rows[0].activity_id = 2;
  assert.equal((await fetch(url)).status, 404);
});

test('数据库路径POSIX/Windows穿越、文件丢失和目录均404且不泄露路径', async (t) => {
  const f = await fixture(t);
  const uploaded = await f.upload(); await uploaded.arrayBuffer();
  const row = f.state.rows[0];
  const key = row.storage_path;
  const url = `${f.origin}/api/public/activities/1/attachments/1/download`;
  for (const stored of ['../secret.pdf', '..\\secret.pdf', 'C:\\secret.pdf', '/etc/passwd', '\\\\server\\share\\secret.pdf', 'file.pdf:secret', `sub/${key}`, 'missing.pdf']) {
    row.storage_path = stored;
    const response = await fetch(url);
    assert.equal(response.status, 404);
    const body = await response.text(); assert.ok(!body.includes(stored)); assert.ok(!body.includes(f.root));
  }
  row.storage_path = key;
  await fs.unlink(path.join(f.root, key));
  assert.equal((await fetch(url)).status, 404);
  await fs.mkdir(path.join(f.root, key));
  assert.equal((await fetch(url)).status, 404);
});

test('真实路径校验拒绝指向私有根外的符号链接', async (t) => {
  const f = await fixture(t);
  const uploaded = await f.upload(); await uploaded.arrayBuffer();
  const stored = path.join(f.root, f.state.rows[0].storage_path);
  const outside = path.join(f.temp, 'outside.pdf');
  await fs.writeFile(outside, PDF); await fs.unlink(stored);
  try { await fs.symlink(outside, stored); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('系统不允许创建文件符号链接'); return; } throw error; }
  assert.equal((await fetch(`${f.origin}/api/public/activities/1/attachments/1/download`)).status, 404);
});

test('不能将附件根配置为public或其子目录', () => {
  for (const root of [path.join(__dirname, '..', 'public'), path.join(__dirname, '..', 'public', 'uploads')]) {
    assert.throws(() => attachmentRoutes({}, { attachmentRoot: root }), /public/);
  }
});

test('配置目录通过符号链接或Windows junction指向public也不能写入', async (t) => {
  const f = await fixture(t);
  const publicRoot = path.join(__dirname, '..', 'public');
  const before = (await fs.readdir(publicRoot)).sort();
  try { await fs.symlink(publicRoot, f.root, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('系统不允许创建目录链接'); return; } throw error; }
  const response = await f.upload();
  assert.equal(response.status, 500);
  assert.equal(f.state.rows.length, 0);
  assert.deepEqual((await fs.readdir(publicRoot)).sort(), before);
});
