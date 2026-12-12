const $ = (id) => document.getElementById(id);
const activityId = location.pathname.split('/')[3];
const base = `/api/admin/activities/${encodeURIComponent(activityId)}`;
const statusLabels = { pending: '未标记', present: '已签到', late: '迟到', absent: '缺勤' };
let settings = null;
let currentView = 'code';
let qrTimer, countdownTimer, rosterTimer;
let qrVersion = 0, rosterVersion = 0;
let savingAttendance = false, rosterLoading = false;
let authLost = false;
let lastItems = '';
const dateLabel = (v) => v ? v.slice(0, 16).replace('T', ' ') : '—';

function message(id, text) { $(id).textContent = text; $(id).hidden = !text; }
async function request(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
  let body;
  try { body = await response.json(); } catch { throw new Error('服务返回异常，请稍后重试'); }
  if (!response.ok) {
    if ([401, 403].includes(response.status)) {
      authLost = true; qrVersion++; rosterVersion++;
      clearTimeout(qrTimer); clearInterval(countdownTimer); clearInterval(rosterTimer);
      $('attendance-app').hidden = true; $('attendance-qr').removeAttribute('src'); $('attendance-body').replaceChildren();
      message('attendance-error-text', body.message || '请返回管理端重新登录'); $('attendance-error').hidden = false;
    }
    throw new Error(body.message || '请求失败');
  }
  return body.data;
}
function renderCountdown() {
  if (!settings) return;
  const seconds = Math.max(0, Math.ceil((Date.parse(settings.token_expires_at) - Date.now()) / 1000));
  $('attendance-countdown').textContent = settings.mode === 'dynamic'
    ? seconds > 0 ? `动态码 · ${seconds} 秒后更新` : '正在更新动态码…'
    : '静态签到码 · 在设置的签到时段内有效';
}
function applySettings(data, fillForm) {
  settings = data;
  $('attendance-title').textContent = `${data.title} · 签到管理`;
  $('attendance-subtitle').textContent = `${data.location || '未设置地点'} · ${dateLabel(data.starts_at)} 至 ${dateLabel(data.ends_at)}`;
  $('attendance-gate').textContent = data.open ? '签到开放中' : data.reason || '签到未开放';
  $('attendance-gate').className = `badge ${data.open ? 'badge-registration_open' : 'badge-registration_closed'}`;
  $('attendance-unavailable').hidden = data.activity_status === 'published';
  if (fillForm) {
    $('attendance-start').value = data.checkin_starts_at.replace(' ', 'T').slice(0, 16);
    $('attendance-end').value = data.checkin_ends_at.replace(' ', 'T').slice(0, 16);
    $('attendance-mode').value = data.mode;
  }
  $('attendance-time').textContent = data.configured ? '签到时段已设置，可随时调整。' : '当前使用活动默认时间，请保存确认签到时段。';
  $('attendance-qr').src = data.qr_data_url; $('attendance-qr').hidden = false;
  $('attendance-url').value = data.checkin_url;
  $('attendance-download').href = data.qr_data_url;
  $('attendance-download').download = `activity-${activityId}-checkin-qr.png`;
  $('attendance-participant').href = data.checkin_url;
  const origin = new URL(data.checkin_url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  const tunnel = origin.protocol === 'https:' && origin.hostname.endsWith('.trycloudflare.com');
  $('attendance-network').textContent = loopback
    ? '此链接仅本机可用。请设置手机可访问的 PUBLIC_BASE_URL 后重新生成。'
    : tunnel ? '公网通道已启用，手机可使用流量或 Wi-Fi 扫码。签到期间请保持电脑服务运行。'
      : `扫码地址：${origin.origin}。局域网演示时，手机和电脑需连接同一 Wi-Fi，也可以让电脑连接手机热点；不同网络需使用公网地址。`;
  message('attendance-qr-error', '');
  clearTimeout(qrTimer); clearInterval(countdownTimer);
  renderCountdown();
  if (data.mode === 'dynamic') countdownTimer = setInterval(renderCountdown, 1000);
  const delay = data.mode === 'dynamic' ? Math.max(1000, Math.min(30000, Date.parse(data.token_expires_at) - Date.now() + 100)) : 15000;
  qrTimer = setTimeout(() => loadSettings(false), delay);
}
async function loadSettings(fillForm = false) {
  const version = ++qrVersion;
  try {
    const data = await request(`${base}/checkin`);
    if (version !== qrVersion || authLost) return;
    applySettings(data, fillForm);
    $('attendance-app').hidden = false; $('attendance-error').hidden = true;
  } catch (error) {
    if (version !== qrVersion) return;
    if (!settings) { message('attendance-error-text', error.message); $('attendance-error').hidden = false; }
    else message('attendance-qr-error', error.message);
    if (!settings || settings.mode === 'dynamic' && Date.parse(settings.token_expires_at) <= Date.now()) {
      $('attendance-qr').hidden = true; $('attendance-download').removeAttribute('href'); $('attendance-participant').removeAttribute('href');
    }
    if (!$('attendance-app').hidden) qrTimer = setTimeout(() => loadSettings(false), 5000);
  } finally { $('attendance-loading').hidden = true; }
}
function node(tag, className, text) {
  const el = document.createElement(tag); el.className = className; el.textContent = text; return el;
}
function renderRoster(items) {
  const focused = document.activeElement?.dataset;
  const focusId = focused?.registrationId, focusStatus = focused?.status;
  const body = $('attendance-body'); body.replaceChildren();
  for (const item of items) {
    const row = document.createElement('tr');
    const person = node('td', 'attendance-person', ''); person.dataset.label = '参与者';
    person.append(node('strong', '', item.participant_name), node('span', 'muted', item.student_no || '未填学号'));
    const contact = node('td', 'attendance-contact', ''); contact.dataset.label = '联系信息';
    contact.append(node('span', '', item.phone), node('span', 'muted', item.college || '未填学院'));
    const status = node('td', '', ''); status.dataset.label = '出勤状态';
    status.append(node('span', `attendance-status attendance-${item.attendance_status}`, statusLabels[item.attendance_status]));
    const time = node('td', 'attendance-arrival', dateLabel(item.checked_in_at)); time.dataset.label = '签到时间';
    const actions = node('td', '', ''); actions.dataset.label = '操作';
    const group = node('div', 'attendance-row-actions', '');
    for (const [value, label] of [['present', '签到'], ['late', '迟到'], ['absent', '缺勤'], ...(item.attendance_status === 'pending' ? [] : [['pending', '撤销']])]) {
      const button = node('button', `attendance-action attendance-action-${value}`, label);
      button.type = 'button'; button.dataset.registrationId = String(item.id); button.dataset.status = value;
      button.setAttribute('aria-label', `${label}：${item.participant_name}`);
      button.setAttribute('aria-pressed', String(item.attendance_status === value));
      button.disabled = savingAttendance || settings?.activity_status !== 'published' || item.attendance_status === value;
      group.append(button);
    }
    actions.append(group); row.append(person, contact, status, time, actions); body.append(row);
  }
  $('attendance-empty').hidden = items.length > 0;
  if (focusId && currentView === 'roster') {
    const target = [...body.querySelectorAll('button')].find((el) => el.dataset.registrationId === focusId && el.dataset.status === focusStatus && !el.disabled);
    (target || $('attendance-roster-title')).focus({ preventScroll: true });
  }
}
async function loadRoster({ quiet = false } = {}) {
  const version = ++rosterVersion;
  const query = new URLSearchParams({ status: 'active', attendance: $('attendance-filter-status').value, keyword: $('attendance-keyword').value.trim() });
  rosterLoading = true;
  if (!quiet) $('attendance-roster-loading').hidden = false;
  $('attendance-body').setAttribute('aria-busy', 'true');
  try {
    const data = await request(`${base}/registrations?${query}`);
    if (version !== rosterVersion || authLost) return;
    const s = data.summary;
    $('attendance-summary').textContent = `有效报名 ${s.active} 人 · 已到场 ${s.checked_in} 人（迟到 ${s.late} 人）· 缺勤 ${s.absent} 人 · 未标记 ${s.pending} 人`;
    const fingerprint = JSON.stringify(data.items);
    if (!quiet || fingerprint !== lastItems) renderRoster(data.items);
    lastItems = fingerprint;
    message('attendance-roster-error', '');
  } catch (error) {
    if (version === rosterVersion) message('attendance-roster-error', error.message);
  } finally {
    if (version === rosterVersion) { rosterLoading = false; $('attendance-roster-loading').hidden = true; $('attendance-body').removeAttribute('aria-busy'); }
  }
}
function showView(view) {
  currentView = view;
  for (const key of ['code', 'roster']) {
    $(`attendance-${key}-panel`).hidden = key !== view;
    $(`attendance-tab-${key}`).setAttribute('aria-selected', String(key === view));
    $(`attendance-tab-${key}`).tabIndex = key === view ? 0 : -1;
  }
  if (view === 'roster') loadRoster();
}
$('attendance-tabs').addEventListener('click', (event) => { const tab = event.target.closest('button[data-view]'); if (tab) showView(tab.dataset.view); });
$('attendance-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault(); const view = event.key === 'Home' ? 'code' : event.key === 'End' ? 'roster' : currentView === 'code' ? 'roster' : 'code';
  showView(view); $(`attendance-tab-${view}`).focus();
});
$('attendance-settings-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const version = ++qrVersion; clearTimeout(qrTimer);
  $('attendance-save').disabled = true; message('attendance-settings-error', '');
  try {
    const data = await request(`${base}/checkin`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(event.target))) });
    if (version === qrVersion) { applySettings(data, true); $('attendance-time').textContent = '签到设置已保存'; }
  } catch (error) { message('attendance-settings-error', error.message); if (settings) qrTimer = setTimeout(() => loadSettings(false), 1000); }
  finally { $('attendance-save').disabled = false; }
});
$('attendance-body').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-registration-id]');
  if (!button || button.disabled || savingAttendance) return;
  savingAttendance = true; rosterVersion++;
  const buttons = [...$('attendance-body').querySelectorAll('button')];
  const disabledStates = buttons.map((el) => el.disabled); buttons.forEach((el) => { el.disabled = true; });
  message('attendance-notice', ''); message('attendance-roster-error', '');
  let failure = '';
  try {
    await request(`${base}/registrations/${encodeURIComponent(button.dataset.registrationId)}/attendance`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: button.dataset.status }) });
    message('attendance-notice', button.dataset.status === 'pending' ? '已撤销，恢复为未标记' : `已保存为${statusLabels[button.dataset.status]}`);
  } catch (error) { failure = error.message; message('attendance-notice', ''); }
  finally {
    savingAttendance = false; buttons.forEach((el, i) => { el.disabled = disabledStates[i]; });
    await loadRoster();
    if (failure) message('attendance-roster-error', failure);
  }
});
$('attendance-filter').addEventListener('submit', (event) => { event.preventDefault(); loadRoster(); });
$('attendance-filter-status').addEventListener('change', () => loadRoster());
$('attendance-refresh-roster').addEventListener('click', () => loadRoster());
$('attendance-refresh-code').addEventListener('click', () => loadSettings(false));
$('attendance-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('attendance-url').value); message('attendance-qr-error', ''); $('attendance-countdown').textContent = '签到链接已复制'; }
  catch { $('attendance-url').focus(); $('attendance-url').select(); $('attendance-countdown').textContent = '已选中链接，请按 Ctrl+C 或长按复制'; }
});
$('attendance-retry').addEventListener('click', () => initialize());
async function initialize() {
  authLost = false;
  await loadSettings(true);
  if (!$('attendance-app').hidden) {
    showView(location.hash === '#roster' ? 'roster' : 'code');
    clearInterval(rosterTimer);
    rosterTimer = setInterval(() => { if (currentView === 'roster' && !savingAttendance && !rosterLoading && !document.hidden) loadRoster({ quiet: true }); }, 15000);
  }
}
window.addEventListener('pagehide', () => { qrVersion++; rosterVersion++; clearTimeout(qrTimer); clearInterval(countdownTimer); clearInterval(rosterTimer); });
initialize();
