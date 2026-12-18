'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('../lib/adventure-cleanup');

const groups = [{ id: 'IMR', rows: [
  { home: true, title: '新名', oldTitles: ['旧名'], aliases: ['IMR'], text: '{{出版物首页|IMR\n|中文名=新名\n}}' },
  { title: '新名/新章', oldTitles: ['旧名/旧章','旧名/新章','新名/旧章'], aliases: ['IMR/187'], text: '{{内容|187|IMR|zh}}' }
] }];
function fixture() {
  return {
    '新名': groups[0].rows[0].text, '旧名': groups[0].rows[0].text.replace('新名','旧名'),
    '新名/新章': groups[0].rows[1].text, '旧名/旧章': groups[0].rows[1].text,
    'IMR': '#重定向[[新名]]', 'IMR/187': '#重定向[[新名/新章]]',
    '旧名/人工笔记': '用户内容', '其他': '旧名'
  };
}
const scan = pages => inspect(groups, async title => pages[title] ?? null);

test('只清理模板和 ID 匹配的旧页，先子页，重复运行为空', async () => {
  const pages = fixture();
  const result = await scan(pages);
  assert.deepEqual(result, { targets: ['旧名/旧章', '旧名'], blocked: [] });
  for (const title of result.targets) delete pages[title];
  assert.deepEqual(await scan(pages), { targets: [], blocked: [] });
});
for (const [title, value] of Object.entries({
  '新名': null, '新名/新章': '{{内容|187|其他|zh}}', 'IMR/187': '#重定向[[旧名/旧章]]',
  '旧名/旧章': '{{内容|187|IMR|zh}}\n人工注释', '旧名': '#重定向[[新名]]'
})) test('整组跳过异常页面 ' + title, async () => {
  const result = await scan({ ...fixture(), [title]: value });
  assert.equal(result.blocked.length, 1);
  assert.deepEqual(result.targets, []);
});
test('网络失败时终止', async () => {
  await assert.rejects(inspect(groups, async () => { throw Error('offline'); }), /offline/);
});
