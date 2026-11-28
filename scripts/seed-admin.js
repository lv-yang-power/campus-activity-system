const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');

async function seedAdmin() {
  const username = process.env.ADMIN_USERNAME || 'demo_admin';
  if (!/^[a-zA-Z][a-zA-Z0-9_]{2,49}$/.test(username)) {
    throw new Error('ADMIN_USERNAME 必须为 3-50 位字母、数字或下划线，且以字母开头');
  }
  const [existing] = await pool.execute('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
  if (existing.length) {
    console.log(`账号 ${username} 已存在；未重置密码。`);
    return;
  }
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(18).toString('base64url');
  if (password.length < 12) throw new Error('ADMIN_PASSWORD 至少 12 位');
  const hash = await bcrypt.hash(password, 12);
  await pool.execute('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, hash, 'admin']);
  console.log(`测试管理员账号：${username}`);
  console.log(`测试管理员密码：${password}`);
  console.log('请保存密码；程序不会再次显示随机密码。');
}

seedAdmin().catch((error) => {
  console.error('创建管理员失败：', error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
