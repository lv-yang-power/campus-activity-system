const crypto = require('node:crypto');
const express = require('express');
const QRCode = require('qrcode');
const { requireAuth, requireRole, requireActivityOwner } = require('./auth');
const { asyncRoute, ok } = require('./http');
const { toSqlDate, findPublicActivity } = require('./activities');
const { publicOrigin } = require('./public-origin');
const {
  credentialKey,
  findActiveRegistrationByCredential,
  maskPhone,
  normalizePhone,
} = require('./registrations');

const TOKEN_PERIOD_MS = 30 * 1000;
const TOKEN_GRACE_PERIODS = 1;
// A configured secret keeps live rotating QR codes valid across server restarts. In local
// development a process-local random secret still prevents clients from forging a token.
const TOKEN_SECRET = crypto.createHash('sha256')
  .update(process.env.CHECKIN_TOKEN_SECRET || crypto.randomBytes(32).toString('hex'))
  .digest();

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function sqlTime(value) {
  return Date.parse(`${value.replace(' ', 'T')}+08:00`);
}

function nowSql() {
  return toSqlDate(new Date().toISOString().slice(0, 19) + 'Z');
}

function validateCheckinSettings(body, activity) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw problem(400, 'INVALID_INPUT', '请填写签到设置');
  }
  const checkinStartsAt = toSqlDate(body.checkin_starts_at);
  const checkinEndsAt = toSqlDate(body.checkin_ends_at);
  const startsAt = sqlTime(checkinStartsAt);
  const endsAt = sqlTime(checkinEndsAt);
  if (!(startsAt < endsAt)) {
    throw problem(400, 'INVALID_CHECKIN_WINDOW', '签到结束时间必须晚于签到开始时间');
  }
  if (activity && endsAt > sqlTime(activity.ends_at)) {
    throw problem(400, 'INVALID_CHECKIN_WINDOW', '签到结束时间不能晚于活动结束时间');
  }
  const mode = body.mode ?? 'static';
  if (!['static', 'dynamic'].includes(mode)) {
    throw problem(400, 'INVALID_CHECKIN_MODE', '签到码模式只能是静态或动态');
  }
  return {
    checkin_starts_at: checkinStartsAt,
    checkin_ends_at: checkinEndsAt,
    checkin_mode: mode,
  };
}

function checkinGate(activity, now = Date.now()) {
  const base = {
    mode: activity.checkin_mode,
    checkin_starts_at: activity.checkin_starts_at || null,
    checkin_ends_at: activity.checkin_ends_at || null,
  };
  if (activity.deleted_at) return { ...base, open: false, reason: '活动不存在' };
  if (activity.status !== 'published') {
    const reason = activity.status === 'cancelled' ? '活动已取消'
      : activity.status === 'withdrawn' ? '活动已撤回' : '活动尚未发布';
    return { ...base, open: false, reason };
  }
  if (!activity.checkin_starts_at || !activity.checkin_ends_at) {
    return { ...base, open: false, reason: '管理员尚未设置签到时段' };
  }
  if (now < sqlTime(activity.checkin_starts_at)) {
    return { ...base, open: false, reason: '签到尚未开始' };
  }
  if (now >= sqlTime(activity.checkin_ends_at)) {
    return { ...base, open: false, reason: '签到已结束' };
  }
  return { ...base, open: true, reason: null };
}

function tokenPeriod(now = Date.now()) {
  return Math.floor(now / TOKEN_PERIOD_MS);
}

function createDynamicToken(activityId, period = tokenPeriod()) {
  return crypto.createHmac('sha256', TOKEN_SECRET)
    .update(`${activityId}:${period}`)
    .digest('base64url')
    .slice(0, 16);
}

function dynamicTokenIsValid(activityId, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(token)) return false;
  const current = tokenPeriod(now);
  for (let offset = 0; offset <= TOKEN_GRACE_PERIODS; offset++) {
    const expected = createDynamicToken(activityId, current - offset);
    const actualBuffer = Buffer.from(token);
    const expectedBuffer = Buffer.from(expected);
    if (actualBuffer.length === expectedBuffer.length &&
        crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
      return true;
    }
  }
  return false;
}

async function activityQr(origin, activity, now = Date.now()) {
  const base = `${origin}/activities/${activity.id}/checkin`;
  if (activity.checkin_mode === 'dynamic') {
    const period = tokenPeriod(now);
    const token = createDynamicToken(activity.id, period);
    const url = `${base}?token=${encodeURIComponent(token)}`;
    return {
      checkin_url: url,
      qr_data_url: await QRCode.toDataURL(url, { width: 320, margin: 4, errorCorrectionLevel: 'M' }),
      dynamic_token: token,
      token_expires_at: new Date((period + 1) * TOKEN_PERIOD_MS).toISOString(),
    };
  }
  return {
    checkin_url: `${base}?scan=1`,
    qr_data_url: await QRCode.toDataURL(`${base}?scan=1`, { width: 320, margin: 4, errorCorrectionLevel: 'M' }),
    dynamic_token: null,
    token_expires_at: null,
  };
}

function checkinRoutes(pool, { publicBaseUrl = '' } = {}) {
  const admin = express.Router();
  const publicRoutes = express.Router();
  admin.use(requireAuth(pool), requireRole('admin', 'maintainer'));
  admin.use('/activities/:activityId', requireActivityOwner(pool));

  async function ownedActivity(id) {
    const [rows] = await pool.execute(
      'SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL',
      [id],
    );
    if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
    return rows[0];
  }

  admin.get('/activities/:activityId/checkin', asyncRoute(async (req, res) => {
    const activity = await ownedActivity(req.params.activityId);
    const origin = publicOrigin(req, publicBaseUrl);
    const qr = await activityQr(origin, activity);
    ok(res, {
      activity_id: activity.id,
      title: activity.title,
      configured: Boolean(activity.checkin_starts_at && activity.checkin_ends_at),
      checkin_starts_at: activity.checkin_starts_at || activity.starts_at,
      checkin_ends_at: activity.checkin_ends_at || activity.ends_at,
      mode: activity.checkin_mode || 'static',
      activity_status: activity.status,
      location: activity.location,
      starts_at: activity.starts_at,
      ends_at: activity.ends_at,
      open: checkinGate(activity).open,
      reason: checkinGate(activity).reason,
      ...qr,
    });
  }));

  admin.put('/activities/:activityId/checkin', asyncRoute(async (req, res) => {
    const connection = await pool.getConnection();
    let updated;
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        'SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
        [req.params.activityId],
      );
      if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
      const settings = validateCheckinSettings(req.body, rows[0]);
      await connection.execute(
        `UPDATE activities
            SET checkin_starts_at = ?, checkin_ends_at = ?, checkin_mode = ?
          WHERE id = ?`,
        [settings.checkin_starts_at, settings.checkin_ends_at, settings.checkin_mode, rows[0].id],
      );
      await connection.execute(
        `INSERT INTO audit_logs
          (actor_user_id, action, target_type, target_id, outcome)
         VALUES (?, 'checkin.settings.update', 'activity', ?, 'success')`,
        [req.user.id, rows[0].id],
      );
      const [saved] = await connection.execute('SELECT * FROM activities WHERE id = ?', [rows[0].id]);
      updated = saved[0];
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const qr = await activityQr(publicOrigin(req, publicBaseUrl), updated);
    ok(res, {
      activity_id: updated.id,
      title: updated.title,
      configured: true,
      checkin_starts_at: updated.checkin_starts_at,
      checkin_ends_at: updated.checkin_ends_at,
      mode: updated.checkin_mode,
      activity_status: updated.status,
      location: updated.location,
      starts_at: updated.starts_at,
      ends_at: updated.ends_at,
      open: checkinGate(updated).open,
      reason: checkinGate(updated).reason,
      ...qr,
    });
  }));

  admin.put('/activities/:activityId/registrations/:registrationId/attendance', asyncRoute(async (req, res) => {
    const status = req.body?.status;
    if (!['present', 'late', 'absent', 'pending'].includes(status)) {
      throw problem(400, 'INVALID_ATTENDANCE_STATUS', '请选择签到、迟到、缺勤或撤销标记');
    }
    const registrationId = Number(req.params.registrationId);
    if (!Number.isSafeInteger(registrationId) || registrationId < 1) throw problem(400, 'INVALID_REGISTRATION_ID', '报名编号无效');
    const connection = await pool.getConnection();
    let result;
    try {
      await connection.beginTransaction();
      const [activities] = await connection.execute('SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [req.params.activityId]);
      const activity = activities[0];
      if (!activity) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
      if (activity.status !== 'published') throw problem(409, 'ATTENDANCE_UNAVAILABLE', '只有已发布活动可以记录出勤');
      const [registrations] = await connection.execute('SELECT id, status FROM registrations WHERE id = ? AND activity_id = ? FOR UPDATE', [registrationId, activity.id]);
      if (!registrations[0]) throw problem(404, 'REGISTRATION_NOT_FOUND', '该参与者不在此活动名单中');
      if (registrations[0].status !== 'active') throw problem(409, 'REGISTRATION_NOT_ACTIVE', '报名已取消，不能记录出勤');
      const [records] = await connection.execute('SELECT checked_in_at, attendance_status FROM checkins WHERE registration_id = ?', [registrationId]);
      const checkedInAt = ['present', 'late'].includes(status) ? records[0]?.checked_in_at || nowSql() : null;
      if (status === 'pending') {
        await connection.execute('DELETE FROM checkins WHERE registration_id = ? AND activity_id = ?', [registrationId, activity.id]);
      } else {
        await connection.execute(
          `INSERT INTO checkins (activity_id, registration_id, checked_in_at, attendance_status, source)
           VALUES (?, ?, ?, ?, 'manual')
           ON DUPLICATE KEY UPDATE checked_in_at = VALUES(checked_in_at), attendance_status = VALUES(attendance_status), source = 'manual'`,
          [activity.id, registrationId, checkedInAt, status],
        );
      }
      await connection.execute("INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, outcome) VALUES (?, ?, 'registration', ?, 'success')", [req.user.id, `attendance.${status}`, registrationId]);
      await connection.commit();
      result = { registration_id: registrationId, attendance_status: status, checked_in_at: checkedInAt };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
    ok(res, result);
  }));

  publicRoutes.get('/activities/:activityId/checkin-status', asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const activity = await findPublicActivity(pool, req.params.activityId);
    const gate = checkinGate(activity);
    ok(res, {
      activity_id: activity.id,
      title: activity.title,
      location: activity.location,
      starts_at: activity.starts_at,
      ends_at: activity.ends_at,
      ...gate,
    });
  }));

  publicRoutes.post('/activities/:activityId/checkins', asyncRoute(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const credential = credentialKey(req.body?.credential);
    if (!credential) throw problem(400, 'INVALID_CREDENTIAL', '请输入完整的 16 位报名凭证');

    const connection = await pool.getConnection();
    let responseData;
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        'SELECT * FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE',
        [String(req.params.activityId)],
      );
      const activity = rows[0];
      if (!activity || !activity.published_at ||
          !['published', 'withdrawn', 'cancelled'].includes(activity.status)) {
        throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在或尚未发布');
      }
      const gate = checkinGate(activity);
      if (!gate.open) throw problem(409, 'CHECKIN_CLOSED', gate.reason || '当前不在签到时段');
      if (activity.checkin_mode === 'dynamic' &&
          !dynamicTokenIsValid(activity.id, req.body?.token)) {
        throw problem(409, 'INVALID_CHECKIN_TOKEN', '签到二维码无效或已过期，请重新扫码');
      }

      const registration = await findActiveRegistrationByCredential(
        connection,
        activity.id,
        credential,
      );
      if (!registration || registration.phone !== phone) {
        throw problem(404, 'CHECKIN_REGISTRATION_NOT_FOUND', '手机号或报名凭证不匹配，或报名已取消');
      }

      const [existing] = await connection.execute(
        'SELECT id, checked_in_at, attendance_status FROM checkins WHERE registration_id = ? LIMIT 1',
        [registration.id],
      );
      if (existing[0] && existing[0].attendance_status !== 'absent') {
        responseData = {
          already_checked_in: true,
          checked_in_at: existing[0].checked_in_at,
          attendance_status: existing[0].attendance_status,
          registration: {
            id: registration.id,
            participant_name: registration.participant_name,
            phone: maskPhone(registration.phone),
          },
          activity: { id: activity.id, title: activity.title },
        };
      } else {
        const checkedInAt = nowSql();
        await connection.execute(
          `INSERT INTO checkins (activity_id, registration_id, checked_in_at) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE checked_in_at = VALUES(checked_in_at), attendance_status = 'present', source = 'scan'`,
          [activity.id, registration.id, checkedInAt],
        );
        await connection.execute(
          `INSERT INTO audit_logs
            (actor_user_id, action, target_type, target_id, outcome)
           VALUES (NULL, 'checkin.create', 'registration', ?, 'success')`,
          [registration.id],
        );
        responseData = {
          already_checked_in: false,
          checked_in_at: checkedInAt,
          attendance_status: 'present',
          registration: {
            id: registration.id,
            participant_name: registration.participant_name,
            phone: maskPhone(registration.phone),
          },
          activity: { id: activity.id, title: activity.title },
        };
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        throw problem(409, 'ALREADY_CHECKED_IN', '该报名已经签到');
      }
      throw error;
    } finally {
      connection.release();
    }
    ok(res, responseData, responseData.already_checked_in ? 200 : 201);
  }));

  return { admin, publicRoutes };
}

module.exports = {
  checkinRoutes,
  checkinGate,
  validateCheckinSettings,
  createDynamicToken,
  dynamicTokenIsValid,
  tokenPeriod,
  TOKEN_PERIOD_MS,
};
