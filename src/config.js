const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function positiveInteger(value, fallback, name) {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new Error(`${name} 必须是 1 到 65535 之间的整数`);
  }
  return number;
}

const database = process.env.DB_NAME || 'campus_activity';
if (!/^[a-z][a-z0-9_]*$/i.test(database)) {
  throw new Error('DB_NAME 只能包含字母、数字和下划线，且必须以字母开头');
}

let publicBaseUrl = '';
if (process.env.PUBLIC_BASE_URL) {
  const url = new URL(process.env.PUBLIC_BASE_URL);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('PUBLIC_BASE_URL 必须是手机可访问的 http/https 站点地址，不包含路径、账号或查询参数');
  }
  publicBaseUrl = url.origin;
}

module.exports = {
  port: positiveInteger(process.env.PORT, 3000, 'PORT'),
  production: process.env.NODE_ENV === 'production',
  publicBaseUrl,
  trustLoopbackProxy: process.env.TRUST_LOOPBACK_PROXY === '1',
  attachmentRoot: process.env.ATTACHMENT_ROOT
    ? path.resolve(__dirname, '..', process.env.ATTACHMENT_ROOT)
    : path.join(__dirname, '..', 'storage', 'attachments'),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: positiveInteger(process.env.DB_PORT, 3306, 'DB_PORT'),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database,
    waitForConnections: true,
    connectionLimit: 10,
    timezone: '+08:00',
    dateStrings: true,
  },
};
