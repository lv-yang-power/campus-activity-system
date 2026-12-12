const os = require('node:os');

function localAddress(interfaces = os.networkInterfaces()) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (/loopback|virtual|vethernet|vmware|vbox|docker|tun|tap|vpn|wsl/i.test(name)) continue;
    for (const item of addresses || []) {
      if (item.internal || !['IPv4', 4].includes(item.family)) continue;
      if (/^(0[8a]:00:27|00:50:56|00:0c:29|00:15:5d)/i.test(item.mac || '')) continue;
      if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address)) continue;
      candidates.push({ address: item.address, priority: /wi-?fi|wlan|无线/i.test(name) ? 0 : /ethernet|以太/i.test(name) ? 1 : 2 });
    }
  }
  return candidates.sort((a, b) => a.priority - b.priority)[0]?.address || null;
}

function publicOrigin(req, configured, interfaces) {
  if (configured) return configured;
  const url = new URL(`${req.protocol}://${req.get('host')}`);
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    const address = localAddress(interfaces);
    if (address) url.hostname = address;
  }
  return url.origin;
}

module.exports = { publicOrigin, localAddress };
