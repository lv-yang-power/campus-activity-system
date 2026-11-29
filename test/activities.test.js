const assert = require('node:assert/strict');
const test = require('node:test');
const { validateActivity, toSqlDate, activityPhase, registrationGate } = require('../src/activities');

const valid = {
  type_id: 1, title: '校园讲座', description: '活动介绍', location: '学生活动中心', capacity: 10,
  registration_deadline: '2030-12-01T09:00', starts_at: '2030-12-01T10:00', ends_at: '2030-12-01T12:00',
};

test('活动输入校验：时间先后、真实日期、名额和直播协议', () => {
  assert.equal(validateActivity(valid).starts_at, '2030-12-01 10:00:00');
  for (const change of [
    { title: ' ' }, { description: '' }, { location: '' }, { capacity: 0 }, { capacity: 1.5 }, { capacity: '10' },
    { type_id: 0 }, { type_id: '1' }, { starts_at: valid.registration_deadline }, { ends_at: valid.starts_at },
    { registration_deadline: '2030-02-30T09:00' }, { starts_at: '2030-12-01T24:00' },
    { live_url: 'javascript:alert(1)' }, { live_url: 'https://user:password@example.com' }, { live_url: '不是网址' },
  ]) assert.throws(() => validateActivity({ ...valid, ...change }), (error) => error.status === 400);
  assert.throws(() => validateActivity(null));
  assert.equal(validateActivity({ ...valid, live_url: 'https://example.com/live' }).live_url, 'https://example.com/live');
});

test('日期固定使用北京时间，接受明确偏移，拒绝日历溢出', () => {
  assert.equal(toSqlDate('2030-12-01T00:00:00Z'), '2030-12-01 08:00:00');
  assert.equal(toSqlDate('2030-12-01 09:00'), '2030-12-01 09:00:00');
  assert.equal(toSqlDate('2028-02-29T09:00+08:00'), '2028-02-29 09:00:00');
  assert.throws(() => toSqlDate('2027-02-29T09:00'));
  assert.throws(() => toSqlDate('2030-01-01T09:00+25:00'));
  assert.throws(() => toSqlDate('9999-12-31T23:00Z'));
});

test('报名截止、开始、结束边界及撤回、取消、删除、满额入口规则', () => {
  const activity = { ...validateActivity(valid), status: 'published', registration_count: 2, deleted_at: null };
  const deadline = Date.parse('2030-12-01T09:00:00+08:00');
  assert.equal(activityPhase(activity, deadline - 1), 'registration_open');
  assert.equal(registrationGate(activity, deadline - 1).open, true);
  assert.equal(registrationGate(activity, deadline).open, false);
  assert.equal(activityPhase(activity, deadline), 'registration_closed');
  assert.equal(activityPhase(activity, deadline + 3600000), 'ongoing');
  assert.equal(activityPhase(activity, deadline + 10800000), 'ended');
  for (const status of ['draft', 'withdrawn', 'cancelled']) assert.equal(registrationGate({ ...activity, status }, deadline - 1).open, false);
  assert.equal(registrationGate({ ...activity, deleted_at: '2030-01-01 00:00:00' }, deadline - 1).open, false);
  const full = registrationGate({ ...activity, registration_count: 10 }, deadline - 1);
  assert.deepEqual(full, { open: false, reason: '报名名额已满', remaining: 0 });
});
