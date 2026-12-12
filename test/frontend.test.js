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
function fixture({ mobile = false, reduce = false, reduceTransparency = false, animations = false } = {}) {
  const nodes = {}, calls = [], pending = [], downloads = [], timers = [], revoked = [], motions = [], frames = [], windowEvents = {}, copied = [];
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
    removeAttribute(name) { delete this.attributes[name]; if (['href', 'src'].includes(name)) delete this[name]; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    reset() {
      if (this === nodes['roster-filter']) { nodes['roster-status'].value = 'all'; nodes['roster-keyword'].value = ''; }
      if (this === nodes['filter-form']) for (const id of ['filter-type','filter-status','filter-phase','filter-from','filter-to','activity-search']) nodes[id].value = '';
    }
    click() { downloads.push(this.download); }
    remove() {}
    getBoundingClientRect() { return { left: 6, top: 6, width: 1440, height: 900 }; }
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
  class UrlFixture extends URL {
    static createObjectURL() { return 'blob:test'; }
    static revokeObjectURL(url) { revoked.push(url); }
  }
  const context = vm.createContext({
    URLSearchParams, FormData: FormFixture, Date, Number, Error, Option: Element,
    window: {
      innerHeight: 900,
      matchMedia(query) { return { matches: query.includes('prefers-reduced-motion') ? reduce : query.includes('prefers-reduced-transparency') ? reduceTransparency : query.includes('pointer: fine') ? !mobile : mobile }; },
      requestAnimationFrame(fn) { frames.push({ fn, cancelled: false }); return frames.length; },
      cancelAnimationFrame(id) { if (frames[id - 1]) frames[id - 1].cancelled = true; },
      addEventListener(name, fn) { windowEvents[name] = fn; },
    },
    URL: UrlFixture,
    navigator: { clipboard: { async writeText(text) { copied.push(text); } } },
    document: { getElementById(id) { assert.ok(nodes[id], `missing ID: ${id}`); return nodes[id]; }, createElement: () => new Element(), querySelectorAll: () => [], body: new Element() },
    fetch(url, options) { calls.push({ url, options }); return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
    setTimeout(fn) { timers.push(fn); }, clearTimeout() {}, setInterval() {}, clearInterval() {},
  });
  vm.runInContext(source, context);
  pending.shift(); // Keep startup auth unresolved; each test controls its own workflow.
  const run = (script) => vm.runInContext(script, context);
  return { nodes, calls, pending, downloads, timers, revoked, motions, frames, windowEvents, copied, run };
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

test('upcoming activity uses the full catalog independently of search and excludes drafts and cancelled activities', () => {
  const f = fixture();
  f.run(`activities = [
    {id:1,title:'已发布活动',status:'published',starts_at:'2099-01-02 00:15:00'},
    {id:2,title:'较早的草稿',status:'draft',starts_at:'2099-01-01 10:00:00'},
    {id:3,title:'已取消活动',status:'cancelled',starts_at:'2099-01-01 08:00:00'},
    {id:4,title:'较晚的已发布活动',status:'published',starts_at:'2099-01-03 10:00:00'}
  ].map(a => ({...a,location:'活动中心',type_name:'讲座',type_id:1,phase:a.status,registration:{open:false},capacity:20,registration_count:0,ends_at:'2099-01-04 10:00:00'})); allActivities = activities; renderActivities()`);
  assert.equal(f.nodes['next-activity'].disabled, false);
  assert.equal(f.nodes['next-activity'].dataset.id, '1');
  assert.match(f.nodes['next-activity-date'].textContent, /^01\.02/);
  f.nodes['activity-search'].value = '草稿';
  f.run('renderActivities()');
  assert.equal(f.nodes['next-activity'].disabled, false);
  assert.equal(f.nodes['next-activity'].dataset.id, '1');
  f.run('allActivities = []; renderActivities()');
  assert.equal(f.nodes['next-activity'].disabled, true);
  assert.equal(f.nodes['next-activity'].dataset.id, '');
});

test('all four quick views can open the global upcoming activity even when their list is empty', async () => {
  const f = fixture();
  const upcoming = { id: 42, title: '全局最近活动', status: 'published', phase: 'registration_open', location: '活动中心', type_name: '讲座', registration: { open: true }, capacity: 30, registration_count: 2, starts_at: '2099-01-01 10:00:00', ends_at: '2099-01-01 12:00:00', registration_deadline: '2098-12-31 12:00:00', published_at: '2098-12-01 10:00:00' };
  for (const mode of ['all', 'open', 'draft', 'ended']) {
    const task = f.run(`setQuickFilter('${mode}')`);
    f.pending.shift().resolve(ok({ items: mode === 'all' ? [upcoming] : [] }));
    if (mode !== 'all') f.pending.shift().resolve(ok({ items: [upcoming] }));
    await task;
    assert.equal(f.nodes['next-activity'].disabled, false, mode);
    assert.equal(f.nodes['next-activity'].dataset.id, '42', mode);
    assert.equal(f.nodes['total-count'].textContent, mode === 'all' ? 1 : 0, '指标仍随分类变化');
    f.nodes['next-activity'].listeners.click();
    assert.equal(f.nodes['activity-workspace'].open, true, mode);
    assert.equal(f.nodes['workspace-title'].textContent, '全局最近活动', mode);
    assert.equal(f.nodes['workspace-overview'].hidden, false, `${mode} displays the overview instead of an empty dialog`);
    assert.equal(f.nodes['tab-overview'].attributes['aria-selected'], 'true', mode);
    assert.ok(f.nodes['workspace-details'].children.length > 0, mode);
    f.run('closeWorkspace()');
  }
});

test('global upcoming catalog ignores stale filter replies and clears on logout', async () => {
  const f = fixture();
  const old = f.run("setQuickFilter('draft')");
  const oldReplies = f.pending.splice(0);
  const recent = f.run("setQuickFilter('ended')");
  f.pending.shift().resolve(ok({ items: [] }));
  f.pending.shift().resolve(ok({ items: [{ id: 2, title: '当前', status: 'published', starts_at: '2099-01-01 10:00:00' }] }));
  await recent;
  oldReplies.forEach((reply) => reply.resolve(ok({ items: [] })));
  await old;
  assert.equal(f.nodes['next-activity'].dataset.id, '2');
  const pending = f.run("setQuickFilter('open')");
  f.run('showLogin()');
  f.pending.shift().resolve(ok({ items: [] })); f.pending.shift().resolve(ok({ items: [] })); await pending;
  assert.equal(f.nodes['next-activity'].disabled, true);
  assert.equal(f.nodes['next-activity'].dataset.id, '');
});

test('activity distribution groups each record once and follows the active text filter', () => {
  const f = fixture();
  const counts = f.run(`summarizeActivityPhases([
    {status:'draft',phase:'ended'},
    {status:'withdrawn'},
    {status:'published',phase:'registration_open',registration:{open:true}},
    {status:'published',phase:'registration_closed'},
    {status:'published',phase:'ongoing',registration:{open:true}},
    {status:'published',phase:'ended'},
    {status:'cancelled',registration:{open:true}}
  ])`);
  assert.deepEqual(Object.fromEntries(Object.entries(counts)), {open:1,draft:2,closed:1,ongoing:1,ended:1,cancelled:1});
  f.run(`activities = [
    {id:1,title:'校园讲座',status:'draft',phase:'draft'},
    {id:2,title:'校园跑步',status:'published',phase:'registration_open',registration:{open:true}}
  ].map(a => ({location:'活动中心',type_name:'讲座',capacity:20,registration_count:0,starts_at:'2099-01-02 10:00:00',ends_at:'2099-01-02 12:00:00',...a}));
  $('activity-search').value='跑步'; renderActivities()`);
  assert.equal(f.nodes['distribution-total'].textContent, '共 1 场');
  assert.equal(f.nodes['activity-distribution'].children[0].attributes['aria-label'], '报名开放 1 场');
  assert.equal(f.nodes['activity-distribution'].children[1].attributes['aria-label'], '待发布 0 场');
  f.nodes['activity-search'].value = '不存在';
  f.run('renderActivities()');
  assert.equal(f.nodes['distribution-total'].textContent, '暂无活动');
  assert.ok(f.nodes['activity-distribution'].children.every(node => node.attributes['aria-label'].endsWith('0 场')));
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
  f.pending.shift().resolve(ok({ items: [] })); f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(20px)');
  task = f.run("setQuickFilter('all')");
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(-20px)');
  const older = f.run("setQuickFilter('ended')");
  const latest = f.run("setQuickFilter('open')");
  f.pending.shift().resolve(ok({ items: [{ id: 999 }] })); f.pending.shift().resolve(ok({ items: [{ id: 999 }] })); await older;
  f.pending.shift().resolve(ok({ items: [] })); f.pending.shift().resolve(ok({ items: [] })); await latest;
  assert.equal(f.nodes['sidebar-navigation'].style['--nav-index'], '1');
  assert.equal(f.nodes['total-count'].textContent, 0);
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateY(-20px)');
});

test('mobile quick menu slides horizontally, and reduced motion skips animated transitions', async () => {
  const f = fixture({ mobile: true, animations: true });
  let task = f.run("setQuickFilter('ended')");
  f.pending.shift().resolve(ok({ items: [] })); f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateX(20px)');
  task = f.run("setQuickFilter('all')");
  f.pending.shift().resolve(ok({ items: [] })); await task;
  assert.equal(f.motions.at(-1).frames[0].transform, 'translateX(-20px)');
  const quiet = fixture({ reduce: true, animations: true });
  task = quiet.run("setQuickFilter('draft')");
  quiet.pending.shift().resolve(ok({ items: [] })); quiet.pending.shift().resolve(ok({ items: [] })); await task;
  quiet.run('openEditor(); closeEditor()');
  assert.equal(quiet.motions.length, 0);
  assert.equal(quiet.nodes['activity-dialog'].open, false);
});

test('glass spotlight follows the latest mouse position once per frame and clears outside the rail', () => {
  const f = fixture();
  const shell = f.nodes['dashboard-view']; shell.hidden = false;
  const move = shell.listeners.pointermove;
  const target = { closest: () => null };
  move({ pointerType: 'mouse', target, clientX: 100, clientY: 120 });
  move({ pointerType: 'mouse', target, clientX: 140, clientY: 180 });
  assert.equal(f.frames.length, 1, 'high-frequency pointer events share one animation frame');
  f.frames[0].fn();
  assert.equal(shell.style['--glass-pointer-x'], '134px');
  assert.equal(shell.style['--glass-pointer-y'], '174px');
  assert.equal(shell.dataset.glassHover, 'true');
  move({ pointerType: 'mouse', target: { closest: () => ({}) }, clientX: 300, clientY: 100 });
  assert.equal(shell.dataset.glassHover, 'false');
  move({ pointerType: 'mouse', target, clientX: 120, clientY: 200 });
  shell.listeners.pointerleave();
  assert.equal(f.frames.at(-1).cancelled, true);
  assert.equal(shell.dataset.glassHover, 'false');
});

test('glass spotlight respects touch, reduced motion/transparency and cleans up on scroll or logout', () => {
  const event = { pointerType: 'mouse', target: { closest: () => null }, clientX: 90, clientY: 180 };
  for (const options of [{ mobile: true }, { reduce: true }, { reduceTransparency: true }]) {
    const f = fixture(options); f.nodes['dashboard-view'].hidden = false;
    f.nodes['dashboard-view'].listeners.pointermove(event);
    assert.equal(f.frames.length, 0);
    assert.equal(f.nodes['dashboard-view'].dataset.glassHover, 'false');
  }
  const f = fixture(); f.nodes['dashboard-view'].hidden = false;
  f.nodes['dashboard-view'].listeners.pointermove({ ...event, pointerType: 'touch' });
  assert.equal(f.frames.length, 0);
  f.nodes['dashboard-view'].listeners.pointermove(event); f.frames[0].fn();
  f.windowEvents.scroll();
  assert.equal(f.nodes['dashboard-view'].dataset.glassHover, 'false');
  f.nodes['dashboard-view'].listeners.pointermove(event); f.frames.at(-1).fn();
  f.nodes['dashboard-content'].listeners.scroll();
  assert.equal(f.nodes['dashboard-view'].dataset.glassHover, 'false', 'nested white content scrolling clears the spotlight');
  f.nodes['dashboard-view'].listeners.pointermove(event); f.run('showLogin()');
  assert.equal(f.frames.at(-1).cancelled, true);
  assert.equal(f.nodes['dashboard-view'].dataset.glassHover, 'false');
});

test('dashboard disclosures use the white scrollport edges and close after their trigger leaves it', () => {
  const f = fixture();
  const { disclosure, trigger, panel } = f.run('var disclosure = document.createElement("details"), trigger = document.createElement("summary"), panel = document.createElement("div"); ({ disclosure, trigger, panel })');
  f.nodes['dashboard-content'].getBoundingClientRect = () => ({ top: 100, bottom: 700 });
  panel.scrollHeight = 500;
  trigger.getBoundingClientRect = () => ({ top: 620, bottom: 660 });
  f.run('positionDashboardDisclosure(disclosure, trigger, panel)');
  assert.equal(disclosure.dataset.placement, 'above', 'window space below the white pane must not be counted');
  assert.equal(panel.style['--disclosure-max-height'], '510px');
  trigger.getBoundingClientRect = () => ({ top: 120, bottom: 160 });
  f.run('positionDashboardDisclosure(disclosure, trigger, panel)');
  assert.equal(disclosure.dataset.placement, 'below');
  assert.equal(panel.style['--disclosure-max-height'], '530px');
  f.nodes['dashboard-content'].getBoundingClientRect = () => ({ top: 100, bottom: 330 });
  trigger.getBoundingClientRect = () => ({ top: 220, bottom: 260 });
  f.run('positionDashboardDisclosure(disclosure, trigger, panel)');
  assert.equal(disclosure.dataset.placement, 'above');
  assert.equal(panel.style['--disclosure-max-height'], '110px', 'short windows constrain the popup to scroll internally');
  disclosure.open = true;
  trigger.getBoundingClientRect = () => ({ top: 50, bottom: 90 });
  f.run('positionDashboardDisclosure(disclosure, trigger, panel)');
  assert.equal(disclosure.open, false);
});

test('checkin network guidance distinguishes public tunnel, LAN and loopback URLs', () => {
  const f = fixture();
  const apply = (url) => f.run(`applyCheckinData({activity_id:3,mode:'static',checkin_url:${JSON.stringify(url)},qr_data_url:'data:image/png;base64,test'},false)`);
  apply('https://sample-demo.trycloudflare.com/activities/3/checkin?scan=1');
  assert.match(f.nodes['checkin-network-note'].textContent, /流量/);
  assert.doesNotMatch(f.nodes['checkin-network-note'].textContent, /同一/);
  apply('http://192.168.1.2:3000/activities/3/checkin?scan=1');
  assert.match(f.nodes['checkin-network-note'].textContent, /同一 Wi-Fi/);
  apply('http://localhost:3000/activities/3/checkin?scan=1');
  assert.match(f.nodes['checkin-network-note'].textContent, /仅本机/);
});

const promotionData = (id) => ({ publicity_url: `https://sample-demo.trycloudflare.com/activities/${id}`, registration_url: `https://sample-demo.trycloudflare.com/activities/${id}#registration`, qr_data_url: 'data:image/png;base64,qr-test' });

test('published activity has a workspace sharing entry with QR, copy, download and public preview', async () => {
  const f = fixture();
  f.run('openWorkspacePanel({id:3,title:"校园讲座",published_at:"2030-01-01 10:00:00",status:"published"},"overview")');
  assert.equal(f.nodes['workspace-share'].hidden, false);
  f.nodes['workspace-share'].listeners.click();
  assert.equal(f.nodes['promotion-dialog'].open, true);
  assert.equal(f.nodes['promotion-loading'].hidden, false);
  assert.equal(f.nodes['promotion-content'].hidden, true);
  assert.equal(f.calls.at(-1).url, '/api/admin/activities/3/promotion');
  f.pending.shift().resolve(ok(promotionData(3))); await tick();
  assert.equal(f.nodes['promotion-activity'].textContent, '校园讲座');
  assert.equal(f.nodes['promotion-content'].hidden, false);
  assert.equal(f.nodes['promotion-loading'].hidden, true);
  assert.equal(f.nodes['promotion-url'].value, promotionData(3).publicity_url);
  assert.equal(f.nodes['download-qr'].href, promotionData(3).qr_data_url);
  assert.equal(f.nodes['download-qr'].download, 'activity-3-publicity-qr.png');
  assert.equal(f.nodes['open-publicity'].href, promotionData(3).publicity_url);
  assert.match(f.nodes['local-link-warning'].textContent, /流量/);
  await f.nodes['copy-link'].listeners.click();
  assert.deepEqual(f.copied, [promotionData(3).publicity_url]);
  f.run('fillWorkspace({id:4,title:"草稿",status:"draft"})');
  assert.equal(f.nodes['workspace-share'].hidden, true);
});

test('sharing handles retry and ignores replies after close, another activity, or logout', async () => {
  const f = fixture();
  let task = f.run('openPromotion({id:3,title:"A",published_at:"2030-01-01"})');
  f.pending.shift().reject(new Error('暂时无法生成')); await task;
  assert.equal(f.nodes['promotion-error'].textContent, '暂时无法生成');
  assert.equal(f.nodes['retry-promotion'].hidden, false);
  f.nodes['retry-promotion'].listeners.click();
  f.pending.shift().resolve(ok(promotionData(3))); await tick();
  assert.equal(f.nodes['promotion-content'].hidden, false);
  task = f.run('openPromotion({id:3,title:"A",published_at:"2030-01-01"})');
  const old = f.pending.shift(); f.run('closePromotion()');
  const latest = f.run('openPromotion({id:4,title:"B",published_at:"2030-01-01"})');
  f.nodes['promotion-dialog'].listeners.close(); // A queued native close event must not clear a newly reopened share.
  old.resolve(ok(promotionData(3))); await task;
  assert.equal(f.nodes['promotion-url'].value, '');
  f.pending.shift().resolve(ok(promotionData(4))); await latest;
  assert.equal(f.nodes['promotion-url'].value, promotionData(4).publicity_url);
  task = f.run('openPromotion({id:3,title:"A",published_at:"2030-01-01"})');
  const late = f.pending.shift(); f.run('showLogin()');
  late.resolve(ok(promotionData(3))); await task;
  assert.equal(f.nodes['promotion-dialog'].open, false);
  assert.equal(f.nodes['promotion-url'].value, '');
  assert.equal(f.nodes['promotion-qr'].src, undefined);
});

test('unpublished activities cannot generate a share QR or leak the previous link', async () => {
  const f = fixture();
  const task = f.run('openPromotion({id:3,title:"A",published_at:"2030-01-01"})');
  f.pending.shift().resolve(ok(promotionData(3))); await task;
  const count = f.calls.length;
  await f.run('openPromotion({id:4,title:"草稿"})');
  assert.equal(f.calls.length, count);
  assert.equal(f.nodes['promotion-content'].hidden, true);
  assert.equal(f.nodes['promotion-url'].value, '');
  assert.match(f.nodes['promotion-error'].textContent, /先发布/);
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
