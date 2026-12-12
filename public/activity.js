const $ = (id) => document.getElementById(id);
const activityId = location.pathname.split('/')[2];
const labels = { published: '已发布', withdrawn: '已撤回', cancelled: '已取消', registration_open: '报名开放中', registration_closed: '报名已截止', ongoing: '进行中', ended: '已结束' };
let activity = null;
let refreshTimer;
let moduleMounted = false;
let requestVersion = 0;
let requestController;
async function request(path, signal) {
  const response = await fetch(path, { cache: 'no-store', signal }); const result = await response.json();
  if (!response.ok) throw new Error(result.message || '活动加载失败'); return result.data;
}
function safeLink(value) { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } }
function dateLabel(value) { return value.slice(0, 16).replace('T', ' '); }
function updateRegistration(data) {
  $('mobile-registration-bar').hidden = !data.open;
  $('mobile-registration-status').textContent = `剩余 ${data.remaining} 个名额`;
  $('public-phase').textContent = labels[data.phase] || '报名已关闭'; $('public-phase').className = `badge badge-${data.phase}`;
  $('registration-status').textContent = data.open ? '报名开放中，期待你的加入。' : data.reason || '报名已关闭';
  $('public-capacity').textContent = `已报名 ${activity.registration_count} 人 / 共 ${activity.capacity} 个名额 · 剩余 ${data.remaining} 个`;
  $('capacity-progress').style.width = `${Math.min(100, 100 * activity.registration_count / activity.capacity)}%`;
  // 报名区常驻挂载：报名关闭后同学仍要能凭凭证查询或取消自己的报名；
  // 表单本身是否可用由模块根据 status 事件自行控制。
  if (!moduleMounted && window.CampusRegistration?.mount) {
    moduleMounted = true; window.CampusRegistration.mount({ element: $('registration-form'), activity, refresh: loadActivity });
  }
  // 报名表就在面板里，挂载后不再需要“查看报名入口”这个跳转按钮。
  $('registration-entry').hidden = !data.open || moduleMounted;
  window.dispatchEvent(new CustomEvent('campus:registration-status', { detail: { activity_id: activity.id, ...data } }));
}
async function loadActivity() {
  clearTimeout(refreshTimer);
  const version = ++requestVersion;
  requestController?.abort();
  const controller = new AbortController();
  requestController = controller;
  const timeout = setTimeout(() => controller.abort(), 10000);
  if (activity?.registration.open && Date.now() >= Date.parse(activity.registration_deadline.replace(' ', 'T') + '+08:00')) {
    updateRegistration({ open: false, reason: '报名已截止', remaining: activity.registration.remaining, phase: 'registration_closed' });
  }
  try {
    const latest = await request(`/api/public/activities/${encodeURIComponent(activityId)}`, controller.signal);
    if (version !== requestVersion) return;
    activity = latest;
    document.title = `${activity.title} · 校园活动`; $('public-title').textContent = activity.title; $('public-type').textContent = activity.type_name;
    const startDate = new Date(activity.starts_at.replace(' ', 'T') + '+08:00');
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: '2-digit', weekday: 'short' }).formatToParts(startDate).map(({ type, value }) => [type, value]));
    const months = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
    $('public-date-month').textContent = months[Number(dateParts.month) - 1];
    $('public-date-day').textContent = dateParts.day;
    $('public-date-week').textContent = dateParts.weekday;
    $('public-schedule').textContent = `${dateLabel(activity.starts_at)} · ${activity.location}`; $('public-description').textContent = activity.description;
    $('public-details').replaceChildren();
    for (const [name, value] of [['活动开始', dateLabel(activity.starts_at)], ['活动结束', dateLabel(activity.ends_at)], ['报名截止', dateLabel(activity.registration_deadline)], ['活动地点', activity.location], ['发布时间', dateLabel(activity.published_at)]]) {
      const dt = document.createElement('dt'); dt.textContent = name; const dd = document.createElement('dd'); dd.textContent = value; $('public-details').append(dt, dd);
    }
    if (activity.live_url && safeLink(activity.live_url)) { $('public-live').href = activity.live_url; $('public-live').hidden = false; }
    else { $('public-live').hidden = true; $('public-live').removeAttribute('href'); }
    $('attachment-list').replaceChildren();
    for (const file of activity.attachments) {
      const li = document.createElement('li');
      const link = file.download_url && (file.download_url.startsWith('/') && !file.download_url.startsWith('//') || safeLink(file.download_url));
      const name = document.createElement(link ? 'a' : 'span'); name.textContent = file.filename;
      if (link) { name.href = file.download_url; name.rel = 'noopener'; }
      const size = document.createElement('small'); size.textContent = `${Math.ceil(Number(file.size_bytes) / 1024)} KB`; li.append(name, size); $('attachment-list').append(li);
    }
    $('public-attachments').hidden = !activity.attachments.length; updateRegistration({ ...activity.registration, phase: activity.phase });
    $('refresh-warning').hidden = true; $('public-error').hidden = true; $('public-loading').hidden = true; $('public-activity').hidden = false;
    const untilDeadline = Date.parse(activity.registration_deadline.replace(' ', 'T') + '+08:00') - Date.now();
    refreshTimer = setTimeout(loadActivity, Math.min(15000, untilDeadline > 0 ? untilDeadline + 100 : 15000));
  } catch (error) {
    if (version !== requestVersion) return;
    $('public-loading').hidden = true;
    if (activity) {
      $('mobile-registration-bar').hidden = true; $('registration-entry').hidden = true; $('registration-form').hidden = true; $('refresh-warning').hidden = false;
      window.dispatchEvent(new CustomEvent('campus:registration-status', { detail: { activity_id: activity.id, open: false, reason: '活动状态暂时无法确认' } }));
      $('public-activity').hidden = true;
    }
    $('public-error-message').textContent = error.name === 'AbortError' ? '连接超时，请重新加载活动。' : error.message;
    $('public-error').hidden = false; refreshTimer = setTimeout(loadActivity, 15000);
  } finally { clearTimeout(timeout); }
}
$('retry-public').addEventListener('click', loadActivity);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadActivity(); });
window.addEventListener('pageshow', (event) => { if (event.persisted) loadActivity(); });
loadActivity();
