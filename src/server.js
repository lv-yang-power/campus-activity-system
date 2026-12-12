const { port, production, publicBaseUrl, attachmentRoot, trustLoopbackProxy } = require('./config');
const { createApp } = require('./app');
const { pool } = require('./db');
const { once } = require('node:events');

async function start() {
  await pool.query('SELECT 1');
  const server = createApp(pool, { production, publicBaseUrl, attachmentRoot, trustLoopbackProxy }).listen(port, '0.0.0.0');
  await once(server, 'listening');
  console.log(`服务已启动：http://localhost:${port}`);
  if (process.send) process.send({ type: 'campus-activity:ready', port });
  const shutdown = async () => {
    server.close();
    await pool.end();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch((error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `启动失败：端口 ${port} 已被占用，请使用已运行的项目或先关闭原服务。`
    : `启动失败：请检查 MySQL 和 .env 配置。${error.message}`);
  process.exitCode = 1;
  pool.end();
});
