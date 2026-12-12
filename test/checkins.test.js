const assert = require('node:assert/strict');
const test = require('node:test');
const {
  checkinGate,
  validateCheckinSettings,
  createDynamicToken,
  dynamicTokenIsValid,
  tokenPeriod,
  TOKEN_PERIOD_MS,
} = require('../src/checkins');

const activity = {
  id: 42,
  status: 'published',
  starts_at: '2030-12-01 10:00:00',
  ends_at: '2030-12-01 12:00:00',
  checkin_starts_at: '2030-12-01 09:30:00',
  checkin_ends_at: '2030-12-01 10:30:00',
  checkin_mode: 'static',
  deleted_at: null,
};

test('签到设置校验时间顺序、活动结束边界与二维码模式', () => {
  assert.deepEqual(validateCheckinSettings({
    checkin_starts_at: '2030-12-01T09:30',
    checkin_ends_at: '2030-12-01T10:30',
    mode: 'dynamic',
  }, activity), {
    checkin_starts_at: '2030-12-01 09:30:00',
    checkin_ends_at: '2030-12-01 10:30:00',
    checkin_mode: 'dynamic',
  });
  assert.throws(
    () => validateCheckinSettings({ checkin_starts_at: '2030-12-01T10:30', checkin_ends_at: '2030-12-01T10:30' }, activity),
    (error) => error.status === 400,
  );
  assert.throws(
    () => validateCheckinSettings({ checkin_starts_at: '2030-12-01T10:00', checkin_ends_at: '2030-12-01T12:30' }, activity),
    (error) => error.status === 400,
  );
  assert.throws(
    () => validateCheckinSettings({ checkin_starts_at: '2030-12-01T09:30', checkin_ends_at: '2030-12-01T10:30', mode: 'bad' }, activity),
    (error) => error.status === 400,
  );
});

test('签到开放状态覆盖未设置、未开始、开放中、已结束和活动撤回', () => {
  const before = Date.parse('2030-12-01T09:00:00+08:00');
  const during = Date.parse('2030-12-01T10:00:00+08:00');
  const after = Date.parse('2030-12-01T10:31:00+08:00');
  assert.equal(checkinGate(activity, before).open, false);
  assert.equal(checkinGate(activity, before).reason, '签到尚未开始');
  assert.equal(checkinGate(activity, during).open, true);
  assert.equal(checkinGate(activity, after).open, false);
  assert.equal(checkinGate({ ...activity, checkin_starts_at: null }, during).open, false);
  assert.equal(checkinGate({ ...activity, status: 'withdrawn' }, during).open, false);
  assert.equal(checkinGate({ ...activity, status: 'cancelled' }, during).open, false);
});

test('动态二维码令牌签发、篡改与过期校验', () => {
  const now = Date.parse('2030-12-01T10:00:10+08:00');
  const period = tokenPeriod(now);
  const current = createDynamicToken(activity.id, period);
  const previous = createDynamicToken(activity.id, period - 1);
  const expired = createDynamicToken(activity.id, period - 2);
  assert.equal(current.length, 16);
  assert.equal(dynamicTokenIsValid(activity.id, current, now), true);
  assert.equal(dynamicTokenIsValid(activity.id, previous, now + 1000), true);
  assert.equal(dynamicTokenIsValid(activity.id, expired, now), false);
  assert.equal(dynamicTokenIsValid(activity.id + 1, current, now), false);
  const tampered = current.slice(0, -1) + (current.endsWith('x') ? 'y' : 'x');
  assert.notEqual(tampered, current);
  assert.equal(dynamicTokenIsValid(activity.id, tampered, now), false);
  assert.equal(dynamicTokenIsValid(activity.id, 'not-a-token', now), false);
  assert.equal(TOKEN_PERIOD_MS, 30000);
});
