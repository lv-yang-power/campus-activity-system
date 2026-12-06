const assert = require('node:assert/strict');
const test = require('node:test');
const { csvCell, stringifyCsv } = require('../src/csv');

test('CSV quotes every field, escapes quotes, and preserves commas and embedded newlines', () => {
  assert.equal(csvCell('中文, "引号"\r\n第二行'), '"中文, ""引号""\r\n第二行"');
  for (const value of [null, undefined, '']) assert.equal(csvCell(value), '""');
  assert.equal(csvCell(0), '"0"');
  assert.equal(csvCell(false), '"false"');
});

test('CSV neutralizes formulas behind whitespace, control and invisible prefixes', () => {
  for (const prefix of ['', ' ', '  ', '\t', '\r', '\n', '\u0000', '\u001f', '\u007f', '\u0085', '​', '‎', '﻿', ' \t\u0000']) {
    for (const formula of ['=1+1', '+SUM(1,2)', '-2+3', '@SUM(1,2)']) {
      const value = prefix + formula;
      assert.equal(csvCell(value), `"'${value}"`, JSON.stringify(value));
    }
  }
  assert.equal(csvCell('\t123'), '"\'\t123"');
  assert.equal(csvCell('正常 =内容'), '"正常 =内容"');
  assert.equal(csvCell('  张同学'), '"  张同学"');
  assert.equal(csvCell("'=1+1"), '"\'=1+1"');
});

test('CSV text columns retain leading zeros and long identifiers without formula wrappers', () => {
  assert.equal(csvCell('001234567890123456789012345678', { text: true }), '"\'001234567890123456789012345678"');
  assert.equal(csvCell('13800000001', { text: true }), '"\'13800000001"');
  assert.equal(csvCell(null, { text: true }), '""');
  assert.equal(csvCell('=evil()', { text: true }), '"\'=evil()"');
  const output = stringifyCsv(['手机号', '学号'], [['13800000001', '000123']], { textColumns: [0, 1] });
  assert.equal(output, '﻿"手机号","学号"\r\n"\'13800000001","\'000123"\r\n');
  assert.equal(output.includes('="'), false);
});

test('CSV emits UTF-8 BOM, Chinese quoted headers, CRLF and a header-only empty export', () => {
  const output = stringifyCsv(['姓名', '学院'], [['张同学', null], ['李同学', '文学院']]);
  assert.deepEqual([...Buffer.from(output).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(output, '﻿"姓名","学院"\r\n"张同学",""\r\n"李同学","文学院"\r\n');
  assert.equal(stringifyCsv(['姓名', '学院'], []), '﻿"姓名","学院"\r\n');
  assert.equal(stringifyCsv(['=危险表头'], []), '﻿"\'=危险表头"\r\n');
});
