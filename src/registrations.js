const crypto = require('node:crypto');
const express = require('express');
const { requireAuth, requireRole, requireActivityOwner } = require('./auth');
const { asyncRoute, ok } = require('./http');
const { stringifyCsv } = require('./csv');
const { activityPhase, registrationGate, findPublicActivity, toSqlDate } = require('./activities');

// The credential is a bearer secret: whoever types it can read or cancel that registration.
// Only its SHA-256 digest is stored, so a database dump does not leak usable credentials.
const CREDENTIAL_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CREDENTIAL_LENGTH = 16;
const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const STUDENT_NO_PATTERN = /^[A-Z0-9]{4,30}$/;
const WINDOW_MS = 10 * 60 * 1000;
// 校园网经常整栋楼共用一个出口地址，限额要放宽到"一个人不可能正常达到"的量级，
// 只用来挡住脚本刷表单与凭证穷举。
const LIMITS = { create: 120, lookup: 300 };
const buckets = new Map();

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// Public endpoints are unauthenticated, so keep a cheap per-IP budget for them.
function allow(scope, ip, limit) {
  const key = `${scope}:${ip}`;
  const now = Date.now();
  if (buckets.size > 2000) {
    for (const [entryKey, entry] of buckets) if (now >= entry.resetAt) buckets.delete(entryKey);
  }
  const entry = buckets.get(key);
  if (!entry || now >= entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

function limited(scope) {
  return (req, _res, next) => {
    if (!allow(scope, req.ip || 'unknown', LIMITS[scope])) {
      return next(problem(429, 'TOO_MANY_REQUESTS', '操作过于频繁，请稍后再试'));
    }
    return next();
  };
}

// Strip control and zero-width characters so the roster never shows invisible junk,
// then collapse runs of whitespace so a name entered with a line break stays one line.
function cleanText(value, label, max, min = 1) {
  if (typeof value !== 'string') throw problem(400, 'INVALID_INPUT', `请填写${label}`);
  const text = value.replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
  const length = [...text].length;
  if (length < min) throw problem(400, 'INVALID_INPUT', min === 1 ? `请填写${label}` : `${label}至少 ${min} 个字`);
  if (length > max) throw problem(400, 'INVALID_INPUT', `${label}不能超过 ${max} 个字`);
  return text;
}

function normalizePhone(value) {
  if (typeof value !== 'string') throw problem(400, 'INVALID_PHONE', '请填写 11 位手机号');
  const digits = value.replace(/[\s-]/g, '');
  if (!PHONE_PATTERN.test(digits)) throw problem(400, 'INVALID_PHONE', '请输入 11 位中国大陆手机号');
  return digits;
}

function normalizeStudentNo(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw problem(400, 'INVALID_STUDENT_NO', '学号格式不正确');
  const text = value.replace(/\s/g, '').toUpperCase();
  if (!text) return null;
  if (!STUDENT_NO_PATTERN.test(text)) throw problem(400, 'INVALID_STUDENT_NO', '学号应为 4 到 30 位字母或数字');
  return text;
}

function validateRegistration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw problem(400, 'INVALID_INPUT', '请填写报名信息');
  return {
    participant_name: cleanText(body.participant_name, '姓名', 50, 2),
    phone: normalizePhone(body.phone),
    student_no: normalizeStudentNo(body.student_no),
    college: cleanText(body.college, '学院', 100, 2),
  };
}

// 16 characters from a 32-symbol alphabet is 80 bits of entropy; 256 is a multiple of 32,
// so masking a random byte with 31 stays uniform. Groups of four make it easy to read out.
function generateCredential() {
  const chars = [...crypto.randomBytes(CREDENTIAL_LENGTH)].map((byte) => CREDENTIAL_CHARS[byte & 31]);
  return chars.join('').replace(/(.{4})(?=.)/g, '$1-');
}

function credentialKey(value) {
  if (typeof value !== 'string') return null;
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{16}$/.test(compact) ? compact : null;
}

function credentialHash(compact) {
  return crypto.createHash('sha256').update(compact).digest('hex');
}

function maskPhone(phone) {
  return typeof phone === 'string' && phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : '****';
}

// The whole app stores DATETIME as Asia/Shanghai wall time; reuse the same conversion so a
// registration timestamp never depends on the host timezone.
function nowSql() {
  return toSqlDate(new Date().toISOString().slice(0, 19) + 'Z');
}

function publicRegistration(row) {
  return {
    id: row.id,
    activity_id: row.activity_id,
    participant_name: row.participant_name,
    phone: maskPhone(row.phone),
    student_no: row.student_no,
    college: row.college,
    status: row.status,
    registered_at: row.registered_at,
    cancelled_at: row.cancelled_at,
  };
}

async function lockActivity(db, id) {
  if (!/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(Number(id))) {
    throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
  }
  // Same row lock as the activity edit/withdraw/cancel/delete paths, so state and headcount
  // changes are serialised no matter which module they come from.
  const [rows] = await db.execute('SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id]);
  if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
  return rows[0];
}

async function activeCount(db, activityId) {
  const [[row]] = await db.execute("SELECT COUNT(*) AS total FROM registrations WHERE activity_id = ? AND status = 'active'", [activityId]);
  return Number(row.total);
}

// Handoff for member four: only an active registration can be checked in. Filtering on
// status here is what makes "cancelled credentials stop working" a guarantee instead of a
// convention every caller has to remember.
async function findActiveRegistrationByCredential(db, activityId, credential) {
  const key = credentialKey(credential);
  if (!key) return null;
  const [rows] = await db.execute(
    "SELECT * FROM registrations WHERE activity_id = ? AND credential_hash = ? AND status = 'active' LIMIT 1",
    [String(activityId), credentialHash(key)],
  );
  return rows[0] || null;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function rosterFilter(query, defaultStatus = 'all') {
  const status = query.status || defaultStatus;
  if (!['all', 'active', 'cancelled'].includes(status)) throw problem(400, 'INVALID_FILTER', '报名状态筛选无效');
  const attendance = query.attendance || 'all';
  if (!['all', 'pending', 'present', 'late', 'absent'].includes(attendance)) throw problem(400, 'INVALID_FILTER', '出勤状态筛选无效');
  return { status, attendance, keyword: typeof query.keyword === 'string' ? query.keyword.trim().slice(0, 50) : '' };
}

async function rosterActivity(db, activityId) {
  const [activities] = await db.execute(
    'SELECT id, title, capacity, status FROM activities WHERE id = ? AND deleted_at IS NULL',
    [String(activityId)],
  );
  if (!activities[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
  return { ...activities[0], capacity: Number(activities[0].capacity) };
}

async function rosterItems(db, activityId, { status, keyword, attendance = 'all' }) {
  const where = ['r.activity_id = ?'];
  const values = [activityId];
  if (status !== 'all') { where.push('r.status = ?'); values.push(status); }
  if (attendance !== 'all') {
    where.push("r.status = 'active'");
    if (attendance === 'pending') where.push('c.id IS NULL');
    else { where.push('c.attendance_status = ?'); values.push(attendance); }
  }
  if (keyword) {
    where.push('(r.participant_name LIKE ? OR r.phone LIKE ? OR r.student_no LIKE ? OR r.college LIKE ?)');
    const like = `%${escapeLike(keyword)}%`;
    values.push(like, like, like, like);
  }
  // Explicit allowlist: credentials (including hashes) must never reach a roster or CSV.
  const [rows] = await db.execute(
    `SELECT r.id, r.participant_name, r.phone, r.student_no, r.college, r.status,
            r.registered_at, r.cancelled_at, c.checked_in_at, c.attendance_status, c.source AS attendance_source
       FROM registrations r
       LEFT JOIN checkins c ON c.registration_id = r.id
      WHERE ${where.join(' AND ')}
      ORDER BY r.registered_at DESC, r.id DESC`,
    values,
  );
  return rows.map((row) => ({ ...row, checked_in_at: row.checked_in_at || null, attendance_status: row.status !== 'active' ? null : row.attendance_status || 'pending' }));
}

async function rosterSummary(db, activity) {
  // Deliberately independent of roster filters: cancelled checkins are not attendance.
  const [[summary]] = await db.execute(
    `SELECT COALESCE(SUM(r.status = 'active'), 0) AS active,
            COALESCE(SUM(r.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(r.status = 'active' AND c.attendance_status IN ('present', 'late')), 0) AS checked_in,
            COALESCE(SUM(r.status = 'active' AND c.attendance_status = 'late'), 0) AS late,
            COALESCE(SUM(r.status = 'active' AND c.attendance_status = 'absent'), 0) AS absent
       FROM registrations r
       LEFT JOIN checkins c ON c.registration_id = r.id
      WHERE r.activity_id = ?`,
    [activity.id],
  );
  const active = Number(summary.active);
  const checkedIn = Number(summary.checked_in);
  return {
    active,
    cancelled: Number(summary.cancelled),
    checked_in: checkedIn,
    checked_out: Math.max(0, active - checkedIn),
    present: checkedIn - Number(summary.late),
    late: Number(summary.late),
    absent: Number(summary.absent),
    pending: Math.max(0, active - checkedIn - Number(summary.absent)),
    capacity: activity.capacity,
    remaining: Math.max(0, activity.capacity - active),
  };
}

function registrationRoutes(pool) {
  const admin = express.Router();
  const publicRoutes = express.Router();
  admin.use(requireAuth(pool), requireRole('admin', 'maintainer'));

  publicRoutes.post('/activities/:activityId/registrations', limited('create'), asyncRoute(async (req, res) => {
    const data = validateRegistration(req.body);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const activity = await lockActivity(connection, req.params.activityId);
      const total = await activeCount(connection, activity.id);
      // One gate implementation for both the status endpoint and the real submission.
      const gate = registrationGate({ ...activity, registration_count: total });
      if (!gate.open) {
        const full = gate.reason === '报名名额已满';
        throw problem(409, full ? 'REGISTRATION_FULL' : 'REGISTRATION_CLOSED', gate.reason || '报名已关闭');
      }
      const [duplicate] = await connection.execute(
        `SELECT phone, student_no FROM registrations
          WHERE activity_id = ? AND status = 'active'
            AND (phone = ? OR (? IS NOT NULL AND student_no = ?)) LIMIT 1`,
        [activity.id, data.phone, data.student_no, data.student_no],
      );
      if (duplicate.length) {
        const field = duplicate[0].phone === data.phone ? '手机号' : '学号';
        throw problem(409, 'DUPLICATE_REGISTRATION', `该${field}已报名本活动，可用报名凭证查询或取消原报名`);
      }
      const credential = generateCredential();
      const [result] = await connection.execute(
        `INSERT INTO registrations (activity_id, participant_name, phone, student_no, college, credential_hash, registered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [activity.id, data.participant_name, data.phone, data.student_no, data.college,
          credentialHash(credentialKey(credential)), nowSql()],
      );
      await connection.execute(
        "INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, outcome) VALUES (NULL, 'registration.create', 'registration', ?, 'success')",
        [result.insertId],
      );
      const [[saved]] = await connection.execute('SELECT * FROM registrations WHERE id = ?', [result.insertId]);
      await connection.commit();
      ok(res, {
        registration: publicRegistration(saved),
        credential,
        remaining: Math.max(0, Number(activity.capacity) - total - 1),
      }, 201);
    } catch (error) {
      await connection.rollback();
      // Two submissions racing on the same phone/student number still serialise on the
      // activity row lock; this only catches the unique index if that assumption ever breaks.
      if (error.code === 'ER_DUP_ENTRY') {
        throw problem(409, 'DUPLICATE_REGISTRATION', '该手机号或学号已报名本活动，可用报名凭证查询或取消原报名');
      }
      throw error;
    } finally {
      connection.release();
    }
  }));

  publicRoutes.post('/activities/:activityId/registrations/query', limited('lookup'), asyncRoute(async (req, res) => {
    const key = credentialKey(req.body?.credential);
    if (!key) throw problem(400, 'INVALID_CREDENTIAL', '请输入完整的 16 位报名凭证');
    const activity = await findPublicActivity(pool, req.params.activityId);
    const [rows] = await pool.execute(
      'SELECT * FROM registrations WHERE activity_id = ? AND credential_hash = ? LIMIT 1',
      [activity.id, credentialHash(key)],
    );
    if (!rows[0]) throw problem(404, 'REGISTRATION_NOT_FOUND', '未找到该凭证对应的报名，请核对凭证是否完整');
    const total = await activeCount(pool, activity.id);
    const phase = activityPhase(activity);
    ok(res, {
      registration: publicRegistration(rows[0]),
      activity: {
        id: activity.id, title: activity.title, capacity: Number(activity.capacity),
        remaining: Math.max(0, Number(activity.capacity) - total), phase,
      },
      can_cancel: rows[0].status === 'active' && !['cancelled', 'ended'].includes(phase),
    });
  }));

  publicRoutes.post('/activities/:activityId/registrations/cancel', limited('lookup'), asyncRoute(async (req, res) => {
    const key = credentialKey(req.body?.credential);
    if (!key) throw problem(400, 'INVALID_CREDENTIAL', '请输入完整的 16 位报名凭证');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const activity = await lockActivity(connection, req.params.activityId);
      const [rows] = await connection.execute(
        'SELECT * FROM registrations WHERE activity_id = ? AND credential_hash = ? FOR UPDATE',
        [activity.id, credentialHash(key)],
      );
      if (!rows[0]) throw problem(404, 'REGISTRATION_NOT_FOUND', '未找到该凭证对应的报名');
      if (rows[0].status !== 'active') throw problem(409, 'REGISTRATION_NOT_ACTIVE', '该报名已取消，无需重复操作');
      const phase = activityPhase(activity);
      if (phase === 'cancelled') throw problem(409, 'ACTIVITY_CANCELLED', '活动已取消，无需再取消报名');
      if (phase === 'ended') throw problem(409, 'ACTIVITY_ENDED', '活动已结束，无法再取消报名');
      const cancelledAt = nowSql();
      // Flipping to 'cancelled' drops the generated active_phone / active_student_no values,
      // which frees the unique key and returns the seat to the pool in the same statement.
      await connection.execute("UPDATE registrations SET status = 'cancelled', cancelled_at = ? WHERE id = ?", [cancelledAt, rows[0].id]);
      await connection.execute(
        "INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, outcome) VALUES (NULL, 'registration.cancel', 'registration', ?, 'success')",
        [rows[0].id],
      );
      const total = await activeCount(connection, activity.id);
      await connection.commit();
      ok(res, { cancelled_at: cancelledAt, remaining: Math.max(0, Number(activity.capacity) - total) });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }));

  admin.use('/activities/:activityId', requireActivityOwner(pool));

  admin.get('/activities/:activityId/registrations', asyncRoute(async (req, res) => {
    const filter = rosterFilter(req.query);
    const activity = await rosterActivity(pool, req.params.activityId);
    const items = await rosterItems(pool, activity.id, filter);
    const summary = await rosterSummary(pool, activity);
    ok(res, { activity, items, total: items.length, summary });
  }));

  // This route goes through the same server-side auth, role and activity-owner middleware
  // above on every download; rosterActivity also rejects soft-deleted activities.
  admin.get('/activities/:activityId/registrations/export', asyncRoute(async (req, res) => {
    const filter = rosterFilter(req.query, 'active');
    const activity = await rosterActivity(pool, req.params.activityId);
    const items = await rosterItems(pool, activity.id, filter);
    const csv = stringifyCsv(
      ['报名编号', '姓名', '手机号', '学号', '学院', '报名状态', '报名时间', '取消时间', '签到状态', '签到时间'],
      items.map((row) => [
        row.id, row.participant_name, row.phone, row.student_no, row.college,
        row.status === 'active' ? '有效' : '已取消', row.registered_at, row.cancelled_at,
        row.status !== 'active' ? '不适用（已取消）' : { present: '已签到', late: '迟到', absent: '缺勤', pending: '未签到' }[row.attendance_status],
        row.checked_in_at,
      ]),
      { textColumns: [2, 3] },
    );
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="activity-${activity.id}-registrations.csv"`,
      'Cache-Control': 'no-store',
    });
    res.send(csv);
  }));

  return { admin, publicRoutes };
}

module.exports = {
  registrationRoutes, validateRegistration, generateCredential, credentialKey, credentialHash,
  normalizePhone, normalizeStudentNo, maskPhone, publicRegistration, findActiveRegistrationByCredential,
};
