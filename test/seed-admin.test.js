const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const { seedAdmin } = require('../scripts/seed-admin');

function database(existing = false) {
  const calls = [];
  return {
    calls,
    async execute(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT')) return [existing ? [{ id: 7 }] : []];
      if (sql.startsWith('INSERT')) return [{ insertId: 7 }];
      throw new Error('初始化不应修改或删除已有账号');
    },
  };
}

test('新库默认创建 admin，123456 仅以 bcrypt 哈希存储', async () => {
  const db = database();
  await seedAdmin(db, {}, () => {});
  const [username, hash, role] = db.calls[1].values;
  assert.equal(username, 'admin');
  assert.equal(role, 'admin');
  assert.notEqual(hash, '123456');
  assert.equal(await bcrypt.compare('123456', hash), true);
});

test('已有账号初始化保持原密码及数据，且不输出密码', async () => {
  const db = database(true);
  const messages = [];
  await seedAdmin(db, { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'different-password' }, (message) => messages.push(message));
  assert.equal(db.calls.length, 1);
  assert.match(messages[0], /未重置密码/);
  assert.ok(messages.every((message) => !message.includes('different-password')));
});

test('自定义初始化账号保留，过短密码和无效账号不写入数据库', async () => {
  const db = database();
  await seedAdmin(db, { ADMIN_USERNAME: 'custom_admin', ADMIN_PASSWORD: 'CustomPassword123!' }, () => {});
  assert.equal(db.calls[1].values[0], 'custom_admin');
  assert.equal(await bcrypt.compare('CustomPassword123!', db.calls[1].values[1]), true);
  for (const env of [{ ADMIN_PASSWORD: '12345' }, { ADMIN_USERNAME: '不合法账号' }]) {
    const invalid = database();
    await assert.rejects(() => seedAdmin(invalid, env, () => {}));
    assert.ok(invalid.calls.every(({ sql }) => sql.startsWith('SELECT')));
  }
});

test('生产环境继续要求至少 12 位密码，留空时生成随机密码', async () => {
  const weak = database();
  await assert.rejects(() => seedAdmin(weak, { NODE_ENV: 'production', ADMIN_PASSWORD: '123456' }, () => {}), /至少 12 位/);
  assert.equal(weak.calls.length, 1);
  const db = database();
  const messages = [];
  await seedAdmin(db, { NODE_ENV: 'production' }, (message) => messages.push(message));
  const password = messages.find((message) => message.startsWith('初始化管理员密码：')).split('：')[1];
  assert.ok(password.length >= 12);
  assert.notEqual(password, '123456');
  assert.equal(await bcrypt.compare(password, db.calls[1].values[1]), true);
});
