const $ = (id) => document.getElementById(id);
const activityId = location.pathname.split('/')[2];
const token = new URLSearchParams(location.search).get('token');
const form = $('checkin-form');
let checkinState = null;
let refreshTimer;

function dateLabel(value) {
  return value ? value.slice(0, 16).replace('T', ' ') : '—';
}

async function request(path, options = {}) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || '请求失败');
  return body.data;
}

function showMessage(text, kind = 'error') {
  $('checkin-message').textContent = text;
  $('checkin-message').className = kind === 'success' ? 'success' : 'error';
  $('checkin-message').hidden = false;
}

function applyState(state) {
  checkinState = state;
  $('checkin-title').textContent = state.title;
  $('checkin-event-time').textContent = `${dateLabel(state.starts_at)} 至 ${dateLabel(state.ends_at)}`;
  $('checkin-window').textContent = state.checkin_starts_at && state.checkin_ends_at
    ? `${dateLabel(state.checkin_starts_at)} 至 ${dateLabel(state.checkin_ends_at)}`
    : '管理员尚未设置';
  $('checkin-location').textContent = state.location || '—';
  $('checkin-back').href = `/activities/${encodeURIComponent(activityId)}`;

  const needsToken = state.mode === 'dynamic' && !token;
  $('checkin-status').textContent = state.open
    ? (needsToken ? '请重新扫描现场正在刷新的签到二维码。' : '签到已开放，请核对报名信息。')
    : state.reason || '当前不能签到';
  const disabled = !state.open || needsToken;
  $('checkin-submit').disabled = disabled;
  $('checkin-phone').disabled = disabled;
  $('checkin-credential').disabled = disabled;
  $('checkin-loading').hidden = true;
  $('checkin-error').hidden = true;
  $('checkin-card').hidden = false;
}

async function loadStatus() {
  clearTimeout(refreshTimer);
  try {
    const state = await request(`/api/public/activities/${encodeURIComponent(activityId)}/checkin-status`);
    applyState(state);
    refreshTimer = setTimeout(loadStatus, 15000);
  } catch (error) {
    $('checkin-loading').hidden = true;
    $('checkin-error-message').textContent = error.message;
    $('checkin-error').hidden = false;
    $('checkin-card').hidden = true;
    refreshTimer = setTimeout(loadStatus, 15000);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = $('checkin-submit');
  submit.disabled = true;
  $('checkin-message').hidden = true;
  try {
    const data = await request(`/api/public/activities/${encodeURIComponent(activityId)}/checkins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: $('checkin-phone').value,
        credential: $('checkin-credential').value,
        token,
      }),
    });
    const prefix = data.already_checked_in ? '你已完成签到' : '签到成功';
    showMessage(`${prefix} · ${dateLabel(data.checked_in_at)}`, 'success');
    $('checkin-phone').disabled = true;
    $('checkin-credential').disabled = true;
    submit.textContent = '已签到';
  } catch (error) {
    showMessage(error.message);
    if (checkinState?.open) {
      $('checkin-phone').disabled = false;
      $('checkin-credential').disabled = false;
      submit.disabled = false;
    }
  }
});

$('checkin-retry').addEventListener('click', loadStatus);
async function initialize() {
  // Bare legacy links opened by an activity manager lead to the QR/roster page.
  // QR links explicitly stay on the participant form, even in an admin browser.
  if (!token && new URLSearchParams(location.search).get('scan') !== '1') {
    try {
      await request(`/api/admin/activities/${encodeURIComponent(activityId)}/checkin`);
      location.replace(`/admin/activities/${encodeURIComponent(activityId)}/checkin`);
      return;
    } catch { /* Public visitors never receive the private roster. */ }
  }
  loadStatus();
}
initialize();
