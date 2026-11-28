const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const config = require('../src/config');

async function migrate() {
  const dbName = config.db.database;
  const connection = await mysql.createConnection({ ...config.db, database: undefined, multipleStatements: true });
  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${mysql.escapeId(dbName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE ${mysql.escapeId(dbName)}`);
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    const folder = path.join(__dirname, '..', 'database', 'migrations');
    for (const filename of fs.readdirSync(folder).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      const [applied] = await connection.execute('SELECT 1 FROM schema_migrations WHERE filename = ?', [filename]);
      if (applied.length) continue;
      await connection.query(fs.readFileSync(path.join(folder, filename), 'utf8'));
      await connection.execute('INSERT INTO schema_migrations (filename) VALUES (?)', [filename]);
      console.log(`已执行：${filename}`);
    }
    console.log('数据库迁移完成');
  } finally {
    await connection.end();
  }
}

migrate().catch((error) => {
  console.error('迁移失败：', error.message);
  process.exitCode = 1;
});
