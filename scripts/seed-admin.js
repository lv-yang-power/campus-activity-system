const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

async function seedAdmin(pool, env = process.env, log = console.log) {
  const username = env.ADMIN_USERNAME || 'admin';
  if (!/^[a-zA-Z][a-zA-Z0-9_]{2,49}$/.test(username)) {
    throw new Error('ADMIN_USERNAME 必须为 3-50 位字母、数字或下划线，且以字母开头');
  }
  const [existing] = await pool.execute('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
  if (existing.length) {
    log(`账号 ${username} 已存在；未重置密码。`);
    return;
  }
  const production = env.NODE_ENV === 'production';
  const password = env.ADMIN_PASSWORD || (production ? crypto.randomBytes(18).toString('base64url') : '123456');
  const minimumLength = production ? 12 : 6;
  if (password.length < minimumLength) throw new Error(`ADMIN_PASSWORD 至少 ${minimumLength} 位`);
  const hash = await bcrypt.hash(password, 12);
  await pool.execute('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, hash, 'admin']);
  log(`初始化管理员账号：${username}`);
  log(`初始化管理员密码：${password}`);
  log('重复运行初始化不会重置已有账号密码。');
}

if (require.main === module) {
  const { pool } = require('../src/db');
  seedAdmin(pool).catch((error) => {
    console.error('创建管理员失败：', error.message);
    process.exitCode = 1;
  }).finally(() => pool.end());
}

module.exports = { seedAdmin };
