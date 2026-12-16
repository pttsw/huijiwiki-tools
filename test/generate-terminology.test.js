const test = require('node:test');
const assert = require('node:assert/strict');
const { convert, latest } = require('../tools/generate-terminology');
const row = {
  en: 'Bear', cn: '熊', category: '', category_label: '', source: '', source_label: '',
  note: '甲\r\n乙\t丙', modified_at: '', modified_by: 1, modified_by_nickname: null,
  modified_reson: '', to_be_discussed: 0, to_be_discussed_label: '已确定'
};
test('latest snapshot', () => {
  assert.equal(latest(['terms-20261015-105551.json','terms-20261015-105550.json','terms-x.json']), 'terms-20261015-105551.json');
  assert.throws(() => latest([]));
});
test('preserve translations, types and order in one table', () => {
  const table = convert({ count: 3, items: [row, row, {...row, cn:'白熊'}] }, 'test');
  assert.equal(table.schema.fields.length, 14);
  assert.ok(table.data.every(r=>r[0]==='term'));
  assert.deepEqual(table.data.map(r => r[2]), ['熊','熊','白熊']);
  assert.equal(table.data[0][7], '甲 乙 丙');
  assert.equal(table.data[0][8], 0);
  assert.equal(table.data[0][12], null);
  assert.equal(table.data.length, 3);
});
test('reject broken snapshots', () => {
  assert.throws(() => convert({count:2, items:[row]}));
  assert.throws(() => convert({count:1, items:[{...row,cn:''}]}));
});
