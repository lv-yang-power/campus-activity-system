const $ = (id) => document.getElementById(id);
const loginForm = $('login-form');
const editor = $('activity-dialog');
const activityForm = $('activity-form');
const promotion = $('promotion-dialog');
const rosterDialog = $('roster-dialog');
const checkinDialog = $('checkin-dialog');
let activities = [];
let editingId = null;
let listRequest = 0;
let rosterActivity = null;
let rosterRequest = 0;
let checkinActivity = null;
let checkinLoadRequest = 0;
let checkinRefreshTimer = null;
let checkinCountdownTimer = null;
const labels = { draft: '草稿', published: '已发布', withdrawn: '已撤回', cancelled: '已取消', registration_open: '报名开放中', registration_closed: '报名已截止', ongoing: '进行中', ended: '已结束' };

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !path.endsWith('/login')) showLogin();
    throw new Error(body.message || '请求失败');
  }
  return body.data;
}
function errorAt(id, error) { $(id).textContent = error.message; $(id).hidden = false; }
function showLogin() {
  listRequest++; rosterRequest++; editor.close(); promotion.close(); rosterDialog.close();
  closeCheckin();
  $('loading').hidden = true; $('dashboard-view').hidden = true; $('auth-layout').hidden = false; $('login-view').hidden = false;
}
async function showDashboard(user) {
  $('display-name').textContent = user.username;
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
async function loadActivities() {
  const request = ++listRequest;
  $('dashboard-error').hidden = true; $('activity-list').setAttribute('aria-busy', 'true');
  const query = new URLSearchParams();
  for (const [key, value] of new FormData($('filter-form'))) if (value) query.set(key, value);
  try {
    const data = await api(`/api/admin/activities?${query}`);
    if (request !== listRequest) return;
    activities = data.items;
    $('total-count').textContent = data.total;
    $('open-count').textContent = activities.filter((a) => a.registration.open).length;
    $('registration-count').textContent = activities.reduce((sum, a) => sum + a.registration_count, 0);
    const list = $('activity-list'); list.replaceChildren();
    if (!activities.length) {
      const empty = element('div', 'empty-state');
      empty.append(element('span', 'empty-symbol', '↗'), element('h3', '', '下一场精彩，从这里开始'), element('p', 'muted', '暂无符合条件的活动。新建活动或调整筛选条件。')); list.append(empty);
    }
    for (const activity of activities) {
      const card = element('article', 'activity-card'); const top = element('div', 'activity-card-top');
      top.append(element('span', 'type-label', activity.type_name), element('span', `badge badge-${activity.phase}`, labels[activity.phase]));
      card.append(top, element('h3', '', activity.title), element('p', 'activity-excerpt', activity.description));
      const details = element('dl', 'activity-details');
      for (const [label, value] of [['开始', dateLabel(activity.starts_at)], ['地点', activity.location], ['报名', `${activity.registration_count} / ${activity.capacity} 人`], ['发布', dateLabel(activity.published_at)]]) details.append(element('dt', '', label), element('dd', '', value));
      card.append(details);
      const actions = element('div', 'card-actions');
      const notStarted = Date.now() < Date.parse(activity.starts_at.replace(' ', 'T') + '+08:00');
      const action = (key, text, danger = false) => {
        const button = element('button', `small-button${danger ? ' danger' : ''}`, text);
        button.type = 'button'; button.dataset.action = key; button.dataset.id = activity.id; actions.append(button);
      };
      if (notStarted && activity.status !== 'cancelled') action('edit', '编辑');
      if (notStarted && ['draft', 'withdrawn'].includes(activity.status)) action('publish', activity.status === 'withdrawn' ? '重新发布' : '发布');
      if (activity.published_at) action('promotion', '宣传 / 二维码');
      if (activity.published_at) action('checkin', '签到二维码');
      action('roster', `报名名单 ${activity.registration_count}/${activity.capacity}`);
      if (notStarted && activity.status === 'published') action('withdraw', '撤回');
      if (activity.status !== 'cancelled' && Date.now() < Date.parse(activity.ends_at.replace(' ', 'T') + '+08:00')) action('cancel', '取消活动', true);
      if (notStarted) action('delete', '删除', true);
      card.append(actions); list.append(card);
    }
  } catch (error) {
    if (request !== listRequest) return;
    errorAt('dashboard-error', error); $('activity-list').replaceChildren(element('p', 'muted', '活动加载失败，请重新筛选或刷新页面。'));
  } finally { if (request === listRequest) $('activity-list').removeAttribute('aria-busy'); }
}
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
$('filter-form').addEventListener('submit', (event) => { event.preventDefault(); loadActivities(); });
$('reset-filter').addEventListener('click', () => { $('filter-form').reset(); loadActivities(); });
function openEditor(activity = null) {
  editingId = activity?.id || null; activityForm.reset(); $('editor-error').hidden = true;
  $('editor-title').textContent = activity ? '编辑活动' : '新建活动'; $('save-activity').textContent = activity ? '保存修改' : '保存草稿';
  if (activity) for (const field of activityForm.elements) {
    if (field.name && Object.hasOwn(activity, field.name)) field.value = field.type === 'datetime-local' ? activity[field.name].replace(' ', 'T').slice(0, 16) : activity[field.name] ?? '';
  }
  editor.showModal();
}
$('create-button').addEventListener('click', () => openEditor());
$('close-editor').addEventListener('click', () => editor.close());
$('cancel-editor').addEventListener('click', () => editor.close());
$('close-promotion').addEventListener('click', () => promotion.close());
activityForm.addEventListener('submit', async (event) => {
  event.preventDefault(); $('editor-error').hidden = true; $('save-activity').disabled = true;
  const data = Object.fromEntries(new FormData(activityForm)); data.type_id = Number(data.type_id); data.capacity = Number(data.capacity);
  try {
    await api(`/api/admin/activities${editingId ? `/${editingId}` : ''}`, { method: editingId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    editor.close(); showNotice(editingId ? '活动已更新，已有报名已保留。' : '草稿已保存，可在活动列表中发布。'); await loadActivities();
  } catch (error) { errorAt('editor-error', error); } finally { $('save-activity').disabled = false; }
});
function showNotice(message) { $('notice').textContent = message; $('notice').hidden = false; }
$('activity-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]'); if (!button) return;
  const activity = activities.find((a) => String(a.id) === button.dataset.id); if (!activity) return;
  const action = button.dataset.action; if (action === 'edit') return openEditor(activity);
  if (action === 'roster') return openRoster(activity);
  if (action === 'checkin') return openCheckin(activity);
  const confirmation = { publish: '确认发布活动？发布后同学可通过宣传页查看活动。', withdraw: '确认撤回活动？报名入口将立即关闭，可编辑后重新发布。', cancel: '确认取消活动？此操作不能恢复，已有报名记录会保留。', delete: '确认删除该活动？活动将从列表和公开宣传页移除，已有报名记录会保留。' };
  if (confirmation[action] && !confirm(confirmation[action])) return;
  button.disabled = true; $('dashboard-error').hidden = true;
  try {
    if (action === 'promotion') {
      const data = await api(`/api/admin/activities/${activity.id}/promotion`);
      $('promotion-url').value = data.publicity_url; $('registration-url').value = data.registration_url; $('promotion-qr').src = data.qr_data_url; $('download-qr').href = data.qr_data_url;
      $('download-qr').download = `activity-${activity.id}-qr.png`; $('open-publicity').href = data.publicity_url;
      $('local-link-warning').hidden = !['localhost', '127.0.0.1', '[::1]'].includes(new URL(data.publicity_url).hostname);
      $('promotion-message').hidden = true; promotion.showModal();
    } else {
      await api(`/api/admin/activities/${activity.id}${action === 'delete' ? '' : `/${action}`}`, { method: action === 'delete' ? 'DELETE' : 'POST' });
      showNotice({ publish: '活动已发布，可以分享宣传页和二维码。', withdraw: '活动已撤回，报名入口已关闭。', cancel: '活动已取消，报名入口已关闭。', delete: '活动已删除。' }[action]); await loadActivities();
    }
  } catch (error) { errorAt('dashboard-error', error); } finally { button.disabled = false; }
});
$('copy-link').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('promotion-url').value); $('promotion-message').textContent = '链接已复制'; }
  catch { $('promotion-url').focus(); $('promotion-url').select(); $('promotion-message').textContent = '已选中链接，请长按复制或按 Ctrl+C。'; }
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
  if (checkinDialog.open) checkinDialog.close();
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
  $('open-checkin-page').href = data.checkin_url;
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
  checkinDialog.showModal();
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

function openRoster(activity) {
  rosterActivity = activity;
  rosterRequest++;
  $('roster-title').textContent = `报名名单 · ${activity.title}`;
  $('roster-subtitle').textContent = `${activity.type_name} · 名额 ${activity.capacity} 人 · 报名截止 ${dateLabel(activity.registration_deadline)}`;
  $('roster-filter').reset();
  $('roster-error').hidden = true;
  $('roster-body').replaceChildren();
  $('roster-empty').hidden = true;
  rosterDialog.showModal();
  loadRoster();
}
async function loadRoster() {
  if (!rosterActivity) return;
  const request = ++rosterRequest;
  const query = new URLSearchParams();
  if ($('roster-status').value && $('roster-status').value !== 'all') query.set('status', $('roster-status').value);
  const keyword = $('roster-keyword').value.trim();
  if (keyword) query.set('keyword', keyword);
  $('roster-error').hidden = true;
  try {
    const data = await api(`/api/admin/activities/${rosterActivity.id}/registrations?${query}`);
    if (request !== rosterRequest) return;
    $('roster-active').textContent = data.summary.active;
    $('roster-checked').textContent = data.summary.checked_in;
    $('roster-pending').textContent = data.summary.checked_out;
    $('roster-cancelled').textContent = data.summary.cancelled;
    $('roster-remaining').textContent = `${data.summary.remaining} / ${data.summary.capacity}`;
    const body = $('roster-body'); body.replaceChildren();
    for (const item of data.items) {
      const row = document.createElement('tr');
      if (item.status !== 'active') row.className = 'is-cancelled';
      row.append(
        element('td', 'mono', `#${item.id}`), element('td', '', item.participant_name),
        element('td', 'mono', item.phone), element('td', 'mono', item.student_no || '—'),
        element('td', '', item.college), element('td', 'mono', dateLabel(item.registered_at)),
        element('td', '', item.status === 'active' ? '有效' : '已取消'),
        element('td', '', item.status !== 'active' ? '—' : item.checked_in_at ? '已签到' : '未签到'),
      );
      body.append(row);
    }
    $('roster-empty').hidden = data.items.length > 0;
  } catch (error) {
    if (request !== rosterRequest) return;
    errorAt('roster-error', error);
    $('roster-empty').hidden = true;
  }
}
$('close-roster').addEventListener('click', () => rosterDialog.close());
$('roster-filter').addEventListener('submit', (event) => { event.preventDefault(); loadRoster(); });
$('roster-status').addEventListener('change', loadRoster);
api('/api/auth/me').then(showDashboard).catch(showLogin);
