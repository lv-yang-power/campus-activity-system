const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { EventEmitter, once } = require('node:events');
const { requireFreePort, waitForApplication } = require('../scripts/startup');

test('startup rejects a Windows wildcard listener without disturbing the existing service', async () => {
  const listener = net.createServer((socket) => socket.end());
  listener.listen(0, '0.0.0.0'); await once(listener, 'listening');
  const port = listener.address().port;
  try {
    await assert.rejects(requireFreePort(port), /已被占用/);
    assert.equal(listener.listening, true);
  } finally { await new Promise((resolve) => listener.close(resolve)); }
  await requireFreePort(port);
});

test('startup only accepts the new child process readiness for its expected port', async () => {
  const child = new EventEmitter();
  const ready = waitForApplication(child, 3000);
  let settled = false; ready.then(() => { settled = true; });
  child.emit('message', { type: 'campus-activity:ready', port: 3001 });
  child.emit('message', { type: 'unrelated', port: 3000 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'another service health response or wrong-port message cannot report this launch as successful');
  child.emit('message', { type: 'campus-activity:ready', port: 3000 }); await ready;
  assert.equal(child.listenerCount('exit'), 0);
});

test('a failed child or startup timeout never reports readiness', async () => {
  const failed = new EventEmitter(); const exit = waitForApplication(failed, 3000);
  failed.emit('exit', 1); await assert.rejects(exit, /启动失败/);
  const stalled = new EventEmitter(); await assert.rejects(waitForApplication(stalled, 3000, 10), /启动超时/);
  assert.equal(stalled.listenerCount('message'), 0);
});
