const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { File } = require('node:buffer');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ok = (data) => ({ ok: true, json: async () => ({ data }) });
const summary = { active: 4, checked_in: 1, checked_out: 3, cancelled: 1, remaining: 6, capacity: 10 };

// A deliberately small DOM fixture: only the primitives used by these workflows.
function fixture() {
  const nodes = {}, calls = [], pending = [], downloads = [], timers = [], revoked = [];
  class Element {
    constructor() { this.value = ''; this.dataset = {}; this.children = []; this.listeners = {}; this.open = false; this.files = []; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    replaceChildren(...children) { this.children = children; }
    append(...children) { this.children.push(...children); }
    setAttribute() {}
    removeAttribute() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    reset() { if (this === nodes['roster-filter']) { nodes['roster-status'].value = 'all'; nodes['roster-keyword'].value = ''; } }
    click() { downloads.push(this.download); }
    remove() {}
  }
  for (const match of html.matchAll(/id="([^"]+)"/g)) {
    assert.equal(nodes[match[1]], undefined, `duplicate ID: ${match[1]}`);
    nodes[match[1]] = new Element();
  }
  const context = vm.createContext({
    URLSearchParams, FormData, Date, Number, Error, Option: Element,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: (url) => revoked.push(url) },
    document: { getElementById(id) { assert.ok(nodes[id], `missing ID: ${id}`); return nodes[id]; }, createElement: () => new Element(), body: new Element() },
    fetch(url, options) { calls.push({ url, options }); return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
    setTimeout(fn) { timers.push(fn); }, clearTimeout() {}, setInterval() {}, clearInterval() {},
  });
  vm.runInContext(source, context);
  pending.shift(); // Keep startup auth unresolved; each test controls its own workflow.
  const run = (script) => vm.runInContext(script, context);
  return { nodes, calls, pending, downloads, timers, revoked, run };
}

const binary = () => ({ ok: true, headers: { get: () => '' }, blob: async () => new Blob(['csv']) });

test('frontend roster preserves defaults, rates and last successful export filters', async () => {
  const f = fixture();
  f.run("openRoster({id:1,title:'A',type_name:'T',capacity:10})");
  assert.equal(f.calls.at(-1).url, '/api/admin/activities/1/registrations?');
  assert.equal(f.nodes['export-filtered'].disabled, true);
  f.pending.shift().resolve(ok({ summary, items: [] })); await tick();
  assert.equal(f.nodes['roster-rate'].textContent, '25%');
  f.nodes['roster-keyword'].value = 'not submitted';
  let task = f.run('exportRoster(false)');
  assert.equal(f.calls.at(-1).url, '/api/admin/activities/1/registrations/export?status=all');
  f.pending.shift().resolve(binary()); await task;
  f.nodes['roster-status'].value = 'cancelled'; f.nodes['roster-keyword'].value = ' saved ';
  task = f.run('loadRoster()');
  f.pending.shift().resolve(ok({ summary: { ...summary, active: 0, checked_in: 0 }, items: [] })); await task;
  assert.equal(f.nodes['roster-rate'].textContent, '0%');
  task = f.run('exportRoster(true)');
  assert.equal(f.calls.at(-1).url, '/api/admin/activities/1/registrations/export?status=active');
  f.pending.shift().resolve(binary()); await task;
  f.nodes['roster-keyword'].value = 'failed'; task = f.run('loadRoster()');
  assert.equal(f.nodes['export-filtered'].disabled, true);
  f.pending.shift().reject(new Error('offline')); await task;
  task = f.run('exportRoster(false)');
  assert.match(f.calls.at(-1).url, /status=cancelled&keyword=saved$/);
  f.pending.shift().resolve({ ok: false, status: 400, json: async () => ({ message: 'export failed' }) }); await task;
  assert.equal(f.nodes['roster-export-error'].textContent, 'export failed');
  assert.equal(f.downloads.length, 2);
  f.timers.forEach((fn) => fn()); assert.equal(f.revoked.length, 2);
});

test('frontend uploads multipart file without Content-Type and enforces size/type limits', async () => {
  const f = fixture();
  f.run("openAttachments({id:1,title:'A'})");
  f.pending.shift().resolve(ok({ items: [] })); await tick();
  const submit = () => f.nodes['attachment-form'].listeners.submit({ preventDefault() {} });
  f.nodes['attachment-file'].files = [{ name: 'large.pdf', type: 'application/pdf', size: 10485761 }];
  let count = f.calls.length; await submit(); assert.equal(f.calls.length, count);
  assert.match(f.nodes['attachments-error'].textContent, /10 MiB/);
  f.nodes['attachment-file'].files = [{ name: 'bad.exe', type: 'application/octet-stream', size: 1 }];
  await submit(); assert.equal(f.calls.length, count);
  f.nodes['attachment-file'].files = [new File(['pdf'], 'test.pdf', { type: 'application/pdf' })];
  const task = submit();
  assert.equal(f.nodes['upload-attachment'].disabled, true);
  assert.equal(f.calls.at(-1).options.headers, undefined);
  assert.equal(f.calls.at(-1).options.body.get('file').name, 'test.pdf');
  const item = { id: 1, filename: 'test.pdf', size_bytes: 3, mime_type: 'application/pdf' };
  f.pending.shift().resolve(ok(item)); await tick();
  f.pending.shift().resolve(ok({ items: [item] })); await task;
  assert.equal(f.nodes['admin-attachment-list'].children.length, 1);
  assert.equal(f.nodes['upload-attachment'].disabled, false);
});

test('frontend ignores stale close/switch/logout responses and handles download 401', async () => {
  const f = fixture();
  f.run("openRoster({id:1,title:'A',type_name:'T',capacity:10})");
  f.run('closeRoster()');
  f.pending.shift().resolve(ok({ summary, items: [] })); await tick();
  assert.equal(f.nodes['roster-active'].textContent, '—');
  f.run("openAttachments({id:1,title:'A'})");
  f.run("openAttachments({id:2,title:'B'})");
  f.pending.shift().resolve(ok({ items: [{ id: 99, filename: 'stale.pdf', size_bytes: 1, mime_type: 'application/pdf' }] })); await tick();
  assert.equal(f.nodes['admin-attachment-list'].children.length, 0);
  f.pending.shift().resolve(ok({ items: [] })); await tick();
  let task = f.run('loadAttachments()'); f.run('showLogin()');
  f.pending.shift().resolve(ok({ items: [{ id: 99 }] })); await task;
  assert.equal(f.nodes['admin-attachment-list'].children.length, 0);
  task = f.run("downloadFile('/test', 'test.csv', () => false)");
  f.pending.shift().resolve(binary()); await task;
  assert.equal(f.downloads.length, 0);
  task = f.run("downloadFile('/test', 'test.csv', () => true)");
  f.pending.shift().resolve({ ok: false, status: 401, json: async () => ({ message: 'login required' }), blob: () => assert.fail('must not save an error as a file') });
  await assert.rejects(task, /login required/);
  assert.equal(f.nodes['login-view'].hidden, false);
  assert.equal(f.nodes['attachments-dialog'].open, false);
});
