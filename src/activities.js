const express = require('express');
const QRCode = require('qrcode');
const { requireAuth, requireRole, requireActivityOwner } = require('./auth');
const { asyncRoute, ok } = require('./http');

const statuses = ['draft', 'published', 'withdrawn', 'cancelled'];
const phases = ['draft', 'withdrawn', 'cancelled', 'registration_open', 'registration_closed', 'ongoing', 'ended'];
const fields = ['type_id', 'title', 'description', 'registration_deadline', 'starts_at', 'ends_at', 'location', 'capacity', 'live_url'];
const selectActivity = `SELECT a.*, t.name AS type_name,
  (SELECT COUNT(*) FROM registrations r WHERE r.activity_id = a.id AND r.status = 'active') AS registration_count
  FROM activities a JOIN activity_types t ON t.id = a.type_id`;

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// DATETIME is stored as Asia/Shanghai wall time, independent of the Node host timezone.
function toSqlDate(value) {
  if (typeof value !== 'string') throw problem(400, 'INVALID_TIME', '请输入有效的日期时间');
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!match) throw problem(400, 'INVALID_TIME', '日期时间格式无效');
  const local = `${match[1]}T${match[2]}${match[3] || ':00'}`;
  const calendar = new Date(`${local}Z`);
  const instant = new Date(`${local}${match[4] || '+08:00'}`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 19) !== local ||
      !Number.isFinite(instant.getTime()) || Number(match[1].slice(0, 4)) < 1000) {
    throw problem(400, 'INVALID_TIME', '日期时间不存在');
  }
  const shanghai = new Date(instant.getTime() + 8 * 3600000);
  if (shanghai.getUTCFullYear() < 1000 || shanghai.getUTCFullYear() > 9999) throw problem(400, 'INVALID_TIME', '日期时间超出范围');
  const result = shanghai.toISOString().slice(0, 19).replace('T', ' ');
  return result;
}

function time(value) {
  return Date.parse(`${value.replace(' ', 'T')}+08:00`);
}

function activityPhase(activity, now = Date.now()) {
  if (activity.deleted_at) return 'cancelled';
  if (activity.status !== 'published') return activity.status;
  if (now >= time(activity.ends_at)) return 'ended';
  if (now >= time(activity.starts_at)) return 'ongoing';
  if (now >= time(activity.registration_deadline)) return 'registration_closed';
  return 'registration_open';
}

function registrationGate(activity, now = Date.now()) {
  const phase = activityPhase(activity, now);
  const remaining = Math.max(0, Number(activity.capacity) - Number(activity.registration_count));
  const reasons = {
    draft: '活动尚未发布', withdrawn: '活动已撤回', cancelled: '活动已取消',
    ended: '活动已结束', ongoing: '报名已截止', registration_closed: '报名已截止',
  };
  return { open: phase === 'registration_open' && remaining > 0,
    reason: reasons[phase] || (remaining === 0 ? '报名名额已满' : null), remaining };
}

function validateActivity(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'INVALID_INPUT', '请填写活动信息');
  const data = {};
  for (const [key, label, max] of [['title', '活动标题', 150], ['description', '活动介绍', 10000], ['location', '活动地点', 200]]) {
    if (typeof body[key] !== 'string' || !body[key].trim() || [...body[key].trim()].length > max) {
      throw problem(400, 'INVALID_INPUT', `${label}必填，且不能超过 ${max} 字`);
    }
    data[key] = body[key].trim();
  }
  for (const key of ['type_id', 'capacity']) {
    if (typeof body[key] !== 'number' || !Number.isSafeInteger(body[key]) || body[key] < 1 || body[key] > (key === 'capacity' ? 1000000 : 65535)) {
      throw problem(400, 'INVALID_INPUT', key === 'capacity' ? '人数上限必须为 1 到 1000000 之间的整数' : '请选择有效的活动类型');
    }
    data[key] = body[key];
  }
  for (const key of ['registration_deadline', 'starts_at', 'ends_at']) data[key] = toSqlDate(body[key]);
  if (!(time(data.registration_deadline) < time(data.starts_at) && time(data.starts_at) < time(data.ends_at))) {
    throw problem(400, 'INVALID_TIME_ORDER', '时间必须满足：报名截止时间 < 活动开始时间 < 活动结束时间');
  }
  data.live_url = null;
  if (body.live_url !== undefined && body.live_url !== null && body.live_url !== '') {
    if (typeof body.live_url !== 'string' || body.live_url.trim().length > 500) throw problem(400, 'INVALID_LIVE_URL', '直播链接不能超过 500 个字符');
    try {
      const url = new URL(body.live_url.trim());
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      data.live_url = url.href;
      if (data.live_url.length > 500) throw new Error();
    } catch {
      throw problem(400, 'INVALID_LIVE_URL', '直播链接必须是有效的 http 或 https 地址');
    }
  }
  return data;
}

function decorate(activity) {
  return { ...activity, registration_count: Number(activity.registration_count), phase: activityPhase(activity), registration: registrationGate(activity) };
}

function publicActivity(activity) {
  const { id, type_id, type_name, title, description, starts_at, ends_at, registration_deadline,
    location, capacity, status, live_url, published_at, registration_count, phase, registration } = decorate(activity);
  return { id, type_id, type_name, title, description, starts_at, ends_at, registration_deadline,
    location, capacity, status, live_url, published_at, registration_count, phase, registration };
}

async function findActivity(db, id) {
  const [rows] = await db.execute(`${selectActivity} WHERE a.id = ? AND a.deleted_at IS NULL`, [id]);
  if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
  return rows[0];
}

async function findPublicActivity(db, id) {
  if (!/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(Number(id))) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
  const activity = await findActivity(db, id);
  if (!activity.published_at || !['published', 'withdrawn', 'cancelled'].includes(activity.status)) {
    throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在或尚未发布');
  }
  return activity;
}

function publicOrigin(req, configured) {
  return configured || `${req.protocol}://${req.get('host')}`;
}

function activityRoutes(pool, { publicBaseUrl = '' } = {}) {
  const admin = express.Router();
  const publicRoutes = express.Router();
  admin.use(requireAuth(pool), requireRole('admin', 'maintainer'));

  admin.get('/activity-types', asyncRoute(async (_req, res) => {
    const [rows] = await pool.execute('SELECT id, name FROM activity_types ORDER BY id');
    ok(res, rows);
  }));

  admin.get('/activities', asyncRoute(async (req, res) => {
    const where = ['a.deleted_at IS NULL'];
    const values = [];
    if (req.user.role !== 'maintainer') {
      where.push('(a.created_by = ? OR EXISTS (SELECT 1 FROM activity_managers am WHERE am.activity_id = a.id AND am.user_id = ?))');
      values.push(req.user.id, req.user.id);
    }
    if (req.query.type_id) {
      const id = Number(req.query.type_id);
      if (!Number.isInteger(id) || id < 1 || id > 65535) throw problem(400, 'INVALID_FILTER', '活动类型筛选无效');
      where.push('a.type_id = ?'); values.push(id);
    }
    if (req.query.status) {
      if (!statuses.includes(req.query.status)) throw problem(400, 'INVALID_FILTER', '活动状态筛选无效');
      where.push('a.status = ?'); values.push(req.query.status);
    }
    if (req.query.phase && !phases.includes(req.query.phase)) throw problem(400, 'INVALID_FILTER', '活动阶段筛选无效');
    let from, to;
    if (req.query.from) { from = toSqlDate(req.query.from); where.push('a.starts_at >= ?'); values.push(from); }
    if (req.query.to) { to = toSqlDate(req.query.to); where.push('a.starts_at <= ?'); values.push(to); }
    if (from && to && from > to) throw problem(400, 'INVALID_FILTER', '筛选开始时间不能晚于结束时间');
    const [rows] = await pool.execute(`${selectActivity} WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.id DESC`, values);
    const items = rows.map(decorate).filter((a) => !req.query.phase || a.phase === req.query.phase);
    ok(res, { items, total: items.length });
  }));

  admin.post('/activities', asyncRoute(async (req, res) => {
    const data = validateActivity(req.body);
    if (time(data.starts_at) <= Date.now()) throw problem(400, 'ACTIVITY_ALREADY_STARTED', '新活动的开始时间必须晚于当前时间');
    const [types] = await pool.execute('SELECT id FROM activity_types WHERE id = ?', [data.type_id]);
    if (!types.length) throw problem(400, 'INVALID_TYPE', '活动类型不存在');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(`INSERT INTO activities (created_by, ${fields.join(', ')}) VALUES (${Array(10).fill('?').join(', ')})`, [req.user.id, ...fields.map((f) => data[f])]);
      await log(connection, req.user.id, 'activity.create', result.insertId);
      const activity = await findActivity(connection, result.insertId);
      await connection.commit();
      ok(res, decorate(activity), 201);
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }));

  admin.use('/activities/:activityId', requireActivityOwner(pool));

  admin.get('/activities/:activityId', asyncRoute(async (req, res) => ok(res, decorate(await findActivity(pool, req.params.activityId)))));

  // Serialize mutations with the same row lock that the registration module must use.
  async function mutate(req, action, callback) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute('SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [req.params.activityId]);
      if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
      await callback(connection, rows[0]);
      await log(connection, req.user.id, action, req.params.activityId);
      const result = action === 'activity.delete' ? null : decorate(await findActivity(connection, req.params.activityId));
      await connection.commit();
      return result;
    } catch (error) { await connection.rollback(); throw error; }
    finally { connection.release(); }
  }

  admin.put('/activities/:activityId', asyncRoute(async (req, res) => {
    const data = validateActivity(req.body);
    const result = await mutate(req, 'activity.update', async (db, activity) => {
      if (activity.status === 'cancelled') throw problem(409, 'ACTIVITY_CANCELLED', '已取消的活动不能编辑');
      if (time(activity.starts_at) <= Date.now() || time(data.starts_at) <= Date.now()) throw problem(409, 'ACTIVITY_ALREADY_STARTED', '只能编辑未开始的活动');
      const [types] = await db.execute('SELECT id FROM activity_types WHERE id = ?', [data.type_id]);
      if (!types.length) throw problem(400, 'INVALID_TYPE', '活动类型不存在');
      const [counts] = await db.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [activity.id]);
      if (data.capacity < Number(counts[0].total)) throw problem(409, 'CAPACITY_TOO_SMALL', '人数上限不能小于当前有效报名人数');
      if (activity.checkin_ends_at && time(data.ends_at) < time(activity.checkin_ends_at)) {
        throw problem(409, 'ACTIVITY_END_BEFORE_CHECKIN', '活动结束时间不能早于已设置的签到结束时间，请先调整签到时段');
      }
      await db.execute(`UPDATE activities SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`, [...fields.map((f) => data[f]), activity.id]);
    });
    ok(res, result);
  }));

  for (const action of ['publish', 'withdraw', 'cancel']) {
    admin.post(`/activities/:activityId/${action}`, asyncRoute(async (req, res) => {
      const result = await mutate(req, `activity.${action}`, async (db, activity) => {
        const now = Date.now();
        if (action === 'publish') {
          if (!['draft', 'withdrawn'].includes(activity.status)) throw problem(409, 'INVALID_TRANSITION', '只有草稿或已撤回活动可以发布');
          validateActivity(activity);
          if (time(activity.registration_deadline) <= now) throw problem(409, 'REGISTRATION_CLOSED', '报名截止时间已过，请先编辑活动时间');
          await db.execute("UPDATE activities SET status = 'published', published_at = ? WHERE id = ?", [toSqlDate(new Date(now).toISOString().slice(0, 19) + 'Z'), activity.id]);
        } else if (action === 'withdraw') {
          if (activity.status !== 'published' || time(activity.starts_at) <= now) throw problem(409, 'INVALID_TRANSITION', '只能撤回尚未开始的已发布活动');
          await db.execute("UPDATE activities SET status = 'withdrawn' WHERE id = ?", [activity.id]);
        } else {
          if (activity.status === 'cancelled' || time(activity.ends_at) <= now) throw problem(409, 'INVALID_TRANSITION', '活动已取消或已结束');
          await db.execute("UPDATE activities SET status = 'cancelled' WHERE id = ?", [activity.id]);
        }
      });
      ok(res, result);
    }));
  }

  admin.delete('/activities/:activityId', asyncRoute(async (req, res) => {
    await mutate(req, 'activity.delete', async (db, activity) => {
      if (time(activity.starts_at) <= Date.now()) throw problem(409, 'ACTIVITY_ALREADY_STARTED', '只能删除未开始的活动');
      // Preserve all registrations and their foreign keys; hide deleted activities from every public/list query.
      await db.execute("UPDATE activities SET status = 'cancelled', deleted_at = ? WHERE id = ?", [toSqlDate(new Date().toISOString().slice(0, 19) + 'Z'), activity.id]);
    });
    ok(res);
  }));

  admin.get('/activities/:activityId/promotion', asyncRoute(async (req, res) => {
    const activity = await findActivity(pool, req.params.activityId);
    if (!activity.published_at) throw problem(409, 'NOT_PUBLISHED', '请先发布活动再获取宣传链接');
    const url = `${publicOrigin(req, publicBaseUrl)}/activities/${activity.id}`;
    ok(res, { publicity_url: url, registration_url: `${url}#registration`,
      qr_data_url: await QRCode.toDataURL(url, { width: 320, margin: 4, errorCorrectionLevel: 'M' }) });
  }));

  publicRoutes.get('/activities/:activityId', asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const activity = await findPublicActivity(pool, req.params.activityId);
    const [attachments] = await pool.execute('SELECT id, filename, size_bytes, mime_type FROM attachments WHERE activity_id = ? ORDER BY id', [activity.id]);
    // Member five provides download URLs when the upload/download module is connected.
    ok(res, { ...publicActivity(activity), attachments: attachments.map((file) => ({ ...file, download_url: null })) });
  }));

  publicRoutes.get('/activities/:activityId/registration-status', asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const activity = await findPublicActivity(pool, req.params.activityId);
    ok(res, { activity_id: activity.id, ...registrationGate(activity), phase: activityPhase(activity) });
  }));
  return { admin, publicRoutes };
}

async function log(db, userId, action, id) {
  await db.execute("INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, outcome) VALUES (?, ?, 'activity', ?, 'success')", [userId, action, id]);
}

module.exports = { activityRoutes, activityPhase, registrationGate, validateActivity, toSqlDate, findPublicActivity };
