const test = require('node:test');
const assert = require('node:assert/strict');
const { publicOrigin, localAddress } = require('../src/public-origin');
const interfaces = {
  'vEthernet (WSL)': [{ address: '172.21.160.1', family: 'IPv4' }],
  Ethernet: [{ address: '192.168.56.1', family: 'IPv4', mac: '0a:00:27:00:00:0d' }],
  WLAN: [{ address: '10.20.30.40', family: 'IPv4', internal: false }],
};
const req = (host) => ({ protocol: 'http', get: () => host });
test('QR origin replaces loopback with physical LAN, excluding WSL and VirtualBox', () => {
  assert.equal(localAddress(interfaces), '10.20.30.40');
  for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) {
    assert.equal(publicOrigin(req(host), '', interfaces), 'http://10.20.30.40:3000');
  }
  assert.equal(publicOrigin(req('localhost:3000'), '', {}), 'http://localhost:3000');
});
test('explicit deployment origin and non-loopback requests remain authoritative', () => {
  assert.equal(publicOrigin(req('localhost:3000'), 'https://campus.example.edu', interfaces), 'https://campus.example.edu');
  assert.equal(publicOrigin(req('192.168.1.10:3000'), '', interfaces), 'http://192.168.1.10:3000');
});
