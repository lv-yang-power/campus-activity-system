const assert = require('node:assert/strict');
const test = require('node:test');
const {
  validateRegistration, generateCredential, credentialKey, credentialHash,
  normalizePhone, normalizeStudentNo, maskPhone,
} = require('../src/registrations');

const valid = {
  participant_name: '张同学', phone: '13800001234', student_no: '2024010101', college: '计算机学院',
};

test('报名表输入校验：姓名、学院长度，手机号与学号格式，空白与控制字符', () => {
  assert.deepEqual(validateRegistration(valid), {
    participant_name: '张同学', phone: '13800001234', student_no: '2024010101', college: '计算机学院',
  });
  // 连续空白压成一个空格，但不会把两个词粘在一起。
  assert.equal(validateRegistration({ ...valid, participant_name: '  张  同学  ' }).participant_name, '张 同学');
  assert.equal(validateRegistration({ ...valid, phone: '138 0000 1234' }).phone, '13800001234');
  assert.equal(validateRegistration({ ...valid, phone: '138-0000-1234' }).phone, '13800001234');
  assert.equal(validateRegistration({ ...valid, student_no: '2024\n010101' }).student_no, '2024010101');
  assert.equal(validateRegistration({ ...valid, student_no: '  ' }).student_no, null);
  assert.equal(validateRegistration({ ...valid, student_no: undefined }).student_no, null);

  for (const change of [
    { participant_name: '张' }, { participant_name: '' }, { participant_name: 'x'.repeat(51) },
    { college: '计' }, { college: 'x'.repeat(101) },
    { phone: '12800001234' }, { phone: '1380000123' }, { phone: '138000012345' }, { phone: 'abcdefghijk' },
    { student_no: '123' }, { student_no: '2024-01' }, { student_no: 'x'.repeat(31) },
    { participant_name: 123 }, { phone: null },
  ]) {
    assert.throws(() => validateRegistration({ ...valid, ...change }), (error) => error.status === 400, JSON.stringify(change));
  }
  assert.throws(() => validateRegistration(null), (error) => error.status === 400);
  assert.throws(() => validateRegistration([]), (error) => error.status === 400);
});

test('手机号与学号规范化，手机号在公开响应中脱敏', () => {
  assert.equal(normalizePhone(' 138-0000-1234 '), '13800001234');
  assert.equal(normalizeStudentNo(' 2024 010101 '), '2024010101');
  assert.equal(maskPhone('13800001234'), '138****1234');
  assert.equal(maskPhone('123'), '****');
});

test('报名凭证：16 位四组、只用无歧义字符，哈希定长且不可逆推', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const credential = generateCredential();
    assert.match(credential, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(/[IO01]/.test(credential), false);
    const key = credentialKey(credential);
    assert.equal(key.length, 16);
    assert.equal(credentialHash(key).length, 64);
    assert.match(credentialHash(key), /^[a-f0-9]{64}$/);
    assert.equal(seen.has(key), false);
    seen.add(key);
  }
  assert.equal(credentialKey('abcd-efgh-jklm-npqr'), 'ABCDEFGHJKLMNPQR');
});

test('凭证输入的容错与拒绝', () => {
  assert.equal(credentialKey(' ABCD EFGH JKLM NPQR '), 'ABCDEFGHJKLMNPQR');
  assert.equal(credentialKey('abcd-efgh-jklm-npqr'), 'ABCDEFGHJKLMNPQR');
  // 多打的分组符会被忽略，位数不对或含非法字符则直接拒绝。
  assert.equal(credentialKey('ABCD--EFGH--JKLM--NPQR'), 'ABCDEFGHJKLMNPQR');
  for (const value of ['', 'ABC', 'ABCD-EFGH-JKLM-NPQ', 'ABCDEFGHJKLMNPQ!', null, undefined, 12345]) {
    assert.equal(credentialKey(value), null, String(value));
  }
  assert.notEqual(credentialHash('ABCDEFGHJKLMNPQR'), credentialHash('ABCDEFGHJKLMNPQS'));
});
