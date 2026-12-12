const $ = (id) => document.getElementById(id);
const loginForm = $('login-form');
const editor = $('activity-dialog');
const activityForm = $('activity-form');
const promotion = $('promotion-dialog');
const rosterDialog = $('roster-dialog');
const checkinDialog = $('checkin-dialog');
const attachmentsDialog = $('attachments-dialog');
const activityWorkspace = $('activity-workspace');
const workspacePanels = { overview: 'workspace-overview', roster: 'roster-dialog', checkin: 'checkin-dialog', attachments: 'attachments-dialog', statistics: 'workspace-statistics' };
let workspaceActivity = null;
let workspaceTab = 'overview';
let workspaceGeneration = 0;
const quickModes = ['all', 'open', 'draft', 'ended'];
let activeQuickMode = 'all';
let sidebarCollapsed = false;
let listMotion = null;
let editorMotion = null;
let promotionGeneration = 0;
let promotionActivity = null;
let glassHoverFrame = null;
let glassHoverPoint = null;
let authGeneration = 0;
let rosterGeneration = 0;
let rosterLoadedFilters = null;
let rosterLoading = false;
let rosterExporting = false;
let attachmentActivity = null;
let attachmentGeneration = 0;
let attachmentRequest = 0;
let attachmentLoading = false;
let attachmentUploading = false;
let attachmentItems = [];
let activities = [];
let allActivities = [];
let editingId = null;
let listRequest = 0;
let rosterActivity = null;
let rosterRequest = 0;
let checkinActivity = null;
let checkinLoadRequest = 0;
let checkinRefreshTimer = null;
let checkinCountdownTimer = null;
const labels = { draft: '草稿', published: '已发布', withdrawn: '已撤回', cancelled: '已取消', registration_open: '报名开放中', registration_closed: '报名已截止', ongoing: '进行中', ended: '已结束' };

async function responseError(response, generation) {
  if (response.status === 401 && generation === authGeneration) showLogin();
  let body;
  try { body = await response.json(); } catch { /* A proxy may return a non-JSON error. */ }
  return new Error(body?.message || `请求失败（HTTP ${response.status}）`);
}
async function api(path, options = {}) {
  const generation = authGeneration;
  // FormData must retain the browser-generated multipart boundary.
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  if (!response.ok) {
    if (path.endsWith('/login')) {
      let body;
      try { body = await response.json(); } catch { /* Use the fallback message. */ }
      throw new Error(body?.message || '登录失败');
    }
    throw await responseError(response, generation);
  }
  const body = await response.json();
  return body.data;
}
async function downloadFile(path, fallbackName, isCurrent) {
  const generation = authGeneration;
  const response = await fetch(path, { credentials: 'same-origin' });
  if (!response.ok) throw await responseError(response, generation);
  const blob = await response.blob();
  if (generation !== authGeneration || !isCurrent()) return;
  const disposition = response.headers.get('Content-Disposition') || '';
  let filename = fallbackName;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const plain = disposition.match(/filename="([^"]+)"/i);
  try { filename = encoded ? decodeURIComponent(encoded[1]) : plain ? plain[1] : fallbackName; } catch { /* Keep the safe fallback. */ }
  filename = filename.replace(/[\\/\x00-\x1f\x7f]/g, '_');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    // Defer revocation so the browser can begin consuming the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
function errorAt(id, error) { $(id).textContent = error.message; $(id).hidden = false; }
function showLogin() {
  resetGlassSpotlight();
  $('skip-content').href = '#auth-layout';
  authGeneration++;
  activities = []; allActivities = [];
  $('next-activity').disabled = true;
  $('next-activity').dataset.id = '';
  listRequest++; editor.close(); closePromotion(); closeWorkspace();
  closeCheckin();
  $('loading').hidden = true; $('dashboard-view').hidden = true; $('auth-layout').hidden = false; $('login-view').hidden = false;
}
async function showDashboard(user) {
  $('skip-content').href = '#dashboard-content';
  $('display-name').textContent = user.username;
  $('account-initial').textContent = String(user.username).slice(0, 1).toLocaleUpperCase();
  $('display-role').textContent = user.role === 'maintainer' ? '维护人员' : '活动管理员';
  $('auth-layout').hidden = true; $('dashboard-view').hidden = false;
  try {
    const types = await api('/api/admin/activity-types');
    $('filter-type').replaceChildren(new Option('全部类型', ''), ...types.map((t) => new Option(t.name, t.id)));
    $('activity-type').replaceChildren(...types.map((t) => new Option(t.name, t.id)));
    await loadActivities();
  } catch (error) { errorAt('dashboard-error', error); }
}
function dateLabel(value) { return value ? value.slice(0, 16).replace('T', ' ') : '尚未发布'; }
function element(tag, className, text) { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; }
const calendarFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: '2-digit', weekday: 'short' });
const calendarMonths = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
function activityTime(value) { return Date.parse(value.replace(' ', 'T') + (/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? '' : '+08:00')); }
function calendarParts(value) {
  const date = value ? new Date(activityTime(value)) : new Date();
  const parts = Object.fromEntries(calendarFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  const month = Number(parts.month);
  return { month: calendarMonths[month - 1], number: String(month).padStart(2, '0'), day: parts.day, week: parts.weekday };
}
function dateTicket(value) {
  const date = calendarParts(value);
  const ticket = element('span', 'date-ticket');
  ticket.setAttribute('aria-hidden', 'true');
  ticket.append(element('small', '', date.month), element('strong', '', date.day), element('span', '', date.week));
  return ticket;
}
function inlineIcon(name) {
  const icon = element('span', 'inline-icon');
  icon.setAttribute('aria-hidden', 'true');
  // Names are fixed local symbols, never API or user-supplied markup.
  icon.innerHTML = `<svg class="ui-icon"><use href="/icons.svg#${name}"/></svg>`;
  return icon;
}
const activityPhaseSeries = [
  ['open', '报名开放', '开放'], ['draft', '待发布', '待发布'], ['closed', '报名截止', '截止'],
  ['ongoing', '进行中', '进行中'], ['ended', '已结束', '结束'], ['cancelled', '已取消', '取消'],
];
function summarizeActivityPhases(items) {
  const counts = { open: 0, draft: 0, closed: 0, ongoing: 0, ended: 0, cancelled: 0 };
  for (const item of items) {
    let key;
    if (item.status === 'cancelled') key = 'cancelled';
    else if (['draft', 'withdrawn'].includes(item.status)) key = 'draft';
    else if (item.phase === 'ended') key = 'ended';
    else if (item.phase === 'ongoing') key = 'ongoing';
    else if (item.registration?.open || item.phase === 'registration_open') key = 'open';
    else key = 'closed';
    counts[key]++;
  }
  return counts;
}
function renderActivityDistribution(items) {
  const counts = summarizeActivityPhases(items);
  const maximum = Math.max(1, ...Object.values(counts));
  const groups = activityPhaseSeries.map(([key, label, captionText]) => {
    const group = element('div', 'distribution-group');
    group.setAttribute('role', 'img');
    group.setAttribute('aria-label', `${label} ${counts[key]} 场`);
    const column = element('div', 'distribution-column');
    column.setAttribute('aria-hidden', 'true');
    const fill = element('span', `distribution-fill phase-${key}`);
    fill.style.height = `${58 * counts[key] / maximum}px`;
    fill.append(element('span', 'distribution-value', counts[key]));
    column.append(fill);
    const caption = element('span', 'distribution-label', captionText);
    caption.setAttribute('aria-hidden', 'true');
    group.append(column, caption);
    return group;
  });
  $('activity-distribution').replaceChildren(...groups);
  $('distribution-total').textContent = items.length ? `共 ${items.length} 场` : '暂无活动';
}
function renderActivities() {
  const keyword = $('activity-search').value.trim().toLocaleLowerCase();
  const visible = activities.filter((activity) => !keyword || `${activity.title} ${activity.location}`.toLocaleLowerCase().includes(keyword));
  $('total-count').textContent = visible.length;
  $('open-count').textContent = visible.filter((activity) => activity.registration?.open).length;
  $('registration-count').textContent = visible.reduce((sum, activity) => sum + activity.registration_count, 0);
  $('workspace-date').textContent = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
  const month = calendarParts();
  $('summary-month-number').textContent = month.number;
  $('summary-month-label').textContent = month.month;
  const upcoming = allActivities.filter((activity) => activity.status === 'published' && activityTime(activity.starts_at) > Date.now())
    .sort((left, right) => activityTime(left.starts_at) - activityTime(right.starts_at))[0];
  $('next-activity').disabled = !upcoming;
  $('next-activity').dataset.id = upcoming ? String(upcoming.id) : '';
  $('next-activity').setAttribute('aria-label', upcoming ? `查看最近开始的活动：${upcoming.title}` : '暂无待开始活动');
  if (upcoming) {
    const nextDate = calendarParts(upcoming.starts_at);
    $('next-activity-date').textContent = `${nextDate.number}.${nextDate.day} · ${nextDate.week}`;
    $('next-activity-title').textContent = upcoming.title;
  } else {
    $('next-activity-date').textContent = '暂无待开始活动';
    $('next-activity-title').textContent = '';
  }
  $('list-count').textContent = `共 ${visible.length} 场活动`;
  renderActivityDistribution(visible);
  const list = $('activity-list');
  list.replaceChildren();
  if (!visible.length) {
    const empty = element('div', 'empty-state');
    const emptySymbol = element('span', 'empty-symbol');
    emptySymbol.setAttribute('aria-hidden', 'true');
    const emptyIcon = element('img', '');
    emptyIcon.src = '/empty-calendar.svg'; emptyIcon.alt = ''; emptyIcon.width = 28; emptyIcon.height = 28;
    emptySymbol.append(emptyIcon);
    empty.append(emptySymbol, element('h3', '', activities.length ? '没有找到相关活动' : '暂无符合条件的活动'));
    list.append(empty);
    return;
  }
  const table = element('table', 'activity-table');
  const head = document.createElement('thead');
  const heading = document.createElement('tr');
  for (const text of ['活动名称', '状态', '活动时间', '报名情况', '发布时间', '操作']) {
    const cell = element('th', '', text); cell.setAttribute('scope', 'col'); heading.append(cell);
  }
  head.append(heading);
  const body = document.createElement('tbody');
  for (const activity of visible) {
    const row = document.createElement('tr');
    const name = element('td', 'activity-name-cell');
    const identity = element('div', 'activity-identity');
    identity.append(dateTicket(activity.starts_at));
    const info = element('div', 'activity-name-info');
    const title = element('button', 'activity-title-button', activity.title);
    title.type = 'button'; title.dataset.action = 'manage'; title.dataset.id = activity.id;
    const meta = element('div', 'activity-meta');
    const location = element('span', 'activity-location');
    location.append(inlineIcon('pin'), element('span', '', activity.location));
    meta.append(element('span', 'type-tag', activity.type_name), location);
    info.append(title, meta);
    identity.append(info); name.append(identity);
    const status = element('td', 'activity-status-cell');
    status.append(element('span', `badge badge-${activity.phase}`, labels[activity.phase]));
    const date = element('td', 'activity-date-cell');
    date.setAttribute('data-label', '活动时间');
    const starts = dateLabel(activity.starts_at);
    const ends = dateLabel(activity.ends_at);
    date.append(element('span', 'cell-main', starts), element('span', 'range-separator', '至'), element('span', 'cell-main', ends));
    const registrations = element('td', 'activity-registration-cell');
    registrations.setAttribute('data-label', '报名情况');
    const count = element('div', 'registration-numbers');
    count.append(element('strong', '', activity.registration_count), element('span', '', `/ ${activity.capacity} 人`));
    const meter = element('div', 'mini-meter');
    meter.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.width = `${Math.min(100, 100 * activity.registration_count / activity.capacity)}%`;
    meter.append(fill); registrations.append(count, meter);
    const published = element('td', 'activity-published-cell');
    published.setAttribute('data-label', '发布时间');
    published.append(element('span', 'cell-main', activity.published_at ? dateLabel(activity.published_at).slice(0, 10) : '尚未发布'), element('span', 'cell-secondary', activity.published_at ? dateLabel(activity.published_at).slice(11) : '保存为草稿'));
    const actions = element('td', 'activity-actions-cell');
    const actionRow = element('div', 'row-actions');
    const manage = element('button', 'manage-button', '管理');
    manage.type = 'button'; manage.dataset.action = 'manage'; manage.dataset.id = activity.id;
    manage.setAttribute('aria-label', `管理 ${activity.title}`);
    const more = element('details', 'row-menu');
    const trigger = element('summary', '');
    trigger.append(inlineIcon('more'), element('span', 'sr-only', '更多'));
    trigger.setAttribute('aria-label', `${activity.title}的更多操作`);
    const menu = element('div', 'row-menu-items');
    const action = (key, text, danger = false) => {
      const button = element('button', danger ? 'danger' : '', text);
      button.type = 'button'; button.dataset.action = key; button.dataset.id = activity.id; menu.append(button);
    };
    const notStarted = Date.now() < Date.parse(activity.starts_at.replace(' ', 'T') + '+08:00');
    if (notStarted && activity.status !== 'cancelled') action('edit', '编辑活动');
    if (notStarted && ['draft', 'withdrawn'].includes(activity.status)) action('publish', activity.status === 'withdrawn' ? '重新发布' : '发布活动');
    if (activity.published_at) action('promotion', '扫码分享宣传页');
    if (activity.published_at) action('checkin', '现场签到');
    action('roster', '报名名单'); action('attachments', '活动附件');
    if (notStarted && activity.status === 'published') action('withdraw', '撤回发布', true);
    if (activity.status !== 'cancelled' && Date.now() < Date.parse(activity.ends_at.replace(' ', 'T') + '+08:00')) action('cancel', '取消活动', true);
    if (notStarted) action('delete', '删除活动', true);
    more.addEventListener('toggle', () => {
      if (!more.open) return;
      positionDashboardDisclosure(more, trigger, menu);
    });
    more.append(trigger, menu); actionRow.append(manage, more); actions.append(actionRow);
    row.append(name, status, date, registrations, published, actions); body.append(row);
  }
  table.append(head, body); list.append(table);
}

async function loadActivities({ direction = 0 } = {}) {
  const request = ++listRequest;
  $('dashboard-error').hidden = true;
  $('activity-list').setAttribute('aria-busy', 'true');
  $('next-activity').disabled = true;
  $('next-activity').setAttribute('aria-busy', 'true');
  const query = new URLSearchParams();
  for (const [key, value] of new FormData($('filter-form'))) if (value) query.set(key, value);
  try {
    const filtered = api(`/api/admin/activities?${query}`);
    const [data, catalog] = await Promise.all([
      filtered,
      query.size ? api('/api/admin/activities') : filtered,
    ]);
    if (request !== listRequest) return;
    activities = data.items;
    allActivities = catalog.items;
    renderActivities();
    animateListChange(direction);
    if (workspaceActivity) {
      const updated = allActivities.find((activity) => activity.id === workspaceActivity.id);
      if (updated) { workspaceActivity = updated; fillWorkspace(updated); }
      else closeWorkspace();
    }
  } catch (error) {
    if (request !== listRequest) return;
    errorAt('dashboard-error', error);
    allActivities = [];
    $('next-activity').disabled = true;
    $('next-activity').dataset.id = '';
    $('next-activity').setAttribute('aria-label', '最近活动加载失败');
    $('next-activity-date').textContent = '最近活动加载失败';
    $('next-activity-title').textContent = '请重新筛选或刷新页面';
    $('activity-list').replaceChildren(element('p', 'muted list-loading', '活动加载失败，请重新筛选或刷新页面。'));
  } finally { if (request === listRequest) { $('activity-list').removeAttribute('aria-busy'); $('next-activity').removeAttribute('aria-busy'); } }
}

function fillWorkspace(activity) {
  $('workspace-title').textContent = activity.title;
  $('workspace-subtitle').textContent = `${activity.type_name || '校园活动'} · ${activity.location || '活动地点待确认'}`;
  $('workspace-status').textContent = labels[activity.phase] || labels[activity.status] || '活动详情';
  $('workspace-status').className = `badge badge-${activity.phase || activity.status}`;
  const notStarted = Date.now() < Date.parse((activity.starts_at || '').replace(' ', 'T') + '+08:00');
  $('workspace-edit').hidden = !notStarted || activity.status === 'cancelled';
  $('workspace-publish').hidden = !notStarted || !['draft', 'withdrawn'].includes(activity.status);
  $('workspace-publish').textContent = activity.status === 'withdrawn' ? '重新发布' : '发布活动';
  $('workspace-publicity').hidden = !activity.published_at;
  $('workspace-share').hidden = !activity.published_at;
  $('workspace-publicity').href = `/activities/${activity.id}`;
  $('tab-checkin').disabled = !activity.published_at;
  $('workspace-description').textContent = activity.description || '暂无活动介绍';
  const details = $('workspace-details'); details.replaceChildren();
  for (const [key, value] of [
    ['活动类型', activity.type_name || '—'], ['活动地点', activity.location || '—'],
    ['开始时间', dateLabel(activity.starts_at)], ['结束时间', dateLabel(activity.ends_at)],
    ['报名截止', dateLabel(activity.registration_deadline)], ['人数上限', `${activity.capacity} 人`],
    ['有效报名', `${activity.registration_count || 0} 人`], ['发布时间', dateLabel(activity.published_at)],
  ]) details.append(element('dt', '', key), element('dd', '', value));
}

function hideWorkspacePanel(panel) { panel.hidden = true; panel.open = false; }

function openWorkspacePanel(activity, tab) {
  const previousTab = workspaceTab;
  const wasOpen = activityWorkspace.open;
  workspaceGeneration++;
  if (tab !== 'roster') closeRoster();
  if (tab !== 'checkin') closeCheckin();
  if (tab !== 'attachments') closeAttachments();
  workspaceActivity = activity;
  workspaceTab = tab;
  fillWorkspace(activity);
  $('workspace-error').hidden = true;
  for (const [key, panelId] of Object.entries(workspacePanels)) {
    const active = key === tab;
    $(panelId).hidden = !active;
    if (['roster', 'checkin', 'attachments'].includes(key)) $(panelId).open = active;
    $('tab-' + key).setAttribute('aria-selected', String(active));
    $('tab-' + key).tabIndex = active ? 0 : -1;
  }
  $('workspace-scroll').scrollTop = 0;
  if (!activityWorkspace.open) activityWorkspace.showModal();
  else if (wasOpen && previousTab !== tab) {
    const tabs = Object.keys(workspacePanels);
    slideContent($(workspacePanels[tab]), Math.sign(tabs.indexOf(tab) - tabs.indexOf(previousTab)), true);
  }
}

function closeWorkspace() {
  workspaceGeneration++;
  workspaceActivity = null;
  closeRoster(); closeCheckin(); closeAttachments();
  if (activityWorkspace.open) activityWorkspace.close();
}

function openWorkspaceTab(activity, tab = 'overview') {
  if (tab === 'roster') return openRoster(activity);
  if (tab === 'checkin') { if (activity.published_at) openCheckin(activity); return; }
  if (tab === 'attachments') return openAttachments(activity);
  openWorkspacePanel(activity, tab);
  if (tab === 'statistics') loadWorkspaceStatistics();
}

async function loadWorkspaceStatistics() {
  if (!workspaceActivity || workspaceTab !== 'statistics') return;
  const generation = ++workspaceGeneration;
  const activityId = workspaceActivity.id;
  $('statistics-error').hidden = true;
  $('statistics-loading').hidden = false;
  for (const key of ['active', 'checked', 'pending', 'cancelled', 'remaining', 'rate', 'late', 'absent']) $('stat-' + key).textContent = '—';
  $('statistics-progress-fill').style.width = '0%';
  $('statistics-progress').setAttribute('aria-valuenow', '0');
  try {
    const { summary } = await api(`/api/admin/activities/${activityId}/registrations?`);
    if (generation !== workspaceGeneration || !activityWorkspace.open) return;
    const rate = summary.active > 0 ? Number((summary.checked_in / summary.active * 100).toFixed(1)) : 0;
    const values = { active: summary.active, checked: summary.checked_in, pending: summary.checked_out, cancelled: summary.cancelled, remaining: summary.remaining, rate: `${rate}%`, late: summary.late || 0, absent: summary.absent || 0 };
    for (const [key, value] of Object.entries(values)) $('stat-' + key).textContent = value;
    $('statistics-progress-fill').style.width = `${Math.min(100, rate)}%`;
    $('statistics-progress').setAttribute('aria-valuenow', String(rate));
    $('statistics-caption').textContent = `${summary.checked_in} / ${summary.active} 位有效报名者已到场（含迟到 ${summary.late || 0} 人），缺勤 ${summary.absent || 0} 人`;
  } catch (error) {
    if (generation === workspaceGeneration) errorAt('statistics-error', error);
  } finally { if (generation === workspaceGeneration) $('statistics-loading').hidden = true; }
}

function setQuickFilter(mode) {
  const direction = Math.sign(quickModes.indexOf(mode) - quickModes.indexOf(activeQuickMode));
  activeQuickMode = mode;
  if (listMotion) { listMotion.cancel(); listMotion = null; }
  $('filter-form').reset();
  $('activity-search').value = '';
  if (mode === 'open') $('filter-phase').value = 'registration_open';
  if (mode === 'draft') $('filter-status').value = 'draft';
  if (mode === 'ended') $('filter-phase').value = 'ended';
  const names = { all: '全部活动', open: '报名开放', draft: '草稿箱', ended: '已结束活动' };
  $('activity-list-title').textContent = names[mode];
  for (const key of Object.keys(names)) {
    $('quick-' + key).className = `nav-item${key === mode ? ' is-active' : ''}`;
    $('quick-' + key).setAttribute('aria-current', key === mode ? 'page' : 'false');
  }
  $('sidebar-navigation').style.setProperty('--nav-index', String(quickModes.indexOf(mode)));
  return loadActivities({ direction });
}

function reducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function positionDashboardDisclosure(disclosure, trigger, panel) {
  const viewport = $('dashboard-content').getBoundingClientRect();
  const bounds = trigger.getBoundingClientRect();
  const top = Math.max(0, viewport.top);
  const bottom = Math.min(window.innerHeight, viewport.bottom);
  if (bounds.bottom <= top || bounds.top >= bottom) { disclosure.open = false; return; }
  const above = Math.max(0, bounds.top - top);
  const below = Math.max(0, bottom - bounds.bottom);
  const needed = Math.min(panel.scrollHeight, 380) + 10;
  const useAbove = below < needed && above > below;
  disclosure.dataset.placement = useAbove ? 'above' : 'below';
  panel.style.setProperty('--disclosure-max-height', `${Math.max(0, Math.floor((useAbove ? above : below) - 10))}px`);
}

function updateDashboardDisclosures() {
  for (const disclosure of document.querySelectorAll('.row-menu[open], #advanced-filters[open]')) {
    positionDashboardDisclosure(disclosure, disclosure.querySelector('summary'), disclosure.querySelector('.row-menu-items, .advanced-filter-fields'));
  }
}

$('advanced-filters').addEventListener('toggle', () => {
  if ($('advanced-filters').open) updateDashboardDisclosures();
});
$('dashboard-content').addEventListener('scroll', () => {
  resetGlassSpotlight();
  updateDashboardDisclosures();
}, { passive: true });

function resetGlassSpotlight() {
  if (glassHoverFrame !== null && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(glassHoverFrame);
  glassHoverFrame = null;
  glassHoverPoint = null;
  $('dashboard-view').dataset.glassHover = 'false';
}

function trackGlassSpotlight(event) {
  const shell = $('dashboard-view');
  const finePointer = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const reduceTransparency = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  const inContent = event.target?.closest?.('.app-main');
  if (shell.hidden || event.pointerType !== 'mouse' || !finePointer || reducedMotion() || reduceTransparency || inContent || typeof window.requestAnimationFrame !== 'function') {
    resetGlassSpotlight();
    return;
  }
  glassHoverPoint = { x: event.clientX, y: event.clientY };
  if (glassHoverFrame !== null) return;
  glassHoverFrame = window.requestAnimationFrame(() => {
    glassHoverFrame = null;
    if (!glassHoverPoint) return;
    const bounds = shell.getBoundingClientRect();
    shell.style.setProperty('--glass-pointer-x', `${Math.round(glassHoverPoint.x - bounds.left)}px`);
    shell.style.setProperty('--glass-pointer-y', `${Math.round(glassHoverPoint.y - bounds.top)}px`);
    shell.dataset.glassHover = 'true';
  });
}

$('dashboard-view').addEventListener('pointermove', trackGlassSpotlight, { passive: true });
$('dashboard-view').addEventListener('pointerleave', resetGlassSpotlight);
if (typeof window.addEventListener === 'function') {
  window.addEventListener('blur', resetGlassSpotlight);
  window.addEventListener('scroll', resetGlassSpotlight, { passive: true });
}
if (typeof window.matchMedia === 'function') {
  for (const query of ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(hover: hover) and (pointer: fine)']) {
    window.matchMedia(query).addEventListener?.('change', resetGlassSpotlight);
  }
}

function slideContent(node, direction, horizontal = false) {
  if (!direction || reducedMotion() || typeof node.animate !== 'function') return null;
  const translate = horizontal ? `translateX(${direction * 20}px)` : `translateY(${direction * 20}px)`;
  return node.animate([
    { transform: translate, opacity: 0.72 },
    { transform: horizontal ? 'translateX(0)' : 'translateY(0)', opacity: 1 },
  ], { duration: 210, easing: 'cubic-bezier(.2,.75,.25,1)' });
}

function animateListChange(direction) {
  if (listMotion) listMotion.cancel();
  const horizontal = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 800px)').matches;
  listMotion = slideContent($('activity-list'), direction, horizontal);
}

function setSidebarCollapsed(collapsed) {
  resetGlassSpotlight();
  sidebarCollapsed = Boolean(collapsed);
  $('dashboard-view').dataset.sidebarCollapsed = String(sidebarCollapsed);
  $('sidebar-toggle').setAttribute('aria-expanded', String(!sidebarCollapsed));
  $('sidebar-toggle').setAttribute('aria-label', sidebarCollapsed ? '展开侧栏' : '收起侧栏');
  updateSidebarInteractivity();
}
function updateSidebarInteractivity() {
  const mobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 800px)').matches;
  $('sidebar-menu').inert = sidebarCollapsed && mobile;
}
$('sidebar-toggle').addEventListener('click', () => setSidebarCollapsed(!sidebarCollapsed));
setSidebarCollapsed(false);
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('resize', () => {
  updateSidebarInteractivity();
  resetGlassSpotlight();
  updateDashboardDisclosures();
});

for (const mode of ['all', 'open', 'draft', 'ended']) $('quick-' + mode).addEventListener('click', () => setQuickFilter(mode));
$('activity-search').addEventListener('input', renderActivities);
$('close-workspace').addEventListener('click', closeWorkspace);
activityWorkspace.addEventListener('close', () => { if (workspaceActivity) closeWorkspace(); });
activityWorkspace.addEventListener('cancel', (event) => { event.preventDefault(); closeWorkspace(); });
$('workspace-edit').addEventListener('click', () => { if (workspaceActivity) openEditor(workspaceActivity); });
$('workspace-share').addEventListener('click', () => { if (workspaceActivity) openPromotion(workspaceActivity); });
$('workspace-publish').addEventListener('click', () => { if (workspaceActivity) handleActivityAction(workspaceActivity, 'publish', $('workspace-publish')); });
$('refresh-statistics').addEventListener('click', loadWorkspaceStatistics);
$('workspace-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-workspace-tab]');
  if (button && !button.disabled && workspaceActivity) openWorkspaceTab(workspaceActivity, button.dataset.workspaceTab);
});
$('workspace-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = Object.keys(workspacePanels).filter((key) => !$('tab-' + key).disabled);
  const current = tabs.indexOf(workspaceTab);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  event.preventDefault(); $('tab-' + tabs[next]).focus();
  if (workspaceActivity) openWorkspaceTab(workspaceActivity, tabs[next]);
});

if (document.addEventListener) document.addEventListener('click', (event) => {
  for (const menu of document.querySelectorAll('.row-menu[open]')) if (!menu.contains(event.target)) menu.open = false;
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault(); $('login-error').hidden = true; $('login-button').disabled = true;
  try {
    const user = await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(loginForm))) });
    loginForm.reset(); await showDashboard(user);
  } catch (error) { errorAt('login-error', error); } finally { $('login-button').disabled = false; }
});
$('logout-button').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); showLogin(); } catch (error) { errorAt('dashboard-error', error); }
});
$('next-activity').addEventListener('click', () => {
  const activity = allActivities.find((item) => String(item.id) === $('next-activity').dataset.id);
  if (activity) openWorkspaceTab(activity);
});
$('filter-form').addEventListener('submit', (event) => { event.preventDefault(); loadActivities(); });
$('reset-filter').addEventListener('click', () => setQuickFilter('all'));
function openEditor(activity = null) {
  if (editorMotion) { editorMotion.cancel(); editorMotion = null; }
  editingId = activity?.id || null; activityForm.reset(); $('editor-error').hidden = true;
  $('editor-title').textContent = activity ? '编辑活动' : '新建活动'; $('save-activity').textContent = activity ? '保存修改' : '保存草稿';
  if (activity) for (const field of activityForm.elements) {
    if (field.name && Object.hasOwn(activity, field.name)) field.value = field.type === 'datetime-local' ? activity[field.name].replace(' ', 'T').slice(0, 16) : activity[field.name] ?? '';
  }
  editor.showModal();
  $('editor-scroll').scrollTop = 0;
  $('activity-title').focus?.();
}
function closeEditor() {
  if (!editor.open || editorMotion) return;
  if (reducedMotion() || typeof editor.animate !== 'function') { editor.close(); return; }
  const motion = editor.animate([
    { opacity: 1, transform: 'translateY(0) scale(1)' },
    { opacity: 0, transform: 'translateY(8px) scale(.985)' },
  ], { duration: 110, easing: 'ease-in', fill: 'forwards' });
  editorMotion = motion;
  motion.finished.then(() => {
    if (editorMotion !== motion) return;
    if (editor.open) editor.close();
    editorMotion = null;
    motion.cancel();
  }).catch(() => {});
}
$('create-button').addEventListener('click', () => openEditor());
$('close-editor').addEventListener('click', closeEditor);
$('cancel-editor').addEventListener('click', closeEditor);
editor.addEventListener('cancel', (event) => { event.preventDefault(); closeEditor(); });
$('close-promotion').addEventListener('click', closePromotion);
promotion.addEventListener('cancel', (event) => { event.preventDefault(); closePromotion(); });
promotion.addEventListener('close', () => { if (!promotion.open) resetPromotion(); });
$('retry-promotion').addEventListener('click', () => { if (promotionActivity) openPromotion(promotionActivity); });
activityForm.addEventListener('submit', async (event) => {
  event.preventDefault(); $('editor-error').hidden = true; $('save-activity').disabled = true;
  const data = Object.fromEntries(new FormData(activityForm)); data.type_id = Number(data.type_id); data.capacity = Number(data.capacity);
  try {
    await api(`/api/admin/activities${editingId ? `/${editingId}` : ''}`, { method: editingId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    closeEditor(); showNotice(editingId ? '活动已更新，已有报名已保留。' : '草稿已保存，可在活动列表中发布。'); await loadActivities();
  } catch (error) { errorAt('editor-error', error); } finally { $('save-activity').disabled = false; }
});
function showNotice(message) { $('notice').textContent = message; $('notice').hidden = false; }

function resetPromotion() {
  promotionGeneration++;
  promotionActivity = null;
  $('promotion-content').hidden = true;
  $('promotion-loading').hidden = true;
  $('promotion-error').hidden = true;
  $('retry-promotion').hidden = true;
  $('promotion-message').hidden = true;
  $('promotion-registration').open = false;
  $('promotion-url').value = ''; $('registration-url').value = '';
  $('promotion-qr').removeAttribute('src');
  $('download-qr').removeAttribute('href'); $('open-publicity').removeAttribute('href');
}

function closePromotion() {
  resetPromotion();
  if (promotion.open) promotion.close();
}

async function openPromotion(activity) {
  resetPromotion();
  promotionActivity = activity;
  const generation = promotionGeneration;
  const session = authGeneration;
  const current = () => generation === promotionGeneration && session === authGeneration && promotion.open;
  $('promotion-activity').textContent = activity.title;
  $('promotion-qr').alt = `${activity.title}的宣传页二维码`;
  $('promotion-scroll').scrollTop = 0;
  if (!promotion.open) promotion.showModal();
  if (!activity.published_at) {
    errorAt('promotion-error', new Error('请先发布活动，再生成宣传页二维码。'));
    return;
  }
  $('promotion-loading').hidden = false;
  try {
    const data = await api(`/api/admin/activities/${activity.id}/promotion`);
    if (!current()) return;
    const origin = new URL(data.publicity_url);
    $('promotion-url').value = data.publicity_url;
    $('registration-url').value = data.registration_url;
    $('promotion-qr').src = data.qr_data_url;
    $('download-qr').href = data.qr_data_url;
    $('download-qr').download = `activity-${activity.id}-publicity-qr.png`;
    $('open-publicity').href = data.publicity_url;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    const tunnel = origin.protocol === 'https:' && origin.hostname.endsWith('.trycloudflare.com');
    $('local-link-warning').textContent = local
      ? '这个地址只能在本机打开，请用公网模式启动后重新生成二维码。'
      : tunnel ? '手机可用流量或 Wi-Fi 扫码。分享期间请保持电脑服务运行。'
        : '手机需能访问此地址。使用局域网地址时，请连接同一 Wi-Fi 或热点。';
    $('local-link-warning').hidden = false;
    $('promotion-content').hidden = false;
  } catch (error) {
    if (!current()) return;
    errorAt('promotion-error', error);
    $('retry-promotion').hidden = false;
  } finally { if (current()) $('promotion-loading').hidden = true; }
}

$('activity-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const activity = activities.find((item) => String(item.id) === button.dataset.id);
  if (!activity) return;
  const menu = button.closest('details');
  if (menu) menu.open = false;
  await handleActivityAction(activity, button.dataset.action, button);
});
async function handleActivityAction(activity, action, button) {
  if (action === 'manage') return openWorkspaceTab(activity, 'overview');
  if (action === 'edit') return openEditor(activity);
  if (action === 'roster') return openRoster(activity);
  if (action === 'checkin') return openCheckin(activity);
  if (action === 'attachments') return openAttachments(activity);
  if (action === 'promotion') return openPromotion(activity);
  const confirmation = { publish: '确认发布活动？发布后同学可通过宣传页查看活动。', withdraw: '确认撤回活动？报名入口将立即关闭，可编辑后重新发布。', cancel: '确认取消活动？此操作不能恢复，已有报名记录会保留。', delete: '确认删除该活动？活动将从列表和公开宣传页移除，已有报名记录会保留。' };
  if (confirmation[action] && !confirm(confirmation[action])) return;
  button.disabled = true; $('dashboard-error').hidden = true;
  try {
    await api(`/api/admin/activities/${activity.id}${action === 'delete' ? '' : `/${action}`}`, { method: action === 'delete' ? 'DELETE' : 'POST' });
    showNotice({ publish: '活动已发布，可以分享宣传页和二维码。', withdraw: '活动已撤回，报名入口已关闭。', cancel: '活动已取消，报名入口已关闭。', delete: '活动已删除。' }[action]); await loadActivities();
  } catch (error) { errorAt(activityWorkspace.open ? 'workspace-error' : 'dashboard-error', error); } finally { button.disabled = false; }
}
$('copy-link').addEventListener('click', async () => {
  const generation = promotionGeneration;
  const url = $('promotion-url').value;
  if (!url || !promotion.open) return;
  try {
    await navigator.clipboard.writeText(url);
    if (generation !== promotionGeneration || !promotion.open) return;
    $('promotion-message').textContent = '宣传页链接已复制';
  } catch {
    if (generation !== promotionGeneration || !promotion.open) return;
    $('promotion-url').focus(); $('promotion-url').select(); $('promotion-message').textContent = '已选中链接，请长按复制或按 Ctrl+C。';
  }
  $('promotion-message').hidden = false;
});

function clearCheckinTimers() {
  clearTimeout(checkinRefreshTimer);
  clearInterval(checkinCountdownTimer);
  checkinRefreshTimer = null;
  checkinCountdownTimer = null;
}

function closeCheckin() {
  clearCheckinTimers();
  checkinLoadRequest++;
  checkinActivity = null;
  hideWorkspacePanel(checkinDialog);
}

function updateCheckinCountdown() {
  const expiresAt = Date.parse($('checkin-qr').dataset.expiresAt || '');
  if (!Number.isFinite(expiresAt) || $('checkin-mode').value !== 'dynamic') {
    $('checkin-countdown').textContent = '静态签到码，不自动刷新';
    return;
  }
  const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  $('checkin-countdown').textContent = seconds
    ? `动态码将在 ${seconds} 秒后更新`
    : '正在更新动态码…';
}

function applyCheckinData(data, fillForm = true) {
  if (fillForm) {
    $('checkin-start').value = data.checkin_starts_at.replace(' ', 'T').slice(0, 16);
    $('checkin-end').value = data.checkin_ends_at.replace(' ', 'T').slice(0, 16);
    $('checkin-mode').value = data.mode;
  }
  $('checkin-dialog-subtitle').textContent = `${data.title} · ${data.configured ? '签到时段已设置' : '使用活动默认时段，请保存确认'}`;
  $('checkin-url').value = data.checkin_url;
  $('checkin-qr').src = data.qr_data_url;
  $('checkin-qr').dataset.expiresAt = data.token_expires_at || '';
  $('download-checkin-qr').href = data.qr_data_url;
  $('download-checkin-qr').download = `activity-${data.activity_id}-checkin-qr.png`;
  $('open-checkin-page').href = `/admin/activities/${data.activity_id}/checkin`;
  const origin = new URL(data.checkin_url);
  const tunnel = origin.protocol === 'https:' && origin.hostname.endsWith('.trycloudflare.com');
  $('checkin-network-note').textContent = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
    ? '当前链接仅本机可用。请配置手机可访问的 PUBLIC_BASE_URL 后重新生成。'
    : tunnel ? '公网通道已启用，手机可使用流量或 Wi-Fi 扫码。签到期间请保持电脑服务运行。'
      : `手机请连接电脑所在的同一 Wi-Fi 或热点后扫码。签到地址：${origin.origin}`;
  clearCheckinTimers();
  updateCheckinCountdown();
  if (data.mode === 'dynamic') {
    checkinCountdownTimer = setInterval(updateCheckinCountdown, 1000);
    const delay = Math.max(1000, Math.min(30000, Date.parse(data.token_expires_at) - Date.now() + 250));
    checkinRefreshTimer = setTimeout(() => loadCheckinSettings(data.activity_id, false), delay);
  }
}

async function loadCheckinSettings(activityId, fillForm = true) {
  const request = ++checkinLoadRequest;
  $('checkin-settings-error').hidden = true;
  try {
    const data = await api(`/api/admin/activities/${activityId}/checkin`);
    if (request !== checkinLoadRequest || !checkinActivity) return;
    applyCheckinData(data, fillForm);
  } catch (error) {
    if (request === checkinLoadRequest) errorAt('checkin-settings-error', error);
  }
}

function openCheckin(activity) {
  clearCheckinTimers();
  checkinActivity = activity;
  checkinLoadRequest++;
  $('checkin-dialog-title').textContent = `签到二维码 · ${activity.title}`;
  $('checkin-settings-error').hidden = true;
  $('checkin-message').hidden = true;
  $('checkin-qr').removeAttribute('src');
  $('checkin-url').value = '';
  openWorkspacePanel(activity, 'checkin');
  loadCheckinSettings(activity.id);
}

$('close-checkin').addEventListener('click', closeCheckin);
$('checkin-dialog').addEventListener('close', () => {
  clearCheckinTimers();
  checkinActivity = null;
  checkinLoadRequest++;
});
$('checkin-settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!checkinActivity) return;
  $('checkin-settings-error').hidden = true;
  $('checkin-message').hidden = true;
  $('save-checkin-settings').disabled = true;
  try {
    const data = await api(`/api/admin/activities/${checkinActivity.id}/checkin`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData($('checkin-settings-form')))),
    });
    applyCheckinData(data);
    $('checkin-message').textContent = '签到设置已保存';
    $('checkin-message').hidden = false;
  } catch (error) {
    errorAt('checkin-settings-error', error);
  } finally {
    $('save-checkin-settings').disabled = false;
  }
});
$('copy-checkin-link').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('checkin-url').value);
    $('checkin-message').textContent = '签到链接已复制';
  } catch {
    $('checkin-url').focus();
    $('checkin-url').select();
    $('checkin-message').textContent = '已选中链接，请按 Ctrl+C 复制';
  }
  $('checkin-message').hidden = false;
});

function updateRosterExports() {
  const disabled = !rosterActivity || !rosterLoadedFilters || rosterLoading || rosterExporting;
  $('export-active').disabled = disabled;
  $('export-filtered').disabled = disabled;
}
function invalidateRoster() {
  rosterGeneration++;
  rosterRequest++;
  rosterActivity = null;
  rosterLoadedFilters = null;
  rosterLoading = false;
  rosterExporting = false;
  updateRosterExports();
}
function closeRoster() {
  invalidateRoster();
  hideWorkspacePanel(rosterDialog);
}
function openRoster(activity) {
  invalidateRoster();
  rosterActivity = activity;
  $('roster-title').textContent = `报名名单 · ${activity.title}`;
  $('roster-subtitle').textContent = `${activity.type_name} · 名额 ${activity.capacity} 人 · 报名截止 ${dateLabel(activity.registration_deadline)}`;
  $('roster-filter').reset();
  $('roster-error').hidden = true;
  $('roster-export-error').hidden = true;
  $('roster-export-scope').textContent = '加载名单后可导出。';
  $('export-active').textContent = '导出全部有效报名';
  $('export-filtered').textContent = '导出当前筛选名单';
  for (const id of ['active', 'checked', 'pending', 'cancelled', 'remaining', 'rate']) $('roster-' + id).textContent = '—';
  $('roster-body').replaceChildren();
  $('roster-empty').hidden = true;
  openWorkspacePanel(activity, 'roster');
  loadRoster();
}
async function loadRoster() {
  if (!rosterActivity) return;
  const request = ++rosterRequest;
  const query = new URLSearchParams();
  const status = $('roster-status').value || 'all';
  if (status !== 'all') query.set('status', status);
  const keyword = $('roster-keyword').value.trim();
  if (keyword) query.set('keyword', keyword);
  rosterLoading = true;
  updateRosterExports();
  $('roster-loading').hidden = false;
  $('roster-body').setAttribute('aria-busy', 'true');
  $('roster-error').hidden = true;
  try {
    const data = await api(`/api/admin/activities/${rosterActivity.id}/registrations?${query}`);
    if (request !== rosterRequest) return;
    $('roster-active').textContent = data.summary.active;
    $('roster-checked').textContent = data.summary.checked_in;
    $('roster-pending').textContent = data.summary.checked_out;
    $('roster-cancelled').textContent = data.summary.cancelled;
    $('roster-remaining').textContent = `${data.summary.remaining} / ${data.summary.capacity}`;
    $('roster-rate').textContent = data.summary.active > 0 ? `${Number((data.summary.checked_in / data.summary.active * 100).toFixed(1))}%` : '0%';
    const body = $('roster-body'); body.replaceChildren();
    for (const item of data.items) {
      const row = document.createElement('tr');
      if (item.status !== 'active') row.className = 'is-cancelled';
      row.append(
        element('td', 'mono', `#${item.id}`), element('td', '', item.participant_name),
        element('td', 'mono', item.phone), element('td', 'mono', item.student_no || '—'),
        element('td', '', item.college), element('td', 'mono', dateLabel(item.registered_at)),
        element('td', '', item.status === 'active' ? '有效' : '已取消'),
        element('td', '', item.status !== 'active' ? '—' : { present: '已签到', late: '迟到', absent: '缺勤', pending: '未签到' }[item.attendance_status] || (item.checked_in_at ? '已签到' : '未签到')),
      );
      body.append(row);
    }
    $('roster-empty').hidden = data.items.length > 0;
    rosterLoadedFilters = { status, keyword };
    $('roster-export-scope').textContent = `当前筛选导出依据最近成功加载的名单：${{ all: '全部状态', active: '有效报名', cancelled: '已取消报名' }[status]}${keyword ? `；关键词「${keyword}」` : '；无关键词'}。全部有效报名导出不受筛选影响。`;
  } catch (error) {
    if (request !== rosterRequest) return;
    errorAt('roster-error', error);
    $('roster-empty').hidden = true;
  } finally {
    if (request === rosterRequest) {
      rosterLoading = false;
      $('roster-loading').hidden = true;
      $('roster-body').removeAttribute('aria-busy');
      updateRosterExports();
    }
  }
}
async function exportRoster(activeOnly) {
  if (!rosterActivity || !rosterLoadedFilters || rosterLoading || rosterExporting) return;
  const generation = rosterGeneration;
  const activityId = rosterActivity.id;
  const current = () => generation === rosterGeneration && rosterDialog.open && rosterActivity?.id === activityId;
  const query = new URLSearchParams(activeOnly ? { status: 'active' } : { ...rosterLoadedFilters });
  if (!query.get('keyword')) query.delete('keyword');
  const button = $(activeOnly ? 'export-active' : 'export-filtered');
  const label = button.textContent;
  rosterExporting = true;
  updateRosterExports();
  button.textContent = '正在导出…';
  $('roster-export-error').hidden = true;
  try {
    await downloadFile(`/api/admin/activities/${activityId}/registrations/export?${query}`, `activity-${activityId}-registrations.csv`, current);
  } catch (error) {
    if (current()) errorAt('roster-export-error', error);
  } finally {
    if (current()) {
      rosterExporting = false;
      button.textContent = label;
      updateRosterExports();
    }
  }
}
$('export-active').addEventListener('click', () => exportRoster(true));
$('export-filtered').addEventListener('click', () => exportRoster(false));
$('close-roster').addEventListener('click', closeRoster);
rosterDialog.addEventListener('cancel', (event) => { event.preventDefault(); closeRoster(); });
rosterDialog.addEventListener('close', () => { if (!rosterDialog.open) invalidateRoster(); });
$('roster-filter').addEventListener('submit', (event) => { event.preventDefault(); loadRoster(); });
$('roster-status').addEventListener('change', loadRoster);
function updateAttachmentControls() {
  $('upload-attachment').disabled = !attachmentActivity || attachmentUploading;
  $('attachment-file').disabled = attachmentUploading;
  $('upload-attachment').textContent = attachmentUploading ? '正在上传…' : '上传附件';
  $('refresh-attachments').disabled = !attachmentActivity || attachmentLoading || attachmentUploading;
  $('attachments-loading').hidden = !attachmentLoading;
  $('admin-attachment-list').setAttribute('aria-busy', String(attachmentLoading));
}
function invalidateAttachments() {
  attachmentGeneration++;
  attachmentRequest++;
  attachmentActivity = null;
  attachmentItems = [];
  attachmentLoading = false;
  attachmentUploading = false;
  updateAttachmentControls();
}
function closeAttachments() {
  invalidateAttachments();
  hideWorkspacePanel(attachmentsDialog);
}
function openAttachments(activity) {
  invalidateAttachments();
  attachmentActivity = activity;
  $('attachments-title').textContent = `附件管理 · ${activity.title}`;
  $('attachment-form').reset();
  $('attachments-error').hidden = true;
  $('attachments-message').hidden = true;
  $('attachments-empty').hidden = true;
  $('admin-attachment-list').replaceChildren();
  updateAttachmentControls();
  openWorkspacePanel(activity, 'attachments');
  loadAttachments();
}
function renderAttachments() {
  const list = $('admin-attachment-list');
  list.replaceChildren();
  for (const item of attachmentItems) {
    const row = element('li', 'admin-attachment-row');
    const info = element('div', 'attachment-info');
    const size = item.size_bytes >= 1024 * 1024 ? `${(item.size_bytes / (1024 * 1024)).toFixed(2)} MiB` : `${Math.ceil(item.size_bytes / 1024)} KiB`;
    info.append(element('span', 'attachment-filename', item.filename), element('small', '', `${size} · ${item.mime_type}`));
    const button = element('button', 'secondary', '下载');
    button.type = 'button';
    button.dataset.attachmentId = item.id;
    button.setAttribute('aria-label', `下载 ${item.filename}`);
    row.append(info, button);
    list.append(row);
  }
  $('attachments-empty').hidden = attachmentItems.length > 0;
}
async function loadAttachments() {
  if (!attachmentActivity) return;
  const request = ++attachmentRequest;
  attachmentLoading = true;
  updateAttachmentControls();
  $('attachments-error').hidden = true;
  try {
    const data = await api(`/api/admin/activities/${attachmentActivity.id}/attachments`);
    if (request !== attachmentRequest || !attachmentsDialog.open) return;
    attachmentItems = data.items;
    renderAttachments();
  } catch (error) {
    if (request === attachmentRequest && attachmentsDialog.open) errorAt('attachments-error', error);
  } finally {
    if (request === attachmentRequest) {
      attachmentLoading = false;
      updateAttachmentControls();
    }
  }
}
$('attachment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!attachmentActivity || attachmentUploading) return;
  $('attachments-error').hidden = true;
  $('attachments-message').hidden = true;
  const file = $('attachment-file').files[0];
  if (!file) return errorAt('attachments-error', new Error('请先选择附件。'));
  if (file.size > 10 * 1024 * 1024) return errorAt('attachments-error', new Error('文件大小不能超过 10 MiB。'));
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name) || (file.type && !['application/pdf', 'image/png', 'image/jpeg'].includes(file.type))) {
    return errorAt('attachments-error', new Error('仅支持 PDF、PNG、JPEG 文件。'));
  }
  const generation = attachmentGeneration;
  const activityId = attachmentActivity.id;
  const current = () => generation === attachmentGeneration && attachmentsDialog.open && attachmentActivity?.id === activityId;
  const form = new FormData();
  form.append('file', file);
  attachmentUploading = true;
  updateAttachmentControls();
  try {
    const uploaded = await api(`/api/admin/activities/${activityId}/attachments`, { method: 'POST', body: form });
    if (!current()) return;
    // Ignore a list requested before the upload completed; it may lack the new file.
    attachmentRequest++;
    attachmentLoading = false;
    attachmentItems = [uploaded, ...attachmentItems.filter((item) => item.id !== uploaded.id)];
    renderAttachments();
    $('attachment-form').reset();
    $('attachments-message').textContent = `「${uploaded.filename}」上传成功。`;
    $('attachments-message').hidden = false;
    await loadAttachments();
  } catch (error) {
    if (current()) errorAt('attachments-error', error);
  } finally {
    if (current()) {
      attachmentUploading = false;
      updateAttachmentControls();
    }
  }
});
$('admin-attachment-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-attachment-id]');
  if (!button || button.disabled || !attachmentActivity) return;
  const item = attachmentItems.find((attachment) => String(attachment.id) === button.dataset.attachmentId);
  if (!item) return;
  const generation = attachmentGeneration;
  const activityId = attachmentActivity.id;
  const current = () => generation === attachmentGeneration && attachmentsDialog.open && attachmentActivity?.id === activityId;
  button.disabled = true;
  button.textContent = '下载中…';
  $('attachments-error').hidden = true;
  try {
    await downloadFile(`/api/admin/activities/${activityId}/attachments/${item.id}/download`, item.filename, current);
  } catch (error) {
    if (current()) errorAt('attachments-error', error);
  } finally {
    if (current()) { button.disabled = false; button.textContent = '下载'; }
  }
});
$('refresh-attachments').addEventListener('click', loadAttachments);
$('close-attachments').addEventListener('click', closeAttachments);
attachmentsDialog.addEventListener('cancel', (event) => { event.preventDefault(); closeAttachments(); });
attachmentsDialog.addEventListener('close', () => { if (!attachmentsDialog.open) invalidateAttachments(); });
api('/api/auth/me').then(showDashboard).catch(showLogin);
