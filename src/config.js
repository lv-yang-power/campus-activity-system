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

module.exports = {
  port: positiveInteger(process.env.PORT, 3000, 'PORT'),
  production: process.env.NODE_ENV === 'production',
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
