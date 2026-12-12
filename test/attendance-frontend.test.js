const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/attendance.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/attendance.html'), 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ok = (data) => ({ ok: true, json: async () => ({ data }) });
const settings = { title: '出勤测试', location: '教室', starts_at: '2030-01-01 09:00:00', ends_at: '2030-01-01 12:00:00', checkin_starts_at: '2030-01-01 09:00:00', checkin_ends_at: '2030-01-01 12:00:00', configured: true, activity_status: 'published', mode: 'static', open: true, checkin_url: 'http://192.168.1.10:3000/activities/3/checkin?scan=1', qr_data_url: 'data:image/png;base64,test' };
const item = { id: 1, participant_name: '甲同学', phone: '13800000001', college: '学院', student_no: '001', attendance_status: 'pending', checked_in_at: null };
const roster = (items = [item]) => ({ items, summary: { active: 1, checked_in: items[0]?.checked_in_at ? 1 : 0, late: items[0]?.attendance_status === 'late' ? 1 : 0, absent: 0, pending: items[0]?.attendance_status === 'pending' ? 1 : 0 } });
async function fixture() {
  const nodes = {}, pending = [], calls = [];
  const document = { activeElement: null, hidden: false };
  class Element {
    constructor(tag = 'div') { this.tag = tag; this.dataset = {}; this.attributes = {}; this.children = []; this.listeners = {}; this.value = ''; this.hidden = false; this.disabled = false; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; if (k === 'src') this.src = ''; }
    querySelectorAll() { return this.children.flatMap((el) => [...(el.tag === 'button' ? [el] : []), ...el.querySelectorAll()]); }
    closest() { return this; }
    focus() { document.activeElement = this; }
  }
  for (const match of html.matchAll(/id="([^"]+)"/g)) { assert.ok(!nodes[match[1]], 'unique ids'); nodes[match[1]] = new Element(); }
  nodes['attendance-app'].hidden = true; nodes['attendance-filter-status'].value = 'all';
  document.getElementById = (id) => { assert.ok(nodes[id], `missing element ${id}`); return nodes[id]; };
  document.createElement = (tag) => new Element(tag);
  const context = vm.createContext({ document, window: { addEventListener() {} }, location: { pathname: '/admin/activities/3/checkin', hash: '' }, URL, URLSearchParams, FormData, Date, Error,
    navigator: {}, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    fetch(url, options) { calls.push({ url, options }); return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
  });
  vm.runInContext(source, context);
  pending.shift().resolve(ok(settings)); await tick();
  return { nodes, pending, calls, run: (s) => vm.runInContext(s, context) };
}
test('attendance actions save once, show the returned state, and retain rejected-write errors after refresh', async () => {
  const f = await fixture();
  f.run('showView("roster")'); f.pending.shift().resolve(ok(roster())); await tick();
  const button = f.nodes['attendance-body'].querySelectorAll().find((el) => el.dataset.status === 'late');
  const click = f.nodes['attendance-body'].listeners.click;
  const task = click({ target: button });
  click({ target: button });
  assert.equal(f.pending.length, 1, 'rapid repeated clicks issue only one write');
  assert.equal(f.calls.at(-1).options.method, 'PUT');
  assert.deepEqual(JSON.parse(f.calls.at(-1).options.body), { status: 'late' });
  f.pending.shift().resolve(ok({ attendance_status: 'late' })); await tick();
  const late = { ...item, attendance_status: 'late', checked_in_at: '2030-01-01 09:05:00' };
  f.pending.shift().resolve(ok(roster([late]))); await task;
  const selected = f.nodes['attendance-body'].querySelectorAll().find((el) => el.dataset.status === 'late');
  assert.equal(selected.attributes['aria-pressed'], 'true'); assert.equal(selected.disabled, true);
  assert.match(f.nodes['attendance-notice'].textContent, /迟到/);
  const absent = f.nodes['attendance-body'].querySelectorAll().find((el) => el.dataset.status === 'absent');
  const rejected = click({ target: absent });
  f.pending.shift().resolve({ ok: false, status: 409, json: async () => ({ message: '报名已取消' }) }); await tick();
  f.pending.shift().resolve(ok(roster([late]))); await rejected;
  assert.equal(f.nodes['attendance-roster-error'].textContent, '报名已取消');
  assert.equal(f.nodes['attendance-roster-error'].hidden, false);
  assert.equal(f.nodes['attendance-notice'].hidden, true);
});
test('attendance list discards outdated filter results and clears private UI on expired login', async () => {
  const f = await fixture();
  f.run('showView("roster")'); const old = f.pending.shift();
  f.nodes['attendance-keyword'].value = '新名单';
  const latest = f.run('loadRoster()');
  f.pending.shift().resolve(ok(roster([{ ...item, participant_name: '新名单' }]))); await latest;
  old.resolve(ok(roster([{ ...item, participant_name: '旧名单' }]))); await tick();
  assert.equal(f.nodes['attendance-body'].children[0].children[0].children[0].textContent, '新名单');
  const qr = f.run('loadSettings()'); const qrReply = f.pending.shift();
  const list = f.run('loadRoster()');
  f.pending.shift().resolve({ ok: false, status: 401, json: async () => ({ message: '请重新登录' }) }); await list;
  qrReply.resolve(ok(settings)); await qr;
  assert.equal(f.nodes['attendance-app'].hidden, true);
  assert.equal(f.nodes['attendance-body'].children.length, 0);
  assert.equal(f.nodes['attendance-qr'].src, '');
});

test('attendance QR explains mobile-data access for the public tunnel', async () => {
  const f = await fixture();
  f.run('applySettings({...settings,checkin_url:"https://sample-demo.trycloudflare.com/activities/3/checkin?scan=1"},false)');
  assert.match(f.nodes['attendance-network'].textContent, /流量/);
  assert.doesNotMatch(f.nodes['attendance-network'].textContent, /同一 Wi-Fi/);
});
