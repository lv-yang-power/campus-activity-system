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
function fixture({ mobile = false, reduce = false, animations = false } = {}) {
  const nodes = {}, calls = [], pending = [], downloads = [], timers = [], revoked = [], motions = [];
  class Element {
    constructor() {
      this.value = ''; this.dataset = {}; this.children = []; this.listeners = {}; this.open = false; this.files = [];
      this.style = { setProperty(name, value) { this[name] = value; } }; this.attributes = {};
      if (animations) this.animate = (frames, options) => {
        const motion = { target: this, frames, options, cancelled: false, cancel() { this.cancelled = true; } };
        motion.finished = new Promise((resolve) => { motion.finish = resolve; });
        motions.push(motion);
        return motion;
      };
    }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    replaceChildren(...children) { this.children = children; }
    append(...children) { this.children.push(...children); }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    reset() {
      if (this === nodes['roster-filter']) { nodes['roster-status'].value = 'all'; nodes['roster-keyword'].value = ''; }
      if (this === nodes['filter-form']) for (const id of ['filter-type','filter-status','filter-phase','filter-from','filter-to','activity-search']) nodes[id].value = '';
    }
    click() { downloads.push(this.download); }
    remove() {}
  }
  for (const match of html.matchAll(/id="([^"]+)"/g)) {
    assert.equal(nodes[match[1]], undefined, `duplicate ID: ${match[1]}`);
    nodes[match[1]] = new Element();
  }
  class FormFixture extends FormData {
    constructor(form) {
      super();
      if (form === nodes['filter-form']) for (const [name, id] of [['type_id','filter-type'],['status','filter-status'],['phase','filter-phase'],['from','filter-from'],['to','filter-to']]) this.append(name, nodes[id].value);
    }
  }
  const context = vm.createContext({
    URLSearchParams, FormData: FormFixture, Date, Number, Error, Option: Element,
    window: { matchMedia(query) { return { matches: query.includes('prefers-reduced-motion') ? reduce : mobile }; } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: (url) => revoked.push(url) },
    document: { getElementById(id) { assert.ok(nodes[id], `missing ID: ${id}`); return nodes[id]; }, createElement: () => new Element(), body: new Element() },
    fetch(url, options) { calls.push({ url, options }); return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
    setTimeout(fn) { timers.push(fn); }, clearTimeout() {}, setInterval() {}, clearInterval() {},
  });
  vm.runInContext(source, context);
  pending.shift(); // Keep startup auth unresolved; each test controls its own workflow.
  const run = (script) => vm.runInContext(script, context);
  return { nodes, calls, pending, downloads, timers, revoked, motions, run };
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

test('activity workspace switches panels and ignores responses from the previous tab', async () => {
  const f = fixture();
  f.run("openRoster({id:1,title:'校园分享会',type_name:'讲座',capacity:10})");
  assert.equal(f.nodes['activity-workspace'].open, true);
  assert.equal(f.nodes['tab-roster'].attributes['aria-selected'], 'true');
  f.run("openAttachments({id:1,title:'校园分享会',type_name:'讲座',capacity:10})");
  assert.equal(f.nodes['roster-dialog'].open, false);
  assert.equal(f.nodes['roster-dialog'].hidden, true);
  assert.equal(f.nodes['attachments-dialog'].open, true);
  assert.equal(f.nodes['tab-attachments'].attributes['aria-selected'], 'true');
  f.pending.shift().resolve(ok({ summary, items: [] })); await tick();
  assert.equal(f.nodes['roster-active'].textContent, '—');
  f.pending.shift().resolve(ok({ items: [] })); await tick();
  f.run('closeWorkspace()');
  assert.equal(f.nodes['activity-workspace'].open, false);
  assert.equal(f.nodes['attachments-dialog'].open, false);
});

test('workspace statistics show actual registration counts and discard closed-panel results', async () => {
  const f = fixture();
  const activity = "{id:1,title:'校园分享会',type_name:'讲座',capacity:10}";
  f.run(`openWorkspaceTab(${activity}, 'statistics')`);
  assert.equal(f.calls.at(-1).url, '/api/admin/activities/1/registrations?');
  f.pending.shift().resolve(ok({ summary, items: [] })); await tick();
  assert.equal(f.nodes['stat-active'].textContent, 4);
  assert.equal(f.nodes['stat-rate'].textContent, '25%');
  assert.equal(f.nodes['statistics-progress-fill'].style.width, '25%');
  f.run('loadWorkspaceStatistics()');
  f.run('closeWorkspace()');
  f.pending.shift().resolve(ok({ summary: { ...summary, active: 99 }, items: [] })); await tick();
  assert.equal(f.nodes['stat-active'].textContent, '—');
});

test('activity search filters titles and locations with matching summary counts', () => {
  const f = fixture();
  f.run("activities = [{id:1,title:'技术分享会',location:'学生活动中心',type_name:'讲座',type_id:1,phase:'draft',status:'draft',registration:{open:false},capacity:20,registration_count:3,starts_at:'2030-12-20 10:00:00',ends_at:'2030-12-20 12:00:00'}, {id:2,title:'校园跑步',location:'南操场',type_name:'竞赛',type_id:2,phase:'registration_open',status:'published',registration:{open:true},capacity:30,registration_count:5,starts_at:'2030-12-20 10:00:00',ends_at:'2030-12-20 12:00:00'}]");
  f.nodes['activity-search'].value = '操场';
  f.run('renderActivities()');
  assert.equal(f.nodes['total-count'].textContent, 1);
  assert.equal(f.nodes['open-count'].textContent, 1);
  assert.equal(f.nodes['registration-count'].textContent, 5);
  f.nodes['activity-search'].value = '不存在的活动';
  f.run('renderActivities()');
  assert.equal(f.nodes['total-count'].textContent, 0);
  assert.equal(f.nodes['activity-list'].children[0].className, 'empty-state');
});

test('upcoming activity uses the current results and excludes drafts and cancelled activities', () => {
  const f = fixture();
  f.run(`activities = [
    {id:1,title:'已发布活动',status:'published',starts_at:'2099-01-02 00:15:00'},
    {id:2,title:'较早的草稿',status:'draft',starts_at:'2099-01-01 10:00:00'},
    {id:3,title:'已取消活动',status:'cancelled',starts_at:'2099-01-01 08:00:00'},
    {id:4,title:'较晚的已发布活动',status:'published',starts_at:'2099-01-03 10:00:00'}
  ].map(a => ({...a,location:'活动中心',type_name:'讲座',type_id:1,phase:a.status,registration:{open:false},capacity:20,registration_count:0,ends_at:'2099-01-04 10:00:00'})); renderActivities()`);
  assert.equal(f.nodes['next-activity'].disabled, false);
  assert.equal(f.nodes['next-activity'].dataset.id, '1');
  assert.match(f.nodes['next-activity-date'].textContent, /^01\.02/);
  f.nodes['activity-search'].value = '草稿';
  f.run('renderActivities()');
  assert.equal(f.nodes['next-activity'].disabled, true);
  assert.equal(f.nodes['next-activity'].dataset.id, '');
});

test('sidebar logo toggles the rail accessibly and removes hidden mobile navigation from focus', () => {
  const f = fixture();
  f.nodes['sidebar-toggle'].listeners.click();
  assert.equal(f.nodes['dashboard-view'].dataset.sidebarCollapsed, 'true');
  assert.equal(f.nodes['sidebar-toggle'].attributes['aria-expanded'], 'false');
  assert.equal(f.nodes['sidebar-toggle'].attributes['aria-label'], '展开侧栏');
  assert.equal(f.nodes['sidebar-menu'].inert, false);
  f.nodes['sidebar-toggle'].listeners.click();
  assert.equal(f.nodes['dashboard-view'].dataset.sidebarCollapsed, 'false');
  const narrow = fixture({ mobile: true });
  narrow.nodes['sidebar-toggle'].listeners.click();
  assert.equal(narrow.nodes['sidebar-menu'].inert, true);
  narrow.nodes['sidebar-toggle'].listeners.click();
  assert.equal(narrow.nodes['sidebar-menu'].inert, false);
});

test('quick menu slides follow vertical order and ignores outdated filter responses', async () => {
  const f = fixture({ animations: true });
  let task = f.run("setQuickFilter('draft')");
  assert.equal(f.nodes['sidebar-navigation'].style['--nav-index'], '2');
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(20px)');
  task = f.run("setQuickFilter('all')");
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(-20px)');
  const older = f.run("setQuickFilter('ended')");
  const latest = f.run("setQuickFilter('open')");
  f.pending.shift().resolve(ok({ items: [{ id: 999 }] })); await older;
  f.pending.shift().resolve(ok({ items: [] })); await latest;
  assert.equal(f.nodes['sidebar-navigation'].style['--nav-index'], '1');
  assert.equal(f.nodes['total-count'].textContent, 0);
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(-20px)');
});

test('mobile quick menu slides horizontally, and reduced motion skips animated transitions', async () => {
  const f = fixture({ mobile: true, animations: true });
  let task = f.run("setQuickFilter('ended')");
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateX(20px)');
  task = f.run("setQuickFilter('all')");
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateX(-20px)');
  const quiet = fixture({ reduce: true, animations: true });
  task = quiet.run("setQuickFilter('draft')");
  quiet.pending.shift().resolve(ok({ items: [] })); await task;
  quiet.run('openEditor(); closeEditor()');
  assert.equal(quiet.motions.length, 0);
  assert.equal(quiet.nodes['activity-dialog'].open, false);
});

test('editor close animation completes quickly and cannot close a newly reopened editor', async () => {
  const f = fixture({ animations: true });
  f.run('openEditor(); closeEditor()');
  assert.equal(f.nodes['activity-dialog'].open, true);
  assert.equal(f.motions.at(-1).options.duration, 110);
  f.motions.at(-1).finish(); await tick();
  assert.equal(f.nodes['activity-dialog'].open, false);
  f.run('openEditor(); closeEditor()');
  const previousClose = f.motions.at(-1);
  f.run('openEditor()');
  previousClose.finish(); await tick();
  assert.equal(previousClose.cancelled, true);
  assert.equal(f.nodes['activity-dialog'].open, true);
});
