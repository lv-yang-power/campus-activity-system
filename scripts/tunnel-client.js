const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const root = path.join(__dirname, '..');

function extractTunnelUrl(text) {
  return text.match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com(?=[\s"'|]|$)/i)?.[0]?.toLowerCase() || null;
}

async function fileHash(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function ensureCloudflared(signal) {
  if (process.env.CLOUDFLARED_PATH) {
    const binary = path.resolve(process.env.CLOUDFLARED_PATH);
    await fs.access(binary);
    return binary;
  }
  const names = {
    'win32-x64': 'cloudflared-windows-amd64.exe', 'win32-arm64': 'cloudflared-windows-arm64.exe',
    'linux-x64': 'cloudflared-linux-amd64', 'linux-arm64': 'cloudflared-linux-arm64',
  };
  const name = names[`${process.platform}-${process.arch}`];
  if (!name) throw new Error('请安装官方 cloudflared，并用 CLOUDFLARED_PATH 指定程序的完整路径。');
  const binary = path.join(root, '.bin', name);
  const metadata = binary + '.json';
  try {
    const cached = JSON.parse(await fs.readFile(metadata, 'utf8'));
    if (/^[a-f0-9]{64}$/.test(cached.sha256) && await fileHash(binary) === cached.sha256) return binary;
  } catch { /* First use or an incomplete download: fetch a verified official release. */ }
  console.log('首次启动：正在从 Cloudflare 官方 GitHub 发布下载 cloudflared…');
  const releaseResponse = await fetch('https://api.github.com/repos/cloudflare/cloudflared/releases/latest', {
    headers: { 'User-Agent': 'campus-activity-system', Accept: 'application/vnd.github+json' }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
  });
  if (!releaseResponse.ok) throw new Error(`无法读取官方隧道版本（HTTP ${releaseResponse.status}）。可手动下载后设置 CLOUDFLARED_PATH。`);
  const release = await releaseResponse.json();
  const asset = release.assets?.find((item) => item.name === name);
  const digest = asset?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1];
  if (!digest || !asset.url?.startsWith('https://api.github.com/repos/cloudflare/cloudflared/releases/assets/')) {
    throw new Error('官方发布缺少可校验的程序文件，请手动安装 cloudflared 并设置 CLOUDFLARED_PATH。');
  }
  await fs.mkdir(path.dirname(binary), { recursive: true });
  const partial = `${binary}.${process.pid}.partial`;
  try {
    // The official asset API redirects to GitHub's download CDN without requiring github.com to be reachable.
    const response = await fetch(asset.url, {
      headers: { 'User-Agent': 'campus-activity-system', Accept: 'application/octet-stream' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000),
    });
    if (!response.ok) throw new Error(`下载隧道程序失败（HTTP ${response.status}）`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { flags: 'wx' }));
    if (await fileHash(partial) !== digest) throw new Error('隧道程序 SHA-256 校验失败，请重新启动下载。');
    if (process.platform !== 'win32') await fs.chmod(partial, 0o755);
    await fs.rename(partial, binary);
    await fs.writeFile(metadata, JSON.stringify({ version: release.tag_name, sha256: digest }) + '\n');
  } finally {
    await fs.rm(partial, { force: true });
  }
  console.log(`隧道程序已就绪：${release.tag_name}（SHA-256 校验通过）`);
  return binary;
}

module.exports = { ensureCloudflared, extractTunnelUrl };
