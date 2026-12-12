const path = require('node:path');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { createPublicGateway } = require('../src/public-gateway');
const { ensureCloudflared, extractTunnelUrl } = require('./tunnel-client');
const { requireFreePort, waitForApplication } = require('./startup');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const root = path.join(__dirname, '..');
const port = Number(process.env.PORT || 3000);
let gateway, tunnel, application, stopping = false;
const cancellation = new AbortController();

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  cancellation.abort();
  for (const child of [tunnel, application]) if (child && child.exitCode === null) child.kill('SIGTERM');
  if (gateway?.listening) { gateway.close(); gateway.closeAllConnections(); }
  console.log('\n公网隧道与本地项目已关闭。');
  process.exitCode = code;
}
process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());

function openTunnel(binary, target, config) {
  return new Promise((resolve, reject) => {
    let origin, connected = false, buffer = '', settled = false;
    const recent = [];
    const timeout = setTimeout(() => finish(new Error('隧道连接超时，请检查网络是否能连接 Cloudflare，或稍后重试。')), 90000);
    function finish(error) {
      if (settled) return;
      settled = true; clearTimeout(timeout);
      if (error) reject(error); else resolve(origin);
    }
    tunnel = spawn(binary, ['tunnel', '--config', config, '--no-autoupdate', '--protocol', 'http2', '--url', target], {
      cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    function output(chunk) {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/); buffer = lines.pop().slice(-8192);
      for (const line of lines) {
        recent.push(line); if (recent.length > 4) recent.shift();
        origin ||= extractTunnelUrl(line);
        if (/Registered tunnel connection/.test(line)) connected = true;
        if (origin && connected) finish();
      }
    }
    tunnel.stdout.on('data', output); tunnel.stderr.on('data', output);
    tunnel.once('error', finish);
    tunnel.once('exit', (code) => {
      if (!settled) finish(new Error(`隧道未能建立（退出码 ${code}）。${recent.join('\n')}`));
      else if (!stopping) { console.error('公网隧道已断开，请重新运行 npm run start:public 并刷新二维码。'); stop(1); }
    });
  });
}

async function start() {
  await requireFreePort(port);
  const { pool } = require('../src/db');
  try { await pool.query('SELECT 1'); }
  catch { throw new Error('MySQL 未连接，请先启动 MySQL 服务并检查 .env 数据库配置，再运行 npm run start:public。'); }
  finally { await pool.end(); }
  const binary = await ensureCloudflared(cancellation.signal);
  if (stopping) return;
  const config = path.join(root, '.cache', 'quick-tunnel.yml');
  await fs.mkdir(path.dirname(config), { recursive: true });
  await fs.writeFile(config, '{}\n');
  gateway = createPublicGateway(port);
  gateway.listen(0, '127.0.0.1'); await once(gateway, 'listening');
  console.log('正在建立手机扫码 HTTPS 公网通道…');
  const origin = await openTunnel(binary, `http://127.0.0.1:${gateway.address().port}`, config);
  if (stopping) return;
  application = spawn(process.execPath, [path.join(root, 'src', 'server.js')], {
    cwd: root, windowsHide: true, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, PORT: String(port), PUBLIC_BASE_URL: origin, TRUST_LOOPBACK_PROXY: '1' },
  });
  application.once('error', (error) => { console.error(error.message); stop(1); });
  application.once('exit', () => { if (!stopping) { console.error('项目服务已退出。'); stop(1); } });
  await waitForApplication(application, port);
  if (stopping) return;
  console.log(`\n电脑管理：http://localhost:${port}`);
  console.log(`手机公网入口：${origin}`);
  console.log('本次生成的报名和签到二维码已自动使用公网 HTTPS 地址。');
  console.log('请在管理端重新打开/刷新签到码，再让手机扫码，无须连接同一 Wi-Fi。');
  console.log('公网入口仅开放活动、报名、签到及附件；管理页面和接口保留在本地。');
  console.log('此临时地址每次启动会变化；保持此窗口运行，按 Ctrl+C 同时关闭项目和隧道。\n');
}

start().catch(async (error) => { if (!stopping) console.error(`公网启动失败：${error.message}`); await stop(1); });
