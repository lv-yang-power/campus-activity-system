const net = require('node:net');

function portOccupied(port) {
  return new Error(`端口 ${port} 已被占用，项目可能已经运行。请先打开 http://localhost:${port}；如需重新启动，请先关闭原来的项目窗口。`);
}

async function requireFreePort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1 到 65535 之间的整数');
  // A Windows wildcard listener can coexist with a narrower bind probe. Check
  // for an accepting listener first, then probe the same bind address as the app.
  await new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(2000);
    socket.once('connect', () => { socket.destroy(); reject(portOccupied(port)); });
    socket.once('error', (error) => { socket.destroy(); error.code === 'ECONNREFUSED' ? resolve() : reject(error); });
    socket.once('timeout', () => { socket.destroy(); reject(new Error(`无法确认端口 ${port} 的状态，请稍后再试。`)); });
  });
  const probe = net.createServer();
  try {
    await new Promise((resolve, reject) => {
      probe.once('error', reject);
      probe.listen({ port, host: '0.0.0.0', exclusive: true }, resolve);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw portOccupied(port);
    throw error;
  } finally { if (probe.listening) await new Promise((resolve) => probe.close(resolve)); }
}

function waitForApplication(child, port, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    function finish(error) {
      clearTimeout(timer);
      child.off('message', onMessage); child.off('error', onError); child.off('exit', onExit);
      error ? reject(error) : resolve();
    }
    const onMessage = (message) => {
      if (message?.type === 'campus-activity:ready' && message.port === port) finish();
    };
    const onError = (error) => finish(error);
    const onExit = (code) => finish(new Error(`本次项目进程启动失败（退出码 ${code}），未启用新的公网入口。`));
    const timer = setTimeout(() => finish(new Error('项目服务启动超时，请检查 MySQL 和 .env 配置。')), timeoutMs);
    child.on('message', onMessage); child.once('error', onError); child.once('exit', onExit);
  });
}

module.exports = { requireFreePort, waitForApplication };
