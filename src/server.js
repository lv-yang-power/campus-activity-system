const { port, production, publicBaseUrl, attachmentRoot } = require('./config');
const { createApp } = require('./app');
const { pool } = require('./db');

async function start() {
  await pool.query('SELECT 1');
  const server = createApp(pool, { production, publicBaseUrl, attachmentRoot }).listen(port, '0.0.0.0', () => {
    console.log(`服务已启动：http://localhost:${port}`);
  });
  const shutdown = async () => {
    server.close();
    await pool.end();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch((error) => {
  console.error('启动失败：请检查 MySQL 是否运行，以及 .env 中的数据库配置。');
  console.error(error.message);
  process.exitCode = 1;
  pool.end();
});
